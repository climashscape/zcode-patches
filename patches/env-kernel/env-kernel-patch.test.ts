import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { installRuntime } from '../../src/payload-kit/flags.js';
import { computeState, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { buildFixture, clientFixture, MAIN, PRELOAD, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { createEnvClient, readToken } from './lib/server.js';
import { envKernel } from './patch.js';
import kernelPayload, { type KernelController } from './payload/kernel.js';
import mainPayload, { type MainController } from './payload/main.js';
import preloadPayload from './payload/preload.js';
import { BRIDGE_KEY, IPC_CHANNELS, type EnvKernelGlobal, type EnvKernelStatus } from './payload/protocol.js';
import { computeSocketPath } from './payload/util.js';

const UNIT = 'env-kernel';
const MARKER = `zcode-patches:${UNIT}`;
const CLIENT_VERSION = '4.2.1';
const FIXTURE_MAIN =
  'import{createRequire as gB}from"node:module";import{dirname as hB,join as wB}from"node:path";const keep=1;\n';
const FIXTURE_PRELOAD = '"use strict";const r=require("electron");\n';
const TRUSTED_URL = 'file:///app/out/renderer/index.html';
const TRUSTED_EVENT = {
  sender: { getURL: () => TRUSTED_URL, getType: () => 'window' },
};

const originalEnv = { ...process.env };
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zp-env-kernel-'));
  tempDirs.push(dir);
  return dir;
}

function fixture(main = FIXTURE_MAIN, preload = FIXTURE_PRELOAD) {
  return withFile(
    withFile(
      withFile(clientFixture(), '/package.json', `{"name":"client","version":"${CLIENT_VERSION}"}`),
      MAIN,
      main,
    ),
    PRELOAD,
    preload,
  );
}

const CATALOG: UnitCatalogEntry[] = [runtime, envKernel].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function runtimeWith(enabled: boolean) {
  return installRuntime('test', CATALOG, computeState({ [UNIT]: enabled }, {}, CATALOG));
}

interface FakeChild {
  pid: number;
  killCalls: number;
  kill(): void;
  on(event: string, listener: (code?: number) => void): void;
  emitExit(code?: number): void;
}

interface ForkRecord {
  modulePath: string;
  args: string[];
  options: { serviceName: string; env: Record<string, string>; stdio: string };
  child: FakeChild;
}

interface FakeElectronHarness {
  electron: {
    app: { whenReady(): Promise<unknown>; on(event: string, listener: () => void): void };
    ipcMain: { handle(channel: string, listener: (event: unknown) => unknown): void };
    utilityProcess: {
      fork(
        modulePath: string,
        args: string[],
        options: { serviceName: string; env: Record<string, string>; stdio: string },
      ): FakeChild;
    };
  };
  handlers: Map<string, (event: unknown) => unknown>;
  forks: ForkRecord[];
  quit(): void;
}

function createFakeElectron(): FakeElectronHarness {
  const quitListeners: Array<() => void> = [];
  const handlers = new Map<string, (event: unknown) => unknown>();
  const forks: ForkRecord[] = [];
  let nextPid = 7000;
  const app = {
    whenReady: () => Promise.resolve(),
    on(event: string, listener: () => void) {
      if (event === 'will-quit') quitListeners.push(listener);
    },
  };
  const ipcMain = {
    handle(channel: string, listener: (event: unknown) => unknown) {
      handlers.set(channel, listener);
    },
  };
  const utilityProcess = {
    fork(
      modulePath: string,
      args: string[],
      options: { serviceName: string; env: Record<string, string>; stdio: string },
    ): FakeChild {
      const callbacks: Array<(code?: number) => void> = [];
      const child: FakeChild = {
        pid: nextPid,
        killCalls: 0,
        kill() {
          child.killCalls += 1;
        },
        on(event: string, listener: (code?: number) => void) {
          if (event === 'exit') callbacks.push(listener);
        },
        emitExit(code?: number) {
          for (const callback of [...callbacks]) callback(code);
        },
      };
      nextPid += 1;
      forks.push({ modulePath, args, options, child });
      return child;
    },
  };
  return {
    electron: { app, ipcMain, utilityProcess },
    handlers,
    forks,
    quit() {
      for (const listener of quitListeners) listener();
    },
  };
}

function currentEnvKernel(): EnvKernelGlobal {
  const api = (globalThis as { __zcodeEnvKernel?: EnvKernelGlobal }).__zcodeEnvKernel;
  if (!api) throw new Error('globalThis.__zcodeEnvKernel is not set');
  return api;
}

afterEach(() => {
  vi.useRealTimers();
  process.env = { ...originalEnv };
  delete (globalThis as { __zcodeEnvKernel?: unknown }).__zcodeEnvKernel;
  delete (globalThis as { __zcodePatches?: unknown }).__zcodePatches;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('env-kernel build wiring', () => {
  it('appends main and preload payloads with paired markers and the kernel bundle', async () => {
    const build = await buildFixture([runtime, envKernel], { only: [UNIT] }, fixture());
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    const record = build.manifest.units.find((unit) => unit.id === UNIT)!;
    expect(record.markers).toEqual({ [MAIN]: 2, [PRELOAD]: 2 });

    const own = build.result.entries.filter((entry) => entry.units.includes(UNIT));
    expect(own.map((entry) => entry.entry).sort()).toEqual([MAIN, PRELOAD].sort());

    const main = build.files.get(MAIN)!;
    expect(main).toContain(`/*${MARKER}:begin*/`);
    expect(main).toContain(`/*${MARKER}:end*/}catch(error){}`);
    expect(main).toContain('gB(import.meta.url)');
    expect(main).toContain('zcode-env-kernel');
    expect(main).toContain(IPC_CHANNELS.status);
    expect(main).toContain('runtime-');
    expect(main).toContain('kernelCode');

    const preload = build.files.get(PRELOAD)!;
    expect(preload).toContain(`/*${MARKER}:begin*/`);
    expect(preload).toContain(`/*${MARKER}:end*/}catch(error){}`);
    expect(preload).toContain(BRIDGE_KEY);
    expect(preload).toContain(IPC_CHANNELS.status);
  }, 60_000);

  it('stops on missing or duplicate createRequire anchors and a shadowed preload require', async () => {
    const noPathImport = 'import{createRequire as gB}from"node:module";const keep=1;\n';
    await expect(
      buildFixture([runtime, envKernel], { only: [UNIT] }, fixture(noPathImport)),
    ).rejects.toMatchObject({ code: 'anchor-missing' });

    const doubled = `${FIXTURE_MAIN}import{createRequire as Z1}from"node:module";import{dirname as X1,join as Y1}from"node:path";\n`;
    await expect(
      buildFixture([runtime, envKernel], { only: [UNIT] }, fixture(doubled)),
    ).rejects.toMatchObject({ code: 'anchor-count' });

    const shadowed = fixture(FIXTURE_MAIN, '"use strict";const require=1;\n');
    await expect(buildFixture([runtime, envKernel], { only: [UNIT] }, shadowed)).rejects.toMatchObject({
      code: 'symbol-ambiguous',
    });

    const withoutPreload = fixture().filter((file) => file.path !== PRELOAD);
    await expect(buildFixture([runtime, envKernel], { only: [UNIT] }, withoutPreload)).rejects.toMatchObject({
      code: 'target-missing',
    });
  }, 60_000);
});

describe('env-kernel payload', () => {
  it('starts the Unix socket server, writes a 0600 token and serves the default instance', async () => {
    const temp = tempDir();
    const dataDir = join(temp, 'data');
    process.env.ZCODE_DATA_DIR = dataDir;
    const host = { require: createRequire(import.meta.url) };
    let controller: KernelController | null = null;
    try {
      controller = await kernelPayload(host, {});
      expect(controller.ok).toBe(true);
      const kernelDir = join(dataDir, 'env', 'kernel');
      expect(controller.root).toBe(join(dataDir, 'env'));
      expect(controller.socketPath).toBe(join(kernelDir, 'env.sock'));
      expect(controller.tokenPath).toBe(join(kernelDir, 'token'));
      expect(statSync(kernelDir).mode & 0o777).toBe(0o700);
      expect(statSync(controller.tokenPath).mode & 0o777).toBe(0o600);
      expect(statSync(controller.socketPath).mode & 0o777).toBe(0o600);
      const token = readFileSync(controller.tokenPath, 'utf8').trim();
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(readToken(controller.tokenPath)).toBe(token);

      const client = createEnvClient({ socketPath: controller.socketPath, token });
      try {
        const pong = await client.request<{ pong: boolean; ts: string }>('ping');
        expect(pong.pong).toBe(true);
        const apps = await client.request<{
          apps: Array<{ id: string; appId: string; instanceId: string; name?: string }>;
        }>('app.list', {});
        expect(apps.apps.map((instance) => instance.id)).toContain('browser:personal');
        const described = await client.request<{ instance: { id: string } | null }>('app.describe', {
          appId: 'browser',
        });
        expect(described.instance?.id).toBe('browser:personal');

        const badClient = createEnvClient({ socketPath: controller.socketPath, token: 'wrong' });
        await expect(badClient.request('ping')).rejects.toMatchObject({ code: 'unauthorized' });
        badClient.close();
      } finally {
        client.close();
      }
      await controller.close();
      controller = null;
      expect(existsSync(join(kernelDir, 'env.sock'))).toBe(false);
    } finally {
      if (controller) await controller.close();
    }
  }, 60_000);

  it('falls back to a short socket path when env.sock would exceed the limit', () => {
    const host = { require: createRequire(import.meta.url) };
    const temp = tempDir();
    const short = computeSocketPath(join(temp, 'env'), host);
    expect(short).toEqual({
      socketPath: join(temp, 'env', 'kernel', 'env.sock'),
      fallback: false,
    });

    const longRoot = join(temp, 'a'.repeat(120), 'env');
    const long = computeSocketPath(longRoot, host);
    const processLike = process as { getuid?: () => number };
    const uid = typeof processLike.getuid === 'function' ? processLike.getuid() : 0;
    expect(long.fallback).toBe(true);
    expect(long.socketPath).toBe(join(tmpdir(), `zcode-env-${uid}.sock`));
    expect(Buffer.byteLength(long.socketPath, 'utf8')).toBeLessThanOrEqual(100);
  });
});

describe('env-kernel main payload', () => {
  it('stays off until enabled, writes the runtime script and exposes a trusted bridge', async () => {
    const temp = tempDir();
    const dataDir = join(temp, 'data');
    process.env.ZCODE_DATA_DIR = dataDir;
    process.env.ZP_UNWHITELISTED_SECRET = 'do-not-leak';
    const harness = createFakeElectron();
    const runtimeApi = runtimeWith(false);
    const host = { electron: harness.electron, require: createRequire(import.meta.url) };
    const controller: MainController = mainPayload(host, {
      kernelCode: '((value)=>value.default??value)(()=>({}))',
      kernelVersion: CLIENT_VERSION,
    });
    await controller.ready;
    expect(harness.forks).toHaveLength(0);
    expect(existsSync(join(dataDir, 'env'))).toBe(false);

    const api = currentEnvKernel();
    expect(api.root).toBe(join(dataDir, 'env'));
    expect(api.socketPath).toBe(join(dataDir, 'env', 'kernel', 'env.sock'));
    expect(api.tokenPath).toBe(join(dataDir, 'env', 'kernel', 'token'));
    expect(api.connection()).toBeNull();

    const statusHandler = harness.handlers.get(IPC_CHANNELS.status)!;
    expect(statusHandler).toBeDefined();
    const restartHandler = harness.handlers.get(IPC_CHANNELS.restart)!;
    expect(restartHandler).toBeDefined();
    expect(() => statusHandler({ sender: { getURL: () => 'https://example.com/' } })).toThrow();
    expect(() =>
      statusHandler({
        sender: { getURL: () => TRUSTED_URL, getType: () => 'webview' },
      }),
    ).toThrow();
    expect(() => restartHandler({})).toThrow();
    const idleStatus = JSON.parse(String(statusHandler(TRUSTED_EVENT))) as EnvKernelStatus;
    expect(idleStatus).toMatchObject({ enabled: false, running: false, pid: null });

    runtimeApi.apply(computeState({ [UNIT]: true }, {}, CATALOG));
    expect(harness.forks).toHaveLength(1);
    const fork = harness.forks[0]!;
    expect(fork.args).toEqual([]);
    expect(fork.options.serviceName).toBe('zcode-env-kernel');
    expect(fork.options.stdio).toBe('pipe');
    expect(fork.options.env.ZCODE_DATA_DIR).toBe(dataDir);
    expect(fork.options.env.ZP_UNWHITELISTED_SECRET).toBeUndefined();
    const allowedEnv = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'ZCODE_DATA_DIR', 'ZCODE_ENV_ROOT'];
    for (const key of Object.keys(fork.options.env)) expect(allowedEnv).toContain(key);

    expect(fork.modulePath).toMatch(/runtime-[0-9a-f]{12}\.cjs$/);
    const kernelDir = dirname(fork.modulePath);
    expect(statSync(kernelDir).mode & 0o777).toBe(0o700);
    expect(statSync(fork.modulePath).mode & 0o777).toBe(0o600);
    const script = readFileSync(fork.modulePath, 'utf8');
    expect(script.startsWith("'use strict';\n(")).toBe(true);
    expect(script).toContain('({require: require}, ');
    expect(script).toContain('"kernelVersion":"4.2.1"');

    const tokenPath = join(kernelDir, 'token');
    expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
    const token = readToken(tokenPath);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(api.connection()).toEqual({ socketPath: join(kernelDir, 'env.sock'), token });
    expect(api.status()).toMatchObject({
      enabled: true,
      ready: true,
      running: true,
      pid: fork.child.pid,
    });
    expect(String(statusHandler(TRUSTED_EVENT))).not.toContain(token);

    expect(restartHandler(TRUSTED_EVENT)).toBe(true);
    expect(fork.child.killCalls).toBe(1);
    expect(harness.forks).toHaveLength(2);
    expect(harness.forks[1]!.modulePath).toBe(fork.modulePath);
    expect(api.status().pid).toBe(harness.forks[1]!.child.pid);

    harness.quit();
    expect(harness.forks[1]!.child.killCalls).toBe(1);
    harness.forks[1]!.child.emitExit(0);
    await Promise.resolve();
    expect(harness.forks).toHaveLength(2);
    controller.stop();
    delete process.env.ZP_UNWHITELISTED_SECRET;
  }, 60_000);

  it('restarts crashed children with 1s/2s/4s backoff and stops after three restarts', async () => {
    vi.useFakeTimers();
    const temp = tempDir();
    process.env.ZCODE_DATA_DIR = join(temp, 'data');
    const harness = createFakeElectron();
    runtimeWith(true);
    const controller = mainPayload(
      { electron: harness.electron, require: createRequire(import.meta.url) },
      {
        kernelCode: '((value)=>value.default??value)(()=>({}))',
        kernelVersion: CLIENT_VERSION,
      },
    );
    await controller.ready;
    expect(harness.forks).toHaveLength(1);

    harness.forks[0]!.child.emitExit(1);
    expect(controller.status().running).toBe(false);
    await vi.advanceTimersByTimeAsync(999);
    expect(harness.forks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.forks).toHaveLength(2);

    harness.forks[1]!.child.emitExit(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(harness.forks).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.forks).toHaveLength(3);

    harness.forks[2]!.child.emitExit(1);
    await vi.advanceTimersByTimeAsync(3999);
    expect(harness.forks).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.forks).toHaveLength(4);

    harness.forks[3]!.child.emitExit(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(harness.forks).toHaveLength(4);
    expect(controller.status()).toMatchObject({ enabled: true, running: false });
    controller.stop();
  }, 60_000);

  it('stops with the runtime switch and honors stop()/restart()', async () => {
    const temp = tempDir();
    process.env.ZCODE_DATA_DIR = join(temp, 'data');
    const harness = createFakeElectron();
    const runtimeApi = runtimeWith(true);
    const controller = mainPayload(
      { electron: harness.electron, require: createRequire(import.meta.url) },
      {
        kernelCode: '((value)=>value.default??value)(()=>({}))',
        kernelVersion: CLIENT_VERSION,
      },
    );
    await controller.ready;
    expect(harness.forks).toHaveLength(1);
    const api = currentEnvKernel();

    runtimeApi.apply(computeState({ [UNIT]: false }, {}, CATALOG));
    expect(harness.forks[0]!.child.killCalls).toBe(1);
    expect(api.status().running).toBe(false);
    expect(api.connection()).toBeNull();
    harness.forks[0]!.child.emitExit(1);
    expect(harness.forks).toHaveLength(1);

    runtimeApi.apply(computeState({ [UNIT]: true }, {}, CATALOG));
    expect(harness.forks).toHaveLength(2);
    expect(api.connection()).not.toBeNull();

    api.stop();
    expect(harness.forks[1]!.child.killCalls).toBe(1);
    expect(api.connection()).toBeNull();
    harness.forks[1]!.child.emitExit(0);
    expect(harness.forks).toHaveLength(2);

    api.restart();
    expect(harness.forks).toHaveLength(3);
    expect(api.connection()).not.toBeNull();
    controller.stop();
  }, 60_000);
});

describe('env-kernel preload payload', () => {
  it('exposes the minimal window bridge over zp: channels', async () => {
    let exposedKey = '';
    let exposedApi: unknown;
    const calls: string[] = [];
    const host = {
      electron: {
        contextBridge: {
          exposeInMainWorld(key: string, api: unknown) {
            exposedKey = key;
            exposedApi = api;
          },
        },
        ipcRenderer: {
          invoke(channel: string): Promise<unknown> {
            calls.push(channel);
            return Promise.resolve(channel === IPC_CHANNELS.status ? '{"enabled":true}' : true);
          },
        },
      },
    };
    preloadPayload(host);
    expect(exposedKey).toBe(BRIDGE_KEY);
    const api = exposedApi as { status(): Promise<string>; restart(): Promise<boolean> };
    await expect(api.status()).resolves.toBe('{"enabled":true}');
    await expect(api.restart()).resolves.toBe(true);
    expect(calls).toEqual([IPC_CHANNELS.status, IPC_CHANNELS.restart]);
  });
});
