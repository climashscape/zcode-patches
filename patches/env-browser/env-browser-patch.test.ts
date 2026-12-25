import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Script } from 'node:vm';

import { afterEach, describe, expect, it } from 'vitest';

import { AsarReader } from '../../src/engine/asar/archive.js';
import { verifyArchive } from '../../src/engine/verify.js';
import { installRuntime, type RuntimeApi } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import {
  buildFixture,
  clientFixture,
  MAIN,
  PRELOAD,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import type { NodeFsLike } from '../env-kernel/payload/util.js';
import { envKernel } from '../env-kernel/patch.js';
import { runtime } from '../runtime/patch.js';
import { envBrowser } from './patch.js';
import { ENV_BROWSER_BOOTSTRAP_CHANNEL } from './lib/bootstrap.js';
import type { FirefoxRunner } from './lib/firefox-profile.js';
import guestPreloadPayload from './payload/guestPreload.js';
import {
  buildDesktopEntryContent,
  escapeDesktopExecArg,
  parseBrowserLaunchArgv,
  registerDefaultBrowser,
  resolveApplicationsDir,
  type ExecFileLike,
} from './payload/defaultBrowser.js';
import mainPayload, { type BrowserController } from './payload/main.js';
import preloadPayload from './payload/preload.js';
import rendererPayload from './payload/renderer.js';
import {
  ENV_BROWSER_IPC,
  type EnvBrowserAppBridge,
  type EnvBrowserBridge,
  type EnvBrowserCapabilityResponse,
  type EnvBrowserTabInfo,
  type EnvBrowserTabsPayload,
} from './payload/protocol.js';
import { ENV_BROWSER_SETTINGS } from './settings.js';

const UNIT = 'env-browser';
const MARKER = `zcode-patches:${UNIT}`;
const CLIENT_VERSION = '4.2.1';

const FIXTURE_MAIN_BASE =
  'import{createRequire as gB}from"node:module";import{dirname as hB,join as wB}from"node:path";const keep=1;\n';
const FIXTURE_MAIN = `${FIXTURE_MAIN_BASE}function qx(e){return e.forceQuit?!1:e.platform==="darwin"||!e.isLastWindow?1:2}\n`;
const FIXTURE_PRELOAD = '"use strict";const r=require("electron");\n';
const FIXTURE_RENDERER = [
  'function eut(e){let[D,O]=(0,Q.useState)(w.sidePaneState),L=(0,Q.useRef)(new Map),R=(0,Q.useRef)(a);R.current=a;let z=(0,Q.useRef)(d);z.current=d;return null}',
  'function toolbar(){return(0,$.jsxs)(`div`,{children:[u?null:(0,$.jsx)(hKn,{isSidePaneOpen:u,onToggleSidePane:f,shortcutLabel:p,useWindowsCaptionSpacing:v}),null]})}',
  'let xt={browser:{id:`browser`,label:Ae.formatMessage({id:`browser.title`}),description:Ae.formatMessage({id:`sidePane.launcher.browser`}),icon:Sl,onOpen:F}},St=J5n(x).map(e=>e);',
  '(0,$.jsx)(eqn,{tools:St,workspacePath:l,workspaceIdentity:d});',
  'const a=1;\nexport{a};\n',
].join('\n');

const PAYLOAD_DATA = {
  uiAssets: {
    html: '<!doctype html><html><head><title>ZCode 浏览器</title></head><body><div id="app"></div></body></html>',
    css: '.app { color: #222; }',
    js: 'console.log("env-browser-test");',
  },
  preloadCode: '((host, data) => host)',
  guestPreloadCode: '((host, data) => host)',
  version: CLIENT_VERSION,
};

const originalEnv = { ...process.env };
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zp-env-browser-'));
  tempDirs.push(dir);
  return dir;
}

function fixture(main = FIXTURE_MAIN, preload = FIXTURE_PRELOAD) {
  return withFile(
    withFile(
      withFile(
        withFile(clientFixture(), '/package.json', `{"name":"client","version":"${CLIENT_VERSION}"}`),
        MAIN,
        main,
      ),
      PRELOAD,
      preload,
    ),
    RENDERER_JS,
    FIXTURE_RENDERER,
  );
}

const CATALOG: UnitCatalogEntry[] = [runtime, envKernel, envBrowser].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function runtimeWith(
  enabled: boolean,
  options: { openOnStartup?: boolean; defaultBrowser?: boolean } = {},
): RuntimeApi {
  const stored: Record<string, JsonValue> = {};
  if (options.openOnStartup === false) stored['env-browser.openOnStartup'] = false;
  if (options.defaultBrowser === false) stored['env-browser.defaultBrowser'] = false;
  return installRuntime('test', CATALOG, computeState({ [UNIT]: enabled }, stored, CATALOG));
}

interface FakeWebContents {
  id: number;
  mainFrame: { id: number };
  url: string;
  listeners: Map<string, Array<(...args: unknown[]) => void>>;
  sent: Array<{ channel: string; payload: unknown }>;
  executed: Array<{ code: string; userGesture?: boolean }>;
  insertedCss: string[];
  loadedUrls: string[];
  reloadCount: number;
  backCount: number;
  forwardCount: number;
  stopCount: number;
  windowOpenHandler: ((details: unknown) => unknown) | null;
  on(event: string, listener: (...args: unknown[]) => void): void;
  emit(event: string, ...args: unknown[]): void;
  send(channel: string, payload: unknown): void;
  getURL(): string;
  isDestroyed(): boolean;
  loadURL(url: string): Promise<void>;
  executeJavaScript(code: string, userGesture?: boolean): Promise<void>;
  insertCSS(css: string): Promise<void>;
  reload(): void;
  goBack(): void;
  goForward(): void;
  stop(): void;
  setWindowOpenHandler(handler: (details: unknown) => unknown): void;
}

function createFakeWebContents(id: number): FakeWebContents {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const webContents: FakeWebContents = {
    id,
    mainFrame: { id: id * 100 },
    url: '',
    listeners,
    sent: [],
    executed: [],
    insertedCss: [],
    loadedUrls: [],
    reloadCount: 0,
    backCount: 0,
    forwardCount: 0,
    stopCount: 0,
    windowOpenHandler: null,
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    emit(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(...args);
    },
    send(channel, payload) {
      webContents.sent.push({ channel, payload });
    },
    getURL() {
      return webContents.url;
    },
    isDestroyed() {
      return false;
    },
    loadURL(url) {
      webContents.url = url;
      webContents.loadedUrls.push(url);
      return Promise.resolve();
    },
    executeJavaScript(code, userGesture) {
      webContents.executed.push({ code, userGesture });
      return Promise.resolve();
    },
    insertCSS(css) {
      webContents.insertedCss.push(css);
      return Promise.resolve();
    },
    reload() {
      webContents.reloadCount += 1;
    },
    goBack() {
      webContents.backCount += 1;
    },
    goForward() {
      webContents.forwardCount += 1;
    },
    stop() {
      webContents.stopCount += 1;
    },
    setWindowOpenHandler(handler) {
      webContents.windowOpenHandler = handler;
    },
  };
  return webContents;
}

interface FakeBrowserWindow {
  id: number;
  webContents: FakeWebContents;
  options: Record<string, unknown>;
  loadedFiles: string[];
  listeners: Map<string, Array<(...args: unknown[]) => void>>;
  destroyed: boolean;
  shown: number;
  focused: number;
  emit(event: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
  close(): void;
  show(): void;
  focus(): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  loadFile(path: string): Promise<void>;
}

interface FakeElectronHarness {
  electron: Record<string, unknown>;
  handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>;
  syncHandlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>;
  windows: FakeBrowserWindow[];
  webContentsById: Map<number, FakeWebContents>;
  openedExternal: string[];
  execCalls: Array<{ file: string; args: string[]; options: { timeout?: number } }>;
  execFile: ExecFileLike;
  appEmit(event: string, ...args: unknown[]): void;
  call(moduleName: string, method: string, args?: unknown[], senderId?: number): unknown;
  capRequest(payload: unknown, senderId?: number): EnvBrowserCapabilityResponse;
  bootstrap(payload: unknown, senderId?: number): { scripts: string[] };
  appEvent(): { sender: Record<string, unknown>; senderFrame: unknown };
  appInvoke(channel: string): unknown;
}

function createFakeElectron(): FakeElectronHarness {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const syncHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const windows: FakeBrowserWindow[] = [];
  const webContentsById = new Map<number, FakeWebContents>();
  const openedExternal: string[] = [];
  const appListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const execCalls: Array<{ file: string; args: string[]; options: { timeout?: number } }> = [];
  let nextWindowId = 100;

  class FakeWindow implements FakeBrowserWindow {
    id: number;
    webContents: FakeWebContents;
    options: Record<string, unknown>;
    loadedFiles: string[] = [];
    listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    destroyed = false;
    shown = 0;
    focused = 0;
    constructor(options: Record<string, unknown>) {
      this.id = nextWindowId++;
      this.options = options;
      this.webContents = createFakeWebContents(1);
      webContentsById.set(this.webContents.id, this.webContents);
      windows.push(this);
    }
    emit(event: string, ...args: unknown[]): void {
      for (const listener of [...(this.listeners.get(event) ?? [])]) listener(...args);
    }
    isDestroyed(): boolean {
      return this.destroyed;
    }
    close(): void {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit('close');
      this.emit('closed');
    }
    show(): void {
      this.shown += 1;
    }
    focus(): void {
      this.focused += 1;
    }
    on(event: string, listener: (...args: unknown[]) => void): void {
      const list = this.listeners.get(event) ?? [];
      list.push(listener);
      this.listeners.set(event, list);
    }
    loadFile(path: string): Promise<void> {
      this.loadedFiles.push(path);
      return Promise.resolve();
    }
  }

  const app = {
    whenReady: () => Promise.resolve(),
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = appListeners.get(event) ?? [];
      list.push(listener);
      appListeners.set(event, list);
    },
  };
  const execFile: ExecFileLike = (file, args, options, callback) => {
    execCalls.push({ file, args: [...args], options });
    callback(null, '', '');
    return undefined;
  };
  const appEmit = (event: string, ...args: unknown[]): void => {
    for (const listener of [...(appListeners.get(event) ?? [])]) listener(...args);
  };
  const electron: Record<string, unknown> = {
    app,
    ipcMain: {
      handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) {
        handlers.set(channel, listener);
      },
      on(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) {
        syncHandlers.set(channel, listener);
      },
    },
    BrowserWindow: FakeWindow,
    shell: {
      openExternal(url: string) {
        openedExternal.push(url);
        return Promise.resolve();
      },
    },
    nativeTheme: { shouldUseDarkColors: false },
    webContents: { fromId: (id: number) => webContentsById.get(id) },
  };

  const mainWindowContents = (): FakeWebContents => {
    const win = [...windows].reverse().find((item) => !item.destroyed) ?? windows[0];
    if (!win) throw new Error('no fake BrowserWindow');
    return win.webContents;
  };
  const senderFor = (senderId?: number): FakeWebContents => {
    if (senderId === undefined) return mainWindowContents();
    return (
      webContentsById.get(senderId) ?? {
        ...createFakeWebContents(senderId),
      }
    );
  };
  const call: FakeElectronHarness['call'] = (moduleName, method, args = [], senderId) => {
    const handler = handlers.get(ENV_BROWSER_IPC.call);
    if (!handler) throw new Error('call handler missing');
    const sender = senderFor(senderId);
    return handler({ sender, senderFrame: sender.mainFrame }, { module: moduleName, method, args });
  };
  const capRequest: FakeElectronHarness['capRequest'] = (payload, senderId = 0) => {
    const handler = handlers.get(ENV_BROWSER_IPC.capRequest);
    if (!handler) throw new Error('cap-request handler missing');
    const sender = senderId === 0 ? mainWindowContents() : senderFor(senderId);
    return handler({ sender }, payload) as EnvBrowserCapabilityResponse;
  };
  const bootstrap: FakeElectronHarness['bootstrap'] = (payload, senderId = 0) => {
    const handler = syncHandlers.get(ENV_BROWSER_BOOTSTRAP_CHANNEL);
    if (!handler) throw new Error('bootstrap handler missing');
    const sender = senderId === 0 ? mainWindowContents() : senderFor(senderId);
    return handler({ sender }, payload) as { scripts: string[] };
  };
  const appEvent = (): { sender: Record<string, unknown>; senderFrame: unknown } => {
    const sender: Record<string, unknown> = {
      getURL: () => 'file:///app/out/renderer/index.html',
      getType: () => 'window',
      mainFrame: { id: 9001 },
    };
    return { sender, senderFrame: sender.mainFrame };
  };
  const appInvoke = (channel: string): unknown => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`${channel} handler missing`);
    const event = appEvent();
    return handler(event);
  };

  return {
    electron,
    handlers,
    syncHandlers,
    windows,
    webContentsById,
    openedExternal,
    execCalls,
    execFile,
    appEmit,
    call,
    capRequest,
    bootstrap,
    appEvent,
    appInvoke,
  };
}

interface Setup {
  temp: string;
  dataDir: string;
  envRoot: string;
  stateDir: string;
  harness: FakeElectronHarness;
  runtimeApi: RuntimeApi;
  controller: BrowserController;
}

function setup(
  options: {
    enabled?: boolean;
    openOnStartup?: boolean;
    defaultBrowser?: boolean;
    pollIntervalMs?: number;
    browserIpcPollIntervalMs?: number;
    sessionTabsPollIntervalMs?: number;
    argv?: string[];
    storedTabs?: unknown;
    firefoxRunner?: FirefoxRunner;
    firefoxHome?: string;
    zcodeExecPath?: string;
    zcodeSpawn?: (
      command: string,
      args: readonly string[],
      spawnOptions: { detached: boolean; stdio: 'ignore'; env: Record<string, string | undefined> },
    ) =>
      | { pid?: number; unref?(): void; on?(event: string, listener: (...args: unknown[]) => void): unknown }
      | undefined;
    showOpenDialog?: (win: unknown, dialogOptions: Record<string, unknown>) => unknown;
  } = {},
): Setup {
  const temp = tempDir();
  const dataDir = join(temp, 'data');
  process.env.ZCODE_DATA_DIR = dataDir;
  process.env.XDG_DATA_HOME = join(temp, 'xdg-data');
  const harness = createFakeElectron();
  const runtimeApi = runtimeWith(options.enabled ?? true, {
    openOnStartup: options.openOnStartup,
    defaultBrowser: options.defaultBrowser,
  });
  const stateDir = join(dataDir, 'env', 'apps', 'browser', 'instances', 'personal', 'state');
  if (options.storedTabs !== undefined) {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(stateDir, 'tabs.json'), `${JSON.stringify(options.storedTabs, null, 2)}\n`, {
      mode: 0o600,
    });
  }
  const baseRequire = createRequire(import.meta.url);
  const hostRequire = (id: string): unknown =>
    id === 'node:child_process' ? { execFile: harness.execFile } : baseRequire(id);
  const payloadData = {
    ...PAYLOAD_DATA,
    ...(options.pollIntervalMs === undefined ? {} : { pollIntervalMs: options.pollIntervalMs }),
    ...(options.browserIpcPollIntervalMs === undefined
      ? {}
      : { browserIpcPollIntervalMs: options.browserIpcPollIntervalMs }),
    ...(options.sessionTabsPollIntervalMs === undefined
      ? {}
      : { sessionTabsPollIntervalMs: options.sessionTabsPollIntervalMs }),
    ...(options.argv === undefined ? {} : { argv: options.argv }),
    ...(options.firefoxRunner === undefined ? {} : { firefoxRunner: options.firefoxRunner }),
    ...(options.firefoxHome === undefined ? {} : { firefoxHome: options.firefoxHome }),
    ...(options.zcodeExecPath === undefined ? {} : { zcodeExecPath: options.zcodeExecPath }),
    ...(options.zcodeSpawn === undefined ? {} : { zcodeSpawn: options.zcodeSpawn }),
    ...(options.showOpenDialog === undefined ? {} : { showOpenDialog: options.showOpenDialog }),
  };
  const controller = mainPayload({ electron: harness.electron, require: hostRequire }, payloadData);
  return {
    temp,
    dataDir,
    envRoot: join(dataDir, 'env'),
    stateDir,
    harness,
    runtimeApi,
    controller,
  };
}

function helperFs(): NodeFsLike {
  return {
    existsSync,
    readFileSync: (file: string, encoding: 'utf8') => readFileSync(file, encoding),
    writeFileSync: (file: string, data: string | Uint8Array, options?: { mode?: number }) =>
      writeFileSync(file, data, options),
    mkdirSync: (dir: string, options?: { recursive?: boolean; mode?: number }) => mkdirSync(dir, options),
    renameSync: (from: string, to: string) => renameSync(from, to),
    rmSync: (target: string, options?: { recursive?: boolean; force?: boolean }) => rmSync(target, options),
    chmodSync: (target: string, mode: number) => chmodSync(target, mode),
  } as unknown as NodeFsLike;
}

const helperPath = { join: (...parts: string[]): string => join(...parts) };

function createExecFileMock(result: { error?: Error; stderr?: string } = {}): {
  calls: Array<{ file: string; args: string[]; options: { timeout?: number } }>;
  execFile: ExecFileLike;
} {
  const calls: Array<{ file: string; args: string[]; options: { timeout?: number } }> = [];
  const execFile: ExecFileLike = (file, args, options, callback) => {
    calls.push({ file, args: [...args], options });
    if (result.error) callback(result.error, '', result.stderr ?? '');
    else callback(null, '', '');
    return undefined;
  };
  return { calls, execFile };
}

interface LauncherHarness {
  electron: Record<string, unknown>;
  handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>;
  syncHandlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>;
  reportSidePane(payload: unknown, event?: unknown): void;
  spawn: (
    command: string,
    args: readonly string[],
    options: { detached: boolean; stdio: 'ignore'; env: Record<string, string | undefined> },
  ) => { pid: number; unref(): void; on(event: string, listener: (...args: unknown[]) => void): unknown };
  spawnCalls: Array<{
    command: string;
    args: string[];
    options: { detached: boolean; stdio: 'ignore'; env: Record<string, string | undefined> };
  }>;
  children: Array<{ pid: number; unrefCalls: number }>;
  execFile: ExecFileLike;
  execCalls: Array<{ file: string; args: string[]; options: { timeout?: number } }>;
  appEmit(event: string, ...args: unknown[]): void;
  appInvoke(channel: string, event?: unknown): unknown;
  trustedEvent(): { sender: Record<string, unknown>; senderFrame: unknown };
}

