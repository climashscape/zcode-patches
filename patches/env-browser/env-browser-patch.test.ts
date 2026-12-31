import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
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
import { validateCapabilityManifest } from '../env-kernel/lib/capability.js';
import type { NodeFsLike } from '../env-kernel/payload/util.js';
import { envKernel } from '../env-kernel/patch.js';
import { runtime } from '../runtime/patch.js';
import { envBrowser } from './patch.js';
import { ENV_BROWSER_BOOTSTRAP_CHANNEL } from './lib/bootstrap.js';
import type { FirefoxRunner } from './lib/firefox-profile.js';
import guestPreloadPayload, { shouldDisableGuestWebRtc } from './payload/guestPreload.js';
import {
  buildDesktopEntryContent,
  escapeDesktopExecArg,
  parseBrowserLaunchArgv,
  registerDefaultBrowser,
  resolveApplicationsDir,
  type ExecFileLike,
} from './payload/defaultBrowser.js';
import mainPayload, { type BrowserController } from './payload/main.js';
import { parseOpenSessionHandoffArgv } from './payload/launcher.js';
import preloadPayload from './payload/preload.js';
import rendererPayload from './payload/renderer.js';
import {
  CAPABILITY_SCHEME,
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
const CLIENT_VERSION = '4.2.4';
const ICON_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const FIXTURE_MAIN_BASE =
  'import{createRequire as gB}from"node:module";import{dirname as hB,join as wB}from"node:path";const keep=1;\n';
const FIXTURE_MAIN = `${FIXTURE_MAIN_BASE}function qx(e){return e.forceQuit?!1:e.platform==="darwin"||!e.isLastWindow?1:2}\n`;
const FIXTURE_PRELOAD = '"use strict";const r=require("electron");\n';
const FIXTURE_RENDERER = [
  'function eut(e){let[D,O]=(0,Q.useState)(w.sidePaneState),L=(0,Q.useRef)(new Map),R=(0,Q.useRef)(a);R.current=a;let z=(0,Q.useRef)(d);z.current=d;return null}',
  'function sidePaneMemory(e){return A,{browserRestoreUrls:s,handleBrowserUrlChange:(0,Q.useCallback)((n,r)=>{},[1])}}',
  'function root(){let[mr,hr]=(0,Q.useState)(`chat`),[gr,_r]=(0,Q.useState)(null),Sr=(0,Q.useCallback)(()=>{hr(`chat`)},[]);return mr}',
  'function nav(e){let n={formatMessage:()=>``};return(0,$.jsxs)(`div`,{children:[e.isWebRemoteControl?null:(0,$.jsxs)(X,{variant:`ghost`,size:`lg`,className:`w-full justify-start gap-2 ${e.pluginStoreActive?`bg-selected text-foreground`:``}`,"aria-pressed":e.pluginStoreActive??!1,"data-testid":`plugin-store-sidebar-open`,onClick:()=>e.onOpenPluginStore?.(),children:[(0,$.jsx)(Mc,{className:`size-4`}),n.formatMessage({id:`workspace.openPluginsSettings`})]}),!e.isWebRemoteControl&&e.navPrimarySlot?(0,$.jsx)(Hct,{workspacePath:e.workspacePath}):null]})}',
  'function sidebarProps(n,Yr){return{pluginStoreActive:n===`plugin-store`,navPrimarySlot:Yr}}',
  'function shell(n,sn,he,st,qr,l){let Xr=n===`plugin-store`?qr:st,Zr=n===`plugin-store`||he;(0,Q.useEffect)(()=>{sn&&(n===`automations`||n===`plugin-store`)&&l(`chat`)},[sn,l,n]);return Xr+Zr}',
  'function platformScope({canBootstrapInitialWorkspace:o=!0,addTab:s0,setIsBootstrappingInitialWorkspace:c,platform:l,activateTabByPath:u,startDraftInWorkspace:d,startNewTaskFromActiveWorkspace:f,openWorkspace:p,openWorkspacePath:m,is:is},S=1,x=1,b=1){(0,Q.useEffect)(()=>{let e=l.onFocusTab(()=>{}),t=()=>{},n=()=>{},r=()=>{},i=()=>{},a=()=>{},o=l.onTaskNotificationClick(e=>{let x=is.getState().workspaces;return x}),s=()=>{};return()=>{e(),t(),n(),r(),i(),a(),o(),s()}},[S,x,l,f,b])}',
  'function header(n,De,B){let Li=n!==`automations`&&n!==`plugin-store`&&(De!==null||B);return Li}',
  'function pane(n,sn){return sn||n!==`automations`&&n!==`plugin-store`?(0,$.jsx)(C7n,{}):null}',
  'function pageA(n,sn){return(0,$.jsx)(`div`,{children:n===`automations`&&!sn?(0,$.jsx)(AAA,{}):n===`plugin-store`&&!sn?(0,$.jsx)(`main`,{className:`flex h-full min-h-0 flex-1 flex-col bg-background`,children:(0,$.jsx)(c8,{isDesktop:!!B,leadingInsetClassName:Pi,showWindowControls:ln,sectionLabel:nn.formatMessage({id:`workspace.openPluginsSettings`}),ariaLabel:nn.formatMessage({id:`settings.breadcrumbLabel`})})}):null})}',
  'function pageB(n,sn){return(0,$.jsx)(`div`,{children:n===`automations`&&!sn?(0,$.jsx)(AAA,{}):n===`plugin-store`&&!sn?(0,$.jsx)(`main`,{className:`flex h-full min-h-0 flex-1 flex-col bg-background`,children:(0,$.jsx)(c8,{isDesktop:!!B,leadingInsetClassName:Pi,showWindowControls:ln,sectionLabel:nn.formatMessage({id:`workspace.openPluginsSettings`}),ariaLabel:nn.formatMessage({id:`settings.breadcrumbLabel`})})}):null})}',
  'const a=1;\nexport{a};\n',
].join('\n');

const PAYLOAD_DATA = {
  uiAssets: {
    html: '<!doctype html><html><head><title>ZCode Browser</title></head><body><div id="app"></div></body></html>',
    css: '.app { color: #222; }',
    js: 'console.log("env-browser-test");',
    icon: ICON_BASE64,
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
  isolatedExecuted: Array<{ worldId: number; code: string; userGesture?: boolean }>;
  insertedCss: string[];
  loadedUrls: string[];
  downloadUrls: string[];
  reloadCount: number;
  backCount: number;
  forwardCount: number;
  stopCount: number;
  windowOpenHandler: ((details: unknown) => unknown) | null;
  debugger: {
    attached: boolean;
    attachCalls: number;
    detachCalls: number;
    commands: Array<{ method: string; params: unknown }>;
    attach(protocolVersion: string): void;
    detach(): void;
    isAttached(): boolean;
    sendCommand(method: string, params?: unknown): Promise<unknown>;
  };
  on(event: string, listener: (...args: unknown[]) => void): void;
  emit(event: string, ...args: unknown[]): void;
  send(channel: string, payload: unknown): void;
  getURL(): string;
  isDestroyed(): boolean;
  loadURL(url: string): Promise<void>;
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
  executeJavaScriptInIsolatedWorld(
    worldId: number,
    scripts: Array<{ code: string }>,
    userGesture?: boolean,
  ): Promise<unknown>;
  insertCSS(css: string): Promise<void>;
  downloadURL(url: string): void;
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
    isolatedExecuted: [],
    insertedCss: [],
    loadedUrls: [],
    downloadUrls: [],
    reloadCount: 0,
    backCount: 0,
    forwardCount: 0,
    stopCount: 0,
    windowOpenHandler: null,
    debugger: {
      attached: false,
      attachCalls: 0,
      detachCalls: 0,
      commands: [],
      attach(_protocolVersion: string) {
        webContents.debugger.attached = true;
        webContents.debugger.attachCalls += 1;
      },
      detach() {
        webContents.debugger.attached = false;
        webContents.debugger.detachCalls += 1;
      },
      isAttached() {
        return webContents.debugger.attached;
      },
      sendCommand(method: string, params?: unknown) {
        webContents.debugger.commands.push({ method, params });
        return Promise.resolve({ data: Buffer.from('fake-png').toString('base64') });
      },
    },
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
    executeJavaScriptInIsolatedWorld(worldId, scripts, userGesture) {
      for (const script of scripts) {
        webContents.isolatedExecuted.push({ worldId, code: script.code, userGesture });
      }
      return Promise.resolve();
    },
    insertCSS(css) {
      webContents.insertedCss.push(css);
      return Promise.resolve();
    },
    downloadURL(url) {
      webContents.downloadUrls.push(url);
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
  focusedNow: boolean;
  menuSet: boolean;
  menuBarVisible: boolean | undefined;
  emit(event: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
  isFocused(): boolean;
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
  openedPaths: string[];
  revealedPaths: string[];
  execCalls: Array<{ file: string; args: string[]; options: { timeout?: number } }>;
  cookieJar: Map<string, Record<string, unknown>>;
  partitionJars: Map<string, Map<string, Record<string, unknown>>>;
  cookiePartition: { value: string };
  sessionFetch: { handler: ((url: string, init?: unknown) => unknown) | null };
  protocolHandlers: Map<string, (request: unknown) => unknown>;
  execFile: ExecFileLike;
  appEmit(event: string, ...args: unknown[]): void;
  call(moduleName: string, method: string, args?: unknown[], senderId?: number): unknown;
  capRequest(payload: unknown, senderId?: number): EnvBrowserCapabilityResponse;
  bootstrap(
    payload: unknown,
    senderId?: number,
  ): {
    scripts: string[];
    mainScripts: string[];
    siteTheme?: 'light' | 'dark';
    passkey?: boolean;
  };
  appEvent(): { sender: Record<string, unknown>; senderFrame: unknown };
  appInvoke(channel: string): unknown;
  setNativeTheme(dark: boolean): void;
  emitCookieChange(cookie: Record<string, unknown>, removed?: boolean): void;
  emitSession(event: string, ...args: unknown[]): void;
  emitPartitionSession(partition: string, event: string, ...args: unknown[]): void;
  setClearStorageFailure(partition: string, error: Error | null): void;
}

function createFakeElectron(): FakeElectronHarness {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const syncHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const windows: FakeBrowserWindow[] = [];
  const webContentsById = new Map<number, FakeWebContents>();
  const openedExternal: string[] = [];
  const openedPaths: string[] = [];
  const revealedPaths: string[] = [];
  const sessionListeners = new Map<string, Map<string, Array<(...args: unknown[]) => void>>>();
  const listenersForPartition = (partition: string, event: string): Array<(...args: unknown[]) => void> => {
    let byEvent = sessionListeners.get(partition);
    if (!byEvent) {
      byEvent = new Map();
      sessionListeners.set(partition, byEvent);
    }
    let list = byEvent.get(event);
    if (!list) {
      list = [];
      byEvent.set(event, list);
    }
    return list;
  };
  const appListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const nativeThemeListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const execCalls: Array<{ file: string; args: string[]; options: { timeout?: number } }> = [];
  const cookieJar = new Map<string, Record<string, unknown>>();
  const partitionJars = new Map<string, Map<string, Record<string, unknown>>>();
  partitionJars.set('persist:zcode-embedded-browser', cookieJar);
  const jarForPartition = (partition: string): Map<string, Record<string, unknown>> => {
    let jar = partitionJars.get(partition);
    if (!jar) {
      jar = new Map<string, Record<string, unknown>>();
      partitionJars.set(partition, jar);
    }
    return jar;
  };
  const cookiePartition = { value: '' };
  let clearStorageFailure: { partition: string; error: Error } | null = null;
  const sessionFetch: { handler: ((url: string, init?: unknown) => unknown) | null } = { handler: null };
  const protocolHandlers = new Map<string, (request: unknown) => unknown>();
  const cookieKey = (domain: string, pathValue: string, name: string): string =>
    `${domain}\u0000${pathValue}\u0000${name}`;
  const cookieListeners = new Set<(...args: unknown[]) => void>();
  const emitCookieChange = (cookie: Record<string, unknown>, removed = false): void => {
    for (const listener of [...cookieListeners]) listener({}, cookie, 'explicit', removed);
  };
  const createCookiesApi = (
    jar: Map<string, Record<string, unknown>>,
    listeners?: Set<(...args: unknown[]) => void>,
  ) => ({
    get: () => Promise.resolve([...jar.values()].map((cookie) => ({ ...cookie }))),
    set: (details: {
      url: string;
      name: string;
      value: string;
      domain?: string;
      path?: string;
      secure?: boolean;
      httpOnly?: boolean;
      expirationDate?: number;
      sameSite?: string;
    }) => {
      const parsed = new URL(details.url);
      const domain = details.domain || parsed.hostname;
      const pathValue = details.path || '/';
      const cookie: Record<string, unknown> = {
        name: details.name,
        value: details.value,
        domain,
        path: pathValue,
        secure: details.secure === true,
        httpOnly: details.httpOnly === true,
        session: details.expirationDate === undefined,
        sameSite: details.sameSite || 'unspecified',
      };
      if (details.expirationDate !== undefined) cookie.expirationDate = details.expirationDate;
      jar.set(cookieKey(domain, pathValue, details.name), cookie);
      return Promise.resolve();
    },
    remove: (url: string, name: string) => {
      const parsed = new URL(url);
      const host = parsed.hostname;
      for (const [key, cookie] of [...jar.entries()]) {
        const domain = typeof cookie.domain === 'string' ? cookie.domain : '';
        if (cookie.name === name && (domain === host || domain === `.${host}` || host.endsWith(domain))) {
          jar.delete(key);
        }
      }
      return Promise.resolve();
    },
    flushStore: () => Promise.resolve(),
    on(event: string, listener: (...args: unknown[]) => void) {
      if (event === 'changed') listeners?.add(listener);
    },
    removeListener(event: string, listener: (...args: unknown[]) => void) {
      if (event === 'changed') listeners?.delete(listener);
    },
  });
  const cookies = createCookiesApi(cookieJar, cookieListeners);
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
    focusedNow = false;
    menuSet = false;
    menuBarVisible: boolean | undefined = undefined;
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
    isFocused(): boolean {
      return this.focusedNow;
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
    setMenu(menu: unknown): void {
      this.menuSet = menu === null;
    }
    setMenuBarVisibility(visible: boolean): void {
      this.menuBarVisible = visible;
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
      openPath(path: string) {
        openedPaths.push(path);
        return Promise.resolve('');
      },
      showItemInFolder(path: string) {
        revealedPaths.push(path);
      },
    },
    nativeTheme: {
      shouldUseDarkColors: false,
      on(event: string, listener: (...args: unknown[]) => void) {
        const list = nativeThemeListeners.get(event) ?? [];
        list.push(listener);
        nativeThemeListeners.set(event, list);
      },
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (text: string) => Buffer.from(`safe:${text}`, 'utf8'),
      decryptString: (data: Uint8Array) =>
        Buffer.from(data)
          .toString('utf8')
          .replace(/^safe:/, ''),
    },
    session: {
      fromPartition(partition: string) {
        cookiePartition.value = partition;
        const jar = jarForPartition(partition);
        const partitionCookies =
          partition === 'persist:zcode-embedded-browser' ? cookies : createCookiesApi(jar);
        return {
          cookies: partitionCookies,
          clearStorageData: (options?: unknown) => {
            if (clearStorageFailure && clearStorageFailure.partition === partition) {
              return Promise.reject(clearStorageFailure.error);
            }
            const record =
              options && typeof options === 'object' ? (options as Record<string, unknown>) : null;
            const storages = record && Array.isArray(record.storages) ? record.storages : null;
            if (!storages || storages.includes('cookies')) jar.clear();
            return Promise.resolve();
          },
          clearCache: () => Promise.resolve(),
          clearAuthCache: () => Promise.resolve(),
          fetch: (url: string, init?: unknown) => {
            if (!sessionFetch.handler) return Promise.reject(new Error('session fetch unavailable'));
            return Promise.resolve(sessionFetch.handler(url, init));
          },
          on(event: string, listener: (...args: unknown[]) => void) {
            listenersForPartition(partition, event).push(listener);
          },
          removeListener(event: string, listener: (...args: unknown[]) => void) {
            const list = listenersForPartition(partition, event);
            list.splice(0, list.length, ...list.filter((item) => item !== listener));
          },
          getUserAgent: () => 'ZCodeBrowserTest/1.0',
        };
      },
    },
    webContents: { fromId: (id: number) => webContentsById.get(id) },
    protocol: {
      handle(scheme: string, handler: (request: unknown) => unknown) {
        protocolHandlers.set(scheme, handler);
      },
    },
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
    const event: { sender: unknown; returnValue?: unknown } = { sender };
    handler(event, payload);
    if (event.returnValue === undefined) {
      throw new Error('bootstrap sync handler must set event.returnValue');
    }
    return event.returnValue as {
      scripts: string[];
      mainScripts: string[];
      siteTheme?: 'light' | 'dark';
      passkey?: boolean;
    };
  };
  const appEvent = (): { sender: Record<string, unknown>; senderFrame: unknown } => {
    const sender: Record<string, unknown> = {
      getURL: () => 'file:///app/out/renderer/index.html',
      getType(this: unknown) {
        if (this !== sender) throw new TypeError('Object has been destroyed');
        return 'window';
      },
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

  const setNativeTheme = (dark: boolean): void => {
    (electron.nativeTheme as { shouldUseDarkColors: boolean }).shouldUseDarkColors = dark;
    for (const listener of [...(nativeThemeListeners.get('updated') ?? [])]) listener();
  };
  const emitPartitionSession = (partition: string, event: string, ...args: unknown[]): void => {
    for (const listener of [...(sessionListeners.get(partition)?.get(event) ?? [])]) listener(...args);
  };
  const emitSession = (event: string, ...args: unknown[]): void => {
    emitPartitionSession('persist:zcode-embedded-browser', event, ...args);
  };

  return {
    electron,
    handlers,
    syncHandlers,
    windows,
    webContentsById,
    openedExternal,
    openedPaths,
    revealedPaths,
    execCalls,
    cookieJar,
    partitionJars,
    cookiePartition,
    sessionFetch,
    protocolHandlers,
    execFile,
    appEmit,
    call,
    capRequest,
    bootstrap,
    appEvent,
    appInvoke,
    setNativeTheme,
    emitCookieChange,
    emitSession,
    emitPartitionSession,
    setClearStorageFailure(partition: string, error: Error | null) {
      clearStorageFailure = error ? { partition, error } : null;
    },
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
    showSaveDialog?: (win: unknown, dialogOptions: Record<string, unknown>) => unknown;
    dataDir?: string;
    cookiesBackupDir?: string;
    reloadSharedNetwork?: () => unknown;
    disableSafeStorage?: boolean;
    standalone?: boolean;
    aiConfigDir?: string;
    builtinProviderConfig?: string;
  } = {},
): Setup {
  const temp = tempDir();
  const dataDir = options.dataDir ?? join(temp, 'data');
  process.env.ZCODE_DATA_DIR = dataDir;
  process.env.XDG_DATA_HOME = join(temp, 'xdg-data');
  const harness = createFakeElectron();
  if (options.disableSafeStorage === true) delete harness.electron.safeStorage;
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
    ...(options.showSaveDialog === undefined ? {} : { showSaveDialog: options.showSaveDialog }),
    cookiesBackupDir: options.cookiesBackupDir ?? join(temp, 'cookie-backups'),
    reloadSharedNetwork: options.reloadSharedNetwork ?? (() => ({ ok: true, reloaded: true, pid: 4242 })),
    ...(options.standalone === true ? { standalone: true } : {}),
    ...(options.aiConfigDir === undefined ? {} : { aiConfigDir: options.aiConfigDir }),
    ...(options.builtinProviderConfig === undefined
      ? {}
      : { builtinProviderConfig: options.builtinProviderConfig }),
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
      if (name === 'sessionData') return '/tmp/zcode-fake-session';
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
      getType() {
        if (this !== sender) throw new TypeError('Object has been destroyed');
        return 'window';
      },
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
    omitZcodeUserData?: boolean;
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
      'vk_swiftshader_icd.json',
      'chrome_crashpad_handler',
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
    ...(options.omitZcodeUserData ? {} : { zcodeUserData }),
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

function capabilityGrantFromSource(source: string): string {
  const match = source.match(/"token":"([^"]+)"/);
  return match ? match[1]! : '';
}

interface FakeDownloadItem {
  url: string;
  filename: string;
  mime: string;
  totalBytes: number;
  receivedBytes: number;
  savePath: string;
  paused: boolean;
  cancelled: boolean;
  listeners: Map<string, Array<(...args: unknown[]) => void>>;
  getURL(): string;
  getFilename(): string;
  getMimeType(): string;
  getTotalBytes(): number;
  getReceivedBytes(): number;
  setSavePath(path: string): void;
  isPaused(): boolean;
  pause(): void;
  resume(): void;
  cancel(): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  once(event: string, listener: (...args: unknown[]) => void): void;
  emit(event: string, ...args: unknown[]): void;
}

function createFakeDownloadItem(input: {
  url: string;
  filename: string;
  mime?: string;
  totalBytes?: number;
}): FakeDownloadItem {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const item: FakeDownloadItem = {
    url: input.url,
    filename: input.filename,
    mime: input.mime ?? 'application/octet-stream',
    totalBytes: input.totalBytes ?? 1000,
    receivedBytes: 0,
    savePath: '',
    paused: false,
    cancelled: false,
    listeners,
    getURL: () => item.url,
    getFilename: () => item.filename,
    getMimeType: () => item.mime,
    getTotalBytes: () => item.totalBytes,
    getReceivedBytes: () => item.receivedBytes,
    setSavePath(path) {
      item.savePath = path;
    },
    isPaused: () => item.paused,
    pause() {
      item.paused = true;
    },
    resume() {
      item.paused = false;
    },
    cancel() {
      item.cancelled = true;
    },
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    once(event, listener) {
      const wrapper = (...args: unknown[]): void => {
        const list = listeners.get(event) ?? [];
        listeners.set(
          event,
          list.filter((entry) => entry !== wrapper),
        );
        listener(...args);
      };
      item.on(event, wrapper);
    },
    emit(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(...args);
    },
  };
  return item;
}

function capabilityTokensByManifest(codes: readonly string[]): Map<string, string> {
  const grants = new Map<string, string>();
  for (const code of codes) {
    const manifestId = (code.match(/"manifestId":"([^"]+)"/) ?? [])[1] ?? '';
    const token = capabilityGrantFromSource(code);
    if (manifestId && token) grants.set(manifestId, token);
  }
  return grants;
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
    expect(record.markers).toEqual({ [MAIN]: 2, [PRELOAD]: 2, [RENDERER_JS]: 14 });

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
    expect(renderer).toContain('__zcodeEnvBrowserRenderer?.setSidePaneUrls?.(');
    expect(renderer).toContain('workspaceKey:d,ownerTaskId:a,activeTabId:D?.activeTabId??null');
    expect(renderer).toContain('env-apps-sidebar-open');
    expect(renderer).toContain('启动台');
    expect(renderer).toContain('env-apps-launchpad');
    expect(renderer).toContain('ZCode Browser');
    expect(renderer).toContain('M18.5 23.5h11');
    expect(renderer).toContain('M12 1.8c4.3 2.3 6.4 5.6 6.4 9.2');
    expect(renderer).toContain('zlp-stage');
    expect(renderer).toContain('zlp-title');
    expect(renderer).toContain('width: 72px;');
    expect(renderer).toContain('zlp-icon > svg');
    expect(renderer).toContain('dangerouslySetInnerHTML');
    expect(renderer).toContain('font-size: 22px;');
    expect(renderer).toContain('size-5');
    expect(renderer).not.toContain('ZCODE APPS');
    expect(renderer).not.toContain('zlp-count');
    expect(renderer).not.toContain('zlp-dots');
    expect(renderer).toContain('envAppsActive');
    expect(renderer).toContain('__zcodeEnvAppsOpen');
    expect(renderer).toContain('`env-apps`');
    expect(renderer).toContain('globalThis.__zcodePatches?.flags?.[`env-browser`]===true');
    expect(renderer).toContain('flags?.[`env-browser`]===true');
    expect(renderer).not.toContain('打开独立浏览器');
    expect(renderer).not.toContain('独立应用');
    expect(renderer).not.toContain('icon:Sl,onOpen');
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

  it('appends the passkey bridge to the official in-app browser preload when present', async () => {
    const fixtureWithInAppPreload = withFile(
      fixture(FIXTURE_MAIN_BASE),
      '/out/preload/embeddedBrowserJavaScriptDialog.cjs',
      'var qt=require("electron");\n',
    );
    const build = await buildFixture(
      [runtime, envKernel, envBrowser],
      { only: [UNIT] },
      fixtureWithInAppPreload,
    );
    const embedded = build.files.get('/out/preload/embeddedBrowserJavaScriptDialog.cjs')!;
    expect(embedded).toContain('__zcodePasskey');
    expect(embedded).toContain('zp:env-browser:passkey');
    expect(embedded).toContain('__zcodePasskeyInstalled');
    const record = build.manifest.units.find((unit) => unit.id === UNIT)!;
    expect(record.markers['/out/preload/embeddedBrowserJavaScriptDialog.cjs']).toBe(1);
    expect(record.markers[MAIN]).toBe(2);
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
    expect(record.markers).toEqual({ [MAIN]: 2, [PRELOAD]: 2, [RENDERER_JS]: 14 });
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
    expect(envBrowser.compat).toEqual(['4.2.4']);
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
    const translationProvider = ENV_BROWSER_SETTINGS.find(
      (item) => item.key === 'env-browser.translateProviderId',
    );
    expect(translationProvider).toMatchObject({
      kind: 'select',
      optionsFrom: 'model-provider',
      default: '',
    });
    const translationModel = ENV_BROWSER_SETTINGS.find((item) => item.key === 'env-browser.translateModelId');
    expect(translationModel).toMatchObject({
      kind: 'select',
      optionsFrom: 'model',
      dependsOn: ['env-browser.translateProviderId'],
      default: '',
    });
    const translationTarget = ENV_BROWSER_SETTINGS.find(
      (item) => item.key === 'env-browser.translateTargetLanguage',
    );
    expect(translationTarget).toMatchObject({ kind: 'select', default: 'zh-CN' });
    expect(translationTarget?.options?.map((option) => option.value)).toContain('ja');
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
      [ENV_BROWSER_IPC.open, ENV_BROWSER_IPC.passkey, ENV_BROWSER_IPC.status].sort(),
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
    expect(statSync(join(runtimeRoot, 'vk_swiftshader_icd.json')).mode & 0o777).toBe(0o644);
    expect(statSync(join(runtimeRoot, 'chrome_crashpad_handler')).mode & 0o777).toBe(0o755);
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
    const sessionDataDir = join(stateDir, 'session-data');
    expect(statSync(ownUserDataDir).mode & 0o777).toBe(0o700);
    expect(statSync(sessionDataDir).mode & 0o777).toBe(0o700);
    expect(wrapper).toContain("const { app } = require('electron');");
    expect(wrapper).toContain("const fs = require('node:fs');");
    expect(wrapper).toContain("const path = require('node:path');");
    expect(wrapper).toContain(`app.setPath('userData', ${JSON.stringify(ownUserDataDir)});`);
    expect(wrapper).toContain(
      `try { fs.mkdirSync(${JSON.stringify(sessionDataDir)}, { recursive: true, mode: 0o700 }); } catch {}`,
    );
    expect(wrapper).toContain(
      `try { app.setPath('sessionData', ${JSON.stringify(sessionDataDir)}); } catch {}`,
    );
    expect(wrapper).toContain(`const sharedSessionDir = ${JSON.stringify(zcodeUserData)};`);
    expect(wrapper).toContain(
      "const sharedPartition = path.join(sharedSessionDir, 'Partitions', 'zcode-embedded-browser');",
    );
    expect(wrapper).toContain("const sharedCookies = path.join(sharedPartition, 'Cookies');");
    expect(wrapper).toContain(
      `const privatePartition = path.join(${JSON.stringify(sessionDataDir)}, 'Partitions', 'zcode-embedded-browser');`,
    );
    expect(wrapper).toContain('fs.symlinkSync(sharedCookies, privateCookies);');
    expect(wrapper).toContain('if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }');
    expect(wrapper).toContain("globalThis.__zcodePatches = { version: data.version || 'standalone'");
    expect(wrapper).toContain("path.join(data.stateDir, 'browser.pid')");
    expect(wrapper).toContain("path.join(data.stateDir, 'browser-instance.json')");
    expect(wrapper).toContain(`runtimeKey: ${JSON.stringify(key)}`);
    expect(wrapper).toContain('current.pid === process.pid');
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

    const iconPath = join(envRoot, 'apps', 'browser', 'icon.png');
    expect(existsSync(iconPath)).toBe(true);
    expect(statSync(iconPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(iconPath).equals(Buffer.from(ICON_BASE64, 'base64'))).toBe(true);

    const desktopFile = join(temp, 'xdg-data', 'applications', 'zcode-env-browser.desktop');
    await waitFor(() => existsSync(desktopFile));
    const desktop = readFileSync(desktopFile, 'utf8');
    expect(desktop).toContain(`Exec="${spawn.command}" --zcode-env-browser %u`);
    expect(desktop).toContain(`Icon=${iconPath}`);
    expect(desktop).not.toContain('Icon=web-browser');
    expect(desktop).not.toContain(process.execPath);
    await waitFor(() => harness.execCalls.length === 2);
    expect(harness.execCalls.map((call) => call.file)).toEqual(['xdg-settings', 'xdg-mime']);
    expect((globalThis as { __zcodeEnvBrowser?: BrowserController }).__zcodeEnvBrowser).toBe(controller);
  });

  it('keeps stable private session storage and symlinks only the shared Cookies database from Electron sessionData', async () => {
    const { harness, controller, stateDir } = setupLauncher({
      enabled: true,
      omitZcodeUserData: true,
    });
    await controller.ready;
    const spawn = harness.spawnCalls[0]!;
    const runtimeRoot = dirname(spawn.command);
    const wrapper = readFileSync(join(runtimeRoot, 'resources', 'app', 'main.cjs'), 'utf8');
    const sessionDataDir = join(stateDir, 'session-data');
    expect(wrapper).toContain('const sharedSessionDir = "/tmp/zcode-fake-session";');
    expect(wrapper).toContain(
      `try { app.setPath('sessionData', ${JSON.stringify(sessionDataDir)}); } catch {}`,
    );
    expect(wrapper).toContain('fs.symlinkSync(sharedCookies, privateCookies);');
    expect(wrapper).toContain('fs.mkdirSync(sharedPartition, { recursive: true, mode: 0o700 });');
    expect(wrapper).toContain('if (!linked && !fs.existsSync(privateCookies)) {');
    expect(wrapper).not.toContain('/tmp/zcode-fake-userdata');
    expect(wrapper).not.toContain('app.setPath(\'sessionData\', "/tmp/zcode-fake-session")');
  });

  it('syncs shared browser cookies both ways and reloads matching built-in pages', async () => {
    const setup = setupLauncher({
      enabled: false,
      openOnStartup: false,
      kill: () => {},
      pidAlive: (pid) => pid === 12345,
    });
    const { harness, controller, stateDir } = setup;
    const listeners = new Set<(...args: unknown[]) => void>();
    const setCalls: Array<Record<string, unknown>> = [];
    const removeCalls: Array<{ url: string; name: string }> = [];
    const cookies = {
      on(event: string, listener: (...args: unknown[]) => void) {
        if (event === 'changed') listeners.add(listener);
      },
      removeListener(event: string, listener: (...args: unknown[]) => void) {
        if (event === 'changed') listeners.delete(listener);
      },
      set(details: Record<string, unknown>) {
        setCalls.push(details);
        return Promise.resolve();
      },
      remove(url: string, name: string) {
        removeCalls.push({ url, name });
        return Promise.resolve();
      },
      flushStore() {
        return Promise.resolve();
      },
    };
    const session = { cookies };
    const reloads: string[] = [];
    const pages = [
      { session, getURL: () => 'https://github.com/climashscape', reload: () => reloads.push('github') },
      { session: {}, getURL: () => 'https://github.com/other-session', reload: () => reloads.push('other') },
      { session, getURL: () => 'https://example.com/', reload: () => reloads.push('example') },
    ];
    harness.electron.session = {
      fromPartition: (partition: string) => (partition === 'persist:zcode-embedded-browser' ? session : null),
    };
    harness.electron.webContents = { getAllWebContents: () => pages };
    const BrowserWindowCtor = harness.electron.BrowserWindow as Record<string, unknown>;
    let focused = false;
    BrowserWindowCtor.getFocusedWindow = () => (focused ? { isFocused: () => true } : null);
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(stateDir, 'browser.pid'), '12345\n');

    setup.runtimeApi.apply(computeState({ [UNIT]: true }, {}, CATALOG));
    await controller.ready;

    const emit = (cookie: Record<string, unknown>, removed = false): void => {
      for (const listener of [...listeners]) listener({}, cookie, 'explicit', removed);
    };
    emit({
      name: 'user_session',
      value: 'abc',
      domain: '.github.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      session: false,
      expirationDate: 1900000000,
    });
    const zcodeSpool = join(stateDir, 'cookie-sync', 'zcode.json');
    await waitFor(() => existsSync(zcodeSpool), 3000);
    const localMessage = JSON.parse(readFileSync(zcodeSpool, 'utf8')) as {
      changes: Array<{ cookie: { name: string } }>;
    };
    expect(localMessage.changes[0]!.cookie.name).toBe('user_session');

    mkdirSync(join(stateDir, 'cookie-sync'), { recursive: true });
    writeFileSync(
      join(stateDir, 'cookie-sync', 'standalone.json'),
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now(),
        changes: [
          {
            removed: false,
            cookie: {
              name: 'user_session',
              value: 'xyz',
              domain: '.github.com',
              hostOnly: false,
              path: '/',
              secure: true,
              httpOnly: true,
              session: false,
              expirationDate: 1900000000,
            },
          },
        ],
      }),
    );
    await waitFor(() => setCalls.length === 1, 3000);
    const standaloneSpool = join(stateDir, 'cookie-sync', 'standalone.json');
    const standaloneClaim = join(stateDir, 'cookie-sync', 'standalone.claim.json');
    await waitFor(() => !existsSync(standaloneSpool) && !existsSync(standaloneClaim), 3000);
    expect(reloads).toEqual([]);
    focused = true;
    harness.appEmit('browser-window-focus');
    await waitFor(() => reloads.includes('github'), 3000);
    expect(setCalls[0]).toMatchObject({
      name: 'user_session',
      value: 'xyz',
      domain: '.github.com',
      url: 'https://github.com/',
    });
    expect(reloads).toEqual(['github']);

    writeFileSync(
      standaloneSpool,
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now() + 1000,
        changes: [
          {
            removed: false,
            cookie: {
              name: 'dotcom_user',
              value: 'climashscape',
              domain: '.github.com',
              hostOnly: false,
              path: '/',
              secure: true,
              httpOnly: true,
              session: true,
            },
          },
        ],
      }),
    );
    await waitFor(() => setCalls.length === 2, 3000);
    await waitFor(() => reloads.length === 2, 3000);
    expect(reloads).toEqual(['github', 'github']);

    emit(
      {
        name: 'user_session',
        value: '',
        domain: '.github.com',
        hostOnly: false,
        path: '/',
        secure: true,
        httpOnly: true,
        session: false,
        expirationDate: 1900000000,
      },
      true,
    );
    await waitFor(() => {
      if (!existsSync(zcodeSpool)) return false;
      const message = JSON.parse(readFileSync(zcodeSpool, 'utf8')) as {
        changes: Array<{ removed: boolean }>;
      };
      return message.changes.some((change) => change.removed);
    }, 3000);

    harness.appEmit('will-quit');
    expect(existsSync(join(stateDir, 'cookie-sync', 'zcode-main.pid'))).toBe(false);
    expect(removeCalls).toEqual([]);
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
    expect(killCalls.filter((call) => call.signal !== 0)).toEqual([{ pid: 4242, signal: 'SIGTERM' }]);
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

  it('repoints an existing default-browser entry at the current runtime when the setting is off', async () => {
    const setup = setupLauncher({ enabled: true, defaultBrowser: false });
    const desktopFile = join(setup.temp, 'xdg-data', 'applications', 'zcode-env-browser.desktop');
    mkdirSync(dirname(desktopFile), { recursive: true });
    writeFileSync(desktopFile, buildDesktopEntryContent('/old/runtime/zcode'));
    await setup.controller.ready;
    expect(setup.harness.spawnCalls).toHaveLength(1);
    expect(readFileSync(desktopFile, 'utf8')).toBe(
      buildDesktopEntryContent(
        setup.harness.spawnCalls[0]!.command,
        join(setup.envRoot, 'apps', 'browser', 'icon.png'),
      ),
    );
    expect(setup.harness.execCalls).toEqual([]);
  });

  it('stops the previous runtime when the runtime key changes', async () => {
    const killCalls: Array<{ pid: number; signal?: string | number }> = [];
    const setup = setupLauncher({
      enabled: true,
      openOnStartup: false,
      kill: (pid, signal) => {
        if (signal === 0) return;
        killCalls.push({ pid, signal });
      },
    });
    await setup.controller.ready;
    const runtimeKeyFile = join(setup.stateDir, 'runtime-key');
    const currentKey = readFileSync(runtimeKeyFile, 'utf8').trim();
    writeFileSync(runtimeKeyFile, 'previous-runtime-key\n');
    mkdirSync(setup.stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(setup.stateDir, 'browser.pid'), '4242\n');

    expect(setup.controller.openWindow('https://rotated.example/')).toMatchObject({ ok: true });
    expect(killCalls).toEqual([{ pid: 4242, signal: 'SIGTERM' }]);
    expect(readFileSync(runtimeKeyFile, 'utf8').trim()).toBe(currentKey);
    expect(setup.harness.spawnCalls).toHaveLength(1);
    expect(setup.harness.spawnCalls[0]!.args).toEqual(['--zcode-env-browser', 'https://rotated.example/']);
    expect(setup.harness.spawnCalls[0]!.command).toContain(`/${currentKey}/zcode`);
  });

  it('prunes stale runtime and userdata directories when materializing', async () => {
    const setup = setupLauncher({ enabled: true, openOnStartup: false });
    const runtimeBase = join(setup.envRoot, 'apps', 'browser', 'runtime');
    const userdataBase = join(setup.envRoot, 'apps', 'browser', 'runtime-userdata');
    mkdirSync(join(runtimeBase, 'old-runtime'), { recursive: true });
    writeFileSync(join(runtimeBase, 'old-runtime', 'marker'), 'stale');
    mkdirSync(join(userdataBase, 'old-runtime'), { recursive: true });
    mkdirSync(join(userdataBase, 'another-old'), { recursive: true });

    await setup.controller.ready;
    const key = readFileSync(join(setup.stateDir, 'runtime-key'), 'utf8').trim();
    expect(existsSync(join(runtimeBase, 'old-runtime'))).toBe(false);
    expect(existsSync(join(runtimeBase, key))).toBe(true);
    expect(existsSync(join(userdataBase, 'old-runtime'))).toBe(false);
    expect(existsSync(join(userdataBase, 'another-old'))).toBe(false);
    expect(existsSync(join(userdataBase, key))).toBe(true);
  });

  it('stops a live browser whose instance record carries another runtime key', async () => {
    const killCalls: Array<{ pid: number; signal?: string | number }> = [];
    const setup = setupLauncher({
      enabled: true,
      openOnStartup: false,
      kill: (pid, signal) => {
        if (signal === 0) return;
        killCalls.push({ pid, signal });
      },
    });
    await setup.controller.ready;
    const runtimeKeyFile = join(setup.stateDir, 'runtime-key');
    const currentKey = readFileSync(runtimeKeyFile, 'utf8').trim();
    mkdirSync(setup.stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(setup.stateDir, 'browser-instance.json'),
      `${JSON.stringify({ schemaVersion: 1, pid: 5151, runtimeKey: 'older-key', startedAt: new Date().toISOString() })}\n`,
    );

    expect(setup.controller.hasLiveWindow()).toBe(true);
    expect(setup.controller.openWindow('https://instance.example/')).toMatchObject({ ok: true });
    expect(killCalls).toEqual([{ pid: 5151, signal: 'SIGTERM' }]);
    expect(readFileSync(runtimeKeyFile, 'utf8').trim()).toBe(currentKey);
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
    expect(typeof bridge.tabs.translatePage).toBe('function');
    expect(typeof bridge.tabs.translateSelection).toBe('function');
    expect(typeof bridge.tabs.onTranslateState).toBe('function');
    expect(typeof bridge.tabs.onChanged).toBe('function');
    expect(typeof bridge.ui.openExternal).toBe('function');
    expect(typeof bridge.ui.onThemeChanged).toBe('function');
    expect(typeof bridge.ui.favicon).toBe('function');
    expect(typeof bridge.ui.respondAuth).toBe('function');
    expect(typeof bridge.ui.resolveCertificateError).toBe('function');
    expect(typeof bridge.ui.onAuthRequest).toBe('function');
    expect(typeof bridge.ui.onCertificateError).toBe('function');
    expect(typeof bridge.history.count).toBe('function');

    await bridge.history.count('example');
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'history', method: 'count', args: ['example'] }],
    });
    await bridge.history.search('example', 50, 100);
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'history', method: 'search', args: ['example', 50, 100] }],
    });

    await bridge.tabs.list();
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'tabs', method: 'list', args: [] }],
    });
    await bridge.tabs.translatePage('tab-1', true);
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'tabs', method: 'translatePage', args: ['tab-1', true] }],
    });
    await bridge.tabs.translateSelection('tab-1');
    expect(invokes.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.call,
      args: [{ module: 'tabs', method: 'translateSelection', args: ['tab-1'] }],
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

    const translationStates: unknown[] = [];
    const offTranslation = bridge.tabs.onTranslateState((state) => translationStates.push(state));
    const translationHandlers = listeners.get(ENV_BROWSER_IPC.translateState) ?? [];
    expect(translationHandlers).toHaveLength(1);
    translationHandlers[0]!({}, { tabId: 'tab-1', state: 'translated', progress: 3, total: 3 });
    expect(translationStates).toEqual([{ tabId: 'tab-1', state: 'translated', progress: 3, total: 3 }]);
    offTranslation();
    expect(listeners.get(ENV_BROWSER_IPC.translateState)).toHaveLength(0);

    const themes: unknown[] = [];
    const offTheme = bridge.ui.onThemeChanged((theme) => themes.push(theme));
    const themeHandlers = listeners.get(ENV_BROWSER_IPC.themeChanged) ?? [];
    expect(themeHandlers).toHaveLength(1);
    themeHandlers[0]!({}, { theme: 'dark' });
    expect(themes).toEqual(['dark']);
    offTheme();
    expect(listeners.get(ENV_BROWSER_IPC.themeChanged)).toHaveLength(0);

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

  it('injects live side pane tab URLs from the host URL memory', () => {
    const reports: unknown[] = [];
    (globalThis as unknown as { zcodeEnvBrowserApp?: unknown }).zcodeEnvBrowserApp = {
      reportSidePane: (payload: unknown) => reports.push(payload),
    };
    rendererPayload();
    const api = (
      globalThis as unknown as {
        __zcodeEnvBrowserRenderer?: {
          reportSidePane(payload: unknown): void;
          setSidePaneUrls(urls: unknown): void;
        };
      }
    ).__zcodeEnvBrowserRenderer;
    api!.setSidePaneUrls({ 'browser-use:t1': 'https://live.example/a' });
    api!.reportSidePane({
      workspaceKey: '/proj',
      ownerTaskId: 'sess-1',
      activeTabId: 'browser-use:t1',
      tabs: [
        { id: 'browser-use:t1', type: 'browser-use', title: 'Live' },
        { id: 'browser:t2', type: 'browser', title: 'Init', initialUrl: 'https://initial.example/' },
      ],
    });
    api!.setSidePaneUrls({ 'browser-use:t1': 'https://live.example/b', ignored: '   ' });
    api!.setSidePaneUrls({ 'browser-use:t1': 'https://live.example/b', ignored: '   ' });
    const tab2 = {
      id: 'browser:t2',
      type: 'browser',
      title: 'Init',
      initialUrl: 'https://initial.example/',
      url: 'https://initial.example/',
    };
    expect(reports).toEqual([
      {
        workspaceKey: '/proj',
        ownerTaskId: 'sess-1',
        activeTabId: 'browser-use:t1',
        tabs: [
          {
            id: 'browser-use:t1',
            type: 'browser-use',
            title: 'Live',
            url: 'https://live.example/a',
          },
          tab2,
        ],
      },
      {
        workspaceKey: '/proj',
        ownerTaskId: 'sess-1',
        activeTabId: 'browser-use:t1',
        tabs: [
          {
            id: 'browser-use:t1',
            type: 'browser-use',
            title: 'Live',
            url: 'https://live.example/b',
          },
          tab2,
        ],
      },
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
    const host = exposed.get('__envBrowserHost') as {
      request(payload: unknown): Promise<unknown>;
      subscribe(token: unknown, event: unknown, listener: unknown): () => void;
    };
    expect(Object.keys(host)).toEqual(['request', 'subscribe']);
    expect(typeof host.subscribe('token-1', 'theme', () => {})).toBe('function');
    expect(host.subscribe('', 'theme', () => {})()).toBeUndefined();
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
        { channel: ENV_BROWSER_BOOTSTRAP_CHANNEL, args: [{ url: 'https://example.com/page', top: true }] },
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

  it('disables WebRTC on live Bilibili pages before site bootstrap scripts', () => {
    const scope = globalThis as unknown as {
      location?: unknown;
      RTCPeerConnection?: unknown;
      webkitRTCPeerConnection?: unknown;
    };
    const previousLocation = scope.location;
    const previousRtc = Object.getOwnPropertyDescriptor(scope, 'RTCPeerConnection');
    const previousWebkit = Object.getOwnPropertyDescriptor(scope, 'webkitRTCPeerConnection');
    scope.location = { href: 'https://live.bilibili.com/10617862' };
    Object.defineProperty(scope, 'RTCPeerConnection', {
      value: () => undefined,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(scope, 'webkitRTCPeerConnection', {
      value: () => undefined,
      configurable: true,
      writable: true,
    });
    try {
      expect(shouldDisableGuestWebRtc('https://live.bilibili.com/10617862')).toBe(true);
      expect(shouldDisableGuestWebRtc('https://sub.live.bilibili.com/')).toBe(true);
      expect(shouldDisableGuestWebRtc('https://www.bilibili.com/video/BV1')).toBe(false);
      expect(shouldDisableGuestWebRtc('https://example.com/')).toBe(false);
      const executed: Array<{ func: (...args: unknown[]) => unknown; args?: unknown[] }> = [];
      guestPreloadPayload({
        electron: {
          contextBridge: {
            exposeInMainWorld() {},
            executeInMainWorld(details: { func: (...args: unknown[]) => unknown; args?: unknown[] }) {
              executed.push(details);
            },
          },
          ipcRenderer: {
            invoke() {
              return Promise.resolve({ ok: true });
            },
            sendSync() {
              return { scripts: [], mainScripts: [] };
            },
          },
        },
      });
      expect(executed).toHaveLength(1);
      expect(executed[0]!.args?.[0]).toContain('RTCPeerConnection');
      executed[0]!.func(...(executed[0]!.args ?? []));
      expect('RTCPeerConnection' in scope).toBe(false);
      expect('webkitRTCPeerConnection' in scope).toBe(false);
    } finally {
      if (previousLocation === undefined) delete scope.location;
      else scope.location = previousLocation;
      for (const [name, previous] of [
        ['RTCPeerConnection', previousRtc],
        ['webkitRTCPeerConnection', previousWebkit],
      ] as const) {
        if (previous) Object.defineProperty(scope, name, previous);
        else delete scope[name];
      }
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
        { channel: ENV_BROWSER_BOOTSTRAP_CHANNEL, args: [{ url: 'https://example.com/late', top: true }] },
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
    expect(
      parseBrowserLaunchArgv([
        '/opt/zcode',
        '--zcode-env-browser',
        '--allow-file-access-from-files',
        '--ozone-platform=x11',
        'file:///tmp/%E9%9F%B3%E4%B9%90.html',
      ]),
    ).toEqual({ request: true, url: 'file:///tmp/%E9%9F%B3%E4%B9%90.html' });
    expect(
      parseBrowserLaunchArgv([
        '/opt/zcode',
        '--zcode-env-browser',
        '--ozone-platform=x11',
        'https://example.org/path',
      ]),
    ).toEqual({ request: true, url: 'https://example.org/path' });
    const rawFile = '/home/user/桌面/示例 页面.html';
    const local = parseBrowserLaunchArgv([
      '/opt/zcode',
      '--zcode-env-browser',
      '--allow-file-access-from-files',
      rawFile,
    ]);
    expect(local.request).toBe(true);
    expect(local.url).toMatch(/^file:\/\/\/home\/user\//);
    expect(decodeURIComponent(new URL(local.url!).pathname)).toBe(rawFile);
    expect(parseBrowserLaunchArgv(['/opt/zcode', '--zcode-env-browser=/tmp/My File#1.html']).url).toBe(
      'file:///tmp/My%20File%231.html',
    );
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
        'Comment=ZCode Browser from the ZCode environment',
        'Exec="/opt/Z Code/zcode" --zcode-env-browser %u',
        'Icon=web-browser',
        'Terminal=false',
        'Categories=Network;WebBrowser;',
        'MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;',
        '',
      ].join('\n'),
    );
    expect(buildDesktopEntryContent('/opt/Z Code/zcode', '/home/u/.zcode/apps/browser/icon.png')).toContain(
      'Icon=/home/u/.zcode/apps/browser/icon.png',
    );
    expect(buildDesktopEntryContent('/opt/Z Code/zcode', 'relative/icon.png')).toContain('Icon=web-browser');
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
    expect(readFileSync(desktopFile, 'utf8')).toBe(
      buildDesktopEntryContent(process.execPath, join(first.envRoot, 'apps', 'browser', 'icon.png')),
    );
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
    const iconPath = join(envRoot, 'apps', 'browser', 'icon.png');
    expect(win.options).toMatchObject({
      width: 1280,
      height: 860,
      minWidth: 800,
      minHeight: 560,
      title: 'ZCode Browser',
      icon: iconPath,
    });
    expect(existsSync(iconPath)).toBe(true);
    expect(statSync(iconPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(iconPath).equals(Buffer.from(ICON_BASE64, 'base64'))).toBe(true);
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
    expect(readFileSync(join(uiDir, 'browser.html'), 'utf8')).toContain('ZCode Browser');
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
    expect(first.harness.windows[0]!.options.autoHideMenuBar).toBe(true);
    expect(first.harness.windows[0]!.menuSet).toBe(true);
    expect(first.harness.windows[0]!.menuBarVisible).toBe(false);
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

  it('pushes nativeTheme changes to the browser window', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    expect(await Promise.resolve(harness.call('ui', 'getTheme'))).toBe('light');
    const win = harness.windows[0]!;
    const before = win.webContents.sent.length;
    harness.setNativeTheme(true);
    expect(win.webContents.sent.slice(before)).toContainEqual({
      channel: ENV_BROWSER_IPC.themeChanged,
      payload: { theme: 'dark' },
    });
    expect(await Promise.resolve(harness.call('ui', 'getTheme'))).toBe('dark');
  });

  it('sends the effective browser theme to guest pages and includes it in bootstrap', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const win = harness.windows[0]!;
    const guest = createFakeWebContents(701);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(701, guest);
    win.webContents.emit('did-attach-webview', {}, guest, {});

    guest.emit('dom-ready');
    expect(guest.debugger.attachCalls).toBe(0);
    expect(guest.sent).toContainEqual({
      channel: ENV_BROWSER_IPC.siteTheme,
      payload: { theme: 'light' },
    });
    const initialBoot = harness.bootstrap({ url: 'https://example.com/page', top: true }, 701);
    expect(initialBoot.siteTheme).toBe('light');

    await harness.call('ui', 'setThemePreference', ['dark']);
    expect(guest.sent).toContainEqual({
      channel: ENV_BROWSER_IPC.siteTheme,
      payload: { theme: 'dark' },
    });
    expect(harness.bootstrap({ url: 'https://example.com/page', top: true }, 701).siteTheme).toBe('dark');

    harness.setNativeTheme(false);
    await harness.call('ui', 'setThemePreference', ['system']);
    expect(guest.sent.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.siteTheme,
      payload: { theme: 'light' },
    });
    harness.setNativeTheme(true);
    expect(guest.sent.at(-1)).toEqual({
      channel: ENV_BROWSER_IPC.siteTheme,
      payload: { theme: 'dark' },
    });
  });

  it('persists the theme preference in the stable state directory across restarts', async () => {
    const first = setup({ enabled: true });
    await first.controller.ready;
    expect(await Promise.resolve(first.harness.call('ui', 'getThemePreference'))).toBeNull();
    await first.harness.call('ui', 'setThemePreference', ['dark']);
    const themeFile = join(first.stateDir, 'theme-mode.json');
    expect(JSON.parse(readFileSync(themeFile, 'utf8'))).toEqual({
      schemaVersion: 1,
      preference: 'dark',
    });
    expect(statSync(themeFile).mode & 0o777).toBe(0o600);
    first.controller.closeWindow();

    const second = setup({ enabled: true, dataDir: first.dataDir });
    await second.controller.ready;
    expect(await Promise.resolve(second.harness.call('ui', 'getThemePreference'))).toBe('dark');
    const win = second.harness.windows[0]!;
    const guest = createFakeWebContents(702);
    guest.url = 'https://example.com/page';
    second.harness.webContentsById.set(702, guest);
    win.webContents.emit('did-attach-webview', {}, guest, {});
    guest.emit('dom-ready');
    expect(guest.sent).toContainEqual({
      channel: ENV_BROWSER_IPC.siteTheme,
      payload: { theme: 'dark' },
    });
    second.controller.closeWindow();
  });

  it('discovers a bookmark favicon from the site HTML', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    harness.sessionFetch.handler = (url) => {
      if (url === 'https://mail.example.com/') {
        const html = Buffer.from(
          '<html><head><link rel="icon" href="/assets/icon.png"></head></html>',
          'utf8',
        );
        return {
          ok: true,
          status: 200,
          url,
          headers: { get: () => 'text/html; charset=utf-8' },
          arrayBuffer: () =>
            Promise.resolve(html.buffer.slice(html.byteOffset, html.byteOffset + html.byteLength)),
        };
      }
      if (url === 'https://mail.example.com/assets/icon.png') {
        const icon = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'image/png' },
          arrayBuffer: () => Promise.resolve(icon.buffer),
        };
      }
      return {
        ok: false,
        status: 404,
        headers: { get: () => null },
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      };
    };
    const dataUrl = await Promise.resolve(harness.call('ui', 'favicon', ['https://mail.example.com/']));
    expect(dataUrl).toBe('data:image/png;base64,iVBORw==');
  });

  it('opens guest popup requests as tabs and allows internal zcode tabs', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://start.example/', activate: true },
    ])) as { id: string };
    const guest = createFakeWebContents(77);
    guest.url = 'https://start.example/';
    harness.webContentsById.set(77, guest);
    await harness.call('tabs', 'attachGuest', [tab.id, 77]);
    expect(guest.windowOpenHandler).toBeTruthy();
    expect(
      guest.windowOpenHandler!({ url: 'https://popup.example/page', disposition: 'foreground-tab' }),
    ).toEqual({
      action: 'deny',
    });
    const listed = (await harness.call('tabs', 'list')) as {
      tabs: Array<{ url: string; loading: boolean }>;
      activeTabId: string | null;
    };
    expect(listed.tabs.map((item) => item.url)).toEqual([
      'https://start.example/',
      'https://popup.example/page',
    ]);
    expect(listed.tabs[1]!.loading).toBe(false);

    const internal = (await harness.call('tabs', 'create', [
      { url: 'zcode://bookmarks', activate: true },
    ])) as { id: string; url: string };
    expect(internal.url).toBe('zcode://bookmarks');
    const internalList = (await harness.call('tabs', 'list')) as {
      activeTabId: string | null;
    };
    expect(internalList.activeTabId).toBe(internal.id);

    for (const panel of ['downloads', 'cookies']) {
      const url = `zcode://${panel}`;
      const created = (await harness.call('tabs', 'create', [{ url, activate: true }])) as {
        id: string;
        url: string;
      };
      expect(created.url).toBe(url);
      const listedTabs = (await harness.call('tabs', 'list')) as {
        activeTabId: string | null;
      };
      expect(listedTabs.activeTabId).toBe(created.id);
    }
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

  it('syncs shared cookies in standalone mode and reloads focused matching guests', async () => {
    const { harness, controller, stateDir } = setup({ enabled: true, standalone: true });
    await controller.ready;
    await waitFor(() => harness.windows.length > 0);
    const win = harness.windows[0]!;
    const guest = createFakeWebContents(641);
    guest.url = 'https://github.com/climashscape';
    const other = createFakeWebContents(642);
    other.url = 'https://example.com/';
    harness.webContentsById.set(641, guest);
    harness.webContentsById.set(642, other);
    win.webContents.emit('did-attach-webview', {}, guest, {});
    win.webContents.emit('did-attach-webview', {}, other, {});
    const syncDir = join(stateDir, 'cookie-sync');
    mkdirSync(syncDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(syncDir, 'zcode-main.pid'), `${process.pid}\n`, { mode: 0o600 });

    harness.emitCookieChange({
      name: 'local_login',
      value: '1',
      domain: 'example.com',
      hostOnly: true,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    });
    const ownSpool = join(syncDir, 'standalone.json');
    await waitFor(() => existsSync(ownSpool), 3000);
    const ownMessage = JSON.parse(readFileSync(ownSpool, 'utf8')) as {
      changes: Array<{ cookie: { name: string } }>;
    };
    expect(ownMessage.changes[0]!.cookie.name).toBe('local_login');

    const peerSpool = join(syncDir, 'zcode.json');
    const peerClaim = join(syncDir, 'zcode.claim.json');
    writeFileSync(
      peerSpool,
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now(),
        changes: [
          {
            removed: false,
            cookie: {
              name: 'user_session',
              value: 'abc',
              domain: '.github.com',
              hostOnly: false,
              path: '/',
              secure: true,
              httpOnly: true,
              session: false,
              expirationDate: 1900000000,
            },
          },
        ],
      }),
    );
    await waitFor(
      () => harness.cookieJar.size === 1 && !existsSync(peerSpool) && !existsSync(peerClaim),
      3000,
    );
    expect([...harness.cookieJar.values()][0]).toMatchObject({
      name: 'user_session',
      value: 'abc',
      domain: '.github.com',
    });
    expect(guest.reloadCount).toBe(0);
    expect(other.reloadCount).toBe(0);

    win.focusedNow = true;
    win.emit('focus');
    await waitFor(() => guest.reloadCount === 1, 3000);
    expect(other.reloadCount).toBe(0);

    writeFileSync(
      peerSpool,
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now() + 1000,
        changes: [
          {
            removed: false,
            cookie: {
              name: 'dotcom_user',
              value: 'climashscape',
              domain: 'github.com',
              hostOnly: true,
              path: '/',
              secure: true,
              httpOnly: true,
              session: true,
            },
          },
        ],
      }),
    );
    await waitFor(() => harness.cookieJar.size === 2, 3000);
    await waitFor(() => guest.reloadCount === 2, 3000);
    expect(other.reloadCount).toBe(0);
    harness.appEmit('will-quit');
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

