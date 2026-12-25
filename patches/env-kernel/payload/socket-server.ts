import type { EnvKernel } from '../lib/kernel.js';
import { assertSafeAbsolutePath, parentDir } from '../lib/paths.js';
import {
  ENV_METHODS,
  MAX_LINE_BYTES,
  parseRequest,
  type EnvEvent,
  type EnvRequest,
  type EnvResponse,
} from '../lib/protocol.js';
import { EnvError, isPlainObject, toEnvError, type EnvErrorPayload } from '../lib/types.js';

export interface SocketLike {
  write(data: string, callback?: (error?: Error | null) => void): boolean;
  end(): void;
  destroy(): void;
  setNoDelay?(value: boolean): void;
  on(event: 'data', listener: (chunk: Uint8Array) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'close', listener: () => void): void;
  readonly destroyed?: boolean;
  readonly writable?: boolean;
}

export interface NetServerLike {
  listen(path: string): void;
  close(callback?: (error?: Error) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'listening', listener: () => void): void;
  once(event: 'error', listener: (error: Error) => void): void;
  once(event: 'listening', listener: () => void): void;
  removeListener(event: 'error', listener: (error: Error) => void): void;
  removeListener(event: 'listening', listener: () => void): void;
}

export interface NetModuleLike {
  createServer(onConnection: (socket: SocketLike) => void): NetServerLike;
}

export interface SocketFsLike {
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): void;
  existsSync(path: string): boolean;
  statSync(path: string): { isSocket(): boolean };
  rmSync(path: string, options?: { force?: boolean }): void;
  chmodSync(path: string, mode: number): void;
}

export interface SocketCryptoLike {
  timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}

export interface StartSocketServerOptions {
  socketPath: string;
  token: string;
  kernel: EnvKernel;
  net: NetModuleLike;
  fs: SocketFsLike;
  crypto: SocketCryptoLike;
}

export interface SocketServerHandle {
  readonly socketPath: string;
  close(): Promise<void>;
}

interface ClientConnection {
  socket: SocketLike;
  authenticated: boolean;
  subscribed: boolean;
  buffer: Buffer;
  closed: boolean;
}

function writeLine(socket: SocketLike, value: unknown): void {
  if (socket.destroyed || !socket.writable) return;
  try {
    socket.write(`${JSON.stringify(value)}\n`);
  } catch {
    // The close handler cleans up the client.
  }
}

function errorResponse(
  id: EnvRequest['id'] | null,
  code: EnvErrorPayload['code'],
  message: string,
): EnvResponse {
  return { id, ok: false, error: { code, message } };
}