function createLauncherHarness(): LauncherHarness {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const syncHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const appListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const spawnCalls: LauncherHarness['spawnCalls'] = [];
  const children: LauncherHarness['children'] = [];
  const execCalls: LauncherHarness['execCalls'] = [];
  let nextPid = 1000;

  const app = {
    whenReady: () => Promise.resolve(),
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = appListeners.get(event) ?? [];
      list.push(listener);
      appListeners.set(event, list);
    },
    getPath(name: string) {
      return name === 'userData' ? '/tmp/zcode-fake-userdata' : '';
    },
  };
  const electron: Record<string, unknown> = {
    app,
    ipcMain: {
      handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) {
        handlers.set(channel, listener);
      },
      on(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) {
        syncHandlers.set(channel, listener);
      },
    },
    BrowserWindow: class {
      constructor() {
        throw new Error('launcher must not create a BrowserWindow');
      }
    },
    shell: { openExternal: () => Promise.resolve() },
    nativeTheme: { shouldUseDarkColors: false },
    webContents: { fromId: () => undefined },
  };
  const execFile: ExecFileLike = (file, args, options, callback) => {
    execCalls.push({ file, args: [...args], options });
    callback(null, '', '');
    return undefined;
  };
  const spawn: LauncherHarness['spawn'] = (command, args, options) => {
    spawnCalls.push({ command, args: [...args], options });
    const pid = nextPid++;
    const child = { pid, unrefCalls: 0 };
    children.push(child);
    const handle = {
      pid,
      unref() {
        child.unrefCalls += 1;
      },
      on(_event: string, _listener: (...args: unknown[]) => void) {
        return handle;
      },
    };
    return handle;
  };
  const appEmit = (event: string, ...args: unknown[]): void => {
    for (const listener of [...(appListeners.get(event) ?? [])]) listener(...args);
  };
  const trustedEvent = () => {
    const frame = { id: 7001 };
    const sender = {
      getURL: () => 'file:///app/out/renderer/index.html',
      getType: () => 'window',
      mainFrame: frame,
    };
    return { sender, senderFrame: frame };
  };
  const appInvoke = (channel: string, event: unknown = trustedEvent()): unknown => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`${channel} handler missing`);
    return handler(event);
  };
  const reportSidePane = (payload: unknown, event: unknown = trustedEvent()): void => {
    const handler = syncHandlers.get('zp:env-browser:side-pane-report');
    if (!handler) throw new Error('side pane report handler missing');
    handler(event, payload);
  };

  return {
    electron,
    handlers,
    syncHandlers,
    reportSidePane,
    spawn,
    spawnCalls,
    children,
    execFile,
    execCalls,
    appEmit,
    appInvoke,
    trustedEvent,
  };
}

interface LauncherSetup {
  temp: string;
  dataDir: string;
  envRoot: string;
  stateDir: string;
  runtimeSourceDir: string;
  zcodeUserData: string;
  harness: LauncherHarness;
  runtimeApi: RuntimeApi;
  controller: BrowserController;
}

function setupLauncher(
  options: {
    enabled?: boolean;
    openOnStartup?: boolean;
    defaultBrowser?: boolean;
    argv?: string[];
    withRuntimeSource?: boolean;
    runtimeSourceDir?: string;
    zcodeUserData?: string;
    kill?: (pid: number, signal?: string | number) => void;
    pidAlive?: (pid: number) => boolean;
  } = {},
): LauncherSetup {
  const temp = tempDir();
  const dataDir = join(temp, 'data');
  const runtimeSourceDir = options.runtimeSourceDir ?? join(temp, 'runtime-source');
  if (options.withRuntimeSource !== false && options.runtimeSourceDir === undefined) {
    mkdirSync(runtimeSourceDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(runtimeSourceDir, 'zcode'), '#!/bin/sh\necho fake-zcode\n', { mode: 0o700 });
    for (const name of [
      'icudtl.dat',
      'resources.pak',
      'chrome_100_percent.pak',
      'chrome_200_percent.pak',
      'snapshot_blob.bin',
      'v8_context_snapshot.bin',
      'libffmpeg.so',
      'libvulkan.so.1',
      'libvk_swiftshader.so',
    ]) {
      writeFileSync(join(runtimeSourceDir, name), `stub:${name}\n`);
    }
    mkdirSync(join(runtimeSourceDir, 'locales'), { recursive: true });
    writeFileSync(join(runtimeSourceDir, 'locales', 'en-US.pak'), 'locale en\n');
    writeFileSync(join(runtimeSourceDir, 'locales', 'zh-CN.pak'), 'locale zh\n');
  }
  process.env.ZCODE_DATA_DIR = dataDir;
  process.env.XDG_DATA_HOME = join(temp, 'xdg-data');
  const harness = createLauncherHarness();
  const runtimeApi = runtimeWith(options.enabled ?? true, {
    openOnStartup: options.openOnStartup,
    defaultBrowser: options.defaultBrowser,
  });
  const zcodeUserData = options.zcodeUserData ?? join(temp, 'zcode-userdata');
  const payloadData = {
    ...PAYLOAD_DATA,
    launcher: true,
    browserMainCode: '((host, data) => { return data; })',
    runtimeSourceDir,
    zcodeUserData,
    electronVersion: '44.7.0',
    spawn: harness.spawn,
    ...(options.argv === undefined ? {} : { argv: options.argv }),
    ...(options.kill === undefined ? {} : { kill: options.kill }),
    ...(options.pidAlive === undefined ? {} : { pidAlive: options.pidAlive }),
  };
  const baseRequire = createRequire(import.meta.url);
  const hostRequire = (id: string): unknown =>
    id === 'node:child_process' ? { execFile: harness.execFile, spawn: harness.spawn } : baseRequire(id);
  const controller = mainPayload({ electron: harness.electron, require: hostRequire }, payloadData);
  return {
    temp,
    dataDir,
    envRoot: join(dataDir, 'env'),
    stateDir: join(dataDir, 'env', 'apps', 'browser', 'instances', 'personal', 'state'),
    runtimeSourceDir,
    zcodeUserData,
    harness,
    runtimeApi,
    controller,
  };
}

function writeCapability(
  envRoot: string,
  id: string,
  version: string,
  manifest: Record<string, unknown>,
  files: Record<string, string>,
): void {
  const versionDir = join(envRoot, 'apps', 'browser', 'capabilities', id, 'versions', version);
  mkdirSync(versionDir, { recursive: true });
  writeFileSync(
    join(versionDir, 'manifest.json'),
    `${JSON.stringify({ id, version, app: 'browser', ...manifest }, null, 2)}\n`,
  );
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(versionDir, name), content);
  }
}

function activateCapability(
  envRoot: string,
  id: string,
  version: string,
  previous: string[] = [],
  enabled = true,
): void {
  const capDir = join(envRoot, 'apps', 'browser', 'capabilities', id);
  mkdirSync(capDir, { recursive: true });
  writeFileSync(
    join(capDir, 'active.json'),
    `${JSON.stringify({ schemaVersion: 1, version, enabled, previous }, null, 2)}\n`,
  );
}

function fakeTabs(harness: FakeElectronHarness): EnvBrowserTabsPayload {
  return harness.call('tabs', 'list') as EnvBrowserTabsPayload;
}

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function readStoredValues(stateDir: string, capabilityId: string): Record<string, unknown> {
  const file = join(stateDir, 'capability-storage', `${capabilityId}.json`);
  if (!existsSync(file)) return {};
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (typeof parsed !== 'object' || parsed === null) return {};
  const values = (parsed as { values?: unknown }).values;
  if (typeof values !== 'object' || values === null || Array.isArray(values)) return {};
  return values as Record<string, unknown>;
}

function readCapabilityLog(envRoot: string): string {
  const file = join(envRoot, 'apps', 'browser', 'logs', 'capability.log');
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

afterEach(() => {
  process.env = { ...originalEnv };
  delete (globalThis as { __zcodePatches?: unknown }).__zcodePatches;
  delete (globalThis as { __zcodeEnvBrowser?: unknown }).__zcodeEnvBrowser;
  delete (globalThis as { __zcodeEnvBrowserRenderer?: unknown }).__zcodeEnvBrowserRenderer;
  delete (globalThis as { zcodeEnvBrowserApp?: unknown }).zcodeEnvBrowserApp;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('env-browser build wiring', () => {
  it('appends main and preload payloads, keeps markers paired and verifies', async () => {
    const build = await buildFixture(
      [runtime, envKernel, envBrowser],
      { only: [UNIT] },
      fixture(FIXTURE_MAIN_BASE),
    );
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'env-kernel', UNIT]);
    const record = build.manifest.units.find((unit) => unit.id === UNIT)!;
    expect(record.markers).toEqual({ [MAIN]: 2, [PRELOAD]: 2, [RENDERER_JS]: 5 });

    const main = build.files.get(MAIN)!;
    expect(main).toContain(`/*${MARKER}:begin*/`);
    expect(main).toContain(`/*${MARKER}:end*/}catch(error){}`);
    expect(main).toContain('gB(import.meta.url)');
    expect(main).toContain('uiAssets');
    expect(main).toContain('guestPreloadCode');
    expect(main).toContain('hasLiveWindow');
    expect(main).toContain('__envBrowserHost');
    expect(main).toContain('zp:env-browser:call');
    expect(main).toContain('"launcher":true');
    expect(main).toContain('browserMainCode');

    const preload = build.files.get(PRELOAD)!;
    expect(preload).toContain(`/*${MARKER}:begin*/`);
    expect(preload).toContain(`/*${MARKER}:end*/}catch(error){}`);
    expect(preload).toContain('zcodeEnvBrowser');
    expect(preload).toContain('zcodeEnvBrowserApp');
    expect(preload).toContain('reportSidePane');
    expect(preload).toContain('openSessionHere');

    const renderer = build.files.get(RENDERER_JS)!;
    expect(renderer).toContain('__zcodeEnvBrowserRenderer?.reportSidePane?.(');
    expect(renderer).toContain('workspaceKey:d,ownerTaskId:a,activeTabId:D?.activeTabId??null');
    expect(renderer).toContain('打开独立浏览器');
    expect(renderer).toContain('独立浏览器');
    expect(renderer).toContain('globalThis.__zcodePatches?.flags?.[`env-browser`]===true');
    expect(renderer).toContain('flags?.[`env-browser`]===true');
    expect(renderer).toContain('icon:Sl,onOpen:()=>{void window.zcodeEnvBrowserApp?.open?.()}');
    expect(renderer).toContain(`/*${MARKER}:begin*/`);
    expect(renderer).toContain(`/*${MARKER}:end*/}catch(error){}`);

    const reader = AsarReader.open(build.archivePath);
    try {
      const checks = verifyArchive(reader, build.manifest, null, { deep: false });
      expect(checks.filter((check) => !check.ok)).toEqual([]);
    } finally {
      reader.close();
    }
  }, 60_000);

  it('leaves the client close-request last-window guard untouched', async () => {
    const build = await buildFixture(
      [runtime, envKernel, envBrowser],
      { only: [UNIT] },
      fixture(FIXTURE_MAIN),
    );
    const record = build.manifest.units.find((unit) => unit.id === UNIT)!;
    expect(record.markers).toEqual({ [MAIN]: 2, [PRELOAD]: 2, [RENDERER_JS]: 5 });
    const main = build.files.get(MAIN)!;
    expect(main).toContain('e.platform==="darwin"||!e.isLastWindow?1:2');
    expect(main).not.toContain('globalThis.__zcodeEnvBrowser?.hasLiveWindow?.()===true');
  }, 60_000);

  it('rejects a shadowed preload require and a missing preload target', async () => {
    const shadowed = fixture(FIXTURE_MAIN, '"use strict";const require=1;\n');
    await expect(
      buildFixture([runtime, envKernel, envBrowser], { only: [UNIT] }, shadowed),
    ).rejects.toMatchObject({
      code: 'symbol-ambiguous',
    });
    const withoutPreload = fixture().filter((file) => file.path !== PRELOAD);
    await expect(
      buildFixture([runtime, envKernel, envBrowser], { only: [UNIT] }, withoutPreload),
    ).rejects.toMatchObject({ code: 'target-missing' });
  }, 60_000);

  it('declares settings, default off, experimental and requires runtime and env-kernel', () => {
    expect(envBrowser.id).toBe('env-browser');
    expect(envBrowser.defaultEnabled).toBe(false);
    expect(envBrowser.experimental).toBe(true);
    expect(envBrowser.requires).toEqual(['runtime', 'env-kernel']);
    expect(envBrowser.compat).toEqual(['4.2.1']);
    expect(envBrowser.targets).toEqual(['main', 'preload', 'rendererJs']);
    expect(envBrowser.settings).toEqual(ENV_BROWSER_SETTINGS);
    const setting = ENV_BROWSER_SETTINGS.find((item) => item.key === 'env-browser.openOnStartup');
    expect(setting).toMatchObject({ kind: 'toggle', default: true });
    expect(setting?.label.zh).toBeTruthy();
    expect(setting?.label.en).toBeTruthy();
    const defaultBrowser = ENV_BROWSER_SETTINGS.find((item) => item.key === 'env-browser.defaultBrowser');
    expect(defaultBrowser).toMatchObject({ kind: 'toggle', default: true });
    expect(defaultBrowser?.label).toEqual({
      zh: '设为系统默认浏览器',
      en: 'Set as the system default browser',
    });
    expect(defaultBrowser?.description?.zh).toContain('zcode-env-browser.desktop');
    expect(defaultBrowser?.description?.en).toContain('xdg-mime');
  });
});

describe('env-browser launcher mode', () => {
  it('materializes a standalone runtime, spawns it and wires the app bridge without a window', async () => {
    const { harness, controller, envRoot, stateDir, zcodeUserData, temp } = setupLauncher({
      enabled: true,
    });
    await controller.ready;

    expect(controller.getWindow()).toBeNull();
    expect([...harness.handlers.keys()].sort()).toEqual(
      [ENV_BROWSER_IPC.open, ENV_BROWSER_IPC.status].sort(),
    );
    expect(harness.handlers.has(ENV_BROWSER_IPC.call)).toBe(false);
    expect(harness.handlers.has(ENV_BROWSER_IPC.capRequest)).toBe(false);
    expect(harness.spawnCalls).toHaveLength(1);
    const spawn = harness.spawnCalls[0]!;
    expect(spawn.args).toEqual(['--zcode-env-browser']);
    expect(spawn.options.detached).toBe(true);
    expect(spawn.options.stdio).toBe('ignore');
    expect(spawn.options.env.ZCODE_DATA_DIR).toBe(join(temp, 'data'));
    expect(harness.children[0]!.unrefCalls).toBe(1);
    expect(spawn.command.endsWith('/zcode')).toBe(true);

    const runtimeRoot = dirname(spawn.command);
    const key = runtimeRoot.slice(runtimeRoot.lastIndexOf('/') + 1);
    expect(runtimeRoot.startsWith(`${join(envRoot, 'apps', 'browser', 'runtime')}/`)).toBe(true);
    expect(statSync(runtimeRoot).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(runtimeRoot, 'zcode'), 'utf8')).toBe('#!/bin/sh\necho fake-zcode\n');
    expect(statSync(join(runtimeRoot, 'zcode')).mode & 0o777).toBe(0o755);
    expect(statSync(join(runtimeRoot, 'resources.pak')).mode & 0o777).toBe(0o644);
    expect(existsSync(join(runtimeRoot, 'locales', 'zh-CN.pak'))).toBe(true);

    const appDir = join(runtimeRoot, 'resources', 'app');
    expect(statSync(appDir).mode & 0o777).toBe(0o700);
    const packageJsonPath = join(appDir, 'package.json');
    expect(readFileSync(packageJsonPath, 'utf8').trim()).toBe(
      JSON.stringify({ name: 'zcode-env-browser', version: CLIENT_VERSION, main: 'main.cjs' }),
    );
    expect(statSync(packageJsonPath).mode & 0o777).toBe(0o600);
    const mainScriptPath = join(appDir, 'main.cjs');
    expect(statSync(mainScriptPath).mode & 0o777).toBe(0o600);
    const wrapper = readFileSync(mainScriptPath, 'utf8');
    expect(() => new Script(wrapper)).not.toThrow();
    const ownUserDataDir = join(envRoot, 'apps', 'browser', 'runtime-userdata', key);
    expect(statSync(ownUserDataDir).mode & 0o777).toBe(0o700);
    expect(wrapper).toContain("const { app } = require('electron');");
    expect(wrapper).toContain("const fs = require('node:fs');");
    expect(wrapper).toContain("const path = require('node:path');");
    expect(wrapper).toContain(`app.setPath('userData', ${JSON.stringify(ownUserDataDir)});`);
    expect(wrapper).toContain(
      `try { app.setPath('sessionData', ${JSON.stringify(zcodeUserData)}); } catch {}`,
    );
    expect(wrapper).toContain('if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }');
    expect(wrapper).toContain("globalThis.__zcodePatches = { version: data.version || 'standalone'");
    expect(wrapper).toContain("path.join(data.stateDir, 'browser.pid')");
    expect(wrapper).toContain('const payload = (');
    expect(wrapper).toContain('(host, data) => { return data; }');
    expect(wrapper).toContain(
      'payload({ require: require }, Object.assign({}, data, { standalone: true, argv: process.argv }));',
    );
    expect(wrapper).toContain("app.on('will-quit'");
    expect(wrapper).toContain(`"stateDir":${JSON.stringify(join(stateDir))}`);
    expect(wrapper).toContain(`"envRoot":${JSON.stringify(envRoot)}`);
    expect(wrapper).toContain(`"zcodeExecPath":${JSON.stringify(process.execPath)}`);
    expect(wrapper).toContain('"uiAssets"');
    expect(wrapper).toContain('"preloadCode"');
    expect(wrapper).not.toContain('"browserMainCode"');
    expect(wrapper).not.toContain('"launcher":true');

    const desktopFile = join(temp, 'xdg-data', 'applications', 'zcode-env-browser.desktop');
    await waitFor(() => existsSync(desktopFile));
    const desktop = readFileSync(desktopFile, 'utf8');
    expect(desktop).toContain(`Exec="${spawn.command}" --zcode-env-browser %u`);
    expect(desktop).not.toContain(process.execPath);
    await waitFor(() => harness.execCalls.length === 2);
    expect(harness.execCalls.map((call) => call.file)).toEqual(['xdg-settings', 'xdg-mime']);
    expect((globalThis as { __zcodeEnvBrowser?: BrowserController }).__zcodeEnvBrowser).toBe(controller);
  });

  it('stays idle while off, then materializes and spawns when switched on', async () => {
    const { harness, controller, runtimeApi, envRoot } = setupLauncher({ enabled: false });
    await controller.ready;
    expect(existsSync(envRoot)).toBe(false);
    expect(harness.spawnCalls).toEqual([]);
    expect(harness.execCalls).toEqual([]);
    expect(controller.hasLiveWindow()).toBe(false);
    expect(controller.openWindow('https://a.example/')).toBeNull();
    expect(harness.appInvoke(ENV_BROWSER_IPC.open)).toBe(false);
    expect(harness.appInvoke(ENV_BROWSER_IPC.status)).toEqual({ open: false });
    expect(() =>
      harness.appInvoke(ENV_BROWSER_IPC.open, {
        sender: { getURL: () => 'https://evil.example/', getType: () => 'window' },
      }),
    ).toThrow(/untrusted sender/);
    expect(() =>
      harness.appInvoke(ENV_BROWSER_IPC.status, {
        sender: { getURL: () => 'file:///app/out/renderer/index.html', getType: () => 'webview' },
      }),
    ).toThrow(/untrusted sender/);

    runtimeApi.apply(computeState({ [UNIT]: true }, {}, CATALOG));
    expect(harness.spawnCalls).toHaveLength(1);
    expect(harness.spawnCalls[0]!.args).toEqual(['--zcode-env-browser']);
    expect(existsSync(join(envRoot, 'apps', 'browser', 'runtime'))).toBe(true);
  });

  it('spawns per open request with URL, tracks the pid file and signals SIGTERM on close', async () => {
    const killCalls: Array<{ pid: number; signal?: string | number }> = [];
    const { harness, controller, stateDir, runtimeSourceDir } = setupLauncher({
      enabled: true,
      openOnStartup: false,
      kill: (pid, signal) => {
        killCalls.push({ pid, signal });
      },
    });
    await controller.ready;
    expect(harness.appInvoke(ENV_BROWSER_IPC.open)).toBe(true);
    expect(harness.spawnCalls).toHaveLength(1);
    expect(harness.spawnCalls[0]!.args).toEqual(['--zcode-env-browser']);
    const runtimeRoot = dirname(harness.spawnCalls[0]!.command);
    const zcodeInode = statSync(join(runtimeRoot, 'zcode')).ino;
    const mainInode = statSync(join(runtimeRoot, 'resources', 'app', 'main.cjs')).ino;

    const firstHandle = controller.openWindow('https://example.org/a');
    expect(firstHandle).toMatchObject({ ok: true, pid: 1001 });
    expect(harness.spawnCalls).toHaveLength(2);
    expect(harness.spawnCalls[1]!.args).toEqual(['--zcode-env-browser', 'https://example.org/a']);
    const secondHandle = controller.openWindow('https://example.org/b');
    expect(secondHandle).toMatchObject({ ok: true });
    expect(harness.spawnCalls).toHaveLength(3);
    expect(harness.spawnCalls[2]!.args).toEqual(['--zcode-env-browser', 'https://example.org/b']);
    expect(statSync(join(runtimeRoot, 'zcode')).ino).toBe(zcodeInode);
    expect(statSync(join(runtimeRoot, 'resources', 'app', 'main.cjs')).ino).toBe(mainInode);

    writeFileSync(join(runtimeSourceDir, 'icudtl.dat'), 'changed-stub-with-new-size\n');
    controller.openWindow('https://example.org/c');
    expect(readFileSync(join(runtimeRoot, 'icudtl.dat'), 'utf8')).toBe('changed-stub-with-new-size\n');
    expect(statSync(join(runtimeRoot, 'zcode')).ino).toBe(zcodeInode);

    const pidFile = join(stateDir, 'browser.pid');
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(pidFile, '4242\n');
    expect(controller.hasLiveWindow()).toBe(true);
    expect(harness.appInvoke(ENV_BROWSER_IPC.status)).toEqual({ open: true, pid: 4242 });
    killCalls.length = 0;
    controller.closeWindow();
    expect(killCalls).toEqual([{ pid: 4242, signal: 'SIGTERM' }]);
    expect(existsSync(pidFile)).toBe(true);

    writeFileSync(pidFile, 'not-a-pid\n');
    expect(controller.hasLiveWindow()).toBe(false);
    expect(harness.appInvoke(ENV_BROWSER_IPC.status)).toEqual({ open: false });
    writeFileSync(pidFile, '0\n');
    expect(controller.hasLiveWindow()).toBe(false);
  });

  it('honors defaultBrowser off, startup argv and second-instance launch requests', async () => {
    const off = setupLauncher({ enabled: true, openOnStartup: false, defaultBrowser: false });
    await off.controller.ready;
    expect(off.harness.spawnCalls).toEqual([]);
    expect(existsSync(join(off.temp, 'xdg-data'))).toBe(false);
    expect(off.harness.execCalls).toEqual([]);
    off.harness.appEmit('second-instance', {}, ['/opt/zcode', '--no-sandbox']);
    expect(off.harness.spawnCalls).toHaveLength(0);
    off.harness.appEmit('second-instance', {}, [
      '/opt/zcode',
      '--zcode-env-browser',
      'https://second.example/page',
    ]);
    expect(off.harness.spawnCalls).toHaveLength(1);
    expect(off.harness.spawnCalls[0]!.args).toEqual(['--zcode-env-browser', 'https://second.example/page']);

    const argvSetup = setupLauncher({
      enabled: true,
      openOnStartup: false,
      argv: ['/opt/zcode', '--zcode-env-browser=https://startup.example/x'],
    });
    await argvSetup.controller.ready;
    expect(argvSetup.harness.spawnCalls).toHaveLength(1);
    expect(argvSetup.harness.spawnCalls[0]!.args).toEqual([
      '--zcode-env-browser',
      'https://startup.example/x',
    ]);

    const disabled = setupLauncher({ enabled: false, argv: [] });
    await disabled.controller.ready;
    disabled.harness.appEmit('second-instance', {}, [
      '/opt/zcode',
      '--zcode-env-browser',
      'https://ignored.example/',
    ]);
    expect(disabled.harness.spawnCalls).toHaveLength(0);
  });

  it('queues opens before readiness and degrades without throwing when the runtime is missing', async () => {
    const pending = setupLauncher({ enabled: true, openOnStartup: false });
    expect(pending.controller.openWindow('https://pending.example/')).toBeNull();
    await pending.controller.ready;
    expect(pending.harness.spawnCalls).toHaveLength(1);
    expect(pending.harness.spawnCalls[0]!.args).toEqual(['--zcode-env-browser', 'https://pending.example/']);

    const broken = setupLauncher({ enabled: true, withRuntimeSource: false });
    await broken.controller.ready;
    expect(broken.harness.spawnCalls).toHaveLength(0);
    expect(broken.controller.openWindow('https://missing.example/')).toBeNull();
    expect(broken.harness.appInvoke(ENV_BROWSER_IPC.open)).toBe(false);
    expect(existsSync(join(broken.temp, 'xdg-data'))).toBe(false);
    const logPath = join(broken.envRoot, 'apps', 'browser', 'logs', 'browser.log');
    expect(existsSync(logPath)).toBe(true);
    expect(readFileSync(logPath, 'utf8')).toContain('runtime binary is missing');
  });

  it('treats EPERM as a live process and dead pids as closed', async () => {
    const real = setupLauncher({ enabled: true, openOnStartup: false });
    await real.controller.ready;
    mkdirSync(real.stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(real.stateDir, 'browser.pid'), `${process.pid}\n`);
    expect(real.controller.hasLiveWindow()).toBe(true);

    const eperm = setupLauncher({
      enabled: true,
      openOnStartup: false,
      kill: () => {
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      },
    });
    await eperm.controller.ready;
    mkdirSync(eperm.stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(eperm.stateDir, 'browser.pid'), '5151\n');
    expect(eperm.controller.hasLiveWindow()).toBe(true);
    expect(eperm.harness.appInvoke(ENV_BROWSER_IPC.status)).toEqual({ open: true, pid: 5151 });
    eperm.controller.closeWindow();
    expect(readFileSync(join(eperm.stateDir, 'browser.pid'), 'utf8')).toBe('5151\n');

    const dead = setupLauncher({
      enabled: true,
      openOnStartup: false,
      kill: () => {
        throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      },
    });
    await dead.controller.ready;
    mkdirSync(dead.stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dead.stateDir, 'browser.pid'), '7777\n');
    expect(dead.controller.hasLiveWindow()).toBe(false);
    expect(dead.harness.appInvoke(ENV_BROWSER_IPC.status)).toEqual({ open: false });
  });

  it('records normalized side pane reports, rejects untrusted input and skips unchanged writes', async () => {
    const { harness, controller, stateDir } = setupLauncher({ enabled: true, openOnStartup: false });
    await controller.ready;
    const reportFile = join(stateDir, 'session-tabs.json');
    const report = {
      workspaceKey: '/proj',
      ownerTaskId: 'sess-1',
      activeTabId: 'browser:one',
      extra: 'drop-me',
      tabs: [
        {
          id: 'browser:one',
          type: 'browser',
          ownerTaskId: 'sess-1',
          workspaceKey: '/proj',
          title: 'Docs',
          initialUrl: 'https://docs.example/',
          faviconUrl: 'https://docs.example/fav.ico',
          sessionTitle: '会话甲',
          evil: 'drop-me',
        },
        {
          id: 'browser-use:two',
          type: 'browser-use',
          ownerTaskId: 'sess-2',
          sessionId: 'sess-2',
          restoreUrl: 'https://use.example/',
          title: 'Use',
          tabId: 'ignored',
        },
        { id: '', type: 'browser', title: 'no id' },
        { id: 'ignored-terminal', type: 'terminal', title: 'terminal' },
      ],
    };
    harness.reportSidePane(report);
    expect(statSync(reportFile).mode & 0o777).toBe(0o600);
    const firstContent = readFileSync(reportFile, 'utf8');
    const first = JSON.parse(firstContent) as {
      schemaVersion: number;
      updatedAt: number;
      activeTabId: string | null;
      workspaceKey: string;
      ownerTaskId: string;
      tabs: Array<Record<string, unknown>>;
    };
    expect(first.schemaVersion).toBe(1);
    expect(typeof first.updatedAt).toBe('number');
    expect(first.activeTabId).toBe('browser:one');
    expect(first.workspaceKey).toBe('/proj');
    expect(first.ownerTaskId).toBe('sess-1');
    expect(first.tabs).toEqual([
      {
        id: 'browser:one',
        owner: 'session',
        sessionId: 'sess-1',
        ownerTaskId: 'sess-1',
        title: 'Docs',
        url: 'https://docs.example/',
        type: 'browser',
        sessionTitle: '会话甲',
        faviconUrl: 'https://docs.example/fav.ico',
      },
      {
        id: 'browser-use:two',
        owner: 'session',
        sessionId: 'sess-2',
        ownerTaskId: 'sess-2',
        title: 'Use',
        url: 'https://use.example/',
        type: 'browser-use',
      },
    ]);
    expect(first.tabs[0]).not.toHaveProperty('evil');
    expect(first).not.toHaveProperty('extra');

    harness.reportSidePane(report);
    expect(readFileSync(reportFile, 'utf8')).toBe(firstContent);

    harness.reportSidePane(
      { workspaceKey: '/proj', ownerTaskId: 'sess-1', tabs: [{ id: 'changed', type: 'browser' }] },
      { sender: { getURL: () => 'https://evil.example/', getType: () => 'window' } },
    );
    harness.reportSidePane(
      { workspaceKey: '/proj', ownerTaskId: 'sess-1', tabs: [] },
      { sender: { getURL: () => 'file:///app/out/renderer/index.html', getType: () => 'webview' } },
    );
    harness.reportSidePane({ workspaceKey: '/proj', ownerTaskId: 'sess-1', tabs: 'not-an-array' });
    harness.reportSidePane({});
    expect(readFileSync(reportFile, 'utf8')).toBe(firstContent);

    const manyTabs = Array.from({ length: 205 }, (_, index) => ({
      id: `tab-${index}`,
      type: 'browser',
      title: `Tab ${index}`,
      initialUrl: `https://t${index}.example/`,
    }));
    harness.reportSidePane({
      workspaceKey: '/proj',
      ownerTaskId: 'sess-1',
      activeTabId: 'missing',
      tabs: manyTabs,
    });
    const capped = JSON.parse(readFileSync(reportFile, 'utf8')) as {
      activeTabId: string | null;
      tabs: Array<Record<string, unknown>>;
    };
    expect(capped.tabs).toHaveLength(200);
    expect(capped.activeTabId).toBeNull();
    expect(capped.tabs[0]!.id).toBe('tab-0');
    expect(capped.tabs[199]!.id).toBe('tab-199');

    const off = setupLauncher({ enabled: false });
    await off.controller.ready;
    off.harness.reportSidePane(report);
    expect(existsSync(join(off.stateDir, 'session-tabs.json'))).toBe(false);
  });
});

