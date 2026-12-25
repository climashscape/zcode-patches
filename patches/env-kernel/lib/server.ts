import { timingSafeEqual } from 'node:crypto';
import * as nodeFs from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';

import type { EnvKernel } from './kernel.js';
import { assertSafeAbsolutePath, parentDir } from './paths.js';
import {
  ENV_METHODS,
  MAX_LINE_BYTES,
  parseEvent,
  parseRequest,
  parseResponse,
  type EnvId,
  type EnvRequest,
  type EnvResponse,
} from './protocol.js';
import type { EnvFs } from './store.js';
import { EnvError, isPlainObject, toEnvError, type EnvErrorPayload, type EnvEvent } from './types.js';

export function createNodeEnvFs(): EnvFs {
  return nodeFs as unknown as EnvFs;
}

export function writeToken(tokenPath: string, token: string): void {
  assertSafeAbsolutePath(tokenPath, 'tokenPath');
  if (typeof token !== 'string' || token.length === 0 || /[\r\n\0]/.test(token)) {
    throw new EnvError('invalid-params', 'token must be a non-empty single-line string');
  }
  const directory = parentDir(tokenPath);
  try {
    nodeFs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new EnvError('io-error', `mkdir ${directory}: ${(error as Error).message}`);
  }
  const temp = `${tokenPath}.${process.pid}.${Date.now().toString(36)}.tmp`;
  try {
    nodeFs.writeFileSync(temp, `${token}\n`, { mode: 0o600 });
    nodeFs.renameSync(temp, tokenPath);
    nodeFs.chmodSync(tokenPath, 0o600);
  } catch (error) {
    try {
      nodeFs.rmSync(temp, { force: true });
    } catch {
      // Best-effort temp cleanup.
    }
    throw new EnvError('io-error', `write token ${tokenPath}: ${(error as Error).message}`);
  }
}

export function readToken(tokenPath: string): string {
  assertSafeAbsolutePath(tokenPath, 'tokenPath');
  let text: string;
  try {
    text = nodeFs.readFileSync(tokenPath, 'utf8');
  } catch (error) {
    throw new EnvError('not-found', `read token ${tokenPath}: ${(error as Error).message}`);
  }
  const token = text.trim();
  if (token.length === 0) throw new EnvError('corrupt', `token file is empty: ${tokenPath}`);
  return token;
}

