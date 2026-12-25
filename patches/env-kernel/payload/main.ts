import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { flag } from '../../../src/payload-kit/flags.js';
import { envPaths } from '../lib/paths.js';
import {
  IPC_CHANNELS,
  KERNEL_SERVICE_NAME,
  UNIT_ID,
  type EnvKernelConnection,
  type EnvKernelGlobal,
  type EnvKernelStatus,
} from './protocol.js';
import {
  appendLog,
  buildChildEnv,
  computeSocketPath,
  contentHashPrefix,
  ensurePrivateDir,
  errorMessage,
  readOrCreateToken,
  readProcessEnv,
  readTokenValue,
  resolveRoot,
  writeIfChanged,
  type NodeCryptoLike,
  type NodeFsLike,
  type NodePathLike,
  type PayloadHost,
} from './util.js';

export interface MainPayloadData {
  kernelCode?: unknown;
  kernelVersion?: unknown;
  envRoot?: string;
  root?: string;
}

export interface MainController extends EnvKernelGlobal {
  ready: Promise<void>;
}

interface AppLike {
  whenReady(): Promise<unknown>;
  on(event: 'will-quit', listener: () => void): void;
}

interface SenderLike {
  getURL?: () => string;
  getType?: () => string;
  mainFrame?: unknown;
}

interface IpcEventLike {
  sender?: SenderLike;
  senderFrame?: unknown;
}

interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike) => unknown): void;
}

interface ChildLike {
  pid?: number;
  kill(): unknown;
  on(event: 'exit', listener: (code?: number) => void): void;
}

interface UtilityProcessLike {
  fork(
    modulePath: string,
    args: string[],
    options: { serviceName: string; env: Record<string, string>; stdio: 'pipe' },
  ): ChildLike;
}

interface ElectronLike {
  app?: AppLike;
  ipcMain?: IpcMainLike;
  utilityProcess?: UtilityProcessLike;
}

const CRASH_WINDOW_MS = 5 * 60 * 1000;
const MAX_CRASH_RESTARTS = 3;
const BACKOFF_MS: readonly number[] = [1000, 2000, 4000];

function readElectron(host: PayloadHost): ElectronLike | undefined {
  if (host.electron !== undefined) return host.electron as ElectronLike;
  try {
    return host.require('electron') as ElectronLike;
  } catch {
    return undefined;
  }
}

function rootOverride(data: MainPayloadData): string | undefined {
  if (typeof data.envRoot === 'string') return data.envRoot;
  if (typeof data.root === 'string') return data.root;
  return undefined;
}

/**
 * Main-process controller for the environment kernel. It waits for app
 * readiness, writes a content-hashed runtime script (0600) and a token (0600)
 * under `<envRoot>/kernel/`, forks the utility process with a minimal env and
 * respawns crashed children with 1s/2s/4s backoff (at most 3 times per 5 min).
 */