describe('env-browser preload payloads', () => {
  it('exposes the full window bridge and local unsubscribe for onChanged', async () => {
    const exposed = new Map<string, unknown>();
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const invokes: Array<{ channel: string; args: unknown[] }> = [];
    const sends: Array<{ channel: string; args: unknown[] }> = [];
    const electron = {
      contextBridge: {
        exposeInMainWorld(key: string, api: unknown) {
          exposed.set(key, api);
        },
      },
      ipcRenderer: {
        invoke(channel: string, ...args: unknown[]) {
          invokes.push({ channel, args });
          return Promise.resolve({ channel });
        },
        send(channel: string, ...args: unknown[]) {
          sends.push({ channel, args });
        },
        on(channel: string, listener: (...args: unknown[]) => void) {
          const list = listeners.get(channel) ?? [];
          list.push(listener);
          listeners.set(channel, list);
        },
        removeListener(channel: string, listener: (...args: unknown[]) => void) {
          const list = listeners.get(channel) ?? [];
          listeners.set(
            channel,
            list.filter((item) => item !== listener),
          );
        },
      },
    };
    preloadPayload({ electron });
    const bridge = exposed.get('zcodeEnvBrowser') as EnvBrowserBridge & {
      app: { openSessionHere(options?: unknown): Promise<unknown> };
    };
    expect(bridge).toBeTruthy();
    const modules = ['tabs', 'bookmarks', 'history', 'passwords', 'capabilities', 'ui'] as const;
    for (const moduleName of modules) expect(typeof bridge[moduleName]).toBe('object');
    expect(typeof bridge.tabs.attachGuest).toBe('function');
    expect(typeof bridge.tabs.onChanged).toBe('function');
    expect(typeof bridge.ui.openExternal).toBe('function');

    await bridge.tabs.list();
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'tabs', method: 'list', args: [] }],
    });
    await bridge.capabilities.setEnabled('demo', false);
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'capabilities', method: 'setEnabled', args: ['demo', false] }],
    });
    await bridge.app.openSessionHere({ url: 'https://here.example/' });
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'app', method: 'openSessionHere', args: [{ url: 'https://here.example/' }] }],
    });

    const received: unknown[] = [];
    const unsubscribe = bridge.tabs.onChanged((payload) => received.push(payload));
    const handlers = listeners.get(ENV_BROWSER_IPC.tabsChanged) ?? [];
    expect(handlers).toHaveLength(1);
    handlers[0]!({}, { tabs: [], activeTabId: null });
    expect(received).toEqual([{ tabs: [], activeTabId: null }]);
    unsubscribe();
    expect(listeners.get(ENV_BROWSER_IPC.tabsChanged)).toHaveLength(0);

    const app = exposed.get('zcodeEnvBrowserApp') as EnvBrowserAppBridge & {
      reportSidePane(payload: unknown): void;
    };
    await app.open();
    await app.status();
    expect(invokes.slice(-2).map((entry) => entry.channel)).toEqual([
      ENV_BROWSER_IPC.open,
      ENV_BROWSER_IPC.status,
    ]);
    const report = { workspaceKey: '/proj', ownerTaskId: 'sess-1', tabs: [] };
    app.reportSidePane(report);
    expect(sends).toEqual([{ channel: 'zp:env-browser:side-pane-report', args: [report] }]);
  });

  it('installs the renderer side pane reporter and skips identical payloads', () => {
    const reports: unknown[] = [];
    (globalThis as unknown as { zcodeEnvBrowserApp?: unknown }).zcodeEnvBrowserApp = {
      reportSidePane: (payload: unknown) => reports.push(payload),
    };
    rendererPayload();
    const api = (
      globalThis as unknown as {
        __zcodeEnvBrowserRenderer?: { reportSidePane(payload: unknown): void };
      }
    ).__zcodeEnvBrowserRenderer;
    expect(api).toBeTruthy();
    api!.reportSidePane({ workspaceKey: '/proj', ownerTaskId: 'sess-1', tabs: [] });
    api!.reportSidePane({ workspaceKey: '/proj', ownerTaskId: 'sess-1', tabs: [] });
    api!.reportSidePane({ workspaceKey: '/proj', ownerTaskId: 'sess-1', activeTabId: 'b1', tabs: [] });
    expect(reports).toEqual([
      { workspaceKey: '/proj', ownerTaskId: 'sess-1', tabs: [] },
      { workspaceKey: '/proj', ownerTaskId: 'sess-1', activeTabId: 'b1', tabs: [] },
    ]);
  });

  it('exposes only the capability host request in the guest preload', async () => {
    const exposed = new Map<string, unknown>();
    const invokes: Array<{ channel: string; args: unknown[] }> = [];
    guestPreloadPayload({
      electron: {
        contextBridge: {
          exposeInMainWorld(key: string, api: unknown) {
            exposed.set(key, api);
          },
        },
        ipcRenderer: {
          invoke(channel: string, ...args: unknown[]) {
            invokes.push({ channel, args });
            return Promise.resolve({ ok: true });
          },
        },
      },
    });
    expect([...exposed.keys()]).toEqual(['__envBrowserHost']);
    const host = exposed.get('__envBrowserHost') as { request(payload: unknown): Promise<unknown> };
    expect(Object.keys(host)).toEqual(['request']);
    const request = { capabilityId: 'demo', manifestId: 'demo', entryId: 'demo', channel: 'storage.get' };
    await expect(host.request(request)).resolves.toEqual({ ok: true });
    expect(invokes).toEqual([{ channel: ENV_BROWSER_IPC.capRequest, args: [request] }]);
  });

  it('injects document-start scripts through executeInMainWorld before page scripts', () => {
    const scope = globalThis as unknown as { location?: unknown; __bootstrapRan?: unknown };
    const previousLocation = scope.location;
    const previousRan = scope.__bootstrapRan;
    scope.location = { href: 'https://example.com/page' };
    try {
      const exposed = new Map<string, unknown>();
      const syncCalls: Array<{ channel: string; args: unknown[] }> = [];
      const executed: Array<{ func: (...args: unknown[]) => unknown; args?: unknown[] }> = [];
      guestPreloadPayload({
        electron: {
          contextBridge: {
            exposeInMainWorld(key: string, api: unknown) {
              exposed.set(key, api);
            },
            executeInMainWorld(details: { func: (...args: unknown[]) => unknown; args?: unknown[] }) {
              executed.push(details);
            },
          },
          ipcRenderer: {
            invoke() {
              return Promise.resolve({ ok: true });
            },
            sendSync(channel: string, ...args: unknown[]) {
              syncCalls.push({ channel, args });
              return { scripts: ['globalThis.__bootstrapRan = 41 + 1;'] };
            },
          },
        },
      });
      expect(syncCalls).toEqual([
        { channel: ENV_BROWSER_BOOTSTRAP_CHANNEL, args: [{ url: 'https://example.com/page' }] },
      ]);
      expect(executed).toHaveLength(1);
      expect(executed[0]!.args).toEqual(['globalThis.__bootstrapRan = 41 + 1;']);
      executed[0]!.func(...(executed[0]!.args ?? []));
      expect(scope.__bootstrapRan).toBe(42);
      expect([...exposed.keys()]).toEqual(['__envBrowserHost']);
    } finally {
      if (previousLocation === undefined) delete scope.location;
      else scope.location = previousLocation;
      if (previousRan === undefined) delete scope.__bootstrapRan;
      else scope.__bootstrapRan = previousRan;
    }
  });

  it('falls back to webFrame and waits for a usable URL after about:blank', async () => {
    const scope = globalThis as unknown as { location?: unknown };
    const previousLocation = scope.location;
    scope.location = { href: 'about:blank' };
    try {
      const syncCalls: Array<{ channel: string; args: unknown[] }> = [];
      const executed: string[] = [];
      guestPreloadPayload({
        electron: {
          contextBridge: {
            exposeInMainWorld() {},
          },
          ipcRenderer: {
            invoke() {
              return Promise.resolve({ ok: true });
            },
            sendSync(channel: string, ...args: unknown[]) {
              syncCalls.push({ channel, args });
              return ['globalThis.__lateBootstrap = 1;'];
            },
          },
          webFrame: {
            executeJavaScript(code: string) {
              executed.push(code);
              return Promise.resolve();
            },
          },
        },
      });
      expect(syncCalls).toEqual([]);
      expect(executed).toEqual([]);
      scope.location = { href: 'https://example.com/late' };
      await sleep(30);
      expect(syncCalls).toEqual([
        { channel: ENV_BROWSER_BOOTSTRAP_CHANNEL, args: [{ url: 'https://example.com/late' }] },
      ]);
      expect(executed).toEqual(['globalThis.__lateBootstrap = 1;']);
    } finally {
      if (previousLocation === undefined) delete scope.location;
      else scope.location = previousLocation;
    }
  });
});