describe('env-browser web authentication prompts', () => {
  it('prompts for HTTP auth credentials and passes them or a cancel to Electron', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const win = harness.windows[0]!;
    const guest = createFakeWebContents(701);
    guest.url = 'https://private.example/secret';
    harness.webContentsById.set(701, guest);
    win.webContents.emit('did-attach-webview', {}, guest, {});

    const answered: unknown[][] = [];
    let prevented = 0;
    harness.appEmit(
      'login',
      {
        preventDefault() {
          prevented += 1;
        },
      },
      guest,
      { url: 'https://private.example/secret', isRequestForNavigation: true },
      { isProxy: false, scheme: 'basic', host: 'private.example', port: 443, realm: 'Restricted' },
      (...args: unknown[]) => answered.push(args),
    );
    expect(prevented).toBe(1);
    const prompts = win.webContents.sent.filter((item) => item.channel === ENV_BROWSER_IPC.authRequest);
    expect(prompts).toHaveLength(1);
    const request = prompts[0]!.payload as { id: string; host: string; realm: string; url: string };
    expect(request).toMatchObject({
      host: 'private.example',
      port: 443,
      realm: 'Restricted',
      scheme: 'basic',
      isProxy: false,
      url: 'https://private.example/secret',
    });
    expect(answered).toEqual([]);
    expect(
      await Promise.resolve(
        harness.call('ui', 'respondAuth', [request.id, { username: 'alice', password: 's3cret' }]),
      ),
    ).toEqual({ ok: true });
    expect(answered).toEqual([['alice', 's3cret']]);
    expect(await Promise.resolve(harness.call('ui', 'respondAuth', [request.id, null]))).toEqual({
      ok: false,
    });

    harness.appEmit(
      'login',
      {
        preventDefault() {
          prevented += 1;
        },
      },
      guest,
      { url: 'https://private.example/other' },
      { host: 'private.example', scheme: 'basic', realm: 'Restricted', isProxy: false },
      (...args: unknown[]) => answered.push(args),
    );
    const cancelRequest = win.webContents.sent.at(-1)!.payload as { id: string };
    expect(await Promise.resolve(harness.call('ui', 'respondAuth', [cancelRequest.id, null]))).toEqual({
      ok: true,
    });
    expect(answered.at(-1)).toEqual([]);
  });

  it('ignores auth challenges from webContents outside the browser', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const win = harness.windows[0]!;
    const before = win.webContents.sent.length;
    const other = createFakeWebContents(702);
    let prevented = 0;
    let answered = 0;
    harness.appEmit(
      'login',
      {
        preventDefault() {
          prevented += 1;
        },
      },
      other,
      { url: 'https://other.example/' },
      { host: 'other.example', scheme: 'basic', realm: '' },
      () => {
        answered += 1;
      },
    );
    expect(prevented).toBe(0);
    expect(answered).toBe(0);
    expect(win.webContents.sent.length).toBe(before);
  });

  it('asks before trusting a certificate, remembers the choice for the window and reloads the guest', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const win = harness.windows[0]!;
    const guest = createFakeWebContents(711);
    guest.url = 'https://selfsigned.example/';
    harness.webContentsById.set(711, guest);
    win.webContents.emit('did-attach-webview', {}, guest, {});
    const cert = { data: 'PEM-CERT-1', subjectName: 'selfsigned.example', issuerName: 'Self' };
    let prevented = 0;
    const decisions: unknown[][] = [];
    const emitCert = () => {
      harness.appEmit(
        'certificate-error',
        {
          preventDefault() {
            prevented += 1;
          },
        },
        guest,
        'https://selfsigned.example/',
        'net::ERR_CERT_AUTHORITY_INVALID',
        cert,
        (...args: unknown[]) => decisions.push(args),
      );
    };
    emitCert();
    expect(prevented).toBe(1);
    expect(decisions).toEqual([[false]]);
    const prompts = win.webContents.sent.filter((item) => item.channel === ENV_BROWSER_IPC.certificateError);
    expect(prompts).toHaveLength(1);
    const prompt = prompts[0]!.payload as {
      id: string;
      url: string;
      error: string;
      subjectName: string;
    };
    expect(prompt).toMatchObject({
      url: 'https://selfsigned.example/',
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      subjectName: 'selfsigned.example',
    });
    expect(guest.loadedUrls).toEqual([]);
    expect(await Promise.resolve(harness.call('ui', 'resolveCertificateError', [prompt.id, true]))).toEqual({
      ok: true,
      proceeded: true,
    });
    expect(guest.loadedUrls).toEqual(['https://selfsigned.example/']);
    emitCert();
    expect(decisions.at(-1)).toEqual([true]);
    expect(
      win.webContents.sent.filter((item) => item.channel === ENV_BROWSER_IPC.certificateError),
    ).toHaveLength(1);
  });

  it('keeps rejecting a rejected certificate and answers unknown or cancelled prompts', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const win = harness.windows[0]!;
    const guest = createFakeWebContents(712);
    guest.url = 'https://badcert.example/';
    harness.webContentsById.set(712, guest);
    win.webContents.emit('did-attach-webview', {}, guest, {});
    const decisions: unknown[][] = [];
    const emitCert = () => {
      harness.appEmit(
        'certificate-error',
        { preventDefault() {} },
        guest,
        'https://badcert.example/',
        'net::ERR_CERT_DATE_INVALID',
        { data: 'PEM-CERT-2' },
        (...args: unknown[]) => decisions.push(args),
      );
    };
    emitCert();
    const prompts = win.webContents.sent.filter((item) => item.channel === ENV_BROWSER_IPC.certificateError);
    const prompt = prompts[0]!.payload as { id: string };
    expect(await Promise.resolve(harness.call('ui', 'resolveCertificateError', [prompt.id, false]))).toEqual({
      ok: true,
      proceeded: false,
    });
    expect(guest.loadedUrls).toEqual([]);
    emitCert();
    expect(decisions).toEqual([[false], [false]]);
    expect(
      win.webContents.sent.filter((item) => item.channel === ENV_BROWSER_IPC.certificateError),
    ).toHaveLength(2);
    expect(await Promise.resolve(harness.call('ui', 'resolveCertificateError', ['missing', true]))).toEqual({
      ok: false,
    });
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
    expect(guest.isolatedExecuted).toHaveLength(1);
    const executed = guest.isolatedExecuted[0]!;
    expect(executed.worldId).toBe(4242);
    expect(executed.userGesture).toBe(true);
    expect(executed.code).toContain('env-browser:demo:page-0');
    expect(executed.code).toContain('"capabilityId":"page-0"');
    expect(executed.code).toContain('"manifestId":"demo"');
    expect(executed.code).toContain('window.__demoRan = true;');
    expect(executed.code).toContain('globalThis.__envCapHost');
    const capabilityToken = capabilityGrantFromSource(executed.code);
    expect(capabilityToken).not.toBe('');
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
    const executedBeforeReload = guest.isolatedExecuted.length;
    expect(await harness.call('capabilities', 'reload', ['demo'])).toEqual({ ok: true });
    expect(guest.reloadCount).toBe(reloadsBefore + 1);
    guest.emit('dom-ready');
    expect(guest.isolatedExecuted.length).toBeGreaterThan(executedBeforeReload);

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
      capHandler(guestEvent, {
        ...(payload as Record<string, unknown>),
        token: capabilityToken,
      }) as EnvBrowserCapabilityResponse;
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
      {
        name: 'Disabled',
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'page.js',
          },
        ],
      },
      { 'page.js': 'void 0;' },
    );
    activateCapability(envRoot, 'disabled-cap', '1.0.0');
    const guest = createFakeWebContents(601);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(601, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    const bootstrap = harness.bootstrap({ url: 'https://example.com/page' }, 601);
    const token = capabilityGrantFromSource(bootstrap.scripts[0] ?? '');
    expect(token).not.toBe('');
    expect(await harness.call('capabilities', 'setEnabled', ['disabled-cap', false])).toEqual({ ok: true });
    const capHandler = harness.handlers.get(ENV_BROWSER_IPC.capRequest)!;
    expect(
      capHandler(
        { sender: guest },
        {
          token,
          capabilityId: 'disabled-cap',
          manifestId: 'disabled-cap',
          entryId: 'page-0',
          channel: 'storage.keys',
        },
      ),
    ).toMatchObject({ ok: false, error: { code: 'disabled' } });
  });

  it('enforces manifest permissions on capability bridge channels', async () => {
    const { harness, envRoot, controller } = setup({ enabled: true, defaultBrowser: false });
    await controller.ready;
    writeCapability(
      envRoot,
      'limited',
      '1.0.0',
      {
        permissions: [],
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'page.js',
          },
        ],
      },
      { 'page.js': 'void 0;' },
    );
    activateCapability(envRoot, 'limited', '1.0.0');
    writeCapability(
      envRoot,
      'granted',
      '1.0.0',
      {
        permissions: ['storage', 'notify', 'messages'],
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'page.js',
          },
        ],
      },
      { 'page.js': 'void 0;' },
    );
    activateCapability(envRoot, 'granted', '1.0.0');
    writeCapability(
      envRoot,
      'opener',
      '1.0.0',
      {
        permissions: ['open-external'],
        protocols: ['baiduyunguanjia'],
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'page.js',
          },
        ],
      },
      { 'page.js': 'void 0;' },
    );
    activateCapability(envRoot, 'opener', '1.0.0');
    const guest = createFakeWebContents(611);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(611, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    const tokens = capabilityTokensByManifest(
      harness.bootstrap({ url: 'https://example.com/page' }, 611).scripts,
    );
    const capCall = (capabilityId: string, channel: string, payload: unknown = {}) =>
      harness.capRequest(
        {
          token: tokens.get(capabilityId) ?? '',
          capabilityId,
          manifestId: capabilityId,
          entryId: 'page-0',
          channel,
          payload,
        },
        611,
      );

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
    expect(
      capCall('limited', 'openExternal', { url: 'baiduyunguanjia://evoked-sharelink/?param=x' }),
    ).toEqual({
      ok: false,
      error: { code: 'not-permitted', message: 'capability lacks permission: open-external' },
    });

    const externalUrl = 'baiduyunguanjia://evoked-sharelink/?param=eyJ1cmwiOiJ4In0%3D';
    expect(capCall('opener', 'openExternal', { url: externalUrl })).toEqual({ ok: true });
    expect(harness.openedExternal).toContain(externalUrl);
    expect(capCall('opener', 'openExternal', { url: 'https://example.com/' })).toEqual({
      ok: false,
      error: { code: 'not-permitted', message: 'openExternal 协议未在 protocols 中声明：https' },
    });
    expect(capCall('opener', 'openExternal', { url: 'not a url' })).toEqual({
      ok: false,
      error: { code: 'invalid-params', message: 'openExternal 需要合法的 URL' },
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
    expect(bootstrap.scripts).toHaveLength(1);
    expect(
      bootstrap.scripts.some(
        (script) => script.includes('env-browser:boot-ok:page-0') && script.includes('__bootStart'),
      ),
    ).toBe(true);
    expect(bootstrap.mainScripts).toHaveLength(1);
    expect(
      bootstrap.mainScripts.some(
        (script) => script.includes('env-browser:boot-main-ok:page-0') && script.includes('__bootMainOk'),
      ),
    ).toBe(true);
    const bootText = bootstrap.scripts.join('\n');
    expect(bootText).not.toContain('__bootEnd');
    expect(bootText).not.toContain('__bootMainDeny');
    expect(bootText).not.toContain('__bootDisabled');
    const bootMainText = bootstrap.mainScripts.join('\n');
    expect(bootMainText).not.toContain('__bootEnd');
    expect(bootMainText).not.toContain('__bootMainDeny');
    expect(bootMainText).not.toContain('__bootDisabled');
    expect(harness.bootstrap({ url: 'https://example.com/page' }, 999)).toEqual({
      scripts: [],
      mainScripts: [],
    });
    expect(harness.bootstrap({ url: 'javascript:alert(1)' }, 621)).toEqual({
      scripts: [],
      mainScripts: [],
    });
    expect(harness.bootstrap(null, 621)).toEqual({ scripts: [], mainScripts: [] });

    guest.emit('dom-ready');
    expect(guest.executed).toHaveLength(1);
    expect(guest.isolatedExecuted).toHaveLength(1);
    expect(guest.isolatedExecuted[0]!.worldId).toBe(4242);
    const executedCodes = guest.executed.map((entry) => entry.code).join('\n');
    const isolatedCodes = guest.isolatedExecuted.map((entry) => entry.code).join('\n');
    expect(isolatedCodes).toContain('env-browser:boot-ok:page-1');
    expect(executedCodes).toContain('env-browser:mw-allow:page-0');
    expect(executedCodes).toContain('__mwAllow');
    expect(isolatedCodes).not.toContain('__bootStart');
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
    expect(guest.isolatedExecuted).toHaveLength(1);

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
    expect(spawnCalls[0]!.args).toHaveLength(1);
    expect(parseOpenSessionHandoffArgv(spawnCalls[0]!.args)).toEqual({
      workspacePath: '/home/me/project',
      prompt: '请查看这个页面：https://page.example/',
      url: 'https://page.example/',
    });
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

    const moved = (await harness.call('bookmarks', 'move', [bookmark.id, folder.id])) as {
      ok: boolean;
    };
    expect(moved.ok).toBe(true);
    const treeAfterMove = (await harness.call('bookmarks', 'getTree')) as {
      children: Array<{ id: string; children?: Array<{ id: string }> }>;
    };
    const docs = treeAfterMove.children.find((node) => node.id === folder.id);
    expect(docs?.children?.map((node) => node.id)).toContain(bookmark.id);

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

    const guest = createFakeWebContents(78);
    guest.url = 'https://example.com/login';
    harness.webContentsById.set(78, guest);
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/login', activate: true },
    ])) as { id: string };
    await harness.call('tabs', 'attachGuest', [tab.id, 78]);
    const autofillHandler = harness.handlers.get(ENV_BROWSER_IPC.autofill)!;
    const saveHandler = harness.handlers.get(ENV_BROWSER_IPC.autofillSave)!;
    expect(autofillHandler({ sender: { id: 78 } })).toEqual({
      ok: true,
      unlocked: false,
      entries: [],
    });
    expect(saveHandler({ sender: { id: 78 } }, { username: 'alice', password: 'p1' })).toEqual({
      ok: false,
      error: 'locked',
    });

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
    expect(autofillHandler({ sender: { id: 78 } })).toEqual({
      ok: true,
      unlocked: true,
      entries: [
        {
          id: added.id,
          origin: 'https://example.com',
          username: 'alice',
          password: 'p1',
        },
      ],
    });
    expect(autofillHandler({ sender: { id: 999 } })).toEqual({ ok: false, error: 'unauthorized' });
    expect(saveHandler({ sender: { id: 78 } }, { username: 'alice', password: 'p1' })).toEqual({
      ok: true,
      saved: false,
      existing: true,
      id: added.id,
    });
    expect(saveHandler({ sender: { id: 78 } }, { username: 'alice', password: 'p3' })).toEqual({
      ok: true,
      saved: true,
      updated: true,
      id: added.id,
    });
    expect(autofillHandler({ sender: { id: 78 } })).toEqual({
      ok: true,
      unlocked: true,
      entries: [
        {
          id: added.id,
          origin: 'https://example.com',
          username: 'alice',
          password: 'p3',
        },
      ],
    });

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

  it('uses the sender frame origin for autofill inside cross-origin login frames', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    await harness.call('passwords', 'unlock', ['secret-pass']);
    const fixtureOrigin = 'https://login.example.org';
    const fixtureUser = 'example-user';
    const fixturePass = ['example', 'pass'].join('-');
    await harness.call('passwords', 'add', [
      { origin: fixtureOrigin, username: fixtureUser, password: fixturePass },
    ]);
    const guest = createFakeWebContents(79);
    guest.url = 'https://mail.example.com/';
    harness.webContentsById.set(79, guest);
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://mail.example.com/', activate: true },
    ])) as { id: string };
    await harness.call('tabs', 'attachGuest', [tab.id, 79]);
    const autofillHandler = harness.handlers.get(ENV_BROWSER_IPC.autofill)!;
    expect(autofillHandler({ sender: { id: 79 } })).toEqual({ ok: true, unlocked: true, entries: [] });
    expect(
      autofillHandler({
        sender: { id: 79 },
        senderFrame: { url: 'https://login.example.org/signin' },
      }),
    ).toEqual({
      ok: true,
      unlocked: true,
      entries: [
        {
          id: expect.any(String),
          origin: fixtureOrigin,
          username: fixtureUser,
          password: fixturePass,
        },
      ],
    });
  });

  it('remembers the unlock passphrase and auto-unlocks the vault on the next start', async () => {
    const first = setup({ enabled: true });
    const fixtureSecret = ['auto', 'pass'].join('-');
    await first.controller.ready;
    expect(await first.harness.call('passwords', 'unlock', ['secret-pass'])).toEqual({ ok: true });
    await first.harness.call('passwords', 'add', [
      { origin: 'https://auto.example', username: 'auto-user', password: fixtureSecret },
    ]);
    const unlockFile = join(first.stateDir, 'passwords-unlock.json');
    expect(existsSync(unlockFile)).toBe(true);
    expect(statSync(unlockFile).mode & 0o777).toBe(0o600);
    expect(readFileSync(unlockFile, 'utf8')).not.toContain('secret-pass');
    first.controller.closeWindow();

    const second = setup({ enabled: true, dataDir: first.dataDir });
    await second.controller.ready;
    expect(await second.harness.call('passwords', 'status')).toEqual({ unlocked: true });
    const list = (await second.harness.call('passwords', 'list')) as Array<{
      username: string;
      password: string;
    }>;
    expect(list).toEqual([
      expect.objectContaining({
        origin: 'https://auto.example',
        username: 'auto-user',
        password: fixtureSecret,
      }),
    ]);
    await second.harness.call('passwords', 'lock');
    expect(existsSync(unlockFile)).toBe(false);
    second.controller.closeWindow();

    const third = setup({ enabled: true, dataDir: first.dataDir });
    await third.controller.ready;
    expect(await third.harness.call('passwords', 'status')).toEqual({ unlocked: false });
    third.controller.closeWindow();
  });

  it('does not remember the vault passphrase without safeStorage', async () => {
    const fixturePassphrase = ['unlock', 'pass'].join('-');
    const first = setup({ enabled: true, disableSafeStorage: true });
    await first.controller.ready;
    expect(await first.harness.call('passwords', 'unlock', [fixturePassphrase])).toEqual({ ok: true });
    expect(existsSync(join(first.stateDir, 'passwords-unlock.json'))).toBe(false);
    first.controller.closeWindow();

    const second = setup({ enabled: true, dataDir: first.dataDir, disableSafeStorage: true });
    await second.controller.ready;
    expect(await second.harness.call('passwords', 'status')).toEqual({ unlocked: false });
    second.controller.closeWindow();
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
    cookies?: unknown;
  }): FirefoxRunner {
    return (script) => {
      let payload: unknown = { ok: true, records: [] };
      if (script.includes('moz_bookmarks')) payload = payloads.bookmarks ?? payload;
      else if (script.includes('logins.json')) payload = payloads.logins ?? payload;
      else if (script.includes('moz_places')) payload = payloads.history ?? payload;
      else if (script.includes('moz_cookies')) payload = payloads.cookies ?? payload;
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

  it('imports a large Firefox bookmark library in one linear pass', async () => {
    const firefoxHome = tempDir();
    const { defaultPath } = writeProfilesIni(firefoxHome);
    const records = Array.from({ length: 6000 }, (_, index) => ({
      title: `Item ${index}`,
      url: `https://large.example/${index}`,
      folderPath: [`Folder ${index % 50}`, `Sub ${index % 7}`],
      addedAt: 1000 + index,
      updatedAt: 2000 + index,
    }));
    const runner = fakeFirefoxRunner({ bookmarks: { ok: true, records } });
    const { harness, stateDir, controller } = setup({
      enabled: true,
      firefoxHome,
      firefoxRunner: runner,
    });
    await controller.ready;
    const started = Date.now();
    const result = (await harness.call('bookmarks', 'importFirefoxProfile')) as {
      ok: boolean;
      imported: number;
      profile: string;
    };
    expect(result).toEqual({ ok: true, imported: 6000, profile: defaultPath });
    expect(Date.now() - started).toBeLessThan(10000);
    const stored = JSON.parse(readFileSync(join(stateDir, 'bookmarks.json'), 'utf8')) as {
      root: StoredBookmarkNode;
    };
    expect(countStoredBookmarks(stored.root)).toBe(6000);
  }, 20_000);

  it('imports Firefox cookies into the shared session, exports, backs up and restores them', async () => {
    const firefoxHome = tempDir();
    const { defaultPath } = writeProfilesIni(firefoxHome);
    let reloads = 0;
    const runner = fakeFirefoxRunner({
      cookies: {
        ok: true,
        records: [
          {
            host: '.example.com',
            name: 'sid',
            value: 'abc',
            path: '/',
            expiry: 0,
            isSecure: true,
            isHttpOnly: true,
            sameSite: 1,
            originAttributes: '',
          },
          {
            host: '.example.org',
            name: 'buvid',
            value: 'xyz',
            path: '/',
            expiry: Math.floor(Date.now() / 1000) + 3600,
            isSecure: false,
            isHttpOnly: false,
            sameSite: 2,
            originAttributes: '',
          },
          {
            host: '.expired.example',
            name: 'old',
            value: 'x',
            path: '/',
            expiry: 1000,
            isSecure: false,
            isHttpOnly: false,
            sameSite: 256,
            originAttributes: '',
          },
        ],
      },
    });
    const { harness, controller } = setup({
      enabled: true,
      firefoxHome,
      firefoxRunner: runner,
      reloadSharedNetwork: () => {
        reloads += 1;
        return { ok: true, reloaded: true, pid: 500 };
      },
    });
    await controller.ready;
    const imported = (await harness.call('cookies', 'importFirefox')) as {
      ok: boolean;
      imported: number;
      failed: number;
      total: number;
      sites: number;
      profile: string;
      backup: string;
      applied: { ok: boolean; reloaded: boolean; pid?: number };
    };
    expect(imported).toMatchObject({
      ok: true,
      imported: 2,
      failed: 0,
      total: 2,
      sites: 2,
      profile: defaultPath,
    });
    expect(imported.applied).toMatchObject({ ok: true, reloaded: true, pid: 500 });
    expect(reloads).toBe(1);
    expect(harness.cookiePartition.value).toBe('persist:zcode-embedded-browser');
    expect(harness.cookieJar.size).toBe(2);
    expect(existsSync(join(imported.backup, 'cookies.json'))).toBe(true);
    expect(
      JSON.parse(readFileSync(join(imported.backup, 'cookies.json'), 'utf8')) as Record<string, unknown>,
    ).toMatchObject({ schemaVersion: 2, mode: 'safe' });

    const status = (await harness.call('cookies', 'status')) as {
      total: number;
      sites: Array<{ domain: string; count: number }>;
      partition: string;
    };
    expect(status.total).toBe(2);
    expect(status.partition).toBe('persist:zcode-embedded-browser');
    expect(status.sites).toEqual([
      { domain: 'example.com', count: 1 },
      { domain: 'example.org', count: 1 },
    ]);
    const exported = (await harness.call('cookies', 'exportNetscape')) as string;
    expect(exported).toContain('# Netscape HTTP Cookie File');
    expect(exported).toContain('.example.com\tTRUE\t/\tTRUE\t0\tsid\tabc');

    const backup = (await harness.call('cookies', 'backup', ['手动备份'])) as {
      ok: boolean;
      count: number;
      path: string;
    };
    expect(backup).toMatchObject({ ok: true, count: 2 });
    expect(existsSync(join(backup.path, 'cookies.json'))).toBe(true);
    const removed = (await harness.call('cookies', 'removeSite', ['example.com'])) as {
      removed: number;
      applied: { reloaded: boolean };
    };
    expect(removed.removed).toBe(1);
    expect(removed.applied.reloaded).toBe(true);
    expect(((await harness.call('cookies', 'status')) as { total: number }).total).toBe(1);

    const undone = (await harness.call('cookies', 'undo')) as { restored: number };
    expect(undone.restored).toBe(2);
    expect(((await harness.call('cookies', 'status')) as { total: number }).total).toBe(2);
    const cleared = (await harness.call('cookies', 'clearAll')) as { ok: boolean };
    expect(cleared.ok).toBe(true);
    expect(((await harness.call('cookies', 'status')) as { total: number }).total).toBe(0);
    const backups = (await harness.call('cookies', 'listBackups')) as {
      backups: Array<{ path: string; count: number }>;
    };
    expect(backups.backups.length).toBeGreaterThanOrEqual(3);
    const restored = (await harness.call('cookies', 'restoreBackup', [backup.path])) as {
      restored: number;
    };
    expect(restored.restored).toBe(2);
    expect(((await harness.call('cookies', 'status')) as { total: number }).total).toBe(2);

    const extra = (await harness.call('cookies', 'backup', ['待删除'])) as { path: string };
    expect(existsSync(extra.path)).toBe(true);
    expect(await harness.call('cookies', 'deleteBackup', [extra.path])).toEqual({
      ok: true,
      path: extra.path,
    });
    expect(existsSync(extra.path)).toBe(false);
    const afterDelete = (await harness.call('cookies', 'listBackups')) as {
      backups: Array<{ path: string }>;
    };
    expect(afterDelete.backups.some((item) => item.path === extra.path)).toBe(false);
    expect(() => harness.call('cookies', 'deleteBackup', ['/tmp/outside-backup'])).toThrow(/备份路径无效/);
  });

  it('creates, renames, recolors and removes account profiles with isolated sessions', async () => {
    const { harness, controller, stateDir } = setup({ enabled: true });
    await controller.ready;
    const initial = (await harness.call('profiles', 'list')) as {
      ok: boolean;
      profiles: Array<{ id: string; name: string; color: string; isDefault?: boolean; partition?: string }>;
    };
    expect(initial.profiles).toEqual([
      {
        id: 'default',
        name: '默认配置',
        color: '#4099ff',
        isDefault: true,
        partition: 'persist:zcode-embedded-browser',
      },
    ]);

    const created = (await harness.call('profiles', 'create', [{ name: '工作', color: '#46bf72' }])) as {
      ok: boolean;
      profile: { id: string; name: string; color: string; partition: string };
    };
    expect(created.ok).toBe(true);
    expect(created.profile).toMatchObject({ name: '工作', color: '#46bf72' });
    const profileId = created.profile.id;
    expect(created.profile.partition).toBe(`persist:zcode-env-browser-profile-${profileId}`);

    const renamed = (await harness.call('profiles', 'rename', [profileId, '工作账号'])) as {
      profile: { name: string };
    };
    expect(renamed.profile.name).toBe('工作账号');
    const recolored = (await harness.call('profiles', 'setColor', [profileId, '#EF4444'])) as {
      profile: { color: string };
    };
    expect(recolored.profile.color).toBe('#ff5c5c');
    const savedProfiles = JSON.parse(readFileSync(join(stateDir, 'profiles.json'), 'utf8')) as {
      schemaVersion: number;
      profiles: Array<{ id: string; name: string; color: string }>;
    };
    expect(savedProfiles.schemaVersion).toBe(1);
    expect(savedProfiles.profiles.find((profile) => profile.id === profileId)).toMatchObject({
      name: '工作账号',
      color: '#ff5c5c',
    });
    await expect(Promise.resolve(harness.call('profiles', 'remove', ['default']))).rejects.toThrow(
      /默认配置不可删除/,
    );

    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/', profileId, activate: true },
    ])) as EnvBrowserTabInfo;
    expect(tab.profileId).toBe(profileId);
    const storedTabs = JSON.parse(readFileSync(join(stateDir, 'tabs.json'), 'utf8')) as {
      tabs: Array<{ id: string; profileId?: string }>;
    };
    expect(storedTabs.tabs.find((item) => item.id === tab.id)?.profileId).toBe(profileId);

    const added = (await harness.call('cookies', 'add', [
      { domain: '.example.com', name: 'sid', value: 'work', path: '/', secure: true },
      profileId,
    ])) as { ok: boolean; backup: string };
    expect(added.ok).toBe(true);
    const partition = `persist:zcode-env-browser-profile-${profileId}`;
    expect(harness.partitionJars.get(partition)?.size).toBe(1);
    expect(harness.cookieJar.size).toBe(0);
    const defaults = (await harness.call('cookies', 'list', ['default'])) as { cookies: unknown[] };
    expect(defaults.cookies).toHaveLength(0);
    await harness.call('cookies', 'add', [
      { domain: 'other.example.com', name: 'pref', value: '1', path: '/' },
      'default',
    ]);
    const available = (await harness.call('profiles', 'availableForUrl', ['https://www.example.com/a'])) as {
      matches: string[];
    };
    expect(available.matches).toEqual([profileId]);

    harness.setClearStorageFailure(partition, new Error('clear denied'));
    await expect(Promise.resolve(harness.call('profiles', 'remove', [profileId]))).rejects.toThrow(
      'clear denied',
    );
    const afterFailure = (await harness.call('profiles', 'list')) as {
      profiles: Array<{ id: string }>;
    };
    expect(afterFailure.profiles.some((profile) => profile.id === profileId)).toBe(true);
    expect(harness.partitionJars.get(partition)?.size).toBe(1);
    harness.setClearStorageFailure(partition, null);

    const removed = (await harness.call('profiles', 'remove', [profileId])) as {
      ok: boolean;
      removedTabs: number;
    };
    expect(removed).toMatchObject({ ok: true, removedTabs: 0 });
    expect(harness.partitionJars.get(partition)?.size).toBe(0);
    const tabsAfter = (await harness.call('tabs', 'list')) as EnvBrowserTabsPayload;
    expect(tabsAfter.tabs.some((item) => item.id === tab.id)).toBe(false);
    const after = (await harness.call('profiles', 'list')) as { profiles: Array<{ id: string }> };
    expect(after.profiles.map((profile) => profile.id)).toEqual(['default']);
  });

  it('manages single cookies per profile with automatic backups, import and export', async () => {
    const { harness, controller, temp } = setup({ enabled: true });
    await controller.ready;
    const created = (await harness.call('profiles', 'create', [{ name: '小号', color: '#8b5cf6' }])) as {
      profile: { id: string };
    };
    const profileId = created.profile.id;
    const backupRoot = join(temp, 'cookie-backups', 'profiles', profileId);

    const added = (await harness.call('cookies', 'add', [
      {
        domain: '.example.org',
        name: 'token',
        value: 'abc',
        path: '/',
        secure: true,
        httpOnly: false,
        sameSite: 'lax',
      },
      profileId,
    ])) as { ok: boolean; backup: string };
    expect(added.ok).toBe(true);
    expect(added.backup.startsWith(backupRoot)).toBe(true);
    expect(existsSync(added.backup)).toBe(true);
    const listed = (await harness.call('cookies', 'list', [profileId])) as {
      cookies: Array<Record<string, unknown>>;
    };
    expect(listed.cookies).toEqual([
      expect.objectContaining({
        domain: '.example.org',
        name: 'token',
        value: 'abc',
        path: '/',
        secure: true,
        httpOnly: false,
        sameSite: 'lax',
      }),
    ]);

    const updated = (await harness.call('cookies', 'update', [
      { domain: '.example.org', name: 'token', path: '/' },
      { value: 'def', httpOnly: true, expirationDate: 1893456000 },
      profileId,
    ])) as { ok: boolean; cookie: Record<string, unknown>; backup: string };
    expect(updated.cookie).toMatchObject({ value: 'def', httpOnly: true, expirationDate: 1893456000 });
    const afterUpdate = (await harness.call('cookies', 'list', [profileId])) as {
      cookies: Array<Record<string, unknown>>;
    };
    expect(afterUpdate.cookies[0]).toMatchObject({ value: 'def', httpOnly: true });

    await harness.call('cookies', 'add', [
      { domain: '.example.net', name: 'pref', value: 'zh', path: '/', secure: false },
      profileId,
    ]);
    const jsonExport = (await harness.call('cookies', 'exportJson', [profileId])) as string;
    expect(JSON.parse(jsonExport)).toMatchObject({
      schemaVersion: 1,
      profileId,
      cookies: expect.arrayContaining([
        expect.objectContaining({ domain: '.example.org', name: 'token', value: 'def' }),
        expect.objectContaining({ domain: '.example.net', name: 'pref', value: 'zh' }),
      ]),
    });
    const netscape = (await harness.call('cookies', 'exportNetscape', [profileId])) as string;
    expect(netscape).toContain('.example.org\tTRUE\t/\tTRUE\t1893456000\ttoken\tdef');

    const removed = (await harness.call('cookies', 'remove', [
      { domain: '.example.org', name: 'token', path: '/' },
      profileId,
    ])) as { ok: boolean; removed: number; backup: string };
    expect(removed).toMatchObject({ ok: true, removed: 1 });
    const afterRemove = (await harness.call('cookies', 'list', [profileId])) as {
      cookies: Array<Record<string, unknown>>;
    };
    expect(afterRemove.cookies).toHaveLength(1);

    const importedNetscape = (await harness.call('cookies', 'importFile', [
      '# Netscape HTTP Cookie File\n#HttpOnly_.import.example\tTRUE\t/\tTRUE\t0\timp\tval\n',
      profileId,
    ])) as { imported: number; failed: number; backup: string };
    expect(importedNetscape).toMatchObject({ imported: 1, failed: 0 });
    const afterImport = (await harness.call('cookies', 'list', [profileId])) as {
      cookies: Array<Record<string, unknown>>;
    };
    expect(afterImport.cookies.find((cookie) => cookie.name === 'imp')).toMatchObject({
      domain: '.import.example',
      value: 'val',
      httpOnly: true,
      secure: true,
    });
    const importedJson = (await harness.call('cookies', 'importFile', [
      JSON.stringify({ cookies: [{ domain: 'json.example', name: 'j', value: 'v', path: '/' }] }),
      profileId,
    ])) as { imported: number };
    expect(importedJson.imported).toBe(1);

    const backups = (await harness.call('cookies', 'listBackups', [profileId])) as {
      backups: Array<{ path: string; count: number }>;
    };
    expect(backups.backups.length).toBeGreaterThanOrEqual(6);
    const undone = (await harness.call('cookies', 'undo', [profileId])) as { restored: number };
    expect(undone.restored).toBeGreaterThanOrEqual(1);
    const afterUndo = (await harness.call('cookies', 'list', [profileId])) as {
      cookies: Array<Record<string, unknown>>;
    };
    expect(afterUndo.cookies.some((cookie) => cookie.name === 'j')).toBe(false);
    expect(afterUndo.cookies.some((cookie) => cookie.name === 'imp')).toBe(true);

    await harness.call('cookies', 'add', [
      { domain: '.default.example', name: 'keep', value: '1', path: '/' },
      'default',
    ]);
    const cleared = (await harness.call('cookies', 'clearAll', [profileId])) as { ok: boolean };
    expect(cleared.ok).toBe(true);
    expect(
      ((await harness.call('cookies', 'list', [profileId])) as { cookies: unknown[] }).cookies,
    ).toHaveLength(0);
    const defaultAfter = (await harness.call('cookies', 'list', ['default'])) as {
      cookies: Array<Record<string, unknown>>;
    };
    expect(defaultAfter.cookies).toHaveLength(1);
  });

  it('runs capability actions and exposes host page and download channels', async () => {
    const outputDir = tempDir();
    const htmlPath = join(outputDir, 'page.html');
    const saveOptions: Array<Record<string, unknown>> = [];
    const { harness, envRoot, controller } = setup({
      enabled: true,
      showSaveDialog: (_win, dialogOptions) => {
        saveOptions.push(dialogOptions);
        return Promise.resolve({ canceled: false, filePath: htmlPath });
      },
    });
    await controller.ready;
    writeCapability(
      envRoot,
      'exporter',
      '1.0.0',
      {
        name: 'Exporter',
        permissions: ['page-fetch', 'page-capture', 'downloads'],
        actions: [{ id: 'run', label: '运行导出', js: 'action.js' }],
      },
      { 'action.js': 'return { message: "ok" };' },
    );
    activateCapability(envRoot, 'exporter', '1.0.0');
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/article', activate: true },
    ])) as { id: string };
    const guest = createFakeWebContents(81);
    guest.url = 'https://example.com/article';
    harness.webContentsById.set(81, guest);
    await harness.call('tabs', 'attachGuest', [tab.id, 81]);
    let actionGate: { code: string; token: string; release(value: unknown): void } | null = null;
    guest.executeJavaScript = (code: string) => {
      guest.executed.push({ code });
      if (code.includes('return (async function (cap)')) {
        let release: (value: unknown) => void = () => {};
        const pending = new Promise<unknown>((resolve) => {
          release = resolve;
        });
        actionGate = { code, token: capabilityGrantFromSource(code), release };
        return pending;
      }
      if (code.includes('scrollWidth')) {
        return Promise.resolve({
          width: 800,
          height: 2400,
          scrollX: 0,
          scrollY: 12,
          viewportWidth: 800,
          viewportHeight: 800,
          devicePixelRatio: 1,
        });
      }
      const scrollMatch = code.match(/state\.scrollTo\(([-\d.]+), ([-\d.]+)\)/);
      if (scrollMatch) {
        return Promise.resolve({ x: 0, y: Math.min(Number(scrollMatch[2]), 1600) });
      }
      if (code.includes('.wait()')) return Promise.resolve(true);
      if (code.includes('.finish()')) return Promise.resolve('ZmFrZS1zdGl0Y2hlZA==');
      if (code.includes('.addTile(')) return Promise.resolve(true);
      return Promise.resolve({ message: 'action-ran' });
    };

    const listed = (await harness.call('capabilities', 'list')) as Array<{
      id: string;
      actions?: Array<{ id: string; label: string }>;
    }>;
    expect(listed[0]?.actions).toEqual([{ id: 'run', label: '运行导出' }]);
    const actionPromise = harness.call('capabilities', 'execute', ['exporter', 'run']) as Promise<{
      ok: boolean;
      result: unknown;
    }>;
    await waitFor(() => actionGate !== null && actionGate.token.length > 0);
    const gate = actionGate!;
    const script = gate.code;
    expect(script).toContain('env-browser:exporter:action:run');
    expect(script).toContain('return (async function (cap)');
    expect(script).toContain('return { message: "ok" };');
    const actionRequest = (channel: string, payload: unknown) =>
      Promise.resolve(
        harness.capRequest(
          {
            token: gate.token,
            capabilityId: 'exporter',
            manifestId: 'exporter',
            entryId: 'action:run',
            channel,
            payload,
          },
          81,
        ),
      );

    harness.sessionFetch.handler = () => ({
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name === 'content-type' ? 'image/png' : null) },
      arrayBuffer: () => Promise.resolve(Uint8Array.from([1, 2, 3]).buffer),
    });
    const fetched = (await actionRequest('page.fetch', {
      url: 'https://cdn.example/a.png',
    })) as {
      ok: boolean;
      value?: { contentType: string; base64: string };
    };
    expect(fetched).toEqual({ ok: true, value: { contentType: 'image/png', base64: 'AQID' } });

    const blocked = (await actionRequest('page.fetch', {
      url: 'http://127.0.0.1:9/admin',
    })) as { ok: boolean; error?: { code: string } };
    expect(blocked).toMatchObject({ ok: false, error: { code: 'not-permitted' } });

    const captured = (await actionRequest('page.capture', { fullPage: true })) as {
      ok: boolean;
      value?: { width: number; height: number; truncated: boolean; base64: string };
    };
    expect(captured).toMatchObject({ ok: true, value: { width: 800, height: 2400, truncated: false } });
    expect(captured.value?.base64).toBe('ZmFrZS1zdGl0Y2hlZA==');
    expect(guest.debugger.commands).toEqual([
      { method: 'Page.captureScreenshot', params: { format: 'png', fromSurface: true } },
      { method: 'Page.captureScreenshot', params: { format: 'png', fromSurface: true } },
      { method: 'Page.captureScreenshot', params: { format: 'png', fromSurface: true } },
    ]);
    expect(guest.executed.filter((entry) => entry.code.includes('.addTile('))).toHaveLength(3);
    expect(guest.debugger.attachCalls).toBe(1);
    expect(guest.debugger.detachCalls).toBe(0);

    const saved = (await actionRequest('downloads.save', {
      filename: 'My Article.html',
      mime: 'text/html',
      text: '<!DOCTYPE html><html>ok</html>',
    })) as { ok: boolean; value?: { canceled: boolean; path?: string; bytes?: number } };
    expect(saved.ok).toBe(true);
    expect(saved.value).toMatchObject({ canceled: false, path: htmlPath });
    expect(readFileSync(htmlPath, 'utf8')).toContain('<html>ok</html>');
    expect(statSync(htmlPath).mode & 0o777).toBe(0o600);
    expect(saveOptions[0]).toMatchObject({
      title: '保存文件',
      filters: [{ name: 'HTML 文件', extensions: ['html'] }],
    });

    writeCapability(
      envRoot,
      'limited',
      '1.0.0',
      {
        permissions: [],
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'page.js',
          },
        ],
      },
      { 'page.js': 'void 0;' },
    );
    activateCapability(envRoot, 'limited', '1.0.0');
    const limitedToken =
      capabilityTokensByManifest(harness.bootstrap({ url: 'https://example.com/article' }, 81).scripts).get(
        'limited',
      ) ?? '';
    expect(limitedToken).not.toBe('');
    const denied = (await Promise.resolve(
      harness.capRequest(
        {
          token: limitedToken,
          capabilityId: 'limited',
          manifestId: 'limited',
          entryId: 'page-0',
          channel: 'downloads.save',
          payload: { filename: 'x.txt', text: 'x' },
        },
        81,
      ),
    )) as { ok: boolean; error?: { code: string } };
    expect(denied.error?.code).toBe('not-permitted');

    gate.release({ message: 'action-ran' });
    const action = await actionPromise;
    expect(action).toEqual({ ok: true, result: { message: 'action-ran' } });
    const revoked = (await Promise.resolve(
      harness.capRequest(
        {
          token: gate.token,
          capabilityId: 'exporter',
          manifestId: 'exporter',
          entryId: 'action:run',
          channel: 'page.fetch',
          payload: { url: 'https://cdn.example/a.png' },
        },
        81,
      ),
    )) as { ok: boolean; error?: { code: string } };
    expect(revoked).toMatchObject({ ok: false, error: { code: 'unauthorized' } });
  });

  it('passes the UI slot and a sanitized page context to capability actions as cap.action', async () => {
    const { harness, envRoot, controller } = setup({ enabled: true });
    await controller.ready;
    writeCapability(
      envRoot,
      'grabber',
      '1.0.0',
      { actions: [{ id: 'take', label: '抓取', js: 'action.js' }] },
      { 'action.js': 'return cap.action;' },
    );
    activateCapability(envRoot, 'grabber', '1.0.0');
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/article', activate: true },
    ])) as { id: string };
    const guest = createFakeWebContents(91);
    guest.url = 'https://example.com/article';
    harness.webContentsById.set(91, guest);
    await harness.call('tabs', 'attachGuest', [tab.id, 91]);
    guest.executeJavaScript = (code: string) => {
      guest.executed.push({ code });
      const match = /__config = Object\.freeze\((\{.*\})\);/.exec(code);
      return Promise.resolve(match ? (JSON.parse(match[1]!) as { action?: unknown }).action : null);
    };

    const withoutSlot = (await harness.call('capabilities', 'execute', ['grabber', 'take'])) as {
      result: unknown;
    };
    expect(withoutSlot.result).toBeNull();

    const fromToolbar = (await harness.call('capabilities', 'execute', [
      'grabber',
      'take',
      { source: 'toolbar', id: 'pin' },
    ])) as { result: unknown };
    expect(fromToolbar.result).toEqual({ source: 'toolbar', id: 'pin', context: null });

    const fromMenu = (await harness.call('capabilities', 'execute', [
      'grabber',
      'take',
      { source: 'menu', context: { linkUrl: 'https://evil.example/' } },
    ])) as { result: unknown };
    expect(fromMenu.result).toEqual({ source: 'menu', id: null, context: null });

    const fromContextMenu = (await harness.call('capabilities', 'execute', [
      'grabber',
      'take',
      {
        source: 'context-menu',
        id: 'download-link',
        context: {
          contextType: 'link',
          pageUrl: 'https://example.com/article',
          linkUrl: 'https://cdn.example/file.zip',
          linkText: 'x'.repeat(5000),
          script: 'alert(1)',
          x: 12.4,
          y: 30,
        },
      },
    ])) as { result: { source: string; id: string; context: Record<string, unknown> } };
    expect(fromContextMenu.result).toMatchObject({ source: 'context-menu', id: 'download-link' });
    expect(fromContextMenu.result.context.contextType).toBe('link');
    expect(fromContextMenu.result.context.linkUrl).toBe('https://cdn.example/file.zip');
    expect(fromContextMenu.result.context.linkText).toHaveLength(4096);
    expect(fromContextMenu.result.context.x).toBe(12);
    expect(fromContextMenu.result.context.script).toBeUndefined();

    await expect(
      harness.call('capabilities', 'execute', ['grabber', 'take', { source: 'page' }]),
    ).rejects.toMatchObject({ code: 'invalid-params' });
    await expect(
      harness.call('capabilities', 'execute', ['grabber', 'take', { source: 'toolbar' }]),
    ).rejects.toMatchObject({ code: 'invalid-params' });
    expect(readCapabilityLog(envRoot)).toContain(
      'action=take url=https://example.com/article source=context-menu',
    );
  });

  it('replaces the guest context menu with a window event and runs page edit commands in the guest', async () => {
    const { harness, controller } = setup({ enabled: true });
    await controller.ready;
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/article', activate: true },
    ])) as { id: string };
    const guest = createFakeWebContents(92);
    guest.url = 'https://example.com/article';
    let copies = 0;
    (guest as unknown as Record<string, unknown>).copy = () => {
      copies += 1;
      return Promise.resolve();
    };
    harness.webContentsById.set(92, guest);
    await harness.call('tabs', 'attachGuest', [tab.id, 92]);
    const windowContents = harness.windows[0]!.webContents;

    let prevented = false;
    guest.emit(
      'context-menu',
      {
        preventDefault: () => {
          prevented = true;
        },
      },
      {
        x: 120.4,
        y: 40.6,
        linkURL: 'https://cdn.example/file.zip',
        linkText: 'file.zip',
        pageURL: 'https://example.com/article',
        selectionText: 'x'.repeat(6000),
      },
    );
    expect(prevented).toBe(true);
    const sent = windowContents.sent.filter((item) => item.channel === ENV_BROWSER_IPC.pageContextMenu);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({
      tabId: tab.id,
      webContentsId: 92,
      x: 120,
      y: 41,
      contextType: 'link',
      linkUrl: 'https://cdn.example/file.zip',
      linkText: 'file.zip',
      pageUrl: 'https://example.com/article',
    });
    expect((sent[0]!.payload as { selectionText: string }).selectionText).toHaveLength(4096);

    guest.emit(
      'context-menu',
      {},
      { x: 5, y: 6, mediaType: 'image', srcURL: 'https://cdn.example/a.png', linkURL: 'https://x.example/' },
    );
    guest.emit('context-menu', {}, { x: 5, y: 6, selectionText: 'hello' });
    guest.emit('context-menu', {}, { x: 5, y: 6, isEditable: true });
    guest.emit('context-menu', {}, { x: 5, y: 6 });
    const contextTypes = windowContents.sent
      .filter((item) => item.channel === ENV_BROWSER_IPC.pageContextMenu)
      .map((item) => (item.payload as { contextType: string }).contextType);
    expect(contextTypes).toEqual(['link', 'image', 'selection', 'page', 'page']);

    expect(await harness.call('tabs', 'pageCommand', [tab.id, 'copy'])).toEqual({ ok: true });
    expect(copies).toBe(1);
    expect(await harness.call('tabs', 'pageCommand', [tab.id, 'paste'])).toEqual({
      ok: false,
      reason: 'guest-unavailable',
    });
    expect(() => harness.call('tabs', 'pageCommand', [tab.id, 'inspect'])).toThrow(/unknown page command/);
  });

  it('exposes settings, secrets, toolbar and context menus in the capability view and stores them', async () => {
    const { harness, envRoot, stateDir, controller } = setup({ enabled: true });
    await controller.ready;
    const iconSvg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    writeCapability(
      envRoot,
      'translator',
      '1.2.0',
      {
        name: 'Translator',
        permissions: ['storage', 'ai', 'net'],
        hosts: ['api.example.com'],
        settings: [
          { key: 'enabled', type: 'boolean', label: '启用', default: true },
          { key: 'channel', type: 'ai-channel', label: '渠道', default: 'auto' },
          { key: 'retries', type: 'number', label: '重试', default: 2, min: 0, max: 5, step: 1 },
          {
            key: 'mode',
            type: 'select',
            label: '模式',
            options: [
              { value: 'replace', label: '替换' },
              { value: 'dual', label: '双语' },
            ],
            default: 'replace',
          },
          { key: 'style', type: 'string', label: '样式', default: 'plain' },
        ],
        secrets: [{ key: 'apiKey', label: 'API Key' }],
        actions: [{ id: 'scan', label: '扫描', js: 'action.js' }],
        toolbar: [
          {
            id: 'toggle',
            label: '翻译',
            action: 'scan',
            icon: 'toolbar.svg',
            documentUrlPatterns: ['https://example.com/*'],
          },
          { id: 'quiet', label: '安静', action: 'scan' },
          { id: 'optin', label: '可选', action: 'scan', defaultVisible: false },
        ],
        contextMenus: [
          {
            id: 'translate-selection',
            label: '翻译所选',
            contexts: ['selection'],
            action: 'scan',
            documentUrlPatterns: ['*://*/*'],
          },
        ],
      },
      { 'action.js': 'return cap.action;', 'toolbar.svg': iconSvg },
    );
    activateCapability(envRoot, 'translator', '1.2.0');
    type ListedCapability = {
      id: string;
      hosts?: string[];
      settings?: Array<Record<string, unknown>>;
      secrets?: Array<Record<string, unknown>>;
      toolbar?: Array<Record<string, unknown>>;
      contextMenus?: Array<Record<string, unknown>>;
    };
    const readView = async (): Promise<ListedCapability> => {
      const listed = (await harness.call('capabilities', 'list')) as ListedCapability[];
      return listed.find((item) => item.id === 'translator')!;
    };

    const cap = await readView();
    expect(cap.hosts).toEqual(['api.example.com']);
    expect(cap.settings).toEqual([
      { key: 'enabled', type: 'boolean', label: '启用', default: true, value: true, stored: false },
      { key: 'channel', type: 'ai-channel', label: '渠道', default: 'auto', value: 'auto', stored: false },
      {
        key: 'retries',
        type: 'number',
        label: '重试',
        default: 2,
        min: 0,
        max: 5,
        step: 1,
        value: 2,
        stored: false,
      },
      {
        key: 'mode',
        type: 'select',
        label: '模式',
        options: [
          { value: 'replace', label: '替换' },
          { value: 'dual', label: '双语' },
        ],
        default: 'replace',
        value: 'replace',
        stored: false,
      },
      { key: 'style', type: 'string', label: '样式', default: 'plain', value: 'plain', stored: false },
    ]);
    expect(cap.secrets).toEqual([{ key: 'apiKey', label: 'API Key', set: false }]);
    expect(cap.toolbar).toEqual([
      {
        id: 'toggle',
        label: '翻译',
        action: 'scan',
        documentUrlPatterns: ['https://example.com/*'],
        icon: `data:image/svg+xml;base64,${Buffer.from(iconSvg).toString('base64')}`,
      },
      { id: 'quiet', label: '安静', action: 'scan' },
      { id: 'optin', label: '可选', action: 'scan', defaultVisible: false },
    ]);
    expect(cap.contextMenus).toEqual([
      {
        id: 'translate-selection',
        label: '翻译所选',
        contexts: ['selection'],
        action: 'scan',
        documentUrlPatterns: ['*://*/*'],
      },
    ]);

    expect(await harness.call('capabilities', 'setSetting', ['translator', 'retries', 3])).toEqual({
      ok: true,
      key: 'retries',
      value: 3,
      isDefault: false,
    });
    expect(readStoredValues(stateDir, 'translator')).toEqual({ retries: 3 });
    expect(await harness.call('capabilities', 'setSetting', ['translator', 'mode', 'dual'])).toMatchObject({
      ok: true,
      value: 'dual',
      isDefault: false,
    });
    expect(() => harness.call('capabilities', 'setSetting', ['translator', 'retries', 9])).toThrow(
      /不能大于/,
    );
    expect(() => harness.call('capabilities', 'setSetting', ['translator', 'mode', 'nope'])).toThrow(
      /不在可选项/,
    );
    expect(() => harness.call('capabilities', 'setSetting', ['translator', 'unknown', 1])).toThrow(/未声明/);
    expect(await harness.call('capabilities', 'setSetting', ['translator', 'retries', null])).toEqual({
      ok: true,
      key: 'retries',
      value: 2,
      isDefault: true,
    });
    expect(readStoredValues(stateDir, 'translator')).toEqual({ mode: 'dual' });
    const stored = await readView();
    expect(stored.settings?.find((item) => item.key === 'retries')).toMatchObject({
      value: 2,
      stored: false,
    });
    expect(stored.settings?.find((item) => item.key === 'mode')).toMatchObject({
      value: 'dual',
      stored: true,
    });

    expect(
      await harness.call('capabilities', 'setSecret', ['translator', 'apiKey', 'sk-secret-value']),
    ).toEqual({
      ok: true,
      key: 'apiKey',
      set: true,
    });
    const secretsFile = join(stateDir, 'capability-secrets.json');
    expect(statSync(secretsFile).mode & 0o777).toBe(0o600);
    expect(readFileSync(secretsFile, 'utf8')).toContain('sk-secret-value');
    expect((await readView()).secrets).toEqual([{ key: 'apiKey', label: 'API Key', set: true }]);
    expect(readCapabilityLog(envRoot)).not.toContain('sk-secret-value');
    expect(() => harness.call('capabilities', 'setSecret', ['translator', 'apiKey', ''])).toThrow(/非空/);
    expect(() => harness.call('capabilities', 'setSecret', ['translator', 'other', 'x'])).toThrow(/未声明/);
    expect(await harness.call('capabilities', 'clearSecret', ['translator', 'apiKey'])).toEqual({
      ok: true,
      key: 'apiKey',
      set: false,
    });
    expect((JSON.parse(readFileSync(secretsFile, 'utf8')) as { secrets: unknown }).secrets).toEqual({});
    expect((await readView()).secrets).toEqual([{ key: 'apiKey', label: 'API Key', set: false }]);
  });

  it('runs isolated scripts in world 4242, honours allFrames and serves package assets by scheme', async () => {
    const { harness, envRoot, controller } = setup({ enabled: true, standalone: true });
    await controller.ready;
    writeCapability(
      envRoot,
      'v2cap',
      '1.0.0',
      {
        permissions: ['main-world'],
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'start.js',
            css: 'start.css',
            allFrames: true,
          },
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'top.js',
          },
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'main',
            js: 'mw.js',
          },
          {
            matches: ['https://example.com/*'],
            runAt: 'document-end',
            world: 'isolated',
            js: 'end.js',
            css: 'end.css',
          },
        ],
      },
      {
        'start.js': 'window.__start = 1;',
        'start.css': '.start { color: red; }',
        'top.js': 'window.__top = 1;',
        'mw.js': 'window.__mw = 1;',
        'end.js': 'window.__end = 1;',
        'end.css': '.end { color: blue; }',
      },
    );
    activateCapability(envRoot, 'v2cap', '1.0.0');
    const guest = createFakeWebContents(640);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(640, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});

    const subframe = harness.bootstrap({ url: 'https://example.com/embed', top: false }, 640);
    expect(subframe.scripts).toHaveLength(1);
    expect(subframe.scripts[0]).toContain('env-browser:v2cap:page-0');
    expect(subframe.scripts[0]).toContain('__start');
    expect(subframe.mainScripts).toEqual([]);
    expect(subframe.scripts.join('\n')).not.toContain('__top');

    const top = harness.bootstrap({ url: 'https://example.com/page', top: true }, 640);
    expect(top.scripts).toHaveLength(2);
    const topText = top.scripts.join('\n');
    expect(topText).toContain('env-browser:v2cap:page-0');
    expect(topText).toContain('env-browser:v2cap:page-1');
    expect(topText).toContain('"host":"__envCapHost"');
    expect(topText).toContain('"assetBase":"zcode-cap://cap/v2cap/1.0.0/"');
    expect(top.mainScripts).toHaveLength(1);
    expect(top.mainScripts[0]).toContain('env-browser:v2cap:page-2');
    expect(top.mainScripts[0]).toContain('"host":"__envBrowserHost"');

    guest.emit('did-navigate', {}, 'https://example.com/page');
    expect(guest.insertedCss.some((css) => css.includes('.start'))).toBe(true);
    expect(guest.insertedCss.some((css) => css.includes('.end'))).toBe(false);

    guest.emit('dom-ready');
    expect(guest.executed).toHaveLength(0);
    expect(guest.isolatedExecuted).toHaveLength(1);
    expect(guest.isolatedExecuted[0]).toMatchObject({ worldId: 4242 });
    expect(guest.isolatedExecuted[0]!.code).toContain('env-browser:v2cap:page-3');
    expect(guest.insertedCss.some((css) => css.includes('.end'))).toBe(true);

    const handler = harness.protocolHandlers.get(CAPABILITY_SCHEME);
    expect(handler).toBeDefined();
    const okResponse = handler!({ url: 'zcode-cap://cap/v2cap/1.0.0/start.js' }) as Response;
    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get('content-type')).toContain('text/javascript');
    await expect(okResponse.text()).resolves.toBe('window.__start = 1;');
    expect(okResponse.headers.get('access-control-allow-origin')).toBe('*');
    expect((handler!({ url: 'zcode-cap://cap/v2cap/2.0.0/start.js' }) as Response).status).toBe(404);
    expect((handler!({ url: 'zcode-cap://cap/unknown/1.0.0/start.js' }) as Response).status).toBe(404);
    expect(
      (handler!({ url: 'zcode-cap://cap/v2cap/1.0.0/..%2F..%2Fmanifest.json' }) as Response).status,
    ).toBe(404);
    expect((handler!({ url: 'zcode-cap://other/v2cap/1.0.0/start.js' }) as Response).status).toBe(404);
  });

  it('serves capability channels: settings, secrets, theme, net, AI, storage events, ui state and notify', async () => {
    const keyOpenai = `probe-openai-${globalThis.crypto.randomUUID()}`;
    const keyGoat = `probe-goat-${globalThis.crypto.randomUUID()}`;
    const keyBigmodel = `probe-bigmodel-${globalThis.crypto.randomUUID()}`;
    const keyPlan = `probe-plan-${globalThis.crypto.randomUUID()}`;
    const keyPlan2 = `probe-plan2-${globalThis.crypto.randomUUID()}`;
    const keyZai = `probe-zai-${globalThis.crypto.randomUUID()}`;
    const keyOff = `probe-off-${globalThis.crypto.randomUUID()}`;
    const secretValue = `probe-secret-${globalThis.crypto.randomUUID()}`;
    const aiDir = tempDir();
    const builtinPath = join(tempDir(), 'builtin.json');
    writeFileSync(
      join(aiDir, 'provider_config.json'),
      JSON.stringify({
        schemaVersion: 1,
        config: {
          providerOrder: ['opencode-go-chat', 'cmd-goat', 'off-provider', 'plan-provider'],
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'opencode-go-chat',
                providerName: 'OpenCode Go',
                enabled: true,
                templateId: 'tpl-openai',
                config: { access: { apiKey: keyOpenai } },
              },
              {
                providerId: 'cmd-goat',
                providerName: 'Command GOAT',
                enabled: true,
                config: {
                  api: { type: 'openai-chat-completions', baseUrl: 'https://api.commandcode.ai/v1' },
                  access: { apiKey: keyGoat },
                },
              },
              {
                providerId: 'off-provider',
                providerName: 'Off',
                enabled: false,
                config: {
                  api: { type: 'openai-chat-completions', baseUrl: 'https://off.example/v1' },
                  access: { apiKey: keyOff },
                },
              },
              {
                providerId: 'plan-provider',
                providerName: 'Plan',
                enabled: true,
                config: {
                  api: {
                    type: 'openai-chat-completions',
                    baseUrl: 'https://zcode.z.ai/api/v1/zcode-plan',
                  },
                  access: { apiKey: keyPlan },
                },
              },
            ],
          },
          modelConfigRules: {
            providerModelRules: [
              { providerId: 'opencode-go-chat', modelId: 'deepseek-v4.1-flash', config: {} },
              { providerId: 'opencode-go-chat', modelId: 'subq-savant-1.4-free', config: {} },
              { providerId: 'cmd-goat', modelId: 'deepseek/deepseek-v4.1-flash', config: {} },
              { providerId: 'plan-provider', modelId: 'GLM-5.3', config: {} },
            ],
            manualProviderModelRules: [],
          },
        },
      }),
    );
    writeFileSync(
      join(aiDir, 'config.json'),
      JSON.stringify({
        provider: {
          'builtin:bigmodel': {
            kind: 'anthropic',
            name: 'Bigmodel - API Key',
            options: { baseURL: 'https://open.bigmodel.cn/api/anthropic', apiKey: keyBigmodel },
            models: { 'GLM-5.3': {}, 'GLM-5.3-Flash': { enabled: false } },
          },
          'builtin:bigmodel-start-plan': {
            kind: 'anthropic',
            name: 'Start Plan',
            options: { baseURL: 'https://zcode.z.ai/api/zcode-plan', apiKey: keyPlan2 },
            models: { 'GLM-5.3-Flash': {} },
          },
          'builtin:zai': {
            kind: 'anthropic',
            enabled: false,
            name: 'Z.ai',
            options: { baseURL: 'https://api.z.ai', apiKey: keyZai },
            models: { 'GLM-5.3': {} },
          },
        },
      }),
    );
    writeFileSync(
      builtinPath,
      JSON.stringify({
        config: {
          providerConfigRules: {
            templateRules: [
              {
                templateId: 'tpl-openai',
                config: {
                  api: { type: 'openai-chat-completions', baseUrl: 'https://opencode.ai/zen/go/v1' },
                },
              },
            ],
          },
        },
      }),
    );
    const { harness, envRoot, controller } = setup({
      enabled: true,
      aiConfigDir: aiDir,
      builtinProviderConfig: builtinPath,
    });
    await controller.ready;
    writeCapability(
      envRoot,
      'writer',
      '1.0.0',
      {
        permissions: ['storage', 'notify', 'ai', 'net', 'assets'],
        hosts: ['api.example.com', '*.allowed.example'],
        page: [
          {
            matches: ['https://example.com/*'],
            runAt: 'document-start',
            world: 'isolated',
            js: 'start.js',
          },
        ],
        settings: [
          { key: 'channel', type: 'ai-channel', label: '渠道', default: '' },
          { key: 'tone', type: 'string', label: '风格', default: 'plain' },
        ],
        secrets: [{ key: 'apiKey', label: 'API Key' }],
        actions: [{ id: 'run', label: '运行', js: 'action.js' }],
        toolbar: [{ id: 'toggle', label: '开关', action: 'run' }],
      },
      { 'action.js': 'return 1;', 'start.js': 'window.__writer = true;', 'asset.txt': 'hello' },
    );
    activateCapability(envRoot, 'writer', '1.0.0');

    const requests: Array<{ url: string; init: Record<string, unknown> }> = [];
    harness.sessionFetch.handler = (url, init) => {
      const request = (init ?? {}) as Record<string, unknown>;
      requests.push({ url, init: request });
      if (url.includes('11434')) {
        return new Response(JSON.stringify({ data: [{ id: 'tev1:fast' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('8080')) throw new Error('connection refused');
      if (url.endsWith('/chat/completions')) {
        return new Response(
          JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'chat-answer' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/messages')) {
        return new Response(JSON.stringify({ content: [{ type: 'text', text: 'anthropic-answer' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.startsWith('https://api.example.com/echo')) {
        return new Response('echo:ok', { status: 200, headers: { 'content-type': 'text/plain' } });
      }
      return new Response('nope', { status: 500 });
    };
    const channels = (await harness.call('capabilities', 'aiChannels')) as Array<{
      id: string;
      label: string;
      models: string[];
    }>;
    expect(channels.map((item) => item.id)).toEqual([
      'opencode-go-chat',
      'cmd-goat',
      'builtin:bigmodel',
      'local:ollama',
    ]);
    expect(channels.find((item) => item.id === 'builtin:bigmodel')?.models).toEqual(['GLM-5.3']);
    expect(channels.find((item) => item.id === 'local:ollama')?.models).toEqual(['tev1:fast']);

    const guest = createFakeWebContents(641);
    guest.url = 'https://example.com/page';
    harness.webContentsById.set(641, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    guest.emit('dom-ready');
    const boot = harness.bootstrap({ url: 'https://example.com/page', top: true }, 641);
    expect(boot.scripts).toHaveLength(1);
    const token = capabilityGrantFromSource(boot.scripts[0]!);
    expect(token).not.toBe('');
    const request = (channel: string, payload: unknown) =>
      Promise.resolve(
        harness.capRequest(
          { token, capabilityId: 'writer', manifestId: 'writer', entryId: 'page-0', channel, payload },
          641,
        ),
      ) as Promise<Record<string, unknown>>;

    await expect(request('settings.get', { key: 'tone' })).resolves.toEqual({ ok: true, value: 'plain' });
    await expect(request('secrets.isSet', { key: 'apiKey' })).resolves.toEqual({ ok: true, value: false });
    await harness.call('capabilities', 'setSecret', ['writer', 'apiKey', secretValue]);
    await expect(request('secrets.isSet', { key: 'apiKey' })).resolves.toEqual({ ok: true, value: true });
    await expect(request('settings.get', { key: 'unknown' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'invalid-params' },
    });

    // storage.set pushes a storage event to the grant that owns the injection.
    const stored = await request('storage.set', { key: 'draft', value: 'text' });
    expect(stored).toEqual({ ok: true });
    const storageEvents = guest.sent.filter(
      (item) =>
        item.channel === ENV_BROWSER_IPC.capEvent && (item.payload as { event?: string }).event === 'storage',
    );
    expect(storageEvents).toHaveLength(1);
    expect(storageEvents[0]!.payload).toMatchObject({
      token,
      event: 'storage',
      payload: { key: 'draft', oldValue: null, newValue: 'text' },
    });

    await expect(request('notify', { message: '任务完成', options: null })).resolves.toEqual({ ok: true });
    const toast = harness.windows[0]!.webContents.sent.find(
      (item) => item.channel === ENV_BROWSER_IPC.capabilityNotify,
    );
    expect(toast?.payload).toMatchObject({ capabilityId: 'writer', message: '任务完成', kind: 'info' });

    await expect(
      request('ui.setState', { buttonId: 'toggle', state: { active: true, badge: '开', title: '开关' } }),
    ).resolves.toEqual({ ok: true });
    const uiEvent = harness.windows[0]!.webContents.sent.find(
      (item) => item.channel === ENV_BROWSER_IPC.capabilityUi,
    );
    expect(uiEvent?.payload).toEqual({
      capabilityId: 'writer',
      buttonId: 'toggle',
      state: { active: true, badge: '开', title: '开关' },
    });
    await expect(request('ui.setState', { buttonId: 'nope', state: {} })).resolves.toMatchObject({
      ok: false,
      error: { code: 'invalid-params' },
    });

    // net.request: host allow list, no cookies, header filtering and response shape.
    const netOk = await request('net.request', {
      url: 'https://api.example.com/echo',
      headers: { 'x-custom': '1', cookie: 'session=evil', host: 'evil.example' },
    });
    expect(netOk).toEqual({
      ok: true,
      value: { status: 200, ok: true, contentType: 'text/plain', text: 'echo:ok' },
    });
    const netInit = requests.find((item) => item.url === 'https://api.example.com/echo')!.init;
    expect(netInit).toMatchObject({ credentials: 'omit', method: 'GET' });
    expect((netInit.headers as Record<string, string>)['x-custom']).toBe('1');
    expect((netInit.headers as Record<string, string>).cookie).toBeUndefined();
    expect((netInit.headers as Record<string, string>).host).toBeUndefined();
    await expect(request('net.request', { url: 'https://evil.example/x' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'not-permitted' },
    });
    await expect(request('net.request', { url: 'http://sub.allowed.example/x' })).resolves.toMatchObject({
      ok: true,
    });
    await expect(request('net.request', { url: 'file:///etc/passwd' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'not-permitted' },
    });

    // ai.complete: no channel selected yet, then the stored ai-channel drives the request.
    await expect(
      request('ai.complete', { messages: [{ role: 'user', content: 'hi' }] }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not-configured' } });
    await harness.call('capabilities', 'setSetting', ['writer', 'channel', 'cmd-goat']);
    const chat = await request('ai.complete', {
      messages: [
        { role: 'system', content: 'be brief' },
        { role: 'user', content: 'hello' },
      ],
      maxTokens: 64,
    });
    expect(chat).toEqual({
      ok: true,
      value: { text: 'chat-answer', model: 'deepseek/deepseek-v4.1-flash', channel: 'cmd-goat' },
    });
    const chatRequest = requests.find(
      (item) => item.url === 'https://api.commandcode.ai/v1/chat/completions',
    )!;
    const chatBody = JSON.parse(String(chatRequest.init.body)) as Record<string, unknown>;
    expect(chatBody).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash',
      max_tokens: 64,
      stream: false,
      reasoning_effort: 'off',
    });
    expect((chatRequest.init.headers as Record<string, string>).authorization).toBe(`Bearer ${keyGoat}`);
    expect(chatRequest.init.credentials).toBe('omit');

    await harness.call('capabilities', 'setSetting', ['writer', 'channel', 'opencode-go-chat']);
    const opencode = await request('ai.complete', { messages: [{ role: 'user', content: 'hi' }] });
    expect(opencode).toMatchObject({ ok: true, value: { text: 'chat-answer', channel: 'opencode-go-chat' } });
    const opencodeRequest = requests.find(
      (item) => item.url === 'https://opencode.ai/zen/go/v1/chat/completions',
    )!;
    expect((opencodeRequest.init.headers as Record<string, string>)['x-opencode-session']).toBeTruthy();
    expect((opencodeRequest.init.headers as Record<string, string>).authorization).toBe(
      `Bearer ${keyOpenai}`,
    );

    await harness.call('capabilities', 'setSetting', ['writer', 'channel', 'builtin:bigmodel']);
    const anthropic = await request('ai.complete', {
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'question' },
      ],
    });
    expect(anthropic).toEqual({
      ok: true,
      value: { text: 'anthropic-answer', model: 'GLM-5.3', channel: 'builtin:bigmodel' },
    });
    const anthropicRequest = requests.find(
      (item) => item.url === 'https://open.bigmodel.cn/api/anthropic/messages',
    )!;
    expect(anthropicRequest.init.headers).toMatchObject({
      'x-api-key': keyBigmodel,
      'anthropic-version': '2023-06-01',
    });
    const anthropicBody = JSON.parse(String(anthropicRequest.init.body)) as Record<string, unknown>;
    expect(anthropicBody).toMatchObject({
      model: 'GLM-5.3',
      system: 'sys',
      messages: [{ role: 'user', content: 'question' }],
    });

    // Embedded mode: assets.url returns data URLs, assets.source returns package JS text.
    const assetUrl = await request('assets.url', { path: 'asset.txt' });
    expect(assetUrl).toEqual({
      ok: true,
      value: `data:text/plain;base64,${Buffer.from('hello').toString('base64')}`,
    });
    const source = await request('assets.source', { path: 'start.js' });
    expect(source).toEqual({ ok: true, value: { path: 'start.js', source: 'window.__writer = true;' } });
    await expect(request('assets.url', { path: '../escape' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'invalid-params' },
    });

    // Theme: get, preference changes attach lazily and emulate media on guests.
    await expect(request('theme.get', {})).resolves.toEqual({ ok: true, value: 'light' });
    expect(guest.debugger.attachCalls).toBe(0);
    expect(guest.debugger.commands).toEqual([]);
    await harness.call('ui', 'setThemePreference', ['dark']);
    expect(guest.debugger.commands).toContainEqual({
      method: 'Emulation.setEmulatedMedia',
      params: { features: [{ name: 'prefers-color-scheme', value: 'dark' }] },
    });
    await expect(request('theme.get', {})).resolves.toEqual({ ok: true, value: 'dark' });
    expect(
      guest.sent.some(
        (item) =>
          item.channel === ENV_BROWSER_IPC.capEvent &&
          (item.payload as { event?: string }).event === 'theme' &&
          (item.payload as { payload?: { theme?: string } }).payload?.theme === 'dark',
      ),
    ).toBe(true);
    expect(guest.debugger.attachCalls).toBe(1);

    // Permissions still gate the new channels: a capability without `net` is refused.
    writeCapability(
      envRoot,
      'plain',
      '1.0.0',
      { page: [{ matches: ['https://example.com/*'], runAt: 'document-start', js: 'page.js' }] },
      { 'page.js': 'void 0;' },
    );
    activateCapability(envRoot, 'plain', '1.0.0');
    const plainToken =
      capabilityTokensByManifest(
        harness.bootstrap({ url: 'https://example.com/page', top: true }, 641).scripts,
      ).get('plain') ?? '';
    const denied = await Promise.resolve(
      harness.capRequest(
        {
          token: plainToken,
          capabilityId: 'plain',
          manifestId: 'plain',
          entryId: 'page-0',
          channel: 'net.request',
          payload: { url: 'https://api.example.com/echo' },
        },
        641,
      ),
    );
    expect(denied).toMatchObject({ ok: false, error: { code: 'not-permitted' } });
  });

  it('translates selections and page batches with the configured ZCode model', async () => {
    const aiDir = tempDir();
    const builtinPath = join(tempDir(), 'builtin.json');
    writeFileSync(builtinPath, JSON.stringify({}));
    const apiKey = `probe-translate-${globalThis.crypto.randomUUID()}`;
    writeFileSync(
      join(aiDir, 'provider_config.json'),
      JSON.stringify({
        schemaVersion: 1,
        config: {
          providerOrder: ['cmd-goat'],
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'cmd-goat',
                providerName: 'Command GOAT',
                enabled: true,
                config: {
                  api: { type: 'openai-chat-completions', baseUrl: 'https://api.commandcode.ai/v1' },
                  access: { apiKey },
                },
              },
            ],
          },
          modelConfigRules: {
            providerModelRules: [
              { providerId: 'cmd-goat', modelId: 'deepseek/deepseek-v4.1-flash', config: {} },
            ],
            manualProviderModelRules: [],
          },
        },
      }),
    );
    const { harness, dataDir, controller } = setup({
      enabled: true,
      aiConfigDir: aiDir,
      builtinProviderConfig: builtinPath,
    });
    await controller.ready;
    mkdirSync(join(dataDir, 'zcode-patches'), { recursive: true, mode: 0o700 });
    const settingsFile = join(dataDir, 'zcode-patches', 'settings.json');
    writeFileSync(
      settingsFile,
      JSON.stringify({
        schemaVersion: 1,
        units: { 'env-browser': true },
        values: {
          'env-browser.translateProviderId': 'cmd-goat',
          'env-browser.translateModelId': 'deepseek/deepseek-v4.1-flash',
          'env-browser.translateTargetLanguage': 'zh-CN',
        },
      }),
    );
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    harness.sessionFetch.handler = (url, init) => {
      const initRecord = init as { body?: unknown } | undefined;
      const rawBody = typeof initRecord?.body === 'string' ? initRecord.body : '{}';
      const body = JSON.parse(rawBody) as Record<string, unknown>;
      requests.push({ url, body });
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const last = messages[messages.length - 1] as { content?: unknown } | undefined;
      const user = typeof last?.content === 'string' ? last.content : '';
      let answer = '';
      if (user.includes('<source>')) {
        answer = '你好，世界';
      } else {
        const match = user.match(/<segments>\n([\s\S]*?)\n<\/segments>/);
        const segments = match ? (JSON.parse(match[1]!) as Array<{ id: string; text: string }>) : [];
        answer = JSON.stringify({
          translations: segments.map((segment) => ({ id: segment.id, text: `译:${segment.text}` })),
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { role: 'assistant', content: answer } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/article', activate: true },
    ])) as { id: string };
    const guest = createFakeWebContents(731);
    guest.url = 'https://example.com/article';
    harness.webContentsById.set(731, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    await harness.call('tabs', 'attachGuest', [tab.id, 731]);
    const translate = harness.handlers.get(ENV_BROWSER_IPC.guestTranslate);
    expect(translate).toBeDefined();

    const selection = await translate!({ sender: guest }, { kind: 'selection', text: 'Hello world' });
    expect(selection).toEqual({
      ok: true,
      text: '你好，世界',
      model: 'deepseek/deepseek-v4.1-flash',
      channel: 'cmd-goat',
    });
    const chatRequest = requests.find((item) => item.url.endsWith('/chat/completions'))!;
    expect(chatRequest.url).toBe('https://api.commandcode.ai/v1/chat/completions');
    const selectionBody = chatRequest.body as {
      model?: string;
      max_tokens?: number;
      temperature?: number;
      reasoning_effort?: string;
      messages?: Array<{ content?: string }>;
    };
    expect(selectionBody).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash',
      temperature: 0.2,
      reasoning_effort: 'off',
    });
    expect(selectionBody.messages?.[0]?.content).toContain('翻译腔');
    expect(selectionBody.messages?.[1]?.content).toContain('Simplified Chinese');

    const pageResult = await translate!(
      { sender: guest },
      {
        kind: 'page',
        pageUrl: 'https://example.com/article',
        segments: [
          { id: 's1', text: 'First' },
          { id: 's2', text: 'Second' },
        ],
      },
    );
    expect(pageResult).toEqual({
      ok: true,
      translations: [
        { id: 's1', text: '译:First' },
        { id: 's2', text: '译:Second' },
      ],
      model: 'deepseek/deepseek-v4.1-flash',
      channel: 'cmd-goat',
    });
    expect(requests.filter((item) => item.url.endsWith('/chat/completions'))).toHaveLength(2);

    const stateHandler = harness.syncHandlers.get(ENV_BROWSER_IPC.guestTranslateEvent);
    expect(stateHandler).toBeDefined();
    stateHandler!({ sender: guest }, { state: 'translated', progress: 2, total: 2 });
    const stateMessage = harness.windows[0]!.webContents.sent.filter(
      (item) => item.channel === ENV_BROWSER_IPC.translateState,
    ).at(-1);
    expect(stateMessage?.payload).toEqual({
      tabId: tab.id,
      state: 'translated',
      progress: 2,
      total: 2,
    });

    expect(await harness.call('tabs', 'translatePage', [tab.id, true])).toEqual({
      ok: true,
      enabled: true,
    });
    expect(
      guest.sent.filter((item) => item.channel === ENV_BROWSER_IPC.pageTranslate).at(-1)?.payload,
    ).toEqual({ enabled: true, targetLanguage: 'zh-CN' });
    const pageStateMessage = harness.windows[0]!.webContents.sent.filter(
      (item) => item.channel === ENV_BROWSER_IPC.translateState,
    ).at(-1);
    expect(pageStateMessage?.payload).toEqual({ tabId: tab.id, state: 'translating' });

    expect(await harness.call('tabs', 'translateSelection', [tab.id])).toEqual({ ok: true });
    expect(
      guest.sent.filter((item) => item.channel === ENV_BROWSER_IPC.pageTranslate).at(-1)?.payload,
    ).toEqual({ kind: 'selection' });

    rmSync(settingsFile);
    const missing = await translate!({ sender: guest }, { kind: 'selection', text: 'No model' });
    expect(missing).toMatchObject({ ok: false, error: { code: 'not-configured' } });
    const untrusted = await translate!({ sender: { id: 9999 } }, { kind: 'selection', text: 'x' });
    expect(untrusted).toMatchObject({ ok: false, error: { code: 'unauthorized' } });
  });

  it('turns reasoning off for translation and retries without it when rejected', async () => {
    const aiDir = tempDir();
    const builtinPath = join(tempDir(), 'builtin.json');
    writeFileSync(builtinPath, JSON.stringify({}));
    const apiKey = `probe-reasoning-${globalThis.crypto.randomUUID()}`;
    writeFileSync(
      join(aiDir, 'provider_config.json'),
      JSON.stringify({
        schemaVersion: 1,
        config: {
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'opencode-go-chat',
                providerName: 'OpenCode Go',
                enabled: true,
                config: {
                  api: {
                    type: 'openai-chat-completions',
                    baseUrl: 'https://opencode.ai/zen/go/v1',
                  },
                  access: { apiKey },
                },
              },
            ],
          },
          modelConfigRules: {
            providerModelRules: [],
            manualProviderModelRules: [
              {
                providerId: 'opencode-go-chat',
                modelId: 'deepseek-v4.1-flash',
                config: {
                  enabled: true,
                  optionSpecs: {
                    reasoningLevel: {
                      values: ['low', 'high', 'max'],
                      map: '{"reasoning_effort": reasoningLevel}',
                    },
                  },
                },
              },
            ],
          },
        },
      }),
    );
    const { harness, dataDir, controller } = setup({
      enabled: true,
      aiConfigDir: aiDir,
      builtinProviderConfig: builtinPath,
    });
    await controller.ready;
    mkdirSync(join(dataDir, 'zcode-patches'), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(dataDir, 'zcode-patches', 'settings.json'),
      JSON.stringify({
        schemaVersion: 1,
        units: { 'env-browser': true },
        values: {
          'env-browser.translateProviderId': 'opencode-go-chat',
          'env-browser.translateModelId': 'deepseek-v4.1-flash',
          'env-browser.translateTargetLanguage': 'zh-CN',
        },
      }),
    );
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/article', activate: true },
    ])) as { id: string };
    const guest = createFakeWebContents(733);
    guest.url = 'https://example.com/article';
    harness.webContentsById.set(733, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    await harness.call('tabs', 'attachGuest', [tab.id, 733]);
    const bodies: Array<Record<string, unknown>> = [];
    let rejectFirst = true;
    harness.sessionFetch.handler = (_url, init) => {
      const initRecord = init as { body?: unknown } | undefined;
      const rawBody = typeof initRecord?.body === 'string' ? initRecord.body : '{}';
      const body = JSON.parse(rawBody) as Record<string, unknown>;
      bodies.push(body);
      if (rejectFirst) {
        rejectFirst = false;
        return new Response(JSON.stringify({ error: { message: 'unknown reasoning_effort' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '你好，世界' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const translate = harness.handlers.get(ENV_BROWSER_IPC.guestTranslate)!;
    const first = await translate({ sender: guest }, { kind: 'selection', text: 'Hello world' });
    expect(first).toMatchObject({ ok: true, text: '你好，世界' });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.reasoning_effort).toBe('off');
    expect(Object.prototype.hasOwnProperty.call(bodies[1] ?? {}, 'reasoning_effort')).toBe(false);
    const second = await translate({ sender: guest }, { kind: 'selection', text: 'Another' });
    expect(second).toMatchObject({ ok: true });
    expect(Object.prototype.hasOwnProperty.call(bodies[2] ?? {}, 'reasoning_effort')).toBe(false);
  });

  it('splits a page batch and retries when the model returns invalid JSON', async () => {
    const aiDir = tempDir();
    const builtinPath = join(tempDir(), 'builtin.json');
    writeFileSync(builtinPath, JSON.stringify({}));
    const apiKey = `probe-split-${globalThis.crypto.randomUUID()}`;
    writeFileSync(
      join(aiDir, 'provider_config.json'),
      JSON.stringify({
        schemaVersion: 1,
        config: {
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'plain',
                providerName: 'Plain',
                enabled: true,
                config: {
                  api: { type: 'openai-chat-completions', baseUrl: 'https://plain.example/v1' },
                  access: { apiKey },
                },
              },
            ],
          },
          modelConfigRules: {
            providerModelRules: [],
            manualProviderModelRules: [
              { providerId: 'plain', modelId: 'plain-model', config: { enabled: true } },
            ],
          },
        },
      }),
    );
    const { harness, dataDir, controller } = setup({
      enabled: true,
      aiConfigDir: aiDir,
      builtinProviderConfig: builtinPath,
    });
    await controller.ready;
    mkdirSync(join(dataDir, 'zcode-patches'), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(dataDir, 'zcode-patches', 'settings.json'),
      JSON.stringify({
        schemaVersion: 1,
        units: { 'env-browser': true },
        values: {
          'env-browser.translateProviderId': 'plain',
          'env-browser.translateModelId': 'plain-model',
          'env-browser.translateTargetLanguage': 'zh-CN',
        },
      }),
    );
    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/article', activate: true },
    ])) as { id: string };
    const guest = createFakeWebContents(734);
    guest.url = 'https://example.com/article';
    harness.webContentsById.set(734, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    await harness.call('tabs', 'attachGuest', [tab.id, 734]);
    const requestCount = { value: 0 };
    harness.sessionFetch.handler = (_url, init) => {
      requestCount.value += 1;
      const initRecord = init as { body?: unknown } | undefined;
      const rawBody = typeof initRecord?.body === 'string' ? initRecord.body : '{}';
      const body = JSON.parse(rawBody) as { messages?: Array<{ content?: string }> };
      const user = body.messages?.[body.messages.length - 1]?.content ?? '';
      const match = user.match(/<segments>\n([\s\S]*?)\n<\/segments>/);
      const segments = match ? (JSON.parse(match[1]!) as Array<{ id: string; text: string }>) : [];
      const content =
        segments.length > 1
          ? 'not-json'
          : JSON.stringify({
              translations: segments.map((segment) => ({
                id: segment.id,
                text: `译:${segment.text}`,
              })),
            });
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const translate = harness.handlers.get(ENV_BROWSER_IPC.guestTranslate)!;
    const result = await translate(
      { sender: guest },
      {
        kind: 'page',
        pageUrl: 'https://example.com/article',
        segments: [
          { id: 's1', text: 'First' },
          { id: 's2', text: 'Second' },
        ],
      },
    );
    expect(result).toMatchObject({
      ok: true,
      translations: [
        { id: 's1', text: '译:First' },
        { id: 's2', text: '译:Second' },
      ],
    });
    expect(requestCount.value).toBe(3);
  });

  it('deduplicates repeated guest console warnings before writing browser.log', async () => {
    const { harness, envRoot, controller } = setup({ enabled: true });
    await controller.ready;
    const guest = createFakeWebContents(745);
    guest.url = 'https://repeat.example/page';
    harness.webContentsById.set(745, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    const warning = {
      level: 2,
      message: 'repeated warning marker',
      sourceId: 'https://repeat.example/app.js',
      lineNumber: 7,
    };
    guest.emit('console-message', {}, warning);
    guest.emit('console-message', {}, warning);
    guest.emit('console-message', {}, { ...warning, message: 'second warning marker' });
    const logFile = join(envRoot, 'apps', 'browser', 'logs', 'browser.log');
    const logText = readFileSync(logFile, 'utf8');
    expect(logText.split('repeated warning marker').length - 1).toBe(1);
    expect(logText.split('second warning marker').length - 1).toBe(1);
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

    // A legacy row with a zero first-visit time still loads, reusing its last visit time.
    writeFileSync(
      join(stateDir, 'history.json'),
      `${JSON.stringify({
        schemaVersion: 1,
        entries: [{ ...historyEntry, firstVisitAt: 0, lastVisitAt: 2000 }],
      })}\n`,
      { mode: 0o600 },
    );
    writeIpcRequest(stateDir, 'req-history-legacy', 'history.search', { query: 'history.example' });
    const legacySearch = await waitForIpcResponse(stateDir, 'req-history-legacy');
    expect(legacySearch.ok).toBe(true);
    expect(legacySearch.result).toEqual([{ ...historyEntry, firstVisitAt: 2000, lastVisitAt: 2000 }]);

    // An unreadable file is copied aside and never overwritten by a failed mutation.
    writeFileSync(join(stateDir, 'history.json'), '{bad json', { mode: 0o600 });
    writeIpcRequest(stateDir, 'req-history-broken-search', 'history.search', {});
    const brokenSearch = await waitForIpcResponse(stateDir, 'req-history-broken-search');
    expect(brokenSearch).toEqual({ id: 'req-history-broken-search', ok: true, result: [] });
    writeIpcRequest(stateDir, 'req-history-broken-remove', 'history.remove', {
      target: 'https://history.example/page',
    });
    const brokenRemove = await waitForIpcResponse(stateDir, 'req-history-broken-remove');
    expect(brokenRemove.ok).toBe(false);
    expect((brokenRemove.error as { code?: string }).code).toBe('corrupt');
    expect(readFileSync(join(stateDir, 'history.json'), 'utf8')).toBe('{bad json');
    expect(readdirSync(stateDir).filter((name) => name.startsWith('history.json.unreadable-'))).toHaveLength(
      1,
    );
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

    // Generated per run so no credential-like literal lives in the source.
    const PASSWORD_ALPHA = `pw-${crypto.randomUUID()}`;
    const PASSWORD_BETA = `pw-${crypto.randomUUID()}`;
    const PASSWORD_IMPORTED = `pw-${crypto.randomUUID()}`;
    writeIpcRequest(stateDir, 'pw-add', 'passwords.add', {
      origin: 'https://example.com/login',
      username: 'alice',
      password: PASSWORD_ALPHA,
      notes: 'first',
    });
    const added = await waitForIpcResponse(stateDir, 'pw-add');
    expect(added.ok).toBe(true);
    expect(added.result).toMatchObject({
      origin: 'https://example.com',
      username: 'alice',
      password: PASSWORD_ALPHA,
      notes: 'first',
    });
    const entryId = (added.result as { id: string }).id;
    expect(statSync(paths.responseFile('pw-add')).mode & 0o777).toBe(0o600);

    writeIpcRequest(stateDir, 'pw-list', 'passwords.list', { query: 'example' });
    const listed = await waitForIpcResponse(stateDir, 'pw-list');
    expect(listed.ok).toBe(true);
    expect(listed.result).toEqual([
      expect.objectContaining({ id: entryId, username: 'alice', password: PASSWORD_ALPHA }),
    ]);

    writeIpcRequest(stateDir, 'pw-update', 'passwords.update', {
      id: entryId,
      password: PASSWORD_BETA,
      notes: null,
      username: 'alice2',
    });
    const updated = await waitForIpcResponse(stateDir, 'pw-update');
    expect(updated.ok).toBe(true);
    expect(updated.result).toMatchObject({ id: entryId, username: 'alice2', password: PASSWORD_BETA });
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
      password: PASSWORD_BETA,
    });

    const importText = JSON.stringify({
      schemaVersion: 1,
      entries: [
        {
          id: 'imported-1',
          origin: 'https://second.example',
          username: 'bob',
          password: PASSWORD_IMPORTED,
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
    expect(vaultText).not.toContain(PASSWORD_BETA);
    expect(vaultText).not.toContain(PASSWORD_IMPORTED);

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
      expect(logText).not.toContain(PASSWORD_ALPHA);
      expect(logText).not.toContain(PASSWORD_BETA);
      expect(logText).not.toContain('pw-gamma-3');
      expect(logText).not.toContain(PASSWORD_IMPORTED);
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

describe('env-browser downloads and capability handoff', () => {
  it('manages built-in downloads, settings, search, clear and file actions', async () => {
    const picked = join(tempDir(), 'picked');
    mkdirSync(picked, { recursive: true });
    const { harness, stateDir, temp, controller } = setup({
      enabled: true,
      defaultBrowser: false,
      showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [picked] }),
    });
    await controller.ready;
    const downloadDir = join(temp, 'downloads');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'file.zip'), 'existing');

    const initial = harness.call('downloads', 'getSettings') as {
      saveDir: string;
      defaultSaveDir: string;
      configuredSaveDir: string;
    };
    expect(initial.configuredSaveDir).toBe('');
    expect(initial.defaultSaveDir).toBeTruthy();
    const saved = harness.call('downloads', 'setSaveDir', [downloadDir]) as {
      saveDir: string;
      configuredSaveDir: string;
    };
    expect(saved).toMatchObject({ saveDir: downloadDir, configuredSaveDir: downloadDir });
    expect(() => harness.call('downloads', 'setSaveDir', ['relative/path'])).toThrow(/绝对路径/);

    const event = {
      prevented: 0,
      preventDefault() {
        this.prevented += 1;
      },
    };
    const item = createFakeDownloadItem({
      url: 'https://example.com/file.zip',
      filename: 'file.zip',
      mime: 'application/zip',
      totalBytes: 1000,
    });
    harness.emitSession('will-download', event, item, null);
    expect(event.prevented).toBe(0);
    expect(item.savePath).toBe(join(downloadDir, 'file (1).zip'));
    let listed = harness.call('downloads', 'list', ['', 50, 0]) as {
      downloads: Array<Record<string, unknown>>;
      total: number;
      active: number;
    };
    expect(listed.total).toBe(1);
    expect(listed.active).toBe(1);
    const first = listed.downloads[0]!;
    expect(first).toMatchObject({
      url: 'https://example.com/file.zip',
      filename: 'file.zip',
      status: 'downloading',
      savePath: join(downloadDir, 'file (1).zip'),
    });
    const firstId = String(first.id);

    item.receivedBytes = 400;
    item.emit('updated');
    listed = harness.call('downloads', 'list', ['', 50, 0]) as {
      downloads: Array<Record<string, unknown>>;
      total: number;
      active: number;
    };
    expect(listed.downloads[0]).toMatchObject({ receivedBytes: 400, status: 'downloading' });

    const paused = harness.call('downloads', 'pause', [firstId]) as Record<string, unknown>;
    expect(item.paused).toBe(true);
    expect(paused).toMatchObject({ status: 'paused' });
    harness.call('downloads', 'resume', [firstId]);
    expect(item.paused).toBe(false);
    const cancelled = harness.call('downloads', 'cancel', [firstId]) as Record<string, unknown>;
    expect(item.cancelled).toBe(true);
    expect(cancelled).toMatchObject({ status: 'cancelled' });

    const item2 = createFakeDownloadItem({
      url: 'https://example.com/report.pdf',
      filename: 'report.pdf',
      mime: 'application/pdf',
      totalBytes: 1000,
    });
    harness.emitSession('will-download', { preventDefault() {} }, item2, null);
    listed = harness.call('downloads', 'list', ['report', 50, 0]) as {
      downloads: Array<Record<string, unknown>>;
      total: number;
      active: number;
    };
    const secondId = String(listed.downloads[0]!.id);
    item2.receivedBytes = 1000;
    item2.emit('done', {}, 'completed');
    listed = harness.call('downloads', 'list', ['report', 50, 0]) as {
      downloads: Array<Record<string, unknown>>;
      total: number;
      active: number;
    };
    expect(listed.downloads[0]).toMatchObject({ status: 'completed', receivedBytes: 1000 });
    harness.call('downloads', 'open', [secondId]);
    harness.call('downloads', 'reveal', [secondId]);
    expect(harness.openedPaths).toEqual([item2.savePath]);
    expect(harness.revealedPaths).toEqual([item2.savePath]);

    harness.call('downloads', 'retry', [firstId]);
    // Retrying re-issues the download on the window webContents.
    expect(harness.windows[0]!.webContents.downloadUrls).toContain('https://example.com/file.zip');

    const item3 = createFakeDownloadItem({
      url: 'https://example.com/active.bin',
      filename: 'active.bin',
    });
    harness.emitSession('will-download', { preventDefault() {} }, item3, null);
    const cleared = harness.call('downloads', 'clearHistory') as {
      ok: boolean;
      cleared: number;
      remaining: number;
    };
    expect(cleared.cleared).toBeGreaterThanOrEqual(2);
    expect(cleared.remaining).toBe(1);
    const remaining = harness.call('downloads', 'list', ['', 50, 0]) as {
      downloads: Array<Record<string, unknown>>;
      total: number;
      active: number;
    };
    expect(remaining.downloads[0]).toMatchObject({ url: 'https://example.com/active.bin' });

    const chosen = (await harness.call('downloads', 'chooseSaveDir')) as {
      canceled: boolean;
      saveDir: string;
    };
    expect(chosen).toMatchObject({ canceled: false, saveDir: picked });
    expect(existsSync(join(stateDir, 'downloads.json'))).toBe(true);
    expect(existsSync(join(stateDir, 'browser-settings.json'))).toBe(true);
  }, 30_000);

  it('tracks downloads triggered in non-default account profiles through their own partition', async () => {
    const { harness, stateDir, controller } = setup({ enabled: true, defaultBrowser: false });
    await controller.ready;

    const created = harness.call('profiles', 'create', [{ name: '工作' }]) as {
      ok: boolean;
      profile: { id: string; partition: string };
    };
    expect(created.profile.partition).toBe(`persist:zcode-env-browser-profile-${created.profile.id}`);

    const tab = (await harness.call('tabs', 'create', [
      { url: 'https://example.com/file', profileId: created.profile.id, activate: true },
    ])) as { id: string; profileId?: string };
    expect(tab.profileId).toBe(created.profile.id);

    const event = {
      prevented: 0,
      preventDefault() {
        this.prevented += 1;
      },
    };
    const item = createFakeDownloadItem({
      url: 'https://cdn.example.com/profile-file.zip',
      filename: 'profile-file.zip',
      mime: 'application/zip',
      totalBytes: 2048,
    });
    harness.emitPartitionSession(created.profile.partition, 'will-download', event, item, null);
    expect(event.prevented).toBe(0);
    expect(item.savePath).toBeTruthy();

    const listed = harness.call('downloads', 'list', ['', 50, 0]) as {
      downloads: Array<Record<string, unknown>>;
      total: number;
    };
    expect(listed.total).toBe(1);
    expect(listed.downloads[0]).toMatchObject({
      url: 'https://cdn.example.com/profile-file.zip',
      filename: 'profile-file.zip',
      status: 'downloading',
      source: 'browser',
    });
    expect(existsSync(join(stateDir, 'downloads.json'))).toBe(true);
  }, 30_000);

  it('hands downloads to a capability through its declared local service without exposing the token', async () => {
    const backgroundSource = [
      'let rpcCounter = 0;',
      "function textOf(value) { return typeof value === 'string' ? value : ''; }",
      "function hostOf(rawUrl) { try { return new URL(rawUrl).hostname.toLowerCase(); } catch (error) { return ''; } }",
      'function isExcepted(url, pageUrl, rawRules) {',
      '  const rules = textOf(rawRules).split(/[\\s,;，；]+/).map(function (rule) {',
      "    return rule.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\\/\\//, '').replace(/\\/.*$/, '').replace(/^\\*\\./, '').replace(/^\\./, '');",
      '  }).filter(Boolean);',
      '  if (!rules.length) return false;',
      '  const hosts = [];',
      '  const pageHost = hostOf(pageUrl);',
      '  if (pageHost) hosts.push(pageHost);',
      '  const targetHost = hostOf(url);',
      '  if (targetHost && hosts.indexOf(targetHost) < 0) hosts.push(targetHost);',
      '  for (let hostIndex = 0; hostIndex < hosts.length; hostIndex += 1) {',
      '    for (let ruleIndex = 0; ruleIndex < rules.length; ruleIndex += 1) {',
      '      const host = hosts[hostIndex];',
      '      const rule = rules[ruleIndex];',
      '      if (host === rule || host.slice(-rule.length - 1) === `.${rule}`) return true;',
      '    }',
      '  }',
      '  return false;',
      '}',
      'cap.downloads.onRequest(async function (request) {',
      "  const info = request && typeof request === 'object' ? request : {};",
      '  const url = textOf(info.url);',
      '  if (!/^https?:\\/\\//i.test(url)) return { accept: false, fallback: true };',
      '  const source = textOf(info.source);',
      "  if (source === '' || source === 'download') {",
      "    if ((await cap.settings.get('enabled')) === false) return { accept: false, fallback: true };",
      "    if (isExcepted(url, textOf(info.pageUrl), textOf(await cap.settings.get('exceptions')))) {",
      '      return { accept: false, fallback: true };',
      '    }',
      '  }',
      "  const fallback = (await cap.settings.get('fallback')) !== false;",
      "  const configured = textOf(await cap.settings.get('saveDir')).trim();",
      '  const saveDir = configured || textOf(info.defaultSaveDir).trim();',
      "  if (!saveDir || saveDir.charAt(0) !== '/') return { accept: false, fallback, message: '保存目录无效' };",
      "  const headers = info.headers && typeof info.headers === 'object' ? info.headers : {};",
      '  const list = [];',
      "  if (textOf(headers.cookie)) list.push({ name: 'Cookie', value: textOf(headers.cookie) });",
      "  if (textOf(headers.referer)) list.push({ name: 'Referer', value: textOf(headers.referer) });",
      "  if (textOf(headers['user-agent'])) list.push({ name: 'User-Agent', value: textOf(headers['user-agent']) });",
      '  rpcCounter += 1;',
      "  const payload = JSON.stringify({ jsonrpc: '2.0', id: rpcCounter, method: 'download/add', params: { kind: 'url', saveDir, uris: [url], filename: textOf(info.filename) || 'download', headers: list, idempotencyKey: 'test-' + rpcCounter } });",
      '  let response;',
      '  try {',
      "    response = await cap.services.request('motrix', { path: '/mdxp', method: 'POST', headers: { 'content-type': 'application/json' }, body: payload });",
      '  } catch (error) {',
      "    return { accept: false, fallback, message: 'Motrix 连接失败：' + (error && error.message ? error.message : String(error)) };",
      '  }',
      "  if (!response || response.status < 200 || response.status >= 300) return { accept: false, fallback, message: 'Motrix 返回 HTTP ' + (response && response.status ? response.status : '?') };",
      '  let parsed = null;',
      "  try { parsed = JSON.parse(textOf(response.text) || '{}'); } catch (error) { parsed = null; }",
      "  if (!parsed || parsed.error) return { accept: false, fallback, message: 'Motrix 拒绝任务' };",
      "  const task = parsed.result && typeof parsed.result === 'object' ? parsed.result : {};",
      "  return { accept: true, handoffId: typeof task.id === 'string' ? task.id : '', message: '已交给 Motrix：' + (typeof task.name === 'string' && task.name ? task.name : textOf(info.filename)) };",
      '});',
    ].join('\n');
    const actionSource = "return { message: 'ok' };";

    const requests: Array<{
      method: string;
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];
    const server = createServer((req, res) => {
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => {
        raw += chunk;
      });
      req.on('end', () => {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        requests.push({
          method: req.method ?? '',
          url: req.url ?? '',
          headers: Object.fromEntries(
            Object.entries(req.headers).map(([key, value]) => [
              key,
              Array.isArray(value) ? value.join(',') : (value ?? ''),
            ]),
          ),
          body: parsed,
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { id: 'task-1', name: 'file.zip' } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const endpointDir = tempDir();
    const endpointPath = join(endpointDir, 'endpoint.json');
    writeFileSync(endpointPath, JSON.stringify({ port, localToken: 'secret-token', pid: process.pid }), {
      mode: 0o600,
    });

    try {
      const { harness, envRoot, stateDir, temp, controller } = setup({
        enabled: true,
        defaultBrowser: false,
      });
      const manifest = {
        id: 'motrix-download',
        version: '1.0.0',
        app: 'browser',
        permissions: ['downloads-handoff'],
        background: 'background.js',
        services: [
          {
            id: 'motrix',
            file: endpointPath,
            host: '127.0.0.1',
            portField: 'port',
            tokenField: 'localToken',
            pidField: 'pid',
            auth: 'bearer',
          },
        ],
        settings: [
          { key: 'enabled', type: 'boolean', label: 'Enabled', default: true },
          { key: 'exceptions', type: 'string', label: 'Exceptions', default: '' },
          { key: 'saveDir', type: 'string', label: 'Save dir', default: '' },
          { key: 'fallback', type: 'boolean', label: 'Fallback', default: true },
        ],
        actions: [{ id: 'handoff', label: '用 Motrix 下载', js: 'action.js' }],
        contextMenus: [
          {
            id: 'motrix-download-link',
            label: '用 Motrix 下载',
            contexts: ['link'],
            action: 'handoff',
          },
        ],
      };
      const validation = validateCapabilityManifest(manifest);
      expect(validation.ok).toBe(true);
      writeCapability(envRoot, 'motrix-download', '1.0.0', manifest, {
        'background.js': backgroundSource,
        'action.js': actionSource,
      });
      activateCapability(envRoot, 'motrix-download', '1.0.0');
      await controller.ready;
      await waitFor(() =>
        readCapabilityLog(envRoot).includes('downloads.onRequest registered capability=motrix-download'),
      );
      const downloadDir = join(temp, 'motrix-downloads');
      mkdirSync(downloadDir, { recursive: true });
      harness.call('downloads', 'setSaveDir', [downloadDir]);

      const tab = (await harness.call('tabs', 'create', [
        { url: 'https://shop.example.com/item', activate: true },
      ])) as { id: string };
      const guest = createFakeWebContents(81);
      guest.url = 'https://shop.example.com/item';
      harness.webContentsById.set(81, guest);
      await harness.call('tabs', 'attachGuest', [tab.id, 81]);
      harness.cookieJar.set('.example.com\u0000/\u0000sid', {
        name: 'sid',
        value: 'abc',
        domain: '.example.com',
        path: '/',
      });

      const waitDownloads = async (
        predicate: (items: Array<Record<string, unknown>>) => boolean,
      ): Promise<Array<Record<string, unknown>>> => {
        for (let attempt = 0; attempt < 200; attempt += 1) {
          const listed = harness.call('downloads', 'list', ['', 50, 0]) as {
            downloads: Array<Record<string, unknown>>;
          };
          if (predicate(listed.downloads)) return listed.downloads;
          await sleep(10);
        }
        throw new Error('timed out waiting for download records');
      };

      const hit = {
        prevented: 0,
        preventDefault() {
          this.prevented += 1;
        },
      };
      const item = createFakeDownloadItem({
        url: 'https://cdn.example.com/file.zip',
        filename: 'file.zip',
        mime: 'application/zip',
        totalBytes: 4096,
      });
      harness.emitSession('will-download', hit, item, guest);
      expect(hit.prevented).toBe(1);
      const handed = await waitDownloads((items) => items.some((entry) => entry.status === 'handed-off'));
      expect(handed[0]).toMatchObject({
        url: 'https://cdn.example.com/file.zip',
        filename: 'file.zip',
        status: 'handed-off',
        source: 'handoff',
        capabilityId: 'motrix-download',
        handoffId: 'task-1',
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('POST');
      expect(requests[0]!.url).toBe('/mdxp');
      expect(requests[0]!.headers.authorization).toBe('Bearer secret-token');
      expect(requests[0]!.headers['content-type']).toBe('application/json');
      expect(requests[0]!.body).toMatchObject({
        jsonrpc: '2.0',
        method: 'download/add',
        params: {
          kind: 'url',
          saveDir: downloadDir,
          uris: ['https://cdn.example.com/file.zip'],
          filename: 'file.zip',
        },
      });
      const params = (requests[0]!.body as { params: Record<string, unknown> }).params;
      expect(params.headers).toEqual(
        expect.arrayContaining([
          { name: 'Cookie', value: 'sid=abc' },
          { name: 'User-Agent', value: 'ZCodeBrowserTest/1.0' },
          { name: 'Referer', value: 'https://shop.example.com/item' },
        ]),
      );

      harness.call('capabilities', 'setSetting', ['motrix-download', 'enabled', false]);
      let actionToken = '';
      let releaseAction: (value: unknown) => void = () => {};
      guest.executeJavaScript = (code: string) => {
        guest.executed.push({ code });
        const token = capabilityGrantFromSource(code);
        if (token) {
          actionToken = token;
          return new Promise((resolve) => {
            releaseAction = resolve;
          });
        }
        return Promise.resolve();
      };
      const actionPromise = harness.call('capabilities', 'execute', [
        'motrix-download',
        'handoff',
        {
          source: 'context-menu',
          id: 'motrix-download-link',
          context: {
            contextType: 'link',
            linkUrl: 'https://cdn.example.com/manual.bin',
            pageUrl: 'https://shop.example.com/item',
          },
        },
      ]) as Promise<unknown>;
      await waitFor(() => actionToken !== '');
      const manual = (await Promise.resolve(
        harness.capRequest(
          {
            token: actionToken,
            capabilityId: 'motrix-download',
            manifestId: 'motrix-download',
            entryId: 'action:handoff',
            channel: 'downloads.handoff',
            payload: {
              url: 'https://cdn.example.com/manual.bin',
              filename: 'manual.bin',
              source: 'context-menu',
            },
          },
          81,
        ),
      )) as { ok: boolean; value?: Record<string, unknown> };
      expect(manual).toMatchObject({
        ok: true,
        value: { accepted: true, handoffId: 'task-1' },
      });
      releaseAction({ message: 'done' });
      await actionPromise;
      expect(requests).toHaveLength(2);
      const manualBody = requests[1]!.body as { params: Record<string, unknown> };
      expect(manualBody.params).toMatchObject({
        uris: ['https://cdn.example.com/manual.bin'],
        filename: 'manual.bin',
      });

      harness.call('capabilities', 'setSetting', ['motrix-download', 'enabled', true]);
      harness.call('capabilities', 'setSetting', ['motrix-download', 'exceptions', 'example.com']);
      const skipped = {
        prevented: 0,
        preventDefault() {
          this.prevented += 1;
        },
      };
      const excepted = createFakeDownloadItem({
        url: 'https://cdn.example.com/second.zip',
        filename: 'second.zip',
      });
      harness.emitSession('will-download', skipped, excepted, guest);
      expect(skipped.prevented).toBe(1);
      await waitFor(() => guest.downloadUrls.includes('https://cdn.example.com/second.zip'));
      expect(requests).toHaveLength(2);

      harness.call('capabilities', 'setSetting', ['motrix-download', 'exceptions', '']);
      harness.call('capabilities', 'setSetting', ['motrix-download', 'fallback', false]);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const failed = {
        prevented: 0,
        preventDefault() {
          this.prevented += 1;
        },
      };
      const failing = createFakeDownloadItem({
        url: 'https://cdn.example.com/third.zip',
        filename: 'third.zip',
      });
      harness.emitSession('will-download', failed, failing, guest);
      const failedRecords = await waitDownloads((items) =>
        items.some((entry) => entry.url === 'https://cdn.example.com/third.zip' && entry.status === 'failed'),
      );
      const failedRecord = failedRecords.find((entry) => entry.url === 'https://cdn.example.com/third.zip');
      expect(failedRecord).toMatchObject({ status: 'failed', capabilityId: 'motrix-download' });
      expect(String(failedRecord!.error)).toContain('Motrix 连接失败');
      expect(guest.downloadUrls).not.toContain('https://cdn.example.com/third.zip');
      expect(existsSync(join(stateDir, 'downloads.json'))).toBe(true);
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 30_000);
});

describe('env-browser passkey authenticator', () => {
  it('advertises the passkey bootstrap and serves create/get bound to the sender frame origin', async () => {
    const { harness, controller, stateDir } = setup();
    await controller.ready;

    const guest = createFakeWebContents(905);
    guest.url = 'https://www.npmjs.com/settings/climashscape/tfa';
    harness.webContentsById.set(905, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    guest.emit('dom-ready');

    const boot = harness.bootstrap({ url: guest.url, top: true }, 905);
    expect(boot.passkey).toBe(true);

    const handler = harness.handlers.get(ENV_BROWSER_IPC.passkey)!;
    const event = { sender: guest, senderFrame: { url: guest.url } };
    const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');
    const challenge = b64('challenge-1');
    const created = (await handler(event, {
      op: 'create',
      options: {
        challenge,
        rp: { id: 'npmjs.com', name: 'npm' },
        user: { id: b64('user-1'), name: 'climashscape', displayName: 'climashscape' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        excludeCredentials: [],
      },
    })) as { ok: boolean; credential?: Record<string, unknown> };
    expect(created.ok).toBe(true);
    const rawId = created.credential?.id;
    const credentialId = typeof rawId === 'string' ? rawId : '';
    expect(credentialId.length).toBeGreaterThan(10);
    expect(created.credential?.attestationObject).toEqual(expect.any(String));

    const storedFile = join(stateDir, 'passkeys.json');
    expect(JSON.parse(readFileSync(storedFile, 'utf8'))).toMatchObject({
      schemaVersion: 1,
      credentials: [{ id: credentialId, rpId: 'npmjs.com' }],
    });

    const asserted = (await handler(event, {
      op: 'get',
      options: {
        challenge: b64('challenge-2'),
        rpId: 'npmjs.com',
        allowCredentials: [{ type: 'public-key', id: credentialId }],
      },
    })) as { ok: boolean; credential?: Record<string, unknown> };
    expect(asserted.ok).toBe(true);
    expect(asserted.credential?.signature).toEqual(expect.any(String));
    const afterAssert = JSON.parse(readFileSync(storedFile, 'utf8')) as {
      credentials: Array<{ signCount: number }>;
    };
    expect(afterAssert.credentials[0]?.signCount).toBe(1);

    // The origin comes from the sender frame, so a mismatching page cannot claim npmjs.com.
    const crossOrigin = (await handler(
      { sender: guest, senderFrame: { url: 'https://evil.example/' } },
      {
        op: 'get',
        options: {
          challenge: b64('challenge-3'),
          rpId: 'npmjs.com',
          allowCredentials: [{ type: 'public-key', id: credentialId }],
        },
      },
    )) as { ok: boolean; error?: { name: string } };
    expect(crossOrigin).toMatchObject({ ok: false, error: { name: 'SecurityError' } });

    // Unknown senders are refused before any authenticator work.
    const foreign = (await handler(
      { sender: createFakeWebContents(999), senderFrame: { url: guest.url } },
      { op: 'get', options: { challenge, rpId: 'npmjs.com' } },
    )) as { ok: boolean; error?: { message: string } };
    expect(foreign).toMatchObject({ ok: false, error: { message: 'unauthorized' } });
  });

  it('omits the passkey flag when the setting is off and enforces the domain allowlist', async () => {
    const { harness, controller, runtimeApi } = setup();
    await controller.ready;

    runtimeApi.apply(computeState({ [UNIT]: true }, { 'env-browser.passkey': false }, CATALOG));
    expect(
      harness.bootstrap({ url: 'https://www.npmjs.com/settings/climashscape/tfa', top: true }, 1),
    ).not.toHaveProperty('passkey');

    runtimeApi.apply(
      computeState(
        { [UNIT]: true },
        { 'env-browser.passkey': true, 'env-browser.passkeyDomains': 'npmjs.com' },
        CATALOG,
      ),
    );
    const guest = createFakeWebContents(906);
    guest.url = 'https://example.com/login';
    harness.webContentsById.set(906, guest);
    harness.windows[0]!.webContents.emit('did-attach-webview', {}, guest, {});
    guest.emit('dom-ready');
    const handler = harness.handlers.get(ENV_BROWSER_IPC.passkey)!;
    const denied = (await handler(
      { sender: guest, senderFrame: { url: guest.url } },
      {
        op: 'create',
        options: {
          challenge: Buffer.from('challenge-4', 'utf8').toString('base64url'),
          rp: { id: 'example.com' },
          user: { id: Buffer.from('user-2', 'utf8').toString('base64url') },
        },
      },
    )) as { ok: boolean; error?: { message: string } };
    expect(denied).toMatchObject({ ok: false, error: { message: '该网站不在通行密钥允许列表内' } });
  });

  it('accepts passkey requests from the official in-app browser webview guests', async () => {
    const { harness, controller } = setup();
    await controller.ready;

    const inApp = createFakeWebContents(907);
    inApp.url = 'https://www.npmjs.com/package/zcode-patches/access';
    (inApp as unknown as { getType?: () => string }).getType = () => 'webview';
    harness.webContentsById.set(907, inApp);
    const handler = harness.handlers.get(ENV_BROWSER_IPC.passkey)!;
    const created = (await handler(
      { sender: inApp, senderFrame: { url: inApp.url } },
      {
        op: 'create',
        options: {
          challenge: Buffer.from('challenge-5', 'utf8').toString('base64url'),
          rp: { id: 'npmjs.com' },
          user: { id: Buffer.from('user-3', 'utf8').toString('base64url') },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        },
      },
    )) as { ok: boolean; credential?: { id?: string } };
    expect(created.ok).toBe(true);
    expect(typeof created.credential?.id).toBe('string');

    const windowSender = createFakeWebContents(908);
    windowSender.url = 'https://www.npmjs.com/';
    (windowSender as unknown as { getType?: () => string }).getType = () => 'window';
    harness.webContentsById.set(908, windowSender);
    const rejected = (await handler(
      { sender: windowSender, senderFrame: { url: windowSender.url } },
      {
        op: 'create',
        options: {
          challenge: Buffer.from('challenge-6', 'utf8').toString('base64url'),
          rp: { id: 'npmjs.com' },
          user: { id: Buffer.from('user-3', 'utf8').toString('base64url') },
        },
      },
    )) as { ok: boolean; error?: { message: string } };
    expect(rejected).toMatchObject({ ok: false, error: { message: 'unauthorized' } });
  });
});