export default function mainPayload(host: PayloadHost, data: MainPayloadData = {}): MainController {
  const path = host.require('node:path') as NodePathLike;
  const join = (...parts: string[]): string => path.join(...parts);
  const fs = host.require('node:fs') as NodeFsLike;
  const crypto = host.require('node:crypto') as NodeCryptoLike;
  const root = resolveRoot(host, rootOverride(data));
  const paths = envPaths(root, join);
  const tokenPath = paths.tokenFile;
  const socketInfo = computeSocketPath(root, host);
  const socketPath = socketInfo.socketPath;
  const logPath = join(paths.kernelDir, 'kernel.log');
  const kernelCode = typeof data.kernelCode === 'string' ? data.kernelCode : '';
  const kernelVersion = typeof data.kernelVersion === 'string' ? data.kernelVersion : 'unknown';
  const electron = readElectron(host);
  const app = electron?.app;
  const ipcMain = electron?.ipcMain;
  const utilityProcess = electron?.utilityProcess;

  let switchedOn = flag(UNIT_ID, false);
  let ready = false;
  let quitting = false;
  let suspended = false;
  let child: ChildLike | null = null;
  let generation = 0;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let crashTimes: number[] = [];
  let spawns = 0;
  let restarts = 0;
  let lastError: string | null = null;

  const log = (message: string): void => {
    appendLog(fs, logPath, message);
  };

  const clearTimer = (): void => {
    if (restartTimer !== null) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
  };

  const killChild = (): void => {
    generation += 1;
    const current = child;
    child = null;
    if (!current) return;
    try {
      current.kill();
    } catch (error) {
      lastError = errorMessage(error);
    }
  };

  const ensureRuntimePrepared = (): string => {
    ensurePrivateDir(fs, paths.kernelDir);
    readOrCreateToken(fs, crypto, tokenPath);
    const kernelData = { socketPath, kernelVersion };
    const content = `'use strict';\n(${kernelCode})({require: require}, ${JSON.stringify(kernelData)});\n`;
    const hash = contentHashPrefix(crypto, content);
    const scriptPath = join(paths.kernelDir, `runtime-${hash}.cjs`);
    writeIfChanged(fs, scriptPath, content, 0o600);
    return scriptPath;
  };

  const scheduleRestart = (code?: number, spawnFailure = false): void => {
    const now = Date.now();
    crashTimes = crashTimes.filter((at) => now - at < CRASH_WINDOW_MS);
    crashTimes.push(now);
    const reason = spawnFailure
      ? `spawn failed: ${lastError ?? 'unknown'}`
      : `kernel exited${typeof code === 'number' ? ` with code ${code}` : ''}`;
    if (!spawnFailure) lastError = reason;
    log(reason);
    if (crashTimes.length > MAX_CRASH_RESTARTS) {
      lastError = `${reason}; restart limit reached`;
      log('restart limit reached');
      return;
    }
    const delay = BACKOFF_MS[crashTimes.length - 1] ?? 4000;
    clearTimer();
    const handle = setTimeout(() => {
      restartTimer = null;
      spawnChild();
    }, delay);
    const maybeUnref = (handle as { unref?: () => void }).unref;
    if (typeof maybeUnref === 'function') maybeUnref.call(handle);
    restartTimer = handle;
  };

  const spawnChild = (): void => {
    if (!switchedOn || quitting || suspended || !ready) return;
    if (!kernelCode) {
      lastError = 'missing kernel payload';
      return;
    }
    if (!utilityProcess || typeof utilityProcess.fork !== 'function') {
      lastError = 'utilityProcess is unavailable';
      return;
    }
    clearTimer();
    try {
      const scriptPath = ensureRuntimePrepared();
      const forked = utilityProcess.fork(scriptPath, [], {
        serviceName: KERNEL_SERVICE_NAME,
        env: buildChildEnv(readProcessEnv()),
        stdio: 'pipe',
      });
      const thisGeneration = ++generation;
      child = forked;
      spawns += 1;
      if (spawns > 1) restarts += 1;
      lastError = null;
      forked.on('exit', (code?: number) => {
        if (thisGeneration !== generation) return;
        child = null;
        if (quitting || !switchedOn || suspended) return;
        scheduleRestart(code);
      });
    } catch (error) {
      lastError = errorMessage(error);
      killChild();
      scheduleRestart(undefined, true);
    }
  };

  const startIfReady = (): void => {
    if (!switchedOn || quitting || suspended || !ready || child !== null) return;
    if (restartTimer !== null) return;
    spawnChild();
  };

  const setSwitchedOn = (next: boolean): void => {
    if (next === switchedOn) return;
    switchedOn = next;
    if (!next) {
      clearTimer();
      killChild();
      return;
    }
    suspended = false;
    crashTimes = [];
    startIfReady();
  };

  const requestRestart = (): boolean => {
    if (!switchedOn || quitting) return false;
    suspended = false;
    clearTimer();
    crashTimes = [];
    killChild();
    startIfReady();
    return true;
  };

  const stop = (): void => {
    suspended = true;
    clearTimer();
    killChild();
  };

  const connection = (): EnvKernelConnection | null => {
    if (!switchedOn || quitting || suspended || !child) return null;
    const token = readTokenValue(fs, tokenPath);
    if (!token) return null;
    return { socketPath, token };
  };

  const status = (): EnvKernelStatus => ({
    enabled: switchedOn,
    ready,
    running: child !== null,
    quitting,
    pid: child && typeof child.pid === 'number' ? child.pid : null,
    restarts,
    root,
    socketPath,
    tokenPath,
    socketFallback: socketInfo.fallback,
    lastError,
  });

  const assertTrustedSender = (event: IpcEventLike | undefined): void => {
    const sender = event?.sender;
    if (!sender || typeof sender.getURL !== 'function') {
      throw new Error('env-kernel: untrusted sender');
    }
    let url = '';
    try {
      url = sender.getURL();
    } catch {
      throw new Error('env-kernel: untrusted sender');
    }
    if (typeof url !== 'string' || !isAppWindow(url)) {
      throw new Error('env-kernel: untrusted sender');
    }
    if (typeof sender.getType === 'function' && sender.getType() !== 'window') {
      throw new Error('env-kernel: untrusted sender');
    }
    if (
      event?.senderFrame !== undefined &&
      sender.mainFrame !== undefined &&
      event.senderFrame !== sender.mainFrame
    ) {
      throw new Error('env-kernel: untrusted sender');
    }
  };

  let resolveReady: (() => void) | null = null;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const completeReady = (): void => {
    if (resolveReady) {
      resolveReady();
      resolveReady = null;
    }
  };
  const markReady = (): void => {
    if (ready) return;
    ready = true;
    completeReady();
    startIfReady();
  };
  const failReady = (error: unknown): void => {
    lastError = `app readiness failed: ${errorMessage(error)}`;
    log(lastError);
    ready = true;
    completeReady();
  };

  if (app && typeof app.whenReady === 'function') {
    Promise.resolve(app.whenReady()).then(markReady, failReady);
  } else {
    markReady();
  }

  if (app && typeof app.on === 'function') {
    app.on('will-quit', () => {
      quitting = true;
      clearTimer();
      killChild();
    });
  }

  if (ipcMain && typeof ipcMain.handle === 'function') {
    ipcMain.handle(IPC_CHANNELS.status, (event: IpcEventLike) => {
      assertTrustedSender(event);
      return JSON.stringify(status());
    });
    ipcMain.handle(IPC_CHANNELS.restart, (event: IpcEventLike) => {
      assertTrustedSender(event);
      return requestRestart();
    });
  }

  const runtimeApi = globalThis.__zcodePatches;
  if (runtimeApi && typeof runtimeApi.subscribe === 'function') {
    runtimeApi.subscribe((state) => {
      setSwitchedOn(state?.flags?.[UNIT_ID] === true);
    });
  }

  const api: EnvKernelGlobal = {
    root,
    socketPath,
    tokenPath,
    connection,
    status,
    restart: () => {
      requestRestart();
    },
    stop,
  };
  (globalThis as { __zcodeEnvKernel?: EnvKernelGlobal }).__zcodeEnvKernel = api;
  return { ...api, ready: readyPromise };
}