describe('env-browser default browser registration helpers', () => {
  it('parses startup and second-instance argv launch requests', () => {
    expect(parseBrowserLaunchArgv(['/opt/zcode'])).toEqual({ request: false, url: null });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--other', 'https://ignored.example/'])).toEqual({
      request: false,
      url: null,
    });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser'])).toEqual({
      request: true,
      url: null,
    });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser', 'https://a.example/x?q=1'])).toEqual({
      request: true,
      url: 'https://a.example/x?q=1',
    });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser=https://b.example/'])).toEqual({
      request: true,
      url: 'https://b.example/',
    });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser', 'file:///tmp/page.html'])).toEqual({
      request: true,
      url: 'file:///tmp/page.html',
    });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser', '--next'])).toEqual({
      request: true,
      url: null,
    });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser', 'javascript:alert(1)'])).toEqual({
      request: true,
      url: null,
    });
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser=data:text/html,hi'])).toEqual({
      request: true,
      url: null,
    });
    expect(
      parseBrowserLaunchArgv([
        '/opt/zcode',
        '--zcode-env-browser',
        'http://first.example/',
        '--zcode-env-browser=https://second.example/',
      ]),
    ).toEqual({ request: true, url: 'http://first.example/' });
    expect(
      parseBrowserLaunchArgv(['/opt/zcode', '--', '--zcode-env-browser', 'https://after.example/']),
    ).toEqual({ request: false, url: null });
  });

  it('builds a desktop entry with escaped Exec arguments and inline percent codes', () => {
    expect(escapeDesktopExecArg('/opt/Z Code/$x"y\\z`%w')).toBe('/opt/Z Code/\\$x\\"y\\\\z\\`%%w');
    expect(() => escapeDesktopExecArg('/opt/zcode\nrm')).toThrow(/line break/);
    const content = buildDesktopEntryContent('/opt/Z Code/zcode');
    expect(content).toBe(
      [
        '[Desktop Entry]',
        'Type=Application',
        'Version=1.0',
        'Name=ZCode Browser',
        'Comment=Standalone browser from the ZCode environment',
        'Exec="/opt/Z Code/zcode" --zcode-env-browser %u',
        'Icon=web-browser',
        'Terminal=false',
        'Categories=Network;WebBrowser;',
        'MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;',
        '',
      ].join('\n'),
    );
  });

  it('writes the desktop file atomically, rewrites only on change and calls xdg tools', async () => {
    const temp = tempDir();
    const dataHome = join(temp, 'xdg-data');
    const mock = createExecFileMock();
    const logs: string[] = [];
    const execPath = '/opt/Z Code/$zcode"bin`%v1';
    const options = {
      fs: helperFs(),
      path: helperPath,
      env: { XDG_DATA_HOME: dataHome },
      home: join(temp, 'home'),
      execPath,
      execFile: mock.execFile,
      onLog: (message: string) => {
        logs.push(message);
      },
    };
    const applicationsDir = join(dataHome, 'applications');
    const desktopFile = join(applicationsDir, 'zcode-env-browser.desktop');

    const first = await registerDefaultBrowser(options);
    expect(first).toEqual({ desktopFile, written: true, failures: [] });
    expect(logs).toEqual([]);
    expect(statSync(applicationsDir).mode & 0o777).toBe(0o755);
    expect(statSync(desktopFile).mode & 0o777).toBe(0o600);
    expect(readFileSync(desktopFile, 'utf8')).toBe(buildDesktopEntryContent(execPath));
    expect(mock.calls).toEqual([
      {
        file: 'xdg-settings',
        args: ['set', 'default-web-browser', 'zcode-env-browser.desktop'],
        options: { timeout: 5000 },
      },
      {
        file: 'xdg-mime',
        args: [
          'default',
          'zcode-env-browser.desktop',
          'text/html',
          'x-scheme-handler/http',
          'x-scheme-handler/https',
        ],
        options: { timeout: 5000 },
      },
    ]);

    const inodeBefore = statSync(desktopFile).ino;
    const second = await registerDefaultBrowser(options);
    expect(second).toEqual({ desktopFile, written: false, failures: [] });
    expect(statSync(desktopFile).ino).toBe(inodeBefore);
    expect(mock.calls).toHaveLength(2);

    const third = await registerDefaultBrowser({ ...options, execPath: '/opt/ZCode/zcode' });
    expect(third).toEqual({ desktopFile, written: true, failures: [] });
    expect(statSync(desktopFile).ino).not.toBe(inodeBefore);
    expect(mock.calls).toHaveLength(4);
    expect(readFileSync(desktopFile, 'utf8')).toContain('Exec="/opt/ZCode/zcode" --zcode-env-browser %u');
  });

  it('falls back from unsafe XDG_DATA_HOME and logs xdg failures without throwing', async () => {
    const temp = tempDir();
    const home = join(temp, 'home');
    const mock = createExecFileMock({ error: new Error('ENOENT'), stderr: 'tool missing' });
    const logs: string[] = [];
    expect(
      resolveApplicationsDir({
        path: helperPath,
        env: { XDG_DATA_HOME: '/tmp/../escape' },
        home,
      }),
    ).toBe(join(home, '.local', 'share', 'applications'));
    expect(resolveApplicationsDir({ path: helperPath, env: { XDG_DATA_HOME: '/xdg' }, home })).toBe(
      '/xdg/applications',
    );

    const result = await registerDefaultBrowser({
      fs: helperFs(),
      path: helperPath,
      env: { XDG_DATA_HOME: 'relative/path' },
      home,
      execPath: '/opt/zcode/zcode',
      execFile: mock.execFile,
      timeoutMs: 1234,
      onLog: (message) => {
        logs.push(message);
      },
    });
    expect(result.desktopFile).toBe(
      join(home, '.local', 'share', 'applications', 'zcode-env-browser.desktop'),
    );
    expect(result.written).toBe(true);
    expect(result.failures).toHaveLength(2);
    expect(result.failures[0]).toContain('xdg-settings failed: ENOENT');
    expect(result.failures[1]).toContain('xdg-mime failed: ENOENT');
    expect(mock.calls.map((call) => call.file)).toEqual(['xdg-settings', 'xdg-mime']);
    expect(mock.calls.every((call) => call.options.timeout === 1234)).toBe(true);
    expect(logs).toEqual(result.failures);
  });

  it('reports missing execFile and unusable directories without throwing', async () => {
    const temp = tempDir();
    const logs: string[] = [];
    const result = await registerDefaultBrowser({
      fs: helperFs(),
      path: helperPath,
      env: { XDG_DATA_HOME: join(temp, 'data') },
      execPath: '/opt/zcode/zcode',
      onLog: (message) => {
        logs.push(message);
      },
    });
    expect(result.written).toBe(true);
    expect(result.failures).toEqual([
      'xdg-settings unavailable: execFile is not available',
      'xdg-mime unavailable: execFile is not available',
    ]);
    expect(logs).toEqual(result.failures);

    const noHome = await registerDefaultBrowser({
      fs: helperFs(),
      path: helperPath,
      env: {},
      home: 'relative-home',
      execPath: '/opt/zcode/zcode',
    });
    expect(noHome.desktopFile).toBeNull();
    expect(noHome.written).toBe(false);
    expect(noHome.failures).toHaveLength(1);
    expect(noHome.failures[0]).toContain('neither XDG_DATA_HOME');
  });
});

describe('env-browser default browser and launch integration', () => {
  it('registers the default browser on startup only when enabled and setting is on', async () => {
    const first = setup({ enabled: true });
    await first.controller.ready;
    const desktopFile = join(first.temp, 'xdg-data', 'applications', 'zcode-env-browser.desktop');
    expect(existsSync(desktopFile)).toBe(true);
    expect(statSync(desktopFile).mode & 0o777).toBe(0o600);
    expect(readFileSync(desktopFile, 'utf8')).toBe(buildDesktopEntryContent(process.execPath));
    await waitFor(() => first.harness.execCalls.length === 2);
    expect(first.harness.execCalls).toEqual([
      {
        file: 'xdg-settings',
        args: ['set', 'default-web-browser', 'zcode-env-browser.desktop'],
        options: { timeout: 5000 },
      },
      {
        file: 'xdg-mime',
        args: [
          'default',
          'zcode-env-browser.desktop',
          'text/html',
          'x-scheme-handler/http',
          'x-scheme-handler/https',
        ],
        options: { timeout: 5000 },
      },
    ]);

    const second = setup({ enabled: true, defaultBrowser: false });
    await second.controller.ready;
    expect(existsSync(join(second.temp, 'xdg-data', 'applications', 'zcode-env-browser.desktop'))).toBe(
      false,
    );
    expect(second.harness.execCalls).toEqual([]);

    const third = setup({ enabled: false });
    await third.controller.ready;
    expect(existsSync(join(third.temp, 'xdg-data'))).toBe(false);
    expect(third.harness.execCalls).toEqual([]);
    expect(existsSync(third.envRoot)).toBe(false);
  });

  it('opens startup launch URLs as an active persisted tab alongside saved tabs', async () => {
    const stored = [
      { id: 'tab:saved-1', url: 'https://saved.example/one', title: 'Saved One' },
      { id: 'tab:saved-2', url: 'https://saved.example/two', title: 'Saved Two' },
    ];
    const { harness, controller, stateDir } = setup({
      enabled: true,
      argv: ['/opt/zcode/zcode', '--zcode-env-browser', 'https://startup.example/page'],
      storedTabs: { schemaVersion: 1, activeTabId: 'tab:saved-1', tabs: stored },
    });
    await controller.ready;
    expect(harness.windows).toHaveLength(1);
    const win = harness.windows[0]!;
    const listed = fakeTabs(harness);
    expect(listed.tabs.map((tab) => tab.url)).toEqual([
      'https://saved.example/one',
      'https://saved.example/two',
      'https://startup.example/page',
    ]);
    expect(listed.tabs[2]).toMatchObject({ owner: 'user', loading: false, title: '' });
    expect(listed.activeTabId).toBe(listed.tabs[2]!.id);
    expect(win.webContents.sent.some((entry) => entry.channel === ENV_BROWSER_IPC.tabsChanged)).toBe(true);
    const persisted = JSON.parse(readFileSync(join(stateDir, 'tabs.json'), 'utf8')) as {
      schemaVersion: number;
      activeTabId: string;
      tabs: Array<{ url: string }>;
    };
    expect(persisted.schemaVersion).toBe(1);
    expect(persisted.activeTabId).toBe(listed.activeTabId);
    expect(persisted.tabs.map((tab) => tab.url)).toEqual([
      'https://saved.example/one',
      'https://saved.example/two',
      'https://startup.example/page',
    ]);
  });

  it('opens a window for a bare launch flag and accepts the equals URL form', async () => {
    const bare = setup({
      enabled: true,
      openOnStartup: false,
      argv: ['/opt/zcode', '--zcode-env-browser'],
    });
    await bare.controller.ready;
    expect(bare.harness.windows).toHaveLength(1);
    expect(fakeTabs(bare.harness).tabs).toEqual([]);

    const withUrl = setup({
      enabled: true,
      openOnStartup: false,
      argv: ['/opt/zcode', '--zcode-env-browser=https://b.example/'],
    });
    await withUrl.controller.ready;
    expect(withUrl.harness.windows).toHaveLength(1);
    expect(fakeTabs(withUrl.harness).tabs.map((tab) => tab.url)).toEqual(['https://b.example/']);
  });

  it('ignores startup launch arguments while the unit is off', async () => {
    const { harness, controller, envRoot, temp } = setup({
      enabled: false,
      argv: ['/opt/zcode', '--zcode-env-browser', 'https://a.example/'],
    });
    await controller.ready;
    expect(harness.windows).toHaveLength(0);
    expect(harness.execCalls).toEqual([]);
    expect(existsSync(join(temp, 'xdg-data'))).toBe(false);
    expect(existsSync(envRoot)).toBe(false);
    expect(controller.hasLiveWindow()).toBe(false);
    expect(controller.openWindow('https://a.example/')).toBeNull();
  });

  it('opens or reuses the window for second-instance launch arguments and adds tabs', async () => {
    const { harness, controller, stateDir } = setup({ enabled: true });
    await controller.ready;
    const firstWindow = harness.windows[0]!;
    expect(fakeTabs(harness).tabs).toEqual([]);
    harness.appEmit('second-instance', {}, ['/opt/zcode', '--no-sandbox']);
    expect(fakeTabs(harness).tabs).toEqual([]);
    expect(firstWindow.webContents.sent).toEqual([]);

    const beforeSent = firstWindow.webContents.sent.length;
    const focusedBefore = firstWindow.focused;
    const shownBefore = firstWindow.shown;
    harness.appEmit('second-instance', {}, [
      '/opt/zcode',
      '--zcode-env-browser',
      'https://launched.example/first',
    ]);
    const afterOpen = fakeTabs(harness);
    expect(afterOpen.tabs.map((tab) => tab.url)).toEqual(['https://launched.example/first']);
    expect(afterOpen.activeTabId).toBe(afterOpen.tabs[0]!.id);
    expect(firstWindow.focused).toBeGreaterThan(focusedBefore);
    expect(firstWindow.shown).toBeGreaterThan(shownBefore);
    const changedEvents = firstWindow.webContents.sent.slice(beforeSent);
    expect(changedEvents.some((entry) => entry.channel === ENV_BROWSER_IPC.tabsChanged)).toBe(true);
    const lastChanged = changedEvents.filter((entry) => entry.channel === ENV_BROWSER_IPC.tabsChanged).at(-1);
    expect(lastChanged?.payload).toMatchObject({ activeTabId: afterOpen.activeTabId });
    expect((lastChanged?.payload as EnvBrowserTabsPayload).tabs.map((tab) => tab.url)).toContain(
      'https://launched.example/first',
    );
    const persisted = JSON.parse(readFileSync(join(stateDir, 'tabs.json'), 'utf8')) as {
      tabs: Array<{ url: string }>;
    };
    expect(persisted.tabs.map((tab) => tab.url)).toEqual(['https://launched.example/first']);

    harness.appEmit('second-instance', {}, ['/opt/zcode', '--zcode-env-browser']);
    expect(fakeTabs(harness).tabs).toHaveLength(1);

    controller.closeWindow();
    expect(controller.hasLiveWindow()).toBe(false);
    harness.appEmit('second-instance', {}, [
      '/opt/zcode',
      '--zcode-env-browser=https://launched.example/second',
    ]);
    expect(controller.hasLiveWindow()).toBe(true);
    expect(harness.windows).toHaveLength(2);
    const reopenedTabs = fakeTabs(harness);
    expect(reopenedTabs.tabs.map((tab) => tab.url)).toEqual([
      'https://launched.example/first',
      'https://launched.example/second',
    ]);
    expect(reopenedTabs.activeTabId).toBe(reopenedTabs.tabs[1]!.id);
    const reopenedWindow = harness.windows[1]!;
    expect(
      reopenedWindow.webContents.sent.some((entry) => entry.channel === ENV_BROWSER_IPC.tabsChanged),
    ).toBe(true);

    controller.openWindow('https://launched.example/third');
    const afterController = fakeTabs(harness);
    expect(afterController.tabs.map((tab) => tab.url).at(-1)).toBe('https://launched.example/third');
    expect(afterController.activeTabId).toBe(afterController.tabs.at(-1)?.id);
  });
});