function tokensEqual(crypto: SocketCryptoLike, given: string, expected: string): boolean {
  const left = Buffer.from(given, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Unix socket transport for the environment kernel, mirroring lib/server.ts
 * without importing node:* modules statically (the payload receives them from
 * the host process). The wire protocol is identical to the library server.
 */
export async function startSocketServer(options: StartSocketServerOptions): Promise<SocketServerHandle> {
  const { socketPath, token, kernel, net, fs, crypto } = options;
  assertSafeAbsolutePath(socketPath, 'socketPath');
  if (typeof token !== 'string' || token.length === 0 || /[\r\n\0]/.test(token)) {
    throw new EnvError('invalid-params', 'token must be a non-empty single-line string');
  }
  const directory = parentDir(socketPath);
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new EnvError('io-error', `mkdir ${directory}: ${toEnvError(error).message}`);
  }
  if (fs.existsSync(socketPath)) {
    let stat: { isSocket(): boolean };
    try {
      stat = fs.statSync(socketPath);
    } catch (error) {
      throw new EnvError('io-error', `stat ${socketPath}: ${toEnvError(error).message}`);
    }
    if (!stat.isSocket()) {
      throw new EnvError('invalid-path', `${socketPath} exists and is not a socket`);
    }
    try {
      fs.rmSync(socketPath, { force: true });
    } catch (error) {
      throw new EnvError('io-error', `remove stale socket: ${toEnvError(error).message}`);
    }
  }

  const clients = new Set<ClientConnection>();

  const processLine = (client: ClientConnection, rawLine: string): void => {
    const line = rawLine.trim();
    if (line.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      writeLine(client.socket, errorResponse(null, 'invalid-json', 'request line is not valid JSON'));
      if (!client.authenticated) {
        client.closed = true;
        client.socket.end();
      }
      return;
    }
    if (!client.authenticated) {
      if (!isPlainObject(parsed) || typeof parsed.token !== 'string') {
        writeLine(
          client.socket,
          errorResponse(null, 'unauthorized', 'first line must be a { token } handshake'),
        );
        client.closed = true;
        client.socket.end();
        return;
      }
      if (!tokensEqual(crypto, parsed.token, token)) {
        writeLine(client.socket, errorResponse(null, 'unauthorized', 'invalid token'));
        client.closed = true;
        client.socket.end();
        return;
      }
      client.authenticated = true;
      return;
    }
    const parsedRequest = parseRequest(parsed);
    if (!parsedRequest.ok) {
      writeLine(client.socket, errorResponse(null, 'invalid-request', parsedRequest.error));
      return;
    }
    const request = parsedRequest.value;
    if (request.method === ENV_METHODS.EVENT_SUBSCRIBE) {
      client.subscribed = true;
      writeLine(client.socket, { id: request.id, ok: true, result: { subscribed: true } });
      return;
    }
    writeLine(client.socket, kernel.handle(request));
  };

  const acceptLineData = (client: ClientConnection, chunk: Uint8Array): void => {
    if (client.closed) return;
    const incoming = Buffer.from(chunk);
    let buffer: Buffer = client.buffer.length === 0 ? incoming : Buffer.concat([client.buffer, incoming]);
    for (;;) {
      const newline = buffer.indexOf(0x0a);
      if (newline < 0) break;
      if (newline > MAX_LINE_BYTES) {
        writeLine(client.socket, errorResponse(null, 'line-too-large', 'request line exceeds 4 MiB'));
        client.closed = true;
        client.socket.end();
        return;
      }
      const line = buffer.subarray(0, newline).toString('utf8');
      buffer = buffer.subarray(newline + 1);
      processLine(client, line);
      if (client.closed) return;
    }
    if (buffer.length > MAX_LINE_BYTES) {
      writeLine(client.socket, errorResponse(null, 'line-too-large', 'request line exceeds 4 MiB'));
      client.closed = true;
      client.socket.end();
      return;
    }
    client.buffer = buffer;
  };

  const server = net.createServer((socket: SocketLike) => {
    socket.setNoDelay?.(true);
    const client: ClientConnection = {
      socket,
      authenticated: false,
      subscribed: false,
      buffer: Buffer.alloc(0),
      closed: false,
    };
    clients.add(client);
    socket.on('data', (chunk: Uint8Array) => {
      acceptLineData(client, chunk);
    });
    socket.on('error', () => {
      socket.destroy();
    });
    socket.on('close', () => {
      client.closed = true;
      clients.delete(client);
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    try {
      server.listen(socketPath);
    } catch (error) {
      server.removeListener('error', onError);
      server.removeListener('listening', onListening);
      reject(toEnvError(error));
    }
  }).catch((error: unknown) => {
    throw new EnvError('io-error', `listen ${socketPath}: ${toEnvError(error).message}`);
  });

  try {
    fs.chmodSync(socketPath, 0o600);
  } catch (error) {
    server.close();
    try {
      fs.rmSync(socketPath, { force: true });
    } catch {
      // Best-effort cleanup.
    }
    throw new EnvError('io-error', `chmod socket ${socketPath}: ${toEnvError(error).message}`);
  }

  const unsubscribe = kernel.subscribe((event: EnvEvent) => {
    const line = `${JSON.stringify(event)}\n`;
    for (const client of clients) {
      if (client.authenticated && client.subscribed && !client.closed) {
        if (!client.socket.destroyed && client.socket.writable) {
          try {
            client.socket.write(line);
          } catch {
            // The close handler removes the client.
          }
        }
      }
    }
  });

  const cleanupSocket = (): void => {
    try {
      fs.rmSync(socketPath, { force: true });
    } catch {
      // Best-effort cleanup.
    }
  };
  const onExit = (): void => {
    cleanupSocket();
  };
  process.once('exit', onExit);

  let closed = false;
  return {
    socketPath,
    close() {
      if (closed) return Promise.resolve();
      closed = true;
      unsubscribe();
      process.removeListener('exit', onExit);
      for (const client of clients) {
        client.closed = true;
        client.socket.destroy();
      }
      clients.clear();
      return new Promise<void>((resolve) => {
        server.close(() => {
          cleanupSocket();
          resolve();
        });
      });
    },
  };
}