function tokensEqual(given: string, expected: string): boolean {
  const left = Buffer.from(given, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function writeLine(socket: Socket, value: unknown): void {
  if (socket.destroyed || !socket.writable) return;
  try {
    socket.write(`${JSON.stringify(value)}\n`);
  } catch {
    // The socket close handler cleans up the client.
  }
}

function errorResponse(id: EnvId | null, code: EnvErrorPayload['code'], message: string): EnvResponse {
  return { id, ok: false, error: { code, message } };
}

export interface StartEnvServerOptions {
  socketPath: string;
  token: string;
  kernel: EnvKernel;
}

export interface EnvServerHandle {
  readonly socketPath: string;
  close(): Promise<void>;
}

interface ClientConnection {
  socket: Socket;
  authenticated: boolean;
  subscribed: boolean;
  buffer: Buffer;
  closed: boolean;
}

export async function startEnvServer(options: StartEnvServerOptions): Promise<EnvServerHandle> {
  const { socketPath, token, kernel } = options;
  assertSafeAbsolutePath(socketPath, 'socketPath');
  if (typeof token !== 'string' || token.length === 0 || /[\r\n\0]/.test(token)) {
    throw new EnvError('invalid-params', 'token must be a non-empty single-line string');
  }
  const directory = parentDir(socketPath);
  try {
    nodeFs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new EnvError('io-error', `mkdir ${directory}: ${(error as Error).message}`);
  }
  if (nodeFs.existsSync(socketPath)) {
    let stat: nodeFs.Stats;
    try {
      stat = nodeFs.statSync(socketPath);
    } catch (error) {
      throw new EnvError('io-error', `stat ${socketPath}: ${(error as Error).message}`);
    }
    if (!stat.isSocket()) {
      throw new EnvError('invalid-path', `${socketPath} exists and is not a socket`);
    }
    try {
      nodeFs.rmSync(socketPath, { force: true });
    } catch (error) {
      throw new EnvError('io-error', `remove stale socket: ${(error as Error).message}`);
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
      if (!tokensEqual(parsed.token, token)) {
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

  const acceptLineData = (client: ClientConnection, chunk: Buffer): void => {
    if (client.closed) return;
    let buffer = client.buffer.length === 0 ? chunk : Buffer.concat([client.buffer, chunk]);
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

  const server: Server = createServer((socket: Socket) => {
    socket.setNoDelay(true);
    const client: ClientConnection = {
      socket,
      authenticated: false,
      subscribed: false,
      buffer: Buffer.alloc(0),
      closed: false,
    };
    clients.add(client);
    socket.on('data', (chunk: Buffer) => {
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
    nodeFs.chmodSync(socketPath, 0o600);
  } catch (error) {
    server.close();
    try {
      nodeFs.rmSync(socketPath, { force: true });
    } catch {
      // Best-effort cleanup.
    }
    throw new EnvError('io-error', `chmod socket ${socketPath}: ${(error as Error).message}`);
  }

  const unsubscribeKernel = kernel.subscribe((event: EnvEvent) => {
    const line = `${JSON.stringify(event)}\n`;
    for (const client of clients) {
      if (client.authenticated && client.subscribed && !client.closed) {
        if (!client.socket.destroyed && client.socket.writable) {
          try {
            client.socket.write(line);
          } catch {
            // The socket close handler removes the client.
          }
        }
      }
    }
  });

  const cleanupSocket = (): void => {
    try {
      nodeFs.rmSync(socketPath, { force: true });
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
      unsubscribeKernel();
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

export interface CreateEnvClientOptions {
  socketPath: string;
  token: string;
}

export interface EnvClient {
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
  subscribe(listener: (event: EnvEvent) => void): () => void;
  close(): void;
}

interface PendingCall {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

class EnvClientConnection implements EnvClient {
  private readonly socketPath: string;
  private readonly token: string;
  private socket: Socket | null = null;
  private ready: Promise<void> | null = null;
  private readonly pending = new Map<EnvId, PendingCall>();
  private readonly listeners = new Set<(event: EnvEvent) => void>();
  private nextId = 1;
  private buffer: Buffer = Buffer.alloc(0);
  private disposed = false;

  constructor(options: CreateEnvClientOptions) {
    this.socketPath = options.socketPath;
    this.token = options.token;
  }

  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    await this.connect();
    const result = await this.sendRaw(method, params);
    return result as T;
  }

  subscribe(listener: (event: EnvEvent) => void): () => void {
    this.listeners.add(listener);
    if (!this.disposed) {
      void this.connect().catch(() => undefined);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  close(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    const socket = this.socket;
    this.socket = null;
    this.ready = null;
    this.buffer = Buffer.alloc(0);
    const error = new EnvError('client-closed', 'environment client is closed');
    this.rejectAllPending(error);
    if (socket) socket.destroy();
  }

  private connect(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new EnvError('client-closed', 'environment client is closed'));
    }
    if (this.ready) return this.ready;
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
      this.socket = null;
    }
    const socket = createConnection(this.socketPath);
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      if (this.socket === socket) this.onData(chunk);
    });
    socket.on('error', (error: Error) => {
      this.failConnection(socket, new EnvError('connection-closed', error.message));
    });
    socket.on('close', () => {
      this.failConnection(socket, new EnvError('connection-closed', 'server closed connection'));
    });
    let ready: Promise<void>;
    try {
      // Both writes queue before connect, so the handshake always precedes the subscribe request.
      socket.write(`${JSON.stringify({ token: this.token })}\n`, (error?: Error | null) => {
        if (error) this.failConnection(socket, new EnvError('connection-closed', error.message));
      });
      ready = this.sendRaw(ENV_METHODS.EVENT_SUBSCRIBE, {}).then(() => undefined);
    } catch (error) {
      const failure = new EnvError('connection-closed', (error as Error).message);
      this.failConnection(socket, failure);
      return Promise.reject(failure);
    }
    this.ready = ready;
    void ready.catch(() => {
      if (this.ready === ready) this.ready = null;
    });
    return ready;
  }

  private sendRaw(method: string, params?: unknown): Promise<unknown> {
    if (this.disposed) {
      return Promise.reject(new EnvError('client-closed', 'environment client is closed'));
    }
    const socket = this.socket;
    if (!socket || socket.destroyed) {
      return Promise.reject(new EnvError('connection-closed', 'client is not connected'));
    }
    const id = this.nextId;
    this.nextId += 1;
    const request: EnvRequest = { id, method };
    if (params !== undefined) request.params = params;
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      let line: string;
      try {
        line = `${JSON.stringify(request)}\n`;
      } catch (error) {
        this.pending.delete(id);
        reject(new EnvError('invalid-request', `cannot serialize request: ${(error as Error).message}`));
        return;
      }
      try {
        socket.write(line, (error?: Error | null) => {
          if (error) this.failConnection(socket, new EnvError('connection-closed', error.message));
        });
      } catch (error) {
        this.pending.delete(id);
        reject(new EnvError('connection-closed', (error as Error).message));
      }
    });
  }

  private dispatchEvent(event: EnvEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // One listener must not break the rest of the dispatch.
      }
    }
  }

  private onData(chunk: Buffer): void {
    let buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const newline = buffer.indexOf(0x0a);
      if (newline < 0) break;
      if (newline > MAX_LINE_BYTES) {
        const socket = this.socket;
        if (socket) {
          this.failConnection(socket, new EnvError('line-too-large', 'server line exceeds 4 MiB'));
        }
        return;
      }
      const line = buffer.subarray(0, newline).toString('utf8');
      buffer = buffer.subarray(newline + 1);
      this.processLine(line);
    }
    if (buffer.length > MAX_LINE_BYTES) {
      const socket = this.socket;
      if (socket) {
        this.failConnection(socket, new EnvError('line-too-large', 'server line exceeds 4 MiB'));
      }
      return;
    }
    this.buffer = buffer;
  }

  private processLine(rawLine: string): void {
    const line = rawLine.trim();
    if (line.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      return;
    }
    if (isPlainObject(parsed) && 'event' in parsed) {
      const event = parseEvent(parsed);
      if (event.ok) this.dispatchEvent(event.value);
      return;
    }
    const response = parseResponse(parsed);
    if (!response.ok) return;
    this.handleResponse(response.value);
  }

  private handleResponse(response: EnvResponse): void {
    if (response.id === null) {
      if (response.ok) return;
      const error = new EnvError(
        response.error?.code ?? 'unauthorized',
        response.error?.message ?? 'authentication failed',
        response.error?.details,
      );
      const socket = this.socket;
      if (socket) this.failConnection(socket, error);
      else this.rejectAllPending(error);
      return;
    }
    const call = this.pending.get(response.id);
    if (!call) return;
    this.pending.delete(response.id);
    if (response.ok) call.resolve(response.result);
    else {
      call.reject(
        new EnvError(
          response.error?.code ?? 'internal-error',
          response.error?.message ?? 'request failed',
          response.error?.details,
        ),
      );
    }
  }

  private failConnection(socket: Socket, error: Error): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.ready = null;
    this.buffer = Buffer.alloc(0);
    this.rejectAllPending(error);
    if (!socket.destroyed) socket.destroy();
  }

  private rejectAllPending(error: Error): void {
    const calls = [...this.pending.values()];
    this.pending.clear();
    for (const call of calls) call.reject(error);
  }
}

export function createEnvClient(options: CreateEnvClientOptions): EnvClient {
  assertSafeAbsolutePath(options.socketPath, 'socketPath');
  return new EnvClientConnection(options);
}