describe('env-browser main payload lifecycle', () => {
  it('writes nothing while off, then materializes UI files 0600/0700 when switched on', async () => {
    const { dataDir, envRoot, harness, runtimeApi, controller } = setup({ enabled: false });
    await controller.ready;
    expect(controller.hasLiveWindow()).toBe(false);
    expect(harness.windows).toHaveLength(0);
    expect(existsSync(envRoot)).toBe(false);
    expect(existsSync(join(dataDir, 'env'))).toBe(false);

    runtimeApi.apply(computeState({ [UNIT]: true }, {}, CATALOG));
    expect(harness.windows).toHaveLength(1);
    const win = harness.windows[0]!;
    expect(win.options).toMatchObject({
      width: 1280,
      height: 860,
      minWidth: 800,
      minHeight: 560,
      title: 'ZCode 浏览器',
    });
    const webPreferences = win.options.webPreferences as Record<string, unknown>;
    expect(webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false,
    });
    const preloadPath = webPreferences.preload as string;
    expect(existsSync(preloadPath)).toBe(true);
    const uiDir = join(preloadPath, '..');
    expect(statSync(uiDir).mode & 0o777).toBe(0o700);
    for (const name of ['browser.html', 'browser.css', 'browser.js', 'preload.cjs', 'guest-preload.cjs']) {
      const filePath = join(uiDir, name);
      expect(existsSync(filePath), name).toBe(true);
      expect(statSync(filePath).mode & 0o777).toBe(0o600);
    }
    expect(win.loadedFiles).toHaveLength(1);
    expect(win.loadedFiles[0]).toBe(join(uiDir, 'browser.html'));
    expect(existsSync(win.loadedFiles[0]!)).toBe(true);
    expect(readFileSync(join(uiDir, 'browser.html'), 'utf8')).toContain('ZCode 浏览器');
    const preloadSource = readFileSync(preloadPath, 'utf8');
    expect(preloadSource).toContain("require('electron')");
    expect(preloadSource).toContain(PAYLOAD_DATA.preloadCode);

    runtimeApi.apply(computeState({ [UNIT]: false }, {}, CATALOG));
    expect(controller.hasLiveWindow()).toBe(false);
    expect(win.destroyed).toBe(true);
    expect(win.listeners.get('close')?.length).toBeGreaterThan(0);
  });

  it('opens on startup when enabled and honors openOnStartup false', async () => {
    const first = setup({ enabled: true, openOnStartup: true });
    await first.controller.ready;
    expect(first.harness.windows).toHaveLength(1);
    expect(first.controller.hasLiveWindow()).toBe(true);
    expect(first.controller.getWindow()).toBe(first.harness.windows[0]);
    const globalApi = (globalThis as { __zcodeEnvBrowser?: BrowserController }).__zcodeEnvBrowser;
    expect(globalApi?.hasLiveWindow()).toBe(true);
    expect(globalApi?.root).toBe(first.envRoot);
    expect(first.harness.appInvoke(ENV_BROWSER_IPC.status)).toEqual({
      open: true,
      windowId: first.harness.windows[0]!.id,
    });
    expect(first.harness.appInvoke(ENV_BROWSER_IPC.open)).toBe(true);
    first.controller.closeWindow();
    expect(first.controller.hasLiveWindow()).toBe(false);

    const second = setup({ enabled: true, openOnStartup: false });
    await second.controller.ready;
    expect(second.harness.windows).toHaveLength(0);
    expect(second.controller.hasLiveWindow()).toBe(false);
    expect(second.harness.appInvoke(ENV_BROWSER_IPC.open)).toBe(true);
    expect(second.harness.windows).toHaveLength(1);
    expect(second.harness.appInvoke(ENV_BROWSER_IPC.status)).toMatchObject({ open: true });
  });

  it('wires webview preload, protocol allowlist and own-window navigation guards', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const win = harness.windows[0]!;
    const wc = win.webContents;
    const webPreferences = win.options.webPreferences as Record<string, unknown>;
    const guestPreloadPath = join(webPreferences.preload as string, '..', 'guest-preload.cjs');

    const wp: Record<string, unknown> = {
      preload: '/evil/preload.js',
      contextIsolation: false,
      nodeIntegration: true,
      nodeIntegrationInSubFrames: false,
      sandbox: false,
    };
    const params: Record<string, unknown> = {
      src: 'https://example.com/page',
      preload: '/evil/preload.js',
      nodeintegration: 'true',
    };
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    wc.emit('will-attach-webview', event, wp, params);
    expect(event.prevented).toBe(false);
    expect(wp).toMatchObject({
      preload: guestPreloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true,
      sandbox: true,
    });
    expect(params).toEqual({
      src: 'https://example.com/page',
      nodeintegrationinsubframes: 'true',
      allowpopups: 'true',
    });

    const denied = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    const deniedWp: Record<string, unknown> = {};
    wc.emit('will-attach-webview', denied, deniedWp, { src: 'javascript:alert(1)' });
    expect(denied.prevented).toBe(true);
    expect(deniedWp).toEqual({});

    const navigateEvent = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    const htmlPath = win.loadedFiles[0]!;
    wc.emit('will-navigate', navigateEvent, pathToFileURL(htmlPath).href);
    expect(navigateEvent.prevented).toBe(false);
    const blocked = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    wc.emit('will-navigate', blocked, 'https://example.com/');
    expect(blocked.prevented).toBe(true);

    expect(wc.windowOpenHandler).toBeTruthy();
    expect(wc.windowOpenHandler?.({ url: 'https://example.com/' })).toEqual({ action: 'deny' });
  });

  it('rejects untrusted senders for the browser and app bridges', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const callHandler = harness.handlers.get(ENV_BROWSER_IPC.call)!;
    expect(() => callHandler({ sender: { id: 999 } }, { module: 'tabs', method: 'list', args: [] })).toThrow(
      /untrusted sender/,
    );
    const capHandler = harness.handlers.get(ENV_BROWSER_IPC.capRequest)!;
    expect(capHandler({ sender: { id: 999 } }, { capabilityId: 'demo', channel: 'storage.keys' })).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'capability request came from an unknown guest' },
    });
    const openHandler = harness.handlers.get(ENV_BROWSER_IPC.open)!;
    expect(() =>
      openHandler({ sender: { getURL: () => 'https://evil.example/', getType: () => 'window' } }),
    ).toThrow(/untrusted sender/);
    const statusHandler = harness.handlers.get(ENV_BROWSER_IPC.status)!;
    expect(() =>
      statusHandler({
        sender: { getURL: () => 'file:///app/out/renderer/index.html', getType: () => 'webview' },
      }),
    ).toThrow(/untrusted sender/);
  });
});

describe('env-browser tabs, guests and capabilities', () => {
  it('manages tabs, attaches guests, records history and injects capability scripts', async () => {
    const { harness, envRoot, stateDir, controller } = setup({ enabled: true });
    await controller.ready;
    const win = harness.windows[0]!;

    writeCapability(
      envRoot,
      'demo',
      '1.0.0',
      {
        name: 'Demo Extension',
        description: 'Demo capability',
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-end',
            world: 'isolated',
            js: 'page.js',
            css: 'page.css',
          },
        ],
        permissions: ['storage'],
      },
      {
        'page.js': 'window.__demoRan = true;',
        'page.css': '.demo { color: red; }',
      },
    );
    writeCapability(
      envRoot,
      'demo',
      '2.0.0',
      {
        name: 'Demo Extension',
        description: 'Demo capability v2',
        page: [
          { matches: ['https://example.com/*'], runAt: 'document-end', world: 'isolated', js: 'page.js' },
        ],
        permissions: ['storage'],
      },
      { 'page.js': 'window.__demoV2 = true;' },
    );
    activateCapability(envRoot, 'demo', '1.0.0', ['2.0.0']);

    const created = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/page', activate: true },
    ])) as EnvBrowserTabInfo;
    expect(created.id).toMatch(/^tab:/);
    expect(created).toMatchObject({
      url: 'https://example.com/page',
      title: '',
      owner: 'user',
      loading: false,
    });
    expect(fakeTabs(harness)).toMatchObject({ tabs: [created], activeTabId: created.id });

    const guest = createFakeWebContents(501);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(501, guest);
    win.webContents.emit('did-attach-webview', {}, guest, {});
    await harness.call('tabs', 'attachGuest', [created.id, 501]);

    guest.emit('dom-ready');
    expect(guest.executed).toHaveLength(1);
    const executed = guest.executed[0]!;
    expect(executed.userGesture).toBe(true);
    expect(executed.code).toContain('env-browser:demo:page-0');
    expect(executed.code).toContain('"capabilityId":"page-0"');
    expect(executed.code).toContain('"manifestId":"demo"');
    expect(executed.code).toContain('window.__demoRan = true;');
    expect(guest.insertedCss).toHaveLength(1);
    expect(guest.insertedCss[0]).toContain('.demo { color: red; }');
    const capabilityLog = join(envRoot, 'apps', 'browser', 'logs', 'capability.log');
    expect(existsSync(capabilityLog)).toBe(true);
    expect(readFileSync(capabilityLog, 'utf8')).toContain('inject capability=demo version=1.0.0 page=0');
    expect(readFileSync(capabilityLog, 'utf8')).toContain('https://example.com/page');

    guest.emit('page-title-updated', {}, 'Example Title');
    expect(fakeTabs(harness).tabs[0]?.title).toBe('Example Title');
    guest.emit('page-favicon-updated', {}, ['https://example.com/favicon.ico']);
    expect(fakeTabs(harness).tabs[0]?.faviconUrl).toBe('https://example.com/favicon.ico');

    guest.emit('did-navigate', {}, 'https://example.com/next');
    expect(fakeTabs(harness).tabs[0]?.url).toBe('https://example.com/next');
    const historyAfterNav = (await harness.call('history', 'search', ['example', 20])) as Array<{
      url: string;
      visitCount: number;
    }>;
    expect(historyAfterNav.map((entry) => entry.url)).toContain('https://example.com/next');
    expect(existsSync(join(stateDir, 'history.json'))).toBe(true);

    await harness.call('tabs', 'navigate', [created.id, 'https://example.com/other']);
    expect(guest.loadedUrls).toContain('https://example.com/other');
    await harness.call('tabs', 'back', [created.id]);
    await harness.call('tabs', 'forward', [created.id]);
    await harness.call('tabs', 'reload', [created.id]);
    await harness.call('tabs', 'stop', [created.id]);
    expect(guest.backCount).toBe(1);
    expect(guest.forwardCount).toBe(1);
    expect(guest.reloadCount).toBe(1);
    expect(guest.stopCount).toBe(1);

    await harness.call('tabs', 'updateState', [created.id, { title: 'UI Title', loading: true }]);
    expect(fakeTabs(harness).tabs[0]).toMatchObject({ title: 'UI Title', loading: true });
    const sentBefore = win.webContents.sent.length;
    await harness.call('tabs', 'updateState', [created.id, { title: 'UI Title' }]);
    expect(win.webContents.sent.length).toBe(sentBefore);
    const lastTabsEvent = win.webContents.sent.at(-1);
    expect(lastTabsEvent?.channel).toBe(ENV_BROWSER_IPC.tabsChanged);

    const listed = (await harness.call('capabilities', 'list')) as Array<Record<string, unknown>>;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: 'demo',
      version: '1.0.0',
      name: 'Demo Extension',
      description: 'Demo capability',
      app: 'browser',
      enabled: true,
      status: 'active',
      permissions: ['storage'],
      hasVersions: true,
    });

    const source = (await harness.call('capabilities', 'readSource', ['demo'])) as {
      manifest: Record<string, unknown>;
      files: Array<{ path: string; text: string }>;
    };
    expect(source.manifest.version).toBe('1.0.0');
    expect(source.files.map((file) => file.path).sort()).toEqual(['manifest.json', 'page.css', 'page.js']);
    expect(source.files.find((file) => file.path === 'page.js')?.text).toContain('__demoRan');

    const reloadsBefore = guest.reloadCount;
    const executedBeforeReload = guest.executed.length;
    expect(await harness.call('capabilities', 'reload', ['demo'])).toEqual({ ok: true });
    expect(guest.reloadCount).toBe(reloadsBefore + 1);
    guest.emit('dom-ready');
    expect(guest.executed.length).toBeGreaterThan(executedBeforeReload);

    expect(await harness.call('capabilities', 'rollback', ['demo'])).toEqual({ ok: true });
    const activeAfterRollback = JSON.parse(
      readFileSync(join(envRoot, 'apps', 'browser', 'capabilities', 'demo', 'active.json'), 'utf8'),
    ) as { version: string };
    expect(activeAfterRollback.version).toBe('2.0.0');
    const sourceAfterRollback = (await harness.call('capabilities', 'readSource', ['demo'])) as {
      manifest: Record<string, unknown>;
      files: Array<{ path: string; text: string }>;
    };
    expect(sourceAfterRollback.manifest.version).toBe('2.0.0');
    expect(sourceAfterRollback.files.find((file) => file.path === 'page.js')?.text).toContain('__demoV2');

    expect(await harness.call('capabilities', 'setEnabled', ['demo', false])).toEqual({ ok: true });
    const disabled = (await harness.call('capabilities', 'list')) as Array<Record<string, unknown>>;
    expect(disabled[0]).toMatchObject({ enabled: false, status: 'disabled' });
    expect(await harness.call('capabilities', 'setEnabled', ['demo', true])).toEqual({ ok: true });

    // Capability storage requests from the attached guest.
    const guestEvent = { sender: guest };
    const capHandler = harness.handlers.get(ENV_BROWSER_IPC.capRequest)!;
    const capCall = (payload: unknown): EnvBrowserCapabilityResponse =>
      capHandler(guestEvent, payload) as EnvBrowserCapabilityResponse;
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'storage.set',
        payload: { key: 'alpha', value: { nested: [1, 2] } },
      }),
    ).toEqual({ ok: true });
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'storage.get',
        payload: { key: 'alpha' },
      }),
    ).toEqual({ ok: true, value: { nested: [1, 2] }, found: true });
    const keys = capCall({
      capabilityId: 'demo',
      manifestId: 'demo',
      entryId: 'demo',
      channel: 'storage.keys',
      payload: {},
    });
    expect(keys).toEqual({ ok: true, keys: ['alpha'], value: ['alpha'] });
    const storageFile = join(stateDir, 'capability-storage', 'demo.json');
    expect(existsSync(storageFile)).toBe(true);
    const stored = JSON.parse(readFileSync(storageFile, 'utf8')) as {
      schemaVersion: number;
      values: Record<string, unknown>;
    };
    expect(stored).toEqual({
      schemaVersion: 1,
      values: { alpha: { nested: [1, 2] } },
    });
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'storage.remove',
        payload: { key: 'alpha' },
      }),
    ).toEqual({ ok: true, removed: true });
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'storage.clear',
        payload: {},
      }),
    ).toEqual({ ok: true });
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'storage.set',
        payload: { key: 'bad', value: undefined },
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid-params' } });
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'notify',
        payload: { message: 'hello' },
      }),
    ).toEqual({
      ok: false,
      error: { code: 'not-permitted', message: 'capability lacks permission: notify' },
    });
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'sendMessage',
        payload: { message: 'hello' },
      }),
    ).toEqual({
      ok: false,
      error: { code: 'not-permitted', message: 'capability lacks permission: messages' },
    });
    expect(
      capCall({
        capabilityId: 'demo',
        manifestId: 'demo',
        entryId: 'demo',
        channel: 'unknown-channel',
        payload: {},
      }),
    ).toMatchObject({ ok: false, error: { code: 'unsupported' } });

    await harness.call('tabs', 'close', [created.id]);
    expect(fakeTabs(harness)).toEqual({ tabs: [], activeTabId: null });
    const tabsFile = join(stateDir, 'tabs.json');
    expect(existsSync(tabsFile)).toBe(true);
    expect(JSON.parse(readFileSync(tabsFile, 'utf8'))).toMatchObject({ schemaVersion: 1, activeTabId: null });
  }, 30_000);

  it('blocks capability requests from a guest when the capability is disabled', async () => {
    const { harness, envRoot, controller } = setup({ enabled: true });
    await controller.ready;
    writeCapability(
      envRoot,
      'disabled-cap',
      '1.0.0',
      { name: 'Disabled', page: [{ matches: ['https://example.com/*'] }] },
      {},
    );
    activateCapability(envRoot, 'disabled-cap', '1.0.0', [], false);
    const guest = createFakeWebContents(601);
    harness.webContentsById.set(601, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    const capHandler = harness.handlers.get(ENV_BROWSER_IPC.capRequest)!;
    expect(
      capHandler(
        { sender: guest },
        { capabilityId: 'disabled-cap', manifestId: 'disabled-cap', channel: 'storage.keys' },
      ),
    ).toMatchObject({ ok: false, error: { code: 'disabled' } });
  });

  it('enforces manifest permissions on capability bridge channels', async () => {
    const { harness, envRoot, controller } = setup({ enabled: true, defaultBrowser: false });
    await controller.ready;
    writeCapability(envRoot, 'limited', '1.0.0', { permissions: [] }, {});
    activateCapability(envRoot, 'limited', '1.0.0');
    writeCapability(envRoot, 'granted', '1.0.0', { permissions: ['storage', 'notify', 'messages'] }, {});
    activateCapability(envRoot, 'granted', '1.0.0');
    const guest = createFakeWebContents(611);
    harness.webContentsById.set(611, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    const capCall = (capabilityId: string, channel: string, payload: unknown = {}) =>
      harness.capRequest({ capabilityId, manifestId: capabilityId, entryId: 'demo', channel, payload }, 611);

    for (const channel of ['storage.get', 'storage.set', 'storage.remove', 'storage.keys', 'storage.clear']) {
      expect(capCall('limited', channel, { key: 'k', value: 1 })).toEqual({
        ok: false,
        error: { code: 'not-permitted', message: 'capability lacks permission: storage' },
      });
    }
    expect(capCall('limited', 'notify', { message: 'hello' })).toEqual({
      ok: false,
      error: { code: 'not-permitted', message: 'capability lacks permission: notify' },
    });
    expect(capCall('limited', 'sendMessage', { message: 'hello' })).toEqual({
      ok: false,
      error: { code: 'not-permitted', message: 'capability lacks permission: messages' },
    });

    expect(capCall('granted', 'storage.set', { key: 'k', value: { n: 1 } })).toEqual({ ok: true });
    expect(capCall('granted', 'storage.get', { key: 'k' })).toEqual({
      ok: true,
      value: { n: 1 },
      found: true,
    });
    expect(capCall('granted', 'storage.keys')).toEqual({ ok: true, keys: ['k'], value: ['k'] });
    expect(capCall('granted', 'notify', { message: 'hello' })).toEqual({ ok: true });
    expect(capCall('granted', 'sendMessage', { message: 'hello' })).toEqual({ ok: true });
  });

  it('enforces main-world permission and serves document-start scripts only to known guests', async () => {
    const { harness, envRoot, controller } = setup({ enabled: true, defaultBrowser: false });
    await controller.ready;
    writeCapability(
      envRoot,
      'boot-ok',
      '1.0.0',
      {
        permissions: [],
        page: [
          { matches: ['https://example.com/*'], runAt: 'document-start', world: 'isolated', js: 'start.js' },
          { matches: ['https://example.com/*'], runAt: 'document-end', world: 'isolated', js: 'end.js' },
        ],
      },
      { 'start.js': 'window.__bootStart = true;', 'end.js': 'window.__bootEnd = true;' },
    );
    writeCapability(
      envRoot,
      'mw-deny',
      '1.0.0',
      {
        permissions: [],
        page: [{ matches: ['https://example.com/*'], runAt: 'document-end', world: 'main', js: 'main.js' }],
      },
      { 'main.js': 'window.__mwDeny = true;' },
    );
    writeCapability(
      envRoot,
      'mw-allow',
      '1.0.0',
      {
        permissions: ['main-world'],
        page: [{ matches: ['https://example.com/*'], runAt: 'document-end', world: 'main', js: 'main.js' }],
      },
      { 'main.js': 'window.__mwAllow = true;' },
    );
    writeCapability(
      envRoot,
      'boot-main-deny',
      '1.0.0',
      {
        permissions: [],
        page: [
          { matches: ['https://example.com/*'], runAt: 'document-start', world: 'main', js: 'start.js' },
        ],
      },
      { 'start.js': 'window.__bootMainDeny = true;' },
    );
    writeCapability(
      envRoot,
      'boot-main-ok',
      '1.0.0',
      {
        permissions: ['main-world'],
        page: [
          { matches: ['https://example.com/*'], runAt: 'document-start', world: 'main', js: 'start.js' },
        ],
      },
      { 'start.js': 'window.__bootMainOk = true;' },
    );
    writeCapability(
      envRoot,
      'boot-disabled',
      '1.0.0',
      {
        permissions: ['main-world'],
        page: [
          { matches: ['https://example.com/*'], runAt: 'document-start', world: 'main', js: 'start.js' },
        ],
      },
      { 'start.js': 'window.__bootDisabled = true;' },
    );
    activateCapability(envRoot, 'boot-ok', '1.0.0');
    activateCapability(envRoot, 'mw-deny', '1.0.0');
    activateCapability(envRoot, 'mw-allow', '1.0.0');
    activateCapability(envRoot, 'boot-main-deny', '1.0.0');
    activateCapability(envRoot, 'boot-main-ok', '1.0.0');
    activateCapability(envRoot, 'boot-disabled', '1.0.0', [], false);

    const guest = createFakeWebContents(621);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(621, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    const bootstrap = harness.bootstrap({ url: 'https://example.com/page' }, 621);
    expect(bootstrap.scripts).toHaveLength(2);
    expect(
      bootstrap.scripts.some(
        (script) => script.includes('env-browser:boot-ok:page-0') && script.includes('__bootStart'),
      ),
    ).toBe(true);
    expect(
      bootstrap.scripts.some(
        (script) => script.includes('env-browser:boot-main-ok:page-0') && script.includes('__bootMainOk'),
      ),
    ).toBe(true);
    const bootText = bootstrap.scripts.join('\n');
    expect(bootText).not.toContain('__bootEnd');
    expect(bootText).not.toContain('__bootMainDeny');
    expect(bootText).not.toContain('__bootDisabled');
    expect(harness.bootstrap({ url: 'https://example.com/page' }, 999)).toEqual({ scripts: [] });
    expect(harness.bootstrap({ url: 'javascript:alert(1)' }, 621)).toEqual({ scripts: [] });
    expect(harness.bootstrap(null, 621)).toEqual({ scripts: [] });

    guest.emit('dom-ready');
    expect(guest.executed).toHaveLength(2);
    const executedCodes = guest.executed.map((entry) => entry.code).join('\n');
    expect(executedCodes).toContain('env-browser:boot-ok:page-1');
    expect(executedCodes).toContain('env-browser:mw-allow:page-0');
    expect(executedCodes).toContain('__mwAllow');
    expect(executedCodes).not.toContain('__bootStart');
    expect(executedCodes).not.toContain('__mwDeny');
    expect(executedCodes).not.toContain('__bootMainDeny');
    const log = readCapabilityLog(envRoot);
    expect(log).toContain('inject skipped capability=mw-deny version=1.0.0 page=0');
    expect(log).toContain('requires permission main-world');
    expect(log).toContain('inject skipped capability=boot-main-deny');
  });

  it('polls capability-reload.json, ignores unchanged or invalid requests and stops when off', async () => {
    const { harness, envRoot, stateDir, controller, runtimeApi } = setup({
      enabled: true,
      pollIntervalMs: 20,
    });
    await controller.ready;
    const win = harness.windows[0]!;
    writeCapability(
      envRoot,
      'demo',
      '1.0.0',
      {
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-end',
            world: 'isolated',
            js: 'page.js',
          },
        ],
      },
      { 'page.js': 'window.__demoPolls = 1;' },
    );
    activateCapability(envRoot, 'demo', '1.0.0');
    const guest = createFakeWebContents(701);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(701, guest);
    win.webContents.emit('did-attach-webview', {}, guest, {});
    guest.emit('dom-ready');
    expect(guest.executed).toHaveLength(1);

    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const reloadFile = join(stateDir, 'capability-reload.json');
    const capabilityLog = join(envRoot, 'apps', 'browser', 'logs', 'capability.log');
    const readLog = (): string => (existsSync(capabilityLog) ? readFileSync(capabilityLog, 'utf8') : '');
    const appliedCount = (text: string): number =>
      text.split('reload request applied capability=demo').length - 1;

    writeFileSync(reloadFile, '{broken');
    await waitFor(() => readLog().includes('reload request ignored: malformed JSON'));
    expect(guest.reloadCount).toBe(0);

    writeFileSync(reloadFile, `${JSON.stringify({ capabilityId: '../escape', nonce: 'bad-id' })}\n`);
    await waitFor(() => readLog().includes('invalid capabilityId'));
    expect(guest.reloadCount).toBe(0);

    writeFileSync(reloadFile, `${JSON.stringify({ capabilityId: 'missing-cap', nonce: 'missing-1' })}\n`);
    await waitFor(() => readLog().includes('capability=missing-cap not installed'));
    expect(guest.reloadCount).toBe(0);

    const firstRequest = {
      schemaVersion: 1,
      capabilityId: 'demo',
      requestedAt: new Date().toISOString(),
      nonce: 'nonce-1',
    };
    writeFileSync(reloadFile, `${JSON.stringify(firstRequest)}\n`);
    await waitFor(() => guest.reloadCount === 1);
    expect(appliedCount(readLog())).toBe(1);

    writeFileSync(reloadFile, `${JSON.stringify(firstRequest)}\n`);
    await sleep(60);
    expect(guest.reloadCount).toBe(1);
    expect(appliedCount(readLog())).toBe(1);

    writeFileSync(reloadFile, `${JSON.stringify({ ...firstRequest, nonce: 'nonce-2' })}\n`);
    await waitFor(() => guest.reloadCount === 2);
    expect(appliedCount(readLog())).toBe(2);

    runtimeApi.apply(computeState({ [UNIT]: false }, {}, CATALOG));
    expect(controller.hasLiveWindow()).toBe(false);
    writeFileSync(reloadFile, `${JSON.stringify({ ...firstRequest, nonce: 'nonce-3' })}\n`);
    await sleep(80);
    expect(guest.reloadCount).toBe(2);
    expect(appliedCount(readLog())).toBe(2);
  });

  it('does not poll capability-reload.json while the unit is off', async () => {
    const { envRoot, stateDir, controller } = setup({ enabled: false, pollIntervalMs: 20 });
    await controller.ready;
    expect(existsSync(envRoot)).toBe(false);
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(stateDir, 'capability-reload.json'),
      `${JSON.stringify({
        schemaVersion: 1,
        capabilityId: 'demo',
        requestedAt: new Date().toISOString(),
        nonce: 'off-1',
      })}\n`,
    );
    await sleep(80);
    expect(existsSync(join(envRoot, 'apps', 'browser', 'logs', 'capability.log'))).toBe(false);
  });
});

