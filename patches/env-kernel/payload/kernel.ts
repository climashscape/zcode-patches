import { createEnvKernel, type EnvKernel } from '../lib/kernel.js';
import { envPaths, isSafeAbsolutePath } from '../lib/paths.js';
import type { EnvFs } from '../lib/store.js';
import {
  startSocketServer,
  type NetModuleLike,
  type SocketCryptoLike,
  type SocketFsLike,
} from './socket-server.js';
import {
  appendLog,
  computeSocketPath,
  ensurePrivateDir,
  errorMessage,
  readOrCreateToken,
  resolveRoot,
  type NodeCryptoLike,
  type NodeFsLike,
  type NodePathLike,
  type PayloadHost,
} from './util.js';

export interface KernelPayloadData {
  envRoot?: string;
  root?: string;
  socketPath?: string;
  kernelVersion?: unknown;
}

export interface KernelController {
  ok: boolean;
  root: string;
  socketPath: string;
  tokenPath: string;
  kernel?: EnvKernel;
  error?: string;
  close(): Promise<void>;
}

function rootOverride(data: KernelPayloadData): string | undefined {
  if (typeof data.envRoot === 'string') return data.envRoot;
  if (typeof data.root === 'string') return data.root;
  return undefined;
}

/**
 * Kernel process entry point. Runs inside the Electron utility process (CJS),
 * receives Node built-ins through `host.require`, owns the token and starts the
 * Unix socket server on `<envRoot>/kernel/env.sock` (or a short fallback).
 */
export default function kernelPayload(
  host: PayloadHost,
  data: KernelPayloadData = {},
): Promise<KernelController> {
  return bootKernel(host, data).catch((error: unknown) => {
    const message = errorMessage(error);
    try {
      if (host && typeof host.require === 'function') {
        const fs = host.require('node:fs') as NodeFsLike;
        const path = host.require('node:path') as NodePathLike;
        const root = resolveRoot(host, rootOverride(data));
        const paths = envPaths(root, (...parts: string[]) => path.join(...parts));
        appendLog(fs, path.join(paths.kernelDir, 'kernel.log'), `startup failed: ${message}`);
      }
    } catch {
      // Best-effort logging only.
    }
    return {
      ok: false,
      error: message,
      root: '',
      socketPath: '',
      tokenPath: '',
      close: () => Promise.resolve(),
    };
  });
}

async function bootKernel(host: PayloadHost, data: KernelPayloadData): Promise<KernelController> {
  if (!host || typeof host.require !== 'function') {
    throw new Error('env-kernel: host.require is missing');
  }
  const fs = host.require('node:fs') as NodeFsLike & SocketFsLike;
  const path = host.require('node:path') as NodePathLike;
  const join = (...parts: string[]): string => path.join(...parts);
  const root = resolveRoot(host, rootOverride(data));
  const paths = envPaths(root, join);
  const logPath = join(paths.kernelDir, 'kernel.log');
  const log = (message: string): void => {
    appendLog(fs, logPath, message);
  };

  ensurePrivateDir(fs, paths.kernelDir);
  const net = host.require('node:net') as NetModuleLike;
  const crypto = host.require('node:crypto') as NodeCryptoLike & SocketCryptoLike;
  const token = readOrCreateToken(fs, crypto, paths.tokenFile);
  const socketOverride =
    typeof data.socketPath === 'string' && isSafeAbsolutePath(data.socketPath) ? data.socketPath : null;
  const socketPath = socketOverride ?? computeSocketPath(root, host).socketPath;

  const kernel = createEnvKernel({
    root,
    fs: fs as unknown as EnvFs,
    pathJoin: join,
  });
  kernel.ensureInstance('browser', 'personal', 'Browser');
  const server = await startSocketServer({
    socketPath,
    token,
    kernel,
    net,
    fs,
    crypto,
  });

  const onUnhandled = (error: unknown): void => {
    log(`unhandled: ${errorMessage(error)}`);
  };
  process.on('uncaughtException', onUnhandled);
  process.on('unhandledRejection', onUnhandled);

  let closing: Promise<void> | null = null;
  let onSignal: (() => void) | null = null;
  const close = (): Promise<void> => {
    if (closing) return closing;
    closing = (async () => {
      try {
        await server.close();
      } catch (error) {
        log(`close: ${errorMessage(error)}`);
      }
      process.removeListener('uncaughtException', onUnhandled);
      process.removeListener('unhandledRejection', onUnhandled);
      if (onSignal) {
        process.removeListener('SIGTERM', onSignal);
        process.removeListener('SIGINT', onSignal);
      }
    })();
    return closing;
  };
  onSignal = (): void => {
    void close().then(() => {
      try {
        process.exit(0);
      } catch (error) {
        log(`exit: ${errorMessage(error)}`);
      }
    });
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);

  return {
    ok: true,
    root,
    socketPath: server.socketPath,
    tokenPath: paths.tokenFile,
    kernel,
    close,
  };
}