describe('env-browser app bridge and session tabs', () => {
  it('asks for a workspace, spawns ZCode with --open-workspace and handles cancel and missing config', async () => {
    const dialogCalls: Array<{ target: unknown; options: unknown }> = [];
    const spawnCalls: Array<{
      command: string;
      args: readonly string[];
      options: { detached: boolean; stdio: 'ignore'; env: Record<string, string | undefined> };
    }> = [];
    let unrefCalls = 0;
    const { harness, controller } = setup({
      enabled: true,
      zcodeExecPath: '/opt/ZCode/zcode',
      showOpenDialog: (target, options) => {
        dialogCalls.push({ target, options });
        return Promise.resolve({ canceled: false, filePaths: ['/home/me/project'] });
      },
      zcodeSpawn: (command, args, options) => {
        spawnCalls.push({ command, args, options });
        return {
          pid: 4321,
          unref() {
            unrefCalls += 1;
          },
        };
      },
    });
    await controller.ready;
    expect(harness.windows).toHaveLength(1);
    const result = await (harness.call('app', 'openSessionHere', [
      { url: 'https://page.example/' },
    ]) as Promise<unknown>);
    expect(result).toEqual({ ok: true, workspacePath: '/home/me/project' });
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0]!.target).toBe(harness.windows[0]);
    expect(dialogCalls[0]!.options).toEqual({
      title: '选择工作区',
      properties: ['openDirectory', 'createDirectory'],
    });
    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0]!.command).toBe('/opt/ZCode/zcode');
    expect(spawnCalls[0]!.args).toEqual(['--open-workspace', '/home/me/project']);
    expect(spawnCalls[0]!.options.detached).toBe(true);
    expect(spawnCalls[0]!.options.stdio).toBe('ignore');
    expect(spawnCalls[0]!.options.env).toBe(process.env);
    expect(unrefCalls).toBe(1);

    let canceledDialogs = 0;
    let canceledSpawns = 0;
    const canceled = setup({
      enabled: true,
      zcodeExecPath: '/opt/ZCode/zcode',
      showOpenDialog: () => {
        canceledDialogs += 1;
        return Promise.resolve({ canceled: true, filePaths: ['/ignored'] });
      },
      zcodeSpawn: () => {
        canceledSpawns += 1;
        return undefined;
      },
    });
    await canceled.controller.ready;
    await expect(canceled.harness.call('app', 'openSessionHere', [{}]) as Promise<unknown>).resolves.toEqual({
      ok: false,
      canceled: true,
    });
    expect(canceledDialogs).toBe(1);
    expect(canceledSpawns).toBe(0);

    const missing = setup({ enabled: true });
    await missing.controller.ready;
    await expect(missing.harness.call('app', 'openSessionHere', [{}]) as Promise<unknown>).rejects.toThrow(
      /ZCode 可执行文件路径/,
    );

    const relative = setup({
      enabled: true,
      zcodeExecPath: '/opt/ZCode/zcode',
      showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: ['relative/workspace'] }),
      zcodeSpawn: () => undefined,
    });
    await relative.controller.ready;
    await expect(relative.harness.call('app', 'openSessionHere', [{}]) as Promise<unknown>).rejects.toThrow(
      /工作区路径无效/,
    );
  });

  it('merges reported session tabs without persisting or closing them', async () => {
    const { harness, controller, stateDir } = setup({
      enabled: true,
      sessionTabsPollIntervalMs: 20,
    });
    await controller.ready;
    expect(harness.windows).toHaveLength(1);
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const reportFile = join(stateDir, 'session-tabs.json');
    const writeReport = (payload: unknown) =>
      writeFileSync(reportFile, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
    const userTab = harness.call('tabs', 'create', [
      { url: 'https://user.example/', activate: true },
    ]) as EnvBrowserTabInfo;
    writeReport({
      schemaVersion: 1,
      updatedAt: Date.now(),
      activeTabId: 'b1',
      workspaceKey: '/proj',
      ownerTaskId: 'sess-1',
      tabs: [
        {
          id: 'b1',
          owner: 'session',
          sessionId: 'sess-1',
          ownerTaskId: 'sess-1',
          title: 'Session B',
          url: 'https://session.example/b',
          sessionTitle: '会话甲',
        },
        {
          id: 'u2',
          owner: 'session',
          sessionId: 'sess-1',
          ownerTaskId: 'sess-1',
          title: 'Session U',
          url: 'javascript:alert(1)',
        },
      ],
    });
    await waitFor(() => fakeTabs(harness).tabs.some((tab) => tab.id === 'session:b1'));
    const merged = fakeTabs(harness);
    expect(merged.tabs.find((tab) => tab.id === 'session:b1')).toMatchObject({
      owner: 'session',
      url: 'https://session.example/b',
      title: 'Session B',
      sessionId: 'sess-1',
      sessionTitle: '会话甲',
      loading: false,
      delivered: false,
    });
    expect(merged.tabs.find((tab) => tab.id === 'session:u2')!.url).toBe('');
    expect(merged.tabs.find((tab) => tab.id === userTab.id)!.owner).toBe('user');

    expect(harness.call('tabs', 'activate', ['session:b1'])).toEqual({ ok: true });
    expect(fakeTabs(harness).activeTabId).toBe('session:b1');
    expect(() => harness.call('tabs', 'close', ['session:b1'])).toThrow(/会话标签不可关闭/);
    expect(harness.call('tabs', 'navigate', ['session:b1', 'https://local.example/'])).toEqual({
      ok: true,
    });
    expect(fakeTabs(harness).tabs.find((tab) => tab.id === 'session:b1')!.url).toBe('https://local.example/');
    const stored = JSON.parse(readFileSync(join(stateDir, 'tabs.json'), 'utf8')) as {
      activeTabId: string | null;
      tabs: Array<{ id: string }>;
    };
    expect(stored.tabs.map((tab) => tab.id)).toEqual([userTab.id]);
    expect(stored.activeTabId).toBe(userTab.id);
    expect(JSON.stringify(stored)).not.toContain('session:');

    writeReport({
      schemaVersion: 1,
      updatedAt: Date.now(),
      activeTabId: null,
      workspaceKey: '/proj',
      ownerTaskId: 'sess-1',
      tabs: [
        {
          id: 'b3',
          owner: 'session',
          sessionId: 'sess-1',
          ownerTaskId: 'sess-1',
          title: 'Session B3',
          url: 'https://session.example/b3',
        },
      ],
    });
    await waitFor(() => !fakeTabs(harness).tabs.some((tab) => tab.id === 'session:b1'));
    const after = fakeTabs(harness);
    expect(after.tabs.some((tab) => tab.id === 'session:b3')).toBe(true);
    expect(after.activeTabId).toBe(userTab.id);
    const changed = harness.windows[0]!.webContents.sent.filter(
      (entry) => entry.channel === ENV_BROWSER_IPC.tabsChanged,
    );
    expect(changed.length).toBeGreaterThan(0);
    expect(
      (changed.at(-1)!.payload as EnvBrowserTabsPayload).tabs.some((tab) => tab.id === 'session:b3'),
    ).toBe(true);
    controller.closeWindow();
  });
});

describe('env-browser background services', () => {
  it('runs manifest.background in a vm sandbox and restarts on reload, rollback and enable', async () => {
    const { harness, envRoot, stateDir, controller } = setup({
      enabled: true,
      defaultBrowser: false,
    });
    writeCapability(
      envRoot,
      'worker',
      '2.0.0',
      { background: 'bg.js', permissions: ['storage'] },
      {
        'bg.js': [
          "cap.log('v2-start', typeof require, typeof process, typeof Buffer, typeof URL);",
          "cap.storage.set('version', '2');",
          'var n = 0;',
          'setInterval(function () { n += 1; cap.storage.set("v2ticks", n); }, 15);',
        ].join('\n'),
      },
    );
    writeCapability(
      envRoot,
      'worker',
      '1.0.0',
      { background: 'bg.js', permissions: ['storage'] },
      {
        'bg.js': [
          "cap.storage.set('version', '1');",
          'var n = 0;',
          'setInterval(function () { n += 1; cap.storage.set("v1ticks", n); }, 15);',
        ].join('\n'),
      },
    );
    activateCapability(envRoot, 'worker', '2.0.0', ['1.0.0']);
    await controller.ready;
    await waitFor(() =>
      readCapabilityLog(envRoot).includes('v2-start undefined undefined undefined function'),
    );
    expect(readCapabilityLog(envRoot)).toContain('background started capability=worker version=2.0.0');
    await waitFor(() => readStoredValues(stateDir, 'worker')['version'] === '2');
    await waitFor(() => Number(readStoredValues(stateDir, 'worker')['v2ticks'] ?? 0) >= 1);

    const versionFile = join(
      envRoot,
      'apps',
      'browser',
      'capabilities',
      'worker',
      'versions',
      '2.0.0',
      'bg.js',
    );
    writeFileSync(
      versionFile,
      [
        "cap.storage.set('version', '2-reloaded');",
        'var n = 0;',
        'setInterval(function () { n += 1; cap.storage.set("reloadedTicks", n); }, 15);',
      ].join('\n'),
    );
    await harness.call('capabilities', 'reload', ['worker']);
    await waitFor(() => readStoredValues(stateDir, 'worker')['version'] === '2-reloaded');
    await waitFor(() => Number(readStoredValues(stateDir, 'worker')['reloadedTicks'] ?? 0) >= 1);
    const oldV2Ticks = Number(readStoredValues(stateDir, 'worker')['v2ticks'] ?? 0);
    await sleep(50);
    expect(Number(readStoredValues(stateDir, 'worker')['v2ticks'] ?? 0)).toBe(oldV2Ticks);

    await harness.call('capabilities', 'rollback', ['worker']);
    await waitFor(() => readStoredValues(stateDir, 'worker')['version'] === '1');
    await waitFor(() => Number(readStoredValues(stateDir, 'worker')['v1ticks'] ?? 0) >= 1);
    const reloadedTicks = Number(readStoredValues(stateDir, 'worker')['reloadedTicks'] ?? 0);
    await sleep(50);
    expect(Number(readStoredValues(stateDir, 'worker')['reloadedTicks'] ?? 0)).toBe(reloadedTicks);

    await harness.call('capabilities', 'setEnabled', ['worker', false]);
    const ticksAtDisable = Number(readStoredValues(stateDir, 'worker')['v1ticks'] ?? 0);
    await sleep(50);
    expect(Number(readStoredValues(stateDir, 'worker')['v1ticks'] ?? 0)).toBe(ticksAtDisable);
    await harness.call('capabilities', 'setEnabled', ['worker', true]);
    await waitFor(() => Number(readStoredValues(stateDir, 'worker')['v1ticks'] ?? 0) > ticksAtDisable);

    const ticksBeforeRemove = Number(readStoredValues(stateDir, 'worker')['v1ticks'] ?? 0);
    await harness.call('capabilities', 'remove', ['worker']);
    await sleep(50);
    expect(Number(readStoredValues(stateDir, 'worker')['v1ticks'] ?? 0)).toBe(ticksBeforeRemove);
  }, 30_000);

  it('denies background APIs without permissions and isolates script failures', async () => {
    const { harness, envRoot, stateDir, controller } = setup({
      enabled: true,
      defaultBrowser: false,
    });
    writeCapability(
      envRoot,
      'bg-denied',
      '1.0.0',
      { background: 'bg.js', permissions: [] },
      {
        'bg.js': [
          'cap.storage.set("blocked", 1).catch(function (error) { cap.log("denied-code:" + error.code); });',
          'cap.notify("nope").catch(function (error) { cap.log("notify-code:" + error.code); });',
          'cap.sendMessage("nope").catch(function (error) { cap.log("message-code:" + error.code); });',
          'cap.bookmarks.list().catch(function (error) { cap.log("bookmarks-code:" + error.code); });',
          'cap.history.search("x").catch(function (error) { cap.log("history-code:" + error.code); });',
        ].join('\n'),
      },
    );
    writeCapability(
      envRoot,
      'bg-bad',
      '1.0.0',
      { background: 'bad.js', permissions: [] },
      { 'bad.js': "throw new Error('sync-boom');" },
    );
    writeCapability(
      envRoot,
      'bg-timer-bad',
      '1.0.0',
      { background: 'timer.js', permissions: [] },
      { 'timer.js': "setTimeout(function () { throw new Error('timer-boom'); }, 0);" },
    );
    writeCapability(
      envRoot,
      'bg-unhandled',
      '1.0.0',
      { background: 'unhandled.js', permissions: [] },
      { 'unhandled.js': "cap.storage.get('x');" },
    );
    writeCapability(
      envRoot,
      'bg-reject',
      '1.0.0',
      { background: 'reject.js', permissions: [] },
      {
        'reject.js': [
          "Promise.reject(new Error('promise-boom'));",
          "Promise.resolve().then(function () { throw new Error('then-boom'); });",
        ].join('\n'),
      },
    );
    activateCapability(envRoot, 'bg-denied', '1.0.0');
    activateCapability(envRoot, 'bg-bad', '1.0.0');
    activateCapability(envRoot, 'bg-timer-bad', '1.0.0');
    activateCapability(envRoot, 'bg-unhandled', '1.0.0');
    activateCapability(envRoot, 'bg-reject', '1.0.0');
    await controller.ready;
    await waitFor(() => {
      const log = readCapabilityLog(envRoot);
      return (
        log.includes('denied-code:not-permitted') &&
        log.includes('notify-code:not-permitted') &&
        log.includes('message-code:not-permitted') &&
        log.includes('bookmarks-code:not-permitted') &&
        log.includes('history-code:not-permitted') &&
        log.includes('sync-boom') &&
        log.includes('timer-boom') &&
        log.includes('promise-boom') &&
        log.includes('then-boom') &&
        log.includes('capability lacks permission: storage')
      );
    });
    expect(existsSync(join(stateDir, 'capability-storage', 'bg-denied.json'))).toBe(false);
    expect(existsSync(join(stateDir, 'bookmarks.json'))).toBe(false);
    expect(existsSync(join(stateDir, 'history.json'))).toBe(false);
    expect(controller.hasLiveWindow()).toBe(true);
    const listed = (await harness.call('tabs', 'list')) as EnvBrowserTabsPayload;
    expect(listed).toEqual({ tabs: [], activeTabId: null });
  }, 30_000);
});

describe('env-browser bookmarks, history and passwords', () => {
  it('persists bookmarks, imports Netscape HTML and exports it', async () => {
    const { harness, stateDir, controller } = setup({ enabled: true });
    await controller.ready;
    const root = (await harness.call('bookmarks', 'getTree')) as {
      id: string;
      title: string;
      kind: string;
      children: Array<Record<string, unknown>>;
    };
    expect(root).toMatchObject({ id: 'root', kind: 'folder' });
    expect(root.children).toEqual([]);

    const bookmark = (await harness.call('bookmarks', 'add', [
      { parentId: 'root', title: 'Example', url: 'https://example.com/' },
    ])) as Record<string, unknown>;
    expect(bookmark).toMatchObject({ kind: 'bookmark', title: 'Example', url: 'https://example.com/' });
    const folder = (await harness.call('bookmarks', 'addFolder', [
      { parentId: 'root', title: 'Docs' },
    ])) as Record<string, unknown>;
    expect(folder).toMatchObject({ kind: 'folder', title: 'Docs' });
    const nested = (await harness.call('bookmarks', 'add', [
      { parentId: folder.id, title: 'Nested', url: 'https://nested.example/' },
    ])) as Record<string, unknown>;
    const addedViaKind = (await harness.call('bookmarks', 'add', [
      { parentId: 'root', title: 'Folder via add', kind: 'folder' },
    ])) as Record<string, unknown>;
    expect(addedViaKind).toMatchObject({ kind: 'folder', title: 'Folder via add' });

    const updated = (await harness.call('bookmarks', 'update', [
      bookmark.id,
      { title: 'Example Renamed', url: 'https://example.org/' },
    ])) as Record<string, unknown>;
    expect(updated).toMatchObject({ id: bookmark.id, title: 'Example Renamed', url: 'https://example.org/' });

    const html = (await harness.call('bookmarks', 'exportHtml')) as string;
    expect(html).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
    expect(html).toContain('https://example.org/');
    expect(html).toContain('Nested');

    const importHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>Imported</H3>
  <DL><p>
    <DT><A HREF="https://ff.example/">Firefox Item</A>
  </DL><p>
  <DT><A HREF="https://ff-root.example/">Root FF</A>
</DL><p>
`;
    const imported = (await harness.call('bookmarks', 'importFirefoxHtml', [importHtml])) as {
      ok: boolean;
      imported: number;
    };
    expect(imported).toEqual({ ok: true, imported: 2 });
    const treeAfter = (await harness.call('bookmarks', 'getTree')) as {
      children: Array<Record<string, unknown>>;
    };
    expect(JSON.stringify(treeAfter)).toContain('Firefox Item');
    expect(JSON.stringify(treeAfter)).toContain('Root FF');
    const exportedAgain = (await harness.call('bookmarks', 'exportHtml')) as string;
    expect(exportedAgain).toContain('https://ff.example/');
    expect(exportedAgain).toContain('Imported');

    await harness.call('bookmarks', 'remove', [nested.id]);
    const treeAfterRemove = (await harness.call('bookmarks', 'getTree')) as {
      children: Array<Record<string, unknown>>;
    };
    expect(JSON.stringify(treeAfterRemove)).not.toContain('https://nested.example/');
    expect(existsSync(join(stateDir, 'bookmarks.json'))).toBe(true);
    const stored = JSON.parse(readFileSync(join(stateDir, 'bookmarks.json'), 'utf8')) as {
      schemaVersion: number;
      root: { id: string };
    };
    expect(stored.schemaVersion).toBe(1);
    expect(stored.root.id).toBe('root');
  });

  it('encrypts the password vault, handles wrong passphrases and imports/exports JSON', async () => {
    const { harness, stateDir, controller } = setup({ enabled: true });
    await controller.ready;
    expect(await harness.call('passwords', 'status')).toEqual({ unlocked: false });
    expect(() => harness.call('passwords', 'list')).toThrow(/密码库已锁定/);

    expect(await harness.call('passwords', 'unlock', ['secret-pass'])).toEqual({ ok: true });
    expect(await harness.call('passwords', 'status')).toEqual({ unlocked: true });
    const added = (await harness.call('passwords', 'add', [
      { origin: 'https://example.com/login', username: 'alice', password: 'p1', notes: 'first' },
    ])) as { id: string; origin: string; username: string; password: string; notes?: string };
    expect(added).toMatchObject({
      origin: 'https://example.com',
      username: 'alice',
      password: 'p1',
      notes: 'first',
    });
    const listed = (await harness.call('passwords', 'list', ['example'])) as Array<{ id: string }>;
    expect(listed.map((entry) => entry.id)).toEqual([added.id]);

    const updated = (await harness.call('passwords', 'update', [
      added.id,
      { password: 'p2', notes: null, username: 'alice2' },
    ])) as { username: string; password: string; notes?: string };
    expect(updated.username).toBe('alice2');
    expect(updated.password).toBe('p2');
    expect(updated.notes).toBeUndefined();

    const exported = (await harness.call('passwords', 'exportJson')) as string;
    expect(JSON.parse(exported)).toMatchObject({
      schemaVersion: 1,
      entries: [{ id: added.id, username: 'alice2', password: 'p2' }],
    });
    const vaultFile = join(stateDir, 'passwords.vault');
    expect(existsSync(vaultFile)).toBe(true);
    expect(readFileSync(vaultFile, 'utf8')).not.toContain('"p2"');
    expect(statSync(vaultFile).mode & 0o777).toBe(0o600);

    expect(await harness.call('passwords', 'lock')).toEqual({ ok: true });
    expect(await harness.call('passwords', 'status')).toEqual({ unlocked: false });
    const wrong = (await harness.call('passwords', 'unlock', ['wrong-pass'])) as {
      ok: boolean;
      error?: string;
    };
    expect(wrong.ok).toBe(false);
    expect(wrong.error).toBeTruthy();
    expect(await harness.call('passwords', 'status')).toEqual({ unlocked: false });
    expect(await harness.call('passwords', 'unlock', ['secret-pass'])).toEqual({ ok: true });

    const importText = JSON.stringify({
      schemaVersion: 1,
      entries: [
        {
          id: 'imported-1',
          origin: 'https://second.example',
          username: 'bob',
          password: 'b1',
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: 'imported-2',
          origin: 'https://example.com',
          username: 'alice2',
          password: 'dup',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });
    const importResult = (await harness.call('passwords', 'importJson', [importText])) as {
      ok: boolean;
      imported: number;
      added: number;
      total: number;
    };
    expect(importResult).toMatchObject({ ok: true, imported: 2, added: 1, total: 2 });
    const afterImport = (await harness.call('passwords', 'list')) as Array<{
      origin: string;
      username: string;
      password: string;
    }>;
    expect(afterImport).toHaveLength(2);
    expect(afterImport.some((entry) => entry.username === 'bob' && entry.password === 'b1')).toBe(true);
    expect(afterImport.some((entry) => entry.username === 'alice2' && entry.password === 'p2')).toBe(true);

    await harness.call('passwords', 'remove', [added.id]);
    const afterRemove = (await harness.call('passwords', 'list')) as Array<{ username: string }>;
    expect(afterRemove.map((entry) => entry.username)).toEqual(['bob']);
    expect(() => harness.call('passwords', 'unlock', ['wrong-again'])).not.toThrow();
  });
});

interface StoredBookmarkNode {
  kind: string;
  title: string;
  url?: string;
  children?: StoredBookmarkNode[];
}

function findStoredFolder(node: StoredBookmarkNode, title: string): StoredBookmarkNode | null {
  if (node.kind === 'folder' && node.title === title) return node;
  for (const child of node.children ?? []) {
    if (child.kind !== 'folder') continue;
    const found = findStoredFolder(child, title);
    if (found) return found;
  }
  return null;
}

function countStoredBookmarks(node: StoredBookmarkNode): number {
  let count = node.kind === 'bookmark' ? 1 : 0;
  for (const child of node.children ?? []) count += countStoredBookmarks(child);
  return count;
}

describe('env-browser Firefox local import', () => {
  function writeProfilesIni(home: string): { defaultPath: string; otherPath: string } {
    const root = join(home, '.mozilla', 'firefox');
    const defaultPath = join(root, 'ab12.default');
    const otherPath = join(root, 'cd34.other');
    mkdirSync(defaultPath, { recursive: true });
    mkdirSync(otherPath, { recursive: true });
    writeFileSync(
      join(root, 'profiles.ini'),
      [
        '[Profile0]',
        'Name=default',
        'IsRelative=1',
        'Path=ab12.default',
        'Default=1',
        '[Profile1]',
        'Name=other',
        'IsRelative=1',
        'Path=cd34.other',
        '',
      ].join('\n'),
    );
    return { defaultPath, otherPath };
  }

  function fakeFirefoxRunner(payloads: {
    bookmarks?: unknown;
    history?: unknown;
    logins?: unknown;
  }): FirefoxRunner {
    return (script) => {
      let payload: unknown = { ok: true, records: [] };
      if (script.includes('moz_bookmarks')) payload = payloads.bookmarks ?? payload;
      else if (script.includes('logins.json')) payload = payloads.logins ?? payload;
      else if (script.includes('moz_places')) payload = payloads.history ?? payload;
      return { status: 0, stdout: JSON.stringify(payload), stderr: '' };
    };
  }

  it('imports Firefox profile bookmarks into bookmarks.json with folders and dedupe', async () => {
    const firefoxHome = tempDir();
    const { defaultPath } = writeProfilesIni(firefoxHome);
    const runner = fakeFirefoxRunner({
      bookmarks: {
        ok: true,
        records: [
          {
            title: 'First',
            url: 'https://ff.example/a',
            folderPath: ['Bookmarks Toolbar', 'Work'],
            addedAt: 1000,
            updatedAt: 2000,
          },
          {
            title: 'Duplicate',
            url: 'https://ff.example/a',
            folderPath: ['Other'],
            addedAt: 3000,
            updatedAt: 4000,
          },
          {
            title: 'Second',
            url: 'https://ff.example/b',
            folderPath: ['Bookmarks Toolbar', 'Work'],
            addedAt: 5000,
            updatedAt: 6000,
          },
        ],
      },
    });
    const { harness, stateDir, controller } = setup({
      enabled: true,
      firefoxHome,
      firefoxRunner: runner,
    });
    await controller.ready;
    const first = (await harness.call('bookmarks', 'importFirefoxProfile')) as {
      ok: boolean;
      imported: number;
      profile: string;
    };
    expect(first).toEqual({ ok: true, imported: 2, profile: defaultPath });
    const stored = JSON.parse(readFileSync(join(stateDir, 'bookmarks.json'), 'utf8')) as {
      root: StoredBookmarkNode;
    };
    const toolbar = stored.root.children?.find(
      (node) => node.kind === 'folder' && node.title === 'Bookmarks Toolbar',
    );
    expect(toolbar).toBeTruthy();
    const work = toolbar?.children?.find((node) => node.kind === 'folder' && node.title === 'Work');
    expect(work?.children?.map((node) => node.url)).toEqual(['https://ff.example/a', 'https://ff.example/b']);
    expect(work?.children?.map((node) => node.title)).toEqual(['First', 'Second']);
    expect(findStoredFolder(stored.root, 'Other')).toBeNull();

    const again = (await harness.call('bookmarks', 'importFirefoxProfile')) as {
      ok: boolean;
      imported: number;
      profile: string;
    };
    expect(again).toEqual({ ok: true, imported: 0, profile: defaultPath });
    const storedAgain = JSON.parse(readFileSync(join(stateDir, 'bookmarks.json'), 'utf8')) as {
      root: StoredBookmarkNode;
    };
    expect(countStoredBookmarks(storedAgain.root)).toBe(2);
  });

  it('lists Firefox profiles from an injected home without leaking internal fields', async () => {
    const firefoxHome = tempDir();
    const { defaultPath, otherPath } = writeProfilesIni(firefoxHome);
    const { harness, controller } = setup({ enabled: true, firefoxHome });
    await controller.ready;
    const profiles = (await harness.call('bookmarks', 'listFirefoxProfiles')) as Array<{
      name: string;
      path: string;
      isDefault: boolean;
    }>;
    expect(profiles).toEqual([
      { name: 'default', path: defaultPath, isDefault: true },
      { name: 'other', path: otherPath, isDefault: false },
    ]);
    expect(Object.keys(profiles[0]!).sort()).toEqual(['isDefault', 'name', 'path']);
  });

  it('imports Firefox history, merging visitCount and lastVisitAt and searching', async () => {
    let records = [
      {
        url: 'https://history.example/page',
        title: 'Old title',
        visitCount: 3,
        lastVisitAt: 1_700_000_000_000,
      },
    ];
    const runner: FirefoxRunner = (script) => {
      let payload: unknown = { ok: true, records: [] };
      if (script.includes('moz_places') && !script.includes('moz_bookmarks')) {
        payload = { ok: true, records };
      }
      return { status: 0, stdout: JSON.stringify(payload), stderr: '' };
    };
    const profileDir = join(tempDir(), 'ff-history-profile');
    const { harness, controller } = setup({
      enabled: true,
      firefoxHome: tempDir(),
      firefoxRunner: runner,
    });
    await controller.ready;
    expect(await harness.call('history', 'importFirefoxProfile', [profileDir])).toEqual({
      ok: true,
      imported: 1,
    });
    const firstSearch = (await harness.call('history', 'search', ['history.example', 10])) as Array<{
      url: string;
      title: string;
      visitCount: number;
      lastVisitAt: number;
    }>;
    expect(firstSearch).toHaveLength(1);
    expect(firstSearch[0]).toMatchObject({
      url: 'https://history.example/page',
      title: 'Old title',
      visitCount: 3,
      lastVisitAt: 1_700_000_000_000,
    });

    records = [
      {
        url: 'https://history.example/page',
        title: 'New title',
        visitCount: 2,
        lastVisitAt: 1_700_000_005_000,
      },
    ];
    expect(await harness.call('history', 'importFirefoxProfile', [profileDir])).toEqual({
      ok: true,
      imported: 1,
    });
    const merged = (await harness.call('history', 'search', ['history.example', 10])) as Array<{
      url: string;
      title: string;
      visitCount: number;
      lastVisitAt: number;
    }>;
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      url: 'https://history.example/page',
      title: 'New title',
      visitCount: 5,
      lastVisitAt: 1_700_000_005_000,
    });
  });

  it('imports Firefox logins into the encrypted vault only after unlock', async () => {
    let logins = [{ origin: 'https://login.example', username: 'alice', password: 'pw-one' }];
    const runner: FirefoxRunner = (script) => {
      let payload: unknown = { ok: true, records: [] };
      if (script.includes('logins.json')) payload = { ok: true, records: logins };
      return { status: 0, stdout: JSON.stringify(payload), stderr: '' };
    };
    const profileDir = join(tempDir(), 'ff-logins-profile');
    const { harness, stateDir, controller } = setup({
      enabled: true,
      firefoxHome: tempDir(),
      firefoxRunner: runner,
    });
    await controller.ready;
    expect(() => harness.call('passwords', 'importFirefoxProfile', [profileDir])).toThrow(/密码库已锁定/);
    expect(await harness.call('passwords', 'unlock', ['vault-pass'])).toEqual({ ok: true });
    expect(await harness.call('passwords', 'importFirefoxProfile', [profileDir])).toEqual({
      ok: true,
      imported: 1,
      skipped: 0,
    });
    const vaultFile = join(stateDir, 'passwords.vault');
    expect(existsSync(vaultFile)).toBe(true);
    const vaultText = readFileSync(vaultFile, 'utf8');
    expect(vaultText).not.toContain('pw-one');
    expect(vaultText).not.toContain('login.example');
    const beforeLock = (await harness.call('passwords', 'list')) as Array<{
      id: string;
      origin: string;
      username: string;
      password: string;
      createdAt: number;
      updatedAt: number;
    }>;
    expect(beforeLock).toHaveLength(1);
    expect(beforeLock[0]).toMatchObject({
      origin: 'https://login.example',
      username: 'alice',
      password: 'pw-one',
    });
    const original = beforeLock[0]!;

    expect(await harness.call('passwords', 'lock')).toEqual({ ok: true });
    expect(await harness.call('passwords', 'status')).toEqual({ unlocked: false });
    expect(await harness.call('passwords', 'unlock', ['vault-pass'])).toEqual({ ok: true });
    const afterUnlock = (await harness.call('passwords', 'list')) as Array<{
      id: string;
      createdAt: number;
      password: string;
    }>;
    expect(afterUnlock).toHaveLength(1);
    expect(afterUnlock[0]).toMatchObject({
      id: original.id,
      createdAt: original.createdAt,
      password: 'pw-one',
    });

    logins = [{ origin: 'https://login.example', username: 'alice', password: 'pw-two' }];
    expect(await harness.call('passwords', 'importFirefoxProfile', [profileDir])).toEqual({
      ok: true,
      imported: 0,
      skipped: 1,
    });
    const updated = (await harness.call('passwords', 'list')) as Array<{
      id: string;
      createdAt: number;
      password: string;
    }>;
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      id: original.id,
      createdAt: original.createdAt,
      password: 'pw-two',
    });
  });

  it('reports master password, runner failures and malformed output as readable errors', async () => {
    const firefoxHome = tempDir();
    const profileDir = join(tempDir(), 'ff-errors');
    let mode: 'master' | 'bad-json' | 'exit' | 'throw' = 'master';
    const runner: FirefoxRunner = (script) => {
      if (mode === 'throw') throw new Error('spawn exploded');
      if (mode === 'exit') return { status: 2, stdout: '', stderr: 'python3: not found' };
      if (mode === 'bad-json') return { status: 0, stdout: 'not-json', stderr: '' };
      if (script.includes('logins.json')) {
        return {
          status: 0,
          stdout: JSON.stringify({ ok: false, error: 'master-password-required' }),
          stderr: '',
        };
      }
      return { status: 0, stdout: JSON.stringify({ ok: true, records: [] }), stderr: '' };
    };
    const { harness, controller } = setup({
      enabled: true,
      firefoxHome,
      firefoxRunner: runner,
    });
    await controller.ready;
    expect(await harness.call('passwords', 'unlock', ['vault-pass'])).toEqual({ ok: true });
    expect(() => harness.call('passwords', 'importFirefoxProfile', [profileDir])).toThrow(
      /master-password-required/,
    );

    mode = 'bad-json';
    expect(() => harness.call('bookmarks', 'importFirefoxProfile', [profileDir])).toThrow(/invalid JSON/);
    mode = 'exit';
    expect(() => harness.call('history', 'importFirefoxProfile', [profileDir])).toThrow(
      /status 2|python3: not found/,
    );
    mode = 'throw';
    expect(() => harness.call('bookmarks', 'importFirefoxProfile', [profileDir])).toThrow(/runner failed/);
  });

  it('returns a readable error when no Firefox profile exists', async () => {
    const { harness, controller } = setup({
      enabled: true,
      firefoxHome: tempDir(),
      firefoxRunner: fakeFirefoxRunner({}),
    });
    await controller.ready;
    expect(() => harness.call('bookmarks', 'importFirefoxProfile')).toThrow(/未找到 Firefox 配置文件/);
    expect(() => harness.call('history', 'importFirefoxProfile')).toThrow(/未找到 Firefox 配置文件/);
    expect(harness.call('bookmarks', 'listFirefoxProfiles')).toEqual([]);
  });
});

interface IpcResponseRecord {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string };
}

function browserIpcTestPaths(stateDir: string) {
  const root = join(stateDir, 'browser-ipc');
  const requestsDir = join(root, 'requests');
  const responsesDir = join(root, 'responses');
  return {
    root,
    requestsDir,
    responsesDir,
    requestFile: (id: string) => join(requestsDir, `${id}.json`),
    responseFile: (id: string) => join(responsesDir, `${id}.json`),
  };
}

function writeIpcRequest(
  stateDir: string,
  id: string,
  action: string,
  params: Record<string, unknown> = {},
): string {
  const paths = browserIpcTestPaths(stateDir);
  mkdirSync(paths.requestsDir, { recursive: true, mode: 0o700 });
  const file = paths.requestFile(id);
  writeFileSync(file, `${JSON.stringify({ id, action, params, createdAt: new Date().toISOString() })}\n`, {
    mode: 0o600,
  });
  return file;
}

function writeRawIpcRequestFile(stateDir: string, name: string, content: string): string {
  const paths = browserIpcTestPaths(stateDir);
  mkdirSync(paths.requestsDir, { recursive: true, mode: 0o700 });
  const file = join(paths.requestsDir, name);
  writeFileSync(file, content, { mode: 0o600 });
  return file;
}

function readIpcResponse(stateDir: string, id: string): IpcResponseRecord | null {
  const file = browserIpcTestPaths(stateDir).responseFile(id);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')) as IpcResponseRecord;
}

async function waitForIpcResponse(
  stateDir: string,
  id: string,
  timeoutMs = 1500,
): Promise<IpcResponseRecord> {
  const started = Date.now();
  for (;;) {
    const response = readIpcResponse(stateDir, id);
    if (response !== null) return response;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for browser IPC response ${id}`);
    }
    await sleep(10);
  }
}

describe('env-browser browser IPC bridge', () => {
  it('serves bookmark and history requests through browser-ipc files', async () => {
    const { stateDir, controller } = setup({
      enabled: true,
      defaultBrowser: false,
      browserIpcPollIntervalMs: 20,
    });
    await controller.ready;
    const paths = browserIpcTestPaths(stateDir);
    expect(existsSync(paths.root)).toBe(true);
    expect(statSync(paths.root).mode & 0o777).toBe(0o700);
    expect(statSync(paths.requestsDir).mode & 0o777).toBe(0o700);
    expect(statSync(paths.responsesDir).mode & 0o777).toBe(0o700);

    const addRequest = writeIpcRequest(stateDir, 'req-bookmark-add', 'bookmarks.add', {
      title: 'Example',
      url: 'https://example.com/',
    });
    const added = await waitForIpcResponse(stateDir, 'req-bookmark-add');
    expect(added.ok).toBe(true);
    expect(added.result).toMatchObject({ kind: 'bookmark', title: 'Example', url: 'https://example.com/' });
    const bookmarkId = (added.result as { id: string }).id;
    expect(existsSync(addRequest)).toBe(false);
    expect(statSync(paths.responseFile('req-bookmark-add')).mode & 0o777).toBe(0o600);

    writeIpcRequest(stateDir, 'req-folder-add', 'bookmarks.addFolder', { title: 'Docs' });
    const folder = await waitForIpcResponse(stateDir, 'req-folder-add');
    expect(folder.ok).toBe(true);
    expect(folder.result).toMatchObject({ kind: 'folder', title: 'Docs' });
    const folderId = (folder.result as { id: string }).id;

    writeIpcRequest(stateDir, 'req-bookmark-update', 'bookmarks.update', {
      id: bookmarkId,
      title: 'Example Renamed',
      url: 'https://example.org/',
    });
    const updated = await waitForIpcResponse(stateDir, 'req-bookmark-update');
    expect(updated.ok).toBe(true);
    expect(updated.result).toMatchObject({
      id: bookmarkId,
      title: 'Example Renamed',
      url: 'https://example.org/',
    });

    writeIpcRequest(stateDir, 'req-bookmarks-list', 'bookmarks.list', {});
    const listed = await waitForIpcResponse(stateDir, 'req-bookmarks-list');
    expect(listed.ok).toBe(true);
    expect(JSON.stringify(listed.result)).toContain('Example Renamed');
    expect(JSON.stringify(listed.result)).toContain('Docs');

    writeIpcRequest(stateDir, 'req-export', 'bookmarks.exportHtml', {});
    const exported = await waitForIpcResponse(stateDir, 'req-export');
    expect(exported.ok).toBe(true);
    expect(exported.result).toContain('https://example.org/');
    expect(exported.result).toContain('Docs');

    const importHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>Imported</H3>
  <DL><p>
    <DT><A HREF="https://ff.example/">Firefox Item</A>
  </DL><p>
</DL><p>
`;
    writeIpcRequest(stateDir, 'req-import', 'bookmarks.importFirefoxHtml', { html: importHtml });
    const imported = await waitForIpcResponse(stateDir, 'req-import');
    expect(imported).toEqual({ id: 'req-import', ok: true, result: { ok: true, imported: 1 } });

    writeIpcRequest(stateDir, 'req-remove', 'bookmarks.remove', { id: folderId });
    const removed = await waitForIpcResponse(stateDir, 'req-remove');
    expect(removed).toEqual({ id: 'req-remove', ok: true, result: { ok: true } });
    expect(existsSync(paths.requestFile('req-remove'))).toBe(false);

    const historyEntry = {
      id: 'h-test',
      url: 'https://history.example/page',
      title: 'History Page',
      visitCount: 2,
      firstVisitAt: 1000,
      lastVisitAt: 2000,
    };
    writeFileSync(
      join(stateDir, 'history.json'),
      `${JSON.stringify({ schemaVersion: 1, entries: [historyEntry] })}\n`,
      { mode: 0o600 },
    );
    writeIpcRequest(stateDir, 'req-history-search', 'history.search', {
      query: 'history.example',
      limit: 5,
    });
    const history = await waitForIpcResponse(stateDir, 'req-history-search');
    expect(history.ok).toBe(true);
    expect(history.result).toEqual([historyEntry]);

    writeIpcRequest(stateDir, 'req-history-remove', 'history.remove', {
      target: 'https://history.example/page',
    });
    const historyRemoved = await waitForIpcResponse(stateDir, 'req-history-remove');
    expect(historyRemoved).toEqual({ id: 'req-history-remove', ok: true, result: { ok: true } });
    writeIpcRequest(stateDir, 'req-history-search-empty', 'history.search', {});
    const emptyHistory = await waitForIpcResponse(stateDir, 'req-history-search-empty');
    expect(emptyHistory).toEqual({ id: 'req-history-search-empty', ok: true, result: [] });

    writeFileSync(
      join(stateDir, 'history.json'),
      `${JSON.stringify({ schemaVersion: 1, entries: [historyEntry] })}\n`,
      { mode: 0o600 },
    );
    writeIpcRequest(stateDir, 'req-history-clear', 'history.clear', {});
    const cleared = await waitForIpcResponse(stateDir, 'req-history-clear');
    expect(cleared).toEqual({ id: 'req-history-clear', ok: true, result: { ok: true } });
    expect(JSON.parse(readFileSync(join(stateDir, 'history.json'), 'utf8'))).toEqual({
      schemaVersion: 1,
      entries: [],
    });
  }, 30_000);

  it('serves password vault requests, enforces locking and never logs secrets', async () => {
    const { stateDir, envRoot, controller } = setup({
      enabled: true,
      defaultBrowser: false,
      browserIpcPollIntervalMs: 20,
    });
    await controller.ready;
    const paths = browserIpcTestPaths(stateDir);

    writeIpcRequest(stateDir, 'pw-status', 'passwords.status', {});
    expect(await waitForIpcResponse(stateDir, 'pw-status')).toEqual({
      id: 'pw-status',
      ok: true,
      result: { unlocked: false },
    });

    writeIpcRequest(stateDir, 'pw-list-locked', 'passwords.list', {});
    expect(await waitForIpcResponse(stateDir, 'pw-list-locked')).toEqual({
      id: 'pw-list-locked',
      ok: false,
      error: { code: 'locked', message: '密码库已锁定，请先在浏览器密码页解锁' },
    });

    writeIpcRequest(stateDir, 'pw-unlock', 'passwords.unlock', { passphrase: 'vault-pass' });
    expect(await waitForIpcResponse(stateDir, 'pw-unlock')).toEqual({
      id: 'pw-unlock',
      ok: true,
      result: { ok: true },
    });
    writeIpcRequest(stateDir, 'pw-status-unlocked', 'passwords.status', {});
    expect(await waitForIpcResponse(stateDir, 'pw-status-unlocked')).toEqual({
      id: 'pw-status-unlocked',
      ok: true,
      result: { unlocked: true },
    });

    writeIpcRequest(stateDir, 'pw-add', 'passwords.add', {
      origin: 'https://example.com/login',
      username: 'alice',
      password: 'pw-alpha-1',
      notes: 'first',
    });
    const added = await waitForIpcResponse(stateDir, 'pw-add');
    expect(added.ok).toBe(true);
    expect(added.result).toMatchObject({
      origin: 'https://example.com',
      username: 'alice',
      password: 'pw-alpha-1',
      notes: 'first',
    });
    const entryId = (added.result as { id: string }).id;
    expect(statSync(paths.responseFile('pw-add')).mode & 0o777).toBe(0o600);

    writeIpcRequest(stateDir, 'pw-list', 'passwords.list', { query: 'example' });
    const listed = await waitForIpcResponse(stateDir, 'pw-list');
    expect(listed.ok).toBe(true);
    expect(listed.result).toEqual([
      expect.objectContaining({ id: entryId, username: 'alice', password: 'pw-alpha-1' }),
    ]);

    writeIpcRequest(stateDir, 'pw-update', 'passwords.update', {
      id: entryId,
      password: 'pw-beta-2',
      notes: null,
      username: 'alice2',
    });
    const updated = await waitForIpcResponse(stateDir, 'pw-update');
    expect(updated.ok).toBe(true);
    expect(updated.result).toMatchObject({ id: entryId, username: 'alice2', password: 'pw-beta-2' });
    expect((updated.result as { notes?: string }).notes).toBeUndefined();

    writeIpcRequest(stateDir, 'pw-export', 'passwords.exportJson', {});
    const exported = await waitForIpcResponse(stateDir, 'pw-export');
    expect(exported.ok).toBe(true);
    const parsedExport = JSON.parse(exported.result as string) as {
      schemaVersion: number;
      entries: Array<{ id: string; username: string; password: string }>;
    };
    expect(parsedExport.schemaVersion).toBe(1);
    expect(parsedExport.entries[0]).toMatchObject({
      id: entryId,
      username: 'alice2',
      password: 'pw-beta-2',
    });

    const importText = JSON.stringify({
      schemaVersion: 1,
      entries: [
        {
          id: 'imported-1',
          origin: 'https://second.example',
          username: 'bob',
          password: 'pw-imported-4',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });
    writeIpcRequest(stateDir, 'pw-import', 'passwords.importJson', { text: importText });
    expect(await waitForIpcResponse(stateDir, 'pw-import')).toEqual({
      id: 'pw-import',
      ok: true,
      result: { ok: true, imported: 1, added: 1, total: 2 },
    });

    writeIpcRequest(stateDir, 'pw-remove', 'passwords.remove', { id: entryId });
    expect(await waitForIpcResponse(stateDir, 'pw-remove')).toEqual({
      id: 'pw-remove',
      ok: true,
      result: { ok: true },
    });

    const vaultFile = join(stateDir, 'passwords.vault');
    expect(existsSync(vaultFile)).toBe(true);
    const vaultText = readFileSync(vaultFile, 'utf8');
    expect(vaultText).not.toContain('pw-beta-2');
    expect(vaultText).not.toContain('pw-imported-4');

    writeIpcRequest(stateDir, 'pw-lock', 'passwords.lock', {});
    expect(await waitForIpcResponse(stateDir, 'pw-lock')).toEqual({
      id: 'pw-lock',
      ok: true,
      result: { ok: true },
    });
    writeIpcRequest(stateDir, 'pw-unlock-wrong', 'passwords.unlock', { passphrase: 'wrong-pass' });
    const wrong = await waitForIpcResponse(stateDir, 'pw-unlock-wrong');
    expect(wrong.ok).toBe(false);
    expect(wrong.error?.code).toBe('invalid-passphrase');
    expect(wrong.error?.message).toBeTruthy();

    const lockedActions: Array<[string, string, Record<string, unknown>]> = [
      ['pw-locked-list', 'passwords.list', {}],
      [
        'pw-locked-add',
        'passwords.add',
        { origin: 'https://x.example', username: 'u', password: 'pw-gamma-3' },
      ],
      ['pw-locked-update', 'passwords.update', { id: 'any', password: 'pw-gamma-3' }],
      ['pw-locked-remove', 'passwords.remove', { id: 'any' }],
      ['pw-locked-export', 'passwords.exportJson', {}],
      ['pw-locked-import', 'passwords.importJson', { text: '{}' }],
    ];
    for (const [id, action, params] of lockedActions) {
      writeIpcRequest(stateDir, id, action, params);
      expect(await waitForIpcResponse(stateDir, id)).toEqual({
        id,
        ok: false,
        error: { code: 'locked', message: '密码库已锁定，请先在浏览器密码页解锁' },
      });
    }

    const logFile = join(envRoot, 'apps', 'browser', 'logs', 'browser.log');
    if (existsSync(logFile)) {
      const logText = readFileSync(logFile, 'utf8');
      expect(logText).not.toContain('vault-pass');
      expect(logText).not.toContain('wrong-pass');
      expect(logText).not.toContain('pw-alpha-1');
      expect(logText).not.toContain('pw-beta-2');
      expect(logText).not.toContain('pw-gamma-3');
      expect(logText).not.toContain('pw-imported-4');
    }
  }, 30_000);

  it('ignores malformed requests, reports unsupported actions and cleans stale files', async () => {
    const { stateDir, controller } = setup({
      enabled: true,
      defaultBrowser: false,
      browserIpcPollIntervalMs: 20,
    });
    await controller.ready;
    const paths = browserIpcTestPaths(stateDir);

    const badName = writeRawIpcRequestFile(stateDir, 'bad..name.json', '{}');
    const stray = writeRawIpcRequestFile(stateDir, 'stray.txt', 'nope');
    const malformed = writeRawIpcRequestFile(stateDir, 'malformed.json', '{broken');
    const wrongId = writeRawIpcRequestFile(
      stateDir,
      'wrong-id.json',
      JSON.stringify({ id: 'other', action: 'bookmarks.list', params: {} }),
    );
    const badShape = writeRawIpcRequestFile(
      stateDir,
      'bad-shape.json',
      JSON.stringify({ id: 'bad-shape', action: 42, params: {} }),
    );
    const badParams = writeRawIpcRequestFile(
      stateDir,
      'bad-params.json',
      JSON.stringify({ id: 'bad-params', action: 'bookmarks.list', params: [] }),
    );
    const huge = writeRawIpcRequestFile(
      stateDir,
      'huge.json',
      JSON.stringify({
        id: 'huge',
        action: 'bookmarks.list',
        params: { blob: 'x'.repeat(260 * 1024) },
      }),
    );
    await waitFor(() =>
      [badName, stray, malformed, wrongId, badShape, badParams, huge].every((file) => !existsSync(file)),
    );
    expect(existsSync(paths.responseFile('malformed'))).toBe(false);
    expect(existsSync(paths.responseFile('bad-shape'))).toBe(false);
    expect(existsSync(paths.responseFile('huge'))).toBe(false);

    writeIpcRequest(stateDir, 'unknown-action', 'nope.doesNotExist', {});
    expect(await waitForIpcResponse(stateDir, 'unknown-action')).toEqual({
      id: 'unknown-action',
      ok: false,
      error: { code: 'unsupported', message: 'unsupported browser IPC action: nope.doesNotExist' },
    });
    expect(existsSync(paths.requestFile('unknown-action'))).toBe(false);

    writeIpcRequest(stateDir, 'bad-add', 'bookmarks.add', { title: 'No URL' });
    const badAdd = await waitForIpcResponse(stateDir, 'bad-add');
    expect(badAdd.ok).toBe(false);
    expect(badAdd.error?.code).toBe('invalid-params');

    const oldRequest = writeIpcRequest(stateDir, 'stale-req', 'bookmarks.list', {});
    const oldResponse = paths.responseFile('stale-resp');
    writeFileSync(oldResponse, '{}\n', { mode: 0o600 });
    const oldTime = new Date(Date.now() - 5 * 60_000);
    utimesSync(oldRequest, oldTime, oldTime);
    utimesSync(oldResponse, oldTime, oldTime);
    writeIpcRequest(stateDir, 'fresh-req', 'bookmarks.list', {});
    const fresh = await waitForIpcResponse(stateDir, 'fresh-req');
    expect(fresh.ok).toBe(true);
    expect(existsSync(oldRequest)).toBe(false);
    expect(existsSync(oldResponse)).toBe(false);
  }, 30_000);

  it('cleans stale files at startup and stops polling on window close, unit off and app quit', async () => {
    const first = setup({
      enabled: true,
      defaultBrowser: false,
      browserIpcPollIntervalMs: 20,
    });
    const paths = browserIpcTestPaths(first.stateDir);
    mkdirSync(paths.requestsDir, { recursive: true, mode: 0o700 });
    mkdirSync(paths.responsesDir, { recursive: true, mode: 0o700 });
    const staleRequest = join(paths.requestsDir, 'startup-stale.json');
    const staleResponse = join(paths.responsesDir, 'startup-stale-response.json');
    writeFileSync(staleRequest, '{}\n', { mode: 0o600 });
    writeFileSync(staleResponse, '{}\n', { mode: 0o600 });
    const oldTime = new Date(Date.now() - 5 * 60_000);
    utimesSync(staleRequest, oldTime, oldTime);
    utimesSync(staleResponse, oldTime, oldTime);
    await first.controller.ready;
    await waitFor(() => !existsSync(staleRequest) && !existsSync(staleResponse));

    first.harness.windows[0]!.close();
    writeIpcRequest(first.stateDir, 'after-close', 'bookmarks.list', {});
    await sleep(80);
    expect(existsSync(paths.responseFile('after-close'))).toBe(false);
    expect(existsSync(paths.requestFile('after-close'))).toBe(true);

    first.controller.openWindow();
    await waitFor(() => existsSync(paths.responseFile('after-close')));
    first.runtimeApi.apply(computeState({ [UNIT]: false }, {}, CATALOG));
    writeIpcRequest(first.stateDir, 'after-off', 'bookmarks.list', {});
    await sleep(80);
    expect(existsSync(paths.responseFile('after-off'))).toBe(false);

    const second = setup({
      enabled: true,
      defaultBrowser: false,
      browserIpcPollIntervalMs: 20,
    });
    await second.controller.ready;
    second.harness.appEmit('will-quit');
    const secondPaths = browserIpcTestPaths(second.stateDir);
    writeIpcRequest(second.stateDir, 'after-quit', 'bookmarks.list', {});
    await sleep(80);
    expect(existsSync(secondPaths.responseFile('after-quit'))).toBe(false);
  }, 30_000);
});
