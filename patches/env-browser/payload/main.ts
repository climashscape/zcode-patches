import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { flag, value } from '../../../src/payload-kit/flags.js';
import { createCapabilityManager } from '../../env-kernel/lib/capability.js';
import {
  envPaths,
  isPathWithin,
  isSafeAbsolutePath,
  resolvePackagePath,
  type EnvPaths,
} from '../../env-kernel/lib/paths.js';
import { writeJsonAtomic, type EnvFs } from '../../env-kernel/lib/store.js';
import {
  isJsonValue,
  isPlainObject,
  type CapabilityRecord,
  type JsonValue,
} from '../../env-kernel/lib/types.js';
import {
  appendLog,
  contentHashPrefix,
  ensurePrivateDir,
  errorMessage,
  readProcessEnv,
  resolveRoot,
  writeFileAtomic,
  writeIfChanged,
  type NodeCryptoLike,
  type NodeFsLike,
  type NodePathLike,
  type PayloadHost,
} from '../../env-kernel/payload/util.js';
import {
  addBookmark,
  addFolder,
  createBookmarkRoot,
  findBookmarkNode,
  flattenBookmarks,
  moveBookmarkNode,
  parseBookmarks,
  parseNetscapeBookmarks,
  removeBookmarkNode,
  serializeBookmarks,
  serializeNetscapeBookmarks,
  stableBookmarkId,
  updateBookmarkNode,
  type BookmarkFolder,
  type BookmarkItem,
} from '../lib/bookmarks.js';
import { ENV_BROWSER_BOOTSTRAP_CHANNEL } from '../lib/bootstrap.js';
import {
  BROWSER_IPC_STALE_MS,
  MAX_BROWSER_IPC_REQUEST_BYTES,
  browserIpcChildPath,
  browserIpcIdFromFileName,
  browserIpcPaths,
  cleanupStaleBrowserIpcFiles,
  ensureBrowserIpcDirs,
  parseBrowserIpcRequest,
  removeBrowserIpcFile,
  writeBrowserIpcJson,
  type BrowserIpcFs,
  type BrowserIpcPaths,
  type BrowserIpcRequest,
  type BrowserIpcResponse,
} from '../lib/browser-ipc.js';
import {
  buildCapabilityActionScript,
  buildPageInjection,
  matchUrl,
  normalizeRunAt,
  normalizeWorld,
  type CapabilityManifest as RuntimeCapabilityManifest,
  type CapabilityRunAt,
  type CapabilityWorld,
  type PageInjection,
} from '../lib/capability-runtime.js';
import {
  mergeImported,
  parseHistory,
  recordVisit,
  removeHistory,
  searchHistory,
  serializeHistory,
  type HistoryEntry,
} from '../lib/history.js';
import { importFirefoxPasswords } from '../lib/firefox-import.js';
import {
  findFirefoxProfiles,
  readFirefoxBookmarks,
  readFirefoxCookies,
  readFirefoxHistory,
  readFirefoxLogins,
  type FirefoxBookmarkRecord,
  type FirefoxCookieRecord,
  type FirefoxProfile,
  type FirefoxRunner,
  type FirefoxRunnerResult,
} from '../lib/firefox-profile.js';
import { createNodeVaultCrypto } from '../lib/node-crypto.js';
import {
  addEntry,
  createVaultStore,
  exportPlain,
  importPlain,
  normalizePasswordOrigin,
  removeEntry,
  searchEntries,
  updateEntry,
  type AddPasswordEntryInput,
  type PasswordEntry,
  type UpdatePasswordEntryPatch,
  type VaultFs,
} from '../lib/password-vault.js';
import {
  ENV_BROWSER_HANDOFF_ARG,
  ENV_BROWSER_IPC,
  ENV_BROWSER_UNIT,
  type EnvBrowserCapabilityFailure,
  type EnvBrowserCapabilityRequest,
  type EnvBrowserCapabilityResponse,
  type EnvBrowserOpenSessionHandoff,
  type EnvBrowserTabInfo,
  type EnvBrowserTabsPayload,
} from './protocol.js';
import {
  createBackgroundManager,
  describeBackgroundError,
  formatBackgroundValue,
  MAX_BACKGROUND_SCRIPT_BYTES,
  type BackgroundManager,
  type NodeVmLike,
} from './background.js';
import {
  materializeBrowserIcon,
  parseBrowserLaunchArgv,
  registerDefaultBrowser,
  type ExecFileLike,
} from './defaultBrowser.js';
import { launcherPayload, type LauncherHandle, type SpawnFn } from './launcher.js';

type AnyRecord = Record<string, unknown>;

interface MainFs extends NodeFsLike {
  readdirSync(path: string): string[];
  lstatSync(path: string): {
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
    size?: number;
    mtimeMs?: number;
  };
  statSync(path: string): {
    size?: number;
    isFile(): boolean;
    isDirectory(): boolean;
    mtimeMs?: number;
  };
  unlinkSync(path: string): void;
}

interface MainPath extends NodePathLike {
  relative(from: string, to: string): string;
}

interface MainCrypto extends NodeCryptoLike {
  randomUUID?(): string;
}

interface WebContentsLike {
  id?: number;
  mainFrame?: unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  send?(channel: string, ...args: unknown[]): void;
  getURL?(): string;
  getTitle?(): string;
  isDestroyed?(): boolean;
  loadURL?(url: string): unknown;
  reload?(): unknown;
  goBack?(): unknown;
  goForward?(): unknown;
  stop?(): unknown;
  executeJavaScript?(code: string, userGesture?: boolean): unknown;
  insertCSS?(css: string): unknown;
  setWindowOpenHandler?(handler: (details: unknown) => unknown): void;
  destroy?(): void;
  debugger?: {
    attach?(protocolVersion: string): void;
    detach?(): void;
    isAttached?(): boolean;
    sendCommand?(method: string, params?: unknown): Promise<unknown>;
  };
}

interface BrowserWindowLike {
  id?: number;
  webContents: WebContentsLike;
  loadFile?(path: string, options?: unknown): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  isDestroyed?(): boolean;
  close?(): void;
  destroy?(): void;
  show?(): void;
  focus?(): void;
  setMenu?(menu: unknown): unknown;
  setMenuBarVisibility?(visible: boolean): unknown;
}

interface ElectronAppLike {
  whenReady?(): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  getPath?(name: string): string;
  quit?(): unknown;
  userAgentFallback?: string;
}

interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): unknown;
  on?(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): unknown;
}

interface ElectronDialogLike {
  showOpenDialog?(...args: unknown[]): unknown;
  showSaveDialog?(...args: unknown[]): unknown;
}

interface ElectronCookieRecord {
  name: string;
  value: string;
  domain?: string;
  hostOnly?: boolean;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  session?: boolean;
  expirationDate?: number;
  sameSite?: string;
}

interface ElectronCookieSetDetails {
  url: string;
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  expirationDate?: number;
  sameSite?: string;
}

interface ElectronCookiesLike {
  get(filter?: Record<string, unknown>): Promise<unknown>;
  set(details: ElectronCookieSetDetails): Promise<unknown>;
  remove(url: string, name: string): Promise<unknown>;
  flushStore?(): Promise<unknown>;
}

interface ElectronWebRequestLike {
  onCompleted?(filter: { urls: string[] }, listener: (details: unknown) => void): void;
  onErrorOccurred?(filter: { urls: string[] }, listener: (details: unknown) => void): void;
}

interface ElectronBrowserSessionLike {
  cookies?: ElectronCookiesLike;
  clearStorageData?(options?: unknown): Promise<unknown>;
  fetch?(url: string): Promise<unknown>;
  webRequest?: ElectronWebRequestLike;
}

interface ElectronLike {
  app?: ElectronAppLike;
  ipcMain?: IpcMainLike;
  BrowserWindow?: new (options: Record<string, unknown>) => BrowserWindowLike;
  Menu?: { setApplicationMenu?(menu: unknown): unknown };
  dialog?: ElectronDialogLike;
  shell?: { openExternal?(url: string): unknown };
  nativeTheme?: {
    shouldUseDarkColors?: boolean;
    on?(event: string, listener: (...args: unknown[]) => void): unknown;
  };
  safeStorage?: {
    isEncryptionAvailable?(): boolean;
    encryptString?(plainText: string): Uint8Array;
    decryptString?(encrypted: Uint8Array): string;
  };
  session?: { fromPartition?(partition: string): ElectronBrowserSessionLike };
  webContents?: { fromId?(id: number): WebContentsLike | undefined };
}

export interface MainPayloadData {
  uiAssets?: unknown;
  html?: unknown;
  css?: unknown;
  js?: unknown;
  icon?: unknown;
  version?: unknown;
  preloadCode?: unknown;
  guestPreloadCode?: unknown;
  envRoot?: unknown;
  root?: unknown;
  pollIntervalMs?: unknown;
  browserIpcPollIntervalMs?: unknown;
  argv?: unknown;
  stateDir?: unknown;
  launcher?: unknown;
  browserMainCode?: unknown;
  runtimeSourceDir?: unknown;
  zcodeUserData?: unknown;
  electronVersion?: unknown;
  spawn?: unknown;
  pidAlive?: unknown;
  kill?: unknown;
  standalone?: unknown;
  firefoxRunner?: unknown;
  firefoxHome?: unknown;
  zcodeExecPath?: unknown;
  zcodeSpawn?: unknown;
  showOpenDialog?: unknown;
  showSaveDialog?: unknown;
  sessionTabsPollIntervalMs?: unknown;
  sessionTabsPollMs?: unknown;
  cookiesBackupDir?: unknown;
  reloadSharedNetwork?: unknown;
}

export interface BrowserController {
  root: string;
  openWindow(url?: string): BrowserWindowLike | LauncherHandle | null;
  closeWindow(): void;
  hasLiveWindow(): boolean;
  getWindow(): BrowserWindowLike | null;
  ready: Promise<void>;
}

interface StoredTab {
  id: string;
  url: string;
  title: string;
  faviconUrl?: string;
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_CAPABILITY_FILES = 100;
const MAX_CAPABILITY_TOTAL_BYTES = 1024 * 1024;
const MAX_CAPABILITY_FILE_BYTES = 256 * 1024;
const TAB_ALLOWED_FIELDS = ['title', 'url', 'faviconUrl', 'loading'] as const;
const DEFAULT_CAPABILITY_RELOAD_POLL_MS = 1000;
const DEFAULT_BROWSER_IPC_POLL_MS = 450;
const DEFAULT_SESSION_TABS_POLL_MS = 700;
const SESSION_TABS_FILE = 'session-tabs.json';
const MAX_SESSION_TABS = 200;
const MAX_BOOTSTRAP_SCRIPT_CHARS = 256 * 1024;
const MAX_BOOTSTRAP_TOTAL_CHARS = 512 * 1024;
const MAX_CAPABILITY_RESOURCE_BYTES = 25 * 1024 * 1024;
const MAX_CAPABILITY_SAVE_BYTES = 100 * 1024 * 1024;
const MAX_LONG_SCREENSHOT_WIDTH = 32000;
const MAX_LONG_SCREENSHOT_HEIGHT = 30000;
const MAX_CAPTURE_CANVAS_SIDE = 30000;
const MAX_CAPTURE_CANVAS_PIXELS = 128 * 1024 * 1024;
const MAX_CAPTURE_TILES = 512;
const CAPTURE_STATE_KEY = '__zcodePatchesCaptureState';
const CAPABILITY_CHANNEL_PERMISSIONS: Readonly<Record<string, string>> = Object.freeze({
  'storage.get': 'storage',
  'storage.set': 'storage',
  'storage.remove': 'storage',
  'storage.keys': 'storage',
  'storage.clear': 'storage',
  notify: 'notify',
  sendMessage: 'messages',
  'page.fetch': 'page-fetch',
  'page.capture': 'page-capture',
  'downloads.save': 'downloads',
});
const SCREENSHOT_METRICS_SCRIPT = String.raw`(function () {
  var docEl = document.documentElement;
  var body = document.body;
  var width = Math.max(
    docEl ? docEl.scrollWidth : 0,
    body ? body.scrollWidth : 0,
    docEl ? docEl.clientWidth : 0,
    window.innerWidth || 0
  );
  var height = Math.max(
    docEl ? docEl.scrollHeight : 0,
    body ? body.scrollHeight : 0,
    docEl ? docEl.clientHeight : 0,
    window.innerHeight || 0
  );
  return {
    width: width,
    height: height,
    scrollX: window.scrollX || window.pageXOffset || 0,
    scrollY: window.scrollY || window.pageYOffset || 0,
    viewportWidth: window.innerWidth || (docEl ? docEl.clientWidth : 0) || width,
    viewportHeight: window.innerHeight || (docEl ? docEl.clientHeight : 0) || height,
    devicePixelRatio: window.devicePixelRatio || 1
  };
})()`;
const SCREENSHOT_SCROLL_SCRIPT = String.raw`(function () {
  var docEl = document.documentElement;
  var body = document.body;
  var hadStyleAttr = docEl ? docEl.hasAttribute('style') : false;
  var previousBehavior = docEl ? docEl.style.getPropertyValue('scroll-behavior') : '';
  var previousBehaviorPriority = docEl ? docEl.style.getPropertyPriority('scroll-behavior') : '';
  if (docEl) docEl.style.scrollBehavior = 'auto';
  var height = Math.max(
    docEl ? docEl.scrollHeight : 0,
    body ? body.scrollHeight : 0,
    window.innerHeight || 0
  );
  var step = Math.max(400, Math.floor((window.innerHeight || 800) * 0.85));
  var steps = Math.min(80, Math.max(1, Math.ceil(height / step)));
  var index = 0;
  function done() {
    window.scrollTo(0, 0);
    if (docEl) {
      if (previousBehavior) {
        docEl.style.setProperty('scroll-behavior', previousBehavior, previousBehaviorPriority);
      } else {
        docEl.style.removeProperty('scroll-behavior');
        if (!hadStyleAttr && docEl.getAttribute('style') === '') docEl.removeAttribute('style');
      }
    }
    return true;
  }
  function next() {
    if (index >= steps) return Promise.resolve(done());
    var y = Math.min(height, index * step);
    index += 1;
    window.scrollTo(0, y);
    return new Promise(function (resolve) { setTimeout(resolve, 60); }).then(next);
  }
  return next();
})()`;
const SCREENSHOT_LAZY_SETTLE_SCRIPT = String.raw`new Promise(function (resolve) {
  setTimeout(function () { resolve(true); }, 150);
})`;
function buildCaptureSetupScript(
  key: string,
  pageWidth: number,
  pageHeight: number,
  pixelWidth: number,
  pixelHeight: number,
): string {
  return `(function () {
  var key = ${JSON.stringify(key)};
  var doc = document;
  var root = doc.documentElement;
  var state = {};
  var canvas = doc.createElement('canvas');
  canvas.width = ${JSON.stringify(pixelWidth)};
  canvas.height = ${JSON.stringify(pixelHeight)};
  var ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CAPTURE_CANVAS_UNAVAILABLE');
  state.canvas = canvas;
  state.ctx = ctx;
  state.pageWidth = ${JSON.stringify(pageWidth)};
  state.pageHeight = ${JSON.stringify(pageHeight)};
  state.viewportWidth = Math.max(1, window.innerWidth || (root ? root.clientWidth : 1) || 1);
  state.viewportHeight = Math.max(1, window.innerHeight || (root ? root.clientHeight : 1) || 1);
  state.originalScrollX = window.scrollX || window.pageXOffset || 0;
  state.originalScrollY = window.scrollY || window.pageYOffset || 0;
  state.originalRootStyleAttr = root ? root.getAttribute('style') : null;
  state.originalScrollBehavior = root ? root.style.getPropertyValue('scroll-behavior') : '';
  state.originalScrollBehaviorPriority = root ? root.style.getPropertyPriority('scroll-behavior') : '';
  state.fixed = [];
  state.overlays = [];
  var nodes = doc.querySelectorAll('*');
  for (var i = 0; i < nodes.length; i += 1) {
    var node = nodes[i];
    if (node.hasAttribute && node.hasAttribute('data-zcode-autofill')) {
      state.overlays.push(node);
      continue;
    }
    var position = '';
    try { position = window.getComputedStyle(node).position; } catch (error) {}
    if (position === 'fixed' || position === 'sticky') state.fixed.push(node);
  }
  state.savedFixed = [];
  for (var j = 0; j < state.fixed.length; j += 1) {
    state.savedFixed.push([
      state.fixed[j].style.getPropertyValue('visibility'),
      state.fixed[j].style.getPropertyPriority('visibility'),
      state.fixed[j].hasAttribute('style')
    ]);
  }
  state.savedOverlays = [];
  for (var o = 0; o < state.overlays.length; o += 1) {
    state.savedOverlays.push([
      state.overlays[o].style.getPropertyValue('visibility'),
      state.overlays[o].style.getPropertyPriority('visibility'),
      state.overlays[o].hasAttribute('style')
    ]);
  }
  state.restoreOne = function (element, entry) {
    if (entry[0]) element.style.setProperty('visibility', entry[0], entry[1]);
    else {
      element.style.removeProperty('visibility');
      if (!entry[2] && element.getAttribute('style') === '') element.removeAttribute('style');
    }
  };
  state.restoreVisibility = function () {
    var k;
    for (k = 0; k < state.fixed.length; k += 1) {
      state.restoreOne(state.fixed[k], state.savedFixed[k]);
    }
    for (k = 0; k < state.overlays.length; k += 1) {
      state.restoreOne(state.overlays[k], state.savedOverlays[k]);
    }
  };
  state.applyVisibility = function (hideFixed) {
    var k;
    for (k = 0; k < state.fixed.length; k += 1) {
      if (hideFixed) state.fixed[k].style.setProperty('visibility', 'hidden', 'important');
      else state.restoreOne(state.fixed[k], state.savedFixed[k]);
    }
    for (k = 0; k < state.overlays.length; k += 1) {
      state.overlays[k].style.setProperty('visibility', 'hidden', 'important');
    }
  };
  state.scrollTo = function (x, y) {
    if (root) root.style.scrollBehavior = 'auto';
    try { window.scrollTo({ left: x, top: y, behavior: 'instant' }); }
    catch (error) { window.scrollTo(x, y); }
    return { x: window.scrollX || window.pageXOffset || 0, y: window.scrollY || window.pageYOffset || 0 };
  };
  state.wait = function () {
    return new Promise(function (resolve) {
      var settled = false;
      function finish() { if (settled) return; settled = true; resolve(true); }
      try {
        window.requestAnimationFrame(function () {
          window.requestAnimationFrame(function () { window.setTimeout(finish, 30); });
        });
      } catch (error) { window.setTimeout(finish, 80); }
      window.setTimeout(finish, 240);
    });
  };
  state.addTile = function (base64, tileX, tileY, sourceX, sourceY, tileWidth, tileHeight) {
    return new Promise(function (resolve, reject) {
      try {
        var binary = window.atob(base64);
        var bytes = new Uint8Array(binary.length);
        for (var b = 0; b < binary.length; b += 1) bytes[b] = binary.charCodeAt(b);
        var blob = new Blob([bytes], { type: 'image/png' });
        window.createImageBitmap(blob).then(function (bitmap) {
          try {
            var scaleX = bitmap.width / state.viewportWidth;
            var scaleY = bitmap.height / state.viewportHeight;
            var sx = Math.round(sourceX * scaleX);
            var sy = Math.round(sourceY * scaleY);
            var sw = Math.max(1, Math.round(tileWidth * scaleX));
            var sh = Math.max(1, Math.round(tileHeight * scaleY));
            var outX = state.canvas.width / state.pageWidth;
            var outY = state.canvas.height / state.pageHeight;
            var dx = Math.round(tileX * outX);
            var dy = Math.round(tileY * outY);
            var dw = Math.max(1, Math.round((tileX + tileWidth) * outX) - dx);
            var dh = Math.max(1, Math.round((tileY + tileHeight) * outY) - dy);
            state.ctx.drawImage(bitmap, sx, sy, sw, sh, dx, dy, dw, dh);
            if (typeof bitmap.close === 'function') bitmap.close();
            resolve(true);
          } catch (error) { reject(error); }
        }, reject);
      } catch (error) { reject(error); }
    });
  };
  state.finish = function () {
    var url = state.canvas.toDataURL('image/png');
    var index = url.indexOf(',');
    return index >= 0 ? url.slice(index + 1) : '';
  };
  state.cleanup = function () {
    try { state.restoreVisibility(); } catch (error) {}
    try {
      if (root) {
        if (state.originalScrollBehavior) {
          root.style.setProperty(
            'scroll-behavior',
            state.originalScrollBehavior,
            state.originalScrollBehaviorPriority
          );
        } else {
          root.style.removeProperty('scroll-behavior');
          if (state.originalRootStyleAttr === null && root.getAttribute('style') === '') {
            root.removeAttribute('style');
          }
        }
      }
    } catch (error) {}
    try {
      window.scrollTo({ left: state.originalScrollX, top: state.originalScrollY, behavior: 'instant' });
    } catch (error) {}
    try { delete window[key]; } catch (error) {
      try { window[key] = undefined; } catch (ignored) {}
    }
    return true;
  };
  Object.defineProperty(window, key, {
    value: state,
    configurable: true,
    enumerable: false,
    writable: false
  });
  return true;
})();`;
}
const RESOURCE_MIME_TYPES: Readonly<Record<string, string>> = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  bmp: 'image/bmp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  css: 'text/css',
  html: 'text/html',
  htm: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  wasm: 'application/wasm',
});

function resolveReloadPollInterval(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return DEFAULT_CAPABILITY_RELOAD_POLL_MS;
}

function resolveBrowserIpcPollInterval(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return DEFAULT_BROWSER_IPC_POLL_MS;
}

function resolveSessionTabsPollInterval(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return DEFAULT_SESSION_TABS_POLL_MS;
}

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

function resolveLaunchArgv(data: MainPayloadData): string[] {
  if (Array.isArray(data.argv)) {
    return data.argv.filter((item): item is string => typeof item === 'string');
  }
  if (typeof process !== 'undefined' && Array.isArray(process.argv)) {
    return process.argv.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

function readObject(value: unknown): AnyRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as AnyRecord) : null;
}

function codedError(code: string, message: string): Error & { code: string } {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  return error;
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) return code;
  }
  return 'internal-error';
}

/** Format only primitive values for diagnostic log lines. */
function diagnosticText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function senderOf(event: unknown): WebContentsLike | undefined {
  const record = readObject(event);
  const sender = record ? readObject(record.sender) : null;
  return sender ?? undefined;
}
function senderIdOf(event: unknown): number | undefined {
  const record = readObject(event);
  const sender = record ? readObject(record.sender) : null;
  return sender && typeof sender.id === 'number' ? sender.id : undefined;
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`env-browser: ${label} must be a non-empty string`);
  }
  return value;
}

function safeLogValue(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return (typeof text === 'string' ? text : '').slice(0, 240);
  } catch {
    return '[unserializable]';
  }
}

function isAllowedGuestUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const src = raw.trim();
  if (src.length === 0 || src === 'about:blank') return true;
  try {
    const parsed = new URL(src);
    return ['http:', 'https:', 'file:', 'about:', 'zcode-browser-restore:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function isInternalTabUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'zcode:') return false;
    const panel = (parsed.hostname || parsed.pathname.replace(/^\/+/, '')).toLowerCase();
    return ['bookmarks', 'history', 'passwords', 'capabilities', 'about', 'settings', 'newtab'].includes(
      panel,
    );
  } catch {
    return false;
  }
}

function isAllowedTabProtocol(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'zcode:') return isInternalTabUrl(url);
    return ['http:', 'https:', 'file:', 'about:', 'zcode-browser-restore:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function cloneTab(tab: EnvBrowserTabInfo): EnvBrowserTabInfo {
  const copy: EnvBrowserTabInfo = {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    owner: tab.owner,
    loading: tab.loading,
  };
  if (tab.faviconUrl !== undefined) copy.faviconUrl = tab.faviconUrl;
  if (tab.sessionId !== undefined) copy.sessionId = tab.sessionId;
  if (tab.sessionTitle !== undefined) copy.sessionTitle = tab.sessionTitle;
  if (tab.delivered !== undefined) copy.delivered = tab.delivered;
  return copy;
}

function normalizeStoredTab(raw: unknown): StoredTab | null {
  const record = readObject(raw);
  if (!record) return null;
  const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : '';
  if (!id) return null;
  const tab: StoredTab = {
    id,
    url: typeof record.url === 'string' ? record.url : '',
    title: typeof record.title === 'string' ? record.title : '',
  };
  if (typeof record.faviconUrl === 'string') tab.faviconUrl = record.faviconUrl;
  return tab;
}

function entryIdForPage(index: number): string {
  return `page-${index}`;
}

function pageMatches(patterns: unknown, url: string): boolean {
  if (!Array.isArray(patterns) || patterns.length === 0) return false;
  if (!url) return true;
  for (const pattern of patterns) {
    if (typeof pattern !== 'string') continue;
    try {
      if (matchUrl(pattern, url)) return true;
    } catch {
      // Invalid patterns are skipped; the capability manifest was validated before install.
    }
  }
  return false;
}

function cloneHistoryEntry(entry: HistoryEntry): HistoryEntry {
  return { ...entry };
}

/**
 * Main-process payload for the standalone browser window. It materializes the
 * UI and preload scripts under `<dataDir>/env/apps/browser/ui/<hash>/`, opens
 * a single BrowserWindow, wires guest attachment/capability injection, and
 * serves tabs, bookmarks, history, passwords, capabilities and UI preferences
 * over `zp:env-browser:*` IPC. Off by default; while off it writes nothing.
 */
export default function mainPayload(host: PayloadHost, data: MainPayloadData = {}): BrowserController {
  if (data.launcher === true) {
    return launcherPayload(host, data);
  }
  const path = host.require('node:path') as MainPath;
  const join = (...parts: string[]): string => path.join(...parts);
  const fs = host.require('node:fs') as MainFs;
  const crypto = host.require('node:crypto') as MainCrypto;
  const envFs = fs as unknown as EnvFs;
  const electron = readElectron(host);
  const app = electron?.app;
  const ipcMain = electron?.ipcMain;
  const BrowserWindowCtor = electron?.BrowserWindow;
  // Present a regular Chrome user agent to websites; the packaged app and
  // Electron tokens make some sites' risk control stall or reject requests
  // (for example Bilibili message lists and comment submission).
  try {
    const currentUa = typeof app?.userAgentFallback === 'string' ? app.userAgentFallback : '';
    if (currentUa) {
      const cleanedUa = currentUa
        .replace(/\s+Electron\/\S+/gi, '')
        .replace(/\s+zcode-env-browser\/\S+/gi, '')
        .trim();
      if (cleanedUa && cleanedUa !== currentUa && app) app.userAgentFallback = cleanedUa;
    }
  } catch {
    // User-agent cleanup must never block startup.
  }

  const root = resolveRoot(host, rootOverride(data));
  const paths: EnvPaths = envPaths(root, join);
  const stateDir =
    typeof data.stateDir === 'string' && isSafeAbsolutePath(data.stateDir)
      ? data.stateDir
      : paths.stateDir('browser', 'personal');
  const uiBaseDir = join(root, 'apps', 'browser', 'ui');
  const logsDir = join(root, 'apps', 'browser', 'logs');
  const capabilityLogPath = join(logsDir, 'capability.log');
  const browserLogPath = join(logsDir, 'browser.log');
  const storageDir = join(stateDir, 'capability-storage');
  const tabsFile = join(stateDir, 'tabs.json');
  const sessionTabsFile = join(stateDir, SESSION_TABS_FILE);
  const sessionTabsPollIntervalMs = resolveSessionTabsPollInterval(
    data.sessionTabsPollIntervalMs ?? data.sessionTabsPollMs ?? data.pollIntervalMs,
  );
  const bookmarksFile = join(stateDir, 'bookmarks.json');
  const historyFile = join(stateDir, 'history.json');
  const vaultFile = join(stateDir, 'passwords.vault');
  const rememberedUnlockFile = join(stateDir, 'passwords-unlock.json');
  const capabilityReloadFile = join(stateDir, 'capability-reload.json');
  const reloadPollIntervalMs = resolveReloadPollInterval(data.pollIntervalMs);
  const browserIpcDirs: BrowserIpcPaths = browserIpcPaths(stateDir, join);
  const browserIpcFs = fs as unknown as BrowserIpcFs;
  const browserIpcPollIntervalMs = resolveBrowserIpcPollInterval(data.browserIpcPollIntervalMs);

  const uiRecord = readObject(data.uiAssets);
  const htmlText =
    typeof uiRecord?.html === 'string' ? uiRecord.html : typeof data.html === 'string' ? data.html : '';
  const cssText =
    typeof uiRecord?.css === 'string' ? uiRecord.css : typeof data.css === 'string' ? data.css : '';
  const jsText = typeof uiRecord?.js === 'string' ? uiRecord.js : typeof data.js === 'string' ? data.js : '';
  const appIconPath = join(root, 'apps', 'browser', 'icon.png');
  const appIconBase64 =
    typeof uiRecord?.icon === 'string' ? uiRecord.icon : typeof data.icon === 'string' ? data.icon : '';
  const versionText = typeof data.version === 'string' ? data.version : 'unknown';
  const preloadCode = typeof data.preloadCode === 'string' ? data.preloadCode : '';
  const guestPreloadCode = typeof data.guestPreloadCode === 'string' ? data.guestPreloadCode : '';

  const logBrowser = (message: string): void => {
    appendLog(fs, browserLogPath, message);
  };
  const logCapability = (message: string): void => {
    appendLog(fs, capabilityLogPath, message);
  };

  const installRequestDiagnostics = (): void => {
    if (data.standalone !== true) return;
    const webRequest = electron?.session?.fromPartition?.(SHARED_COOKIE_PARTITION)?.webRequest;
    if (!webRequest) return;
    const filter = { urls: ['http://*/*', 'https://*/*'] };
    const isBilibili = (url: string): boolean => {
      const lower = url.toLowerCase();
      return (
        lower.includes('bilibili.com') ||
        lower.includes('hdslb.com') ||
        lower.includes('bilivideo.com') ||
        lower.includes('biliapi.net')
      );
    };
    const tabForDetails = (record: AnyRecord): string => {
      const wcId = typeof record.webContentsId === 'number' ? record.webContentsId : -1;
      const tabId = wcId >= 0 ? wcToTab.get(wcId) : undefined;
      return tabId ?? '?';
    };
    try {
      webRequest.onCompleted?.(filter, (details) => {
        const record = readObject(details);
        if (!record) return;
        const url = typeof record.url === 'string' ? record.url : '';
        if (!url || !isBilibili(url)) return;
        const method = typeof record.method === 'string' ? record.method : '';
        const status = typeof record.statusCode === 'number' ? record.statusCode : 0;
        const resourceType = typeof record.resourceType === 'string' ? record.resourceType : '';
        if (
          method === 'GET' &&
          status < 400 &&
          resourceType !== 'xhr' &&
          resourceType !== 'mainFrame' &&
          resourceType !== 'subFrame'
        ) {
          return;
        }
        logBrowser(
          `request tab=${tabForDetails(record)} method=${method} status=${status} type=${resourceType} url=${url.slice(0, 300)}`,
        );
      });
      webRequest.onErrorOccurred?.(filter, (details) => {
        const record = readObject(details);
        if (!record) return;
        const url = typeof record.url === 'string' ? record.url : '';
        if (!url) return;
        const resourceType = typeof record.resourceType === 'string' ? record.resourceType : '';
        const error = typeof record.error === 'string' ? record.error : '';
        if (!isBilibili(url) && resourceType !== 'mainFrame' && resourceType !== 'xhr') return;
        if (error.includes('ERR_ABORTED')) return;
        logBrowser(
          `request error tab=${tabForDetails(record)} type=${resourceType} error=${error.slice(0, 120)} url=${url.slice(0, 300)}`,
        );
      });
    } catch (error) {
      logBrowser(`install request diagnostics failed: ${errorMessage(error)}`);
    }
  };

  const manager = createCapabilityManager({ fs: envFs, paths, now: () => new Date() });

  const initialLaunch = parseBrowserLaunchArgv(resolveLaunchArgv(data));
  let enabled = flag(ENV_BROWSER_UNIT, false);
  let appReady = false;
  let subscribed = false;
  let pendingOpen = false;
  let startupOpened = false;
  let pendingStartupUrl: string | null = initialLaunch.request ? initialLaunch.url : null;
  let defaultBrowserAttempted = false;
  let win: BrowserWindowLike | null = null;
  let tabsLoaded = false;
  let tabs: EnvBrowserTabInfo[] = [];
  let activeTabId: string | null = null;
  const tabToWc = new Map<string, number>();
  const wcToTab = new Map<number, string>();
  const guests = new Map<number, WebContentsLike>();
  const guestByTab = new Map<string, WebContentsLike>();
  const registeredGuests = new Set<number>();
  const knownGuestIds = new Set<number>();
  const guestReady = new Set<number>();
  let reloadPollTimer: ReturnType<typeof setInterval> | null = null;
  let lastReloadRequestRaw: string | null = null;
  let browserIpcPollTimer: ReturnType<typeof setInterval> | null = null;
  let sessionTabsPollTimer: ReturnType<typeof setInterval> | null = null;
  let lastSessionTabsRaw: string | null = null;

  // Capability bridge grants: the host issues a random token per injected entry
  // (or per action run) and keeps it inside the injected closure. Page scripts
  // only see the generic IPC bridge and cannot name another capability.
  interface CapabilityGrant {
    capabilityId: string;
    entryId: string;
    guestId: number;
  }
  const capabilityGrants = new Map<string, CapabilityGrant>();
  let capabilityGrantFallback = 0;

  function issueCapabilityGrant(guestId: number, capabilityId: string, entryId: string): string {
    let token = '';
    try {
      const nodeCrypto = host.require('node:crypto') as { randomBytes?(size: number): Uint8Array };
      if (typeof nodeCrypto.randomBytes === 'function') {
        token = Array.from(nodeCrypto.randomBytes(18), (byte) => byte.toString(16).padStart(2, '0')).join('');
      }
    } catch {
      token = '';
    }
    if (!token) {
      capabilityGrantFallback += 1;
      token = `${Date.now().toString(36)}-${capabilityGrantFallback.toString(36)}-${Math.random()
        .toString(36)
        .slice(2)}${Math.random().toString(36).slice(2)}`;
    }
    capabilityGrants.set(token, { capabilityId, entryId, guestId });
    return token;
  }

  function revokeCapabilityGrantsForGuest(guestId: number): void {
    for (const [token, grant] of capabilityGrants) {
      if (grant.guestId === guestId) capabilityGrants.delete(token);
    }
  }

  function currentThemeName(): 'light' | 'dark' {
    return electron?.nativeTheme?.shouldUseDarkColors === true ? 'dark' : 'light';
  }

  let themeWatcherInstalled = false;
  function installThemeWatcher(): void {
    if (themeWatcherInstalled) return;
    const nativeTheme = electron?.nativeTheme;
    if (!nativeTheme || typeof nativeTheme.on !== 'function') return;
    themeWatcherInstalled = true;
    try {
      nativeTheme.on('updated', () => {
        if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
        try {
          win.webContents?.send?.(ENV_BROWSER_IPC.themeChanged, { theme: currentThemeName() });
        } catch {
          // Window teardown races are harmless for a theme notification.
        }
      });
    } catch {
      themeWatcherInstalled = false;
    }
  }

  function grantEntryExists(capability: CapabilityRecord, entryId: string): boolean {
    if (entryId.startsWith('action:')) {
      const actionId = entryId.slice('action:'.length);
      return (capability.manifest.actions ?? []).some((action) => action.id === actionId);
    }
    const match = /^page-(\d+)$/.exec(entryId);
    if (!match) return false;
    const index = Number(match[1]);
    const pages = capability.manifest.page;
    return Array.isArray(pages) && Number.isInteger(index) && index >= 0 && index < pages.length;
  }

  let vmModule: NodeVmLike | null = null;
  try {
    vmModule = host.require('node:vm') as NodeVmLike;
  } catch {
    vmModule = null;
  }
  const backgroundManager: BackgroundManager | null = vmModule
    ? createBackgroundManager({
        vm: vmModule,
        log: (message) => {
          logCapability(message);
        },
      })
    : null;

  // -------------------------------------------------------------------------
  // Tabs state
  // -------------------------------------------------------------------------

  function findTab(id: string): EnvBrowserTabInfo | undefined {
    return tabs.find((tab) => tab.id === id);
  }

  function snapshotTabs(): EnvBrowserTabInfo[] {
    return tabs.map(cloneTab);
  }

  function tabsPayload(): EnvBrowserTabsPayload {
    return { tabs: snapshotTabs(), activeTabId };
  }

  function sendTabsChanged(): void {
    if (!hasLiveWindow()) return;
    try {
      win?.webContents.send?.(ENV_BROWSER_IPC.tabsChanged, tabsPayload());
    } catch (error) {
      logBrowser(`send tabs-changed failed: ${errorMessage(error)}`);
    }
  }

  function persistTabs(): void {
    if (!tabsLoaded) return;
    try {
      ensurePrivateDir(fs, stateDir);
      const stored: StoredTab[] = [];
      for (const tab of tabs) {
        if (tab.owner !== 'user') continue;
        const item: StoredTab = { id: tab.id, url: tab.url, title: tab.title };
        if (tab.faviconUrl !== undefined) item.faviconUrl = tab.faviconUrl;
        stored.push(item);
      }
      let persistedActiveTabId = activeTabId;
      if (
        persistedActiveTabId !== null &&
        !tabs.some((tab) => tab.id === persistedActiveTabId && tab.owner === 'user')
      ) {
        persistedActiveTabId = tabs.find((tab) => tab.owner === 'user')?.id ?? null;
      }
      const payload = { schemaVersion: 1, activeTabId: persistedActiveTabId, tabs: stored };
      writeFileAtomic(fs, tabsFile, `${JSON.stringify(payload, null, 2)}\n`, 0o600);
    } catch (error) {
      logBrowser(`persist tabs failed: ${errorMessage(error)}`);
    }
  }

  function loadTabsOnce(): void {
    if (tabsLoaded) return;
    tabsLoaded = true;
    try {
      if (!fs.existsSync(tabsFile)) return;
      const parsed = JSON.parse(fs.readFileSync(tabsFile, 'utf8')) as unknown;
      const record = readObject(parsed);
      const list = record && Array.isArray(record.tabs) ? record.tabs : [];
      for (const item of list) {
        const tab = normalizeStoredTab(item);
        if (!tab || tabs.some((existing) => existing.id === tab.id)) continue;
        const info: EnvBrowserTabInfo = {
          id: tab.id,
          url: tab.url,
          title: tab.title,
          owner: 'user',
          loading: false,
        };
        if (tab.faviconUrl !== undefined) info.faviconUrl = tab.faviconUrl;
        tabs.push(info);
      }
      const storedActive = record && typeof record.activeTabId === 'string' ? record.activeTabId : null;
      if (storedActive && tabs.some((tab) => tab.id === storedActive)) activeTabId = storedActive;
      else activeTabId = tabs[0]?.id ?? null;
    } catch (error) {
      logBrowser(`load tabs failed: ${errorMessage(error)}`);
      tabs = [];
      activeTabId = null;
    }
  }

  function applyTabPatchFields(tab: EnvBrowserTabInfo, patch: AnyRecord): boolean {
    let changed = false;
    if (typeof patch.title === 'string' && patch.title !== tab.title) {
      tab.title = patch.title;
      changed = true;
    }
    if (typeof patch.url === 'string' && patch.url !== tab.url) {
      tab.url = patch.url;
      changed = true;
    }
    if (typeof patch.faviconUrl === 'string' && patch.faviconUrl !== tab.faviconUrl) {
      tab.faviconUrl = patch.faviconUrl;
      changed = true;
    }
    if (typeof patch.loading === 'boolean' && patch.loading !== tab.loading) {
      tab.loading = patch.loading;
      changed = true;
    }
    return changed;
  }

  function updateTab(
    tabId: string,
    patch: AnyRecord,
    options: { send?: boolean; persist?: boolean } = {},
  ): EnvBrowserTabInfo | null {
    const tab = findTab(tabId);
    if (!tab) return null;
    const changed = applyTabPatchFields(tab, patch);
    if (changed) {
      if (options.send !== false) sendTabsChanged();
      const touchesPersisted =
        typeof patch.url === 'string' ||
        typeof patch.title === 'string' ||
        typeof patch.faviconUrl === 'string';
      if (options.persist !== false && touchesPersisted) persistTabs();
    }
    return cloneTab(tab);
  }

  function newTabId(): string {
    if (typeof crypto.randomUUID === 'function') return `tab:${crypto.randomUUID()}`;
    return `tab:${crypto.randomBytes(16).toString('hex')}`;
  }

  function createTab(options: unknown): EnvBrowserTabInfo {
    const input = readObject(options);
    const rawUrl = typeof input?.url === 'string' ? input.url.trim() : '';
    if (rawUrl && !isAllowedTabProtocol(rawUrl)) {
      throw new Error(`env-browser: unsupported tab URL protocol: ${rawUrl}`);
    }
    loadTabsOnce();
    const tab: EnvBrowserTabInfo = {
      id: newTabId(),
      url: rawUrl,
      title: '',
      owner: 'user' as const,
      loading: false,
    };
    tabs.push(tab);
    if (input?.activate !== false) activeTabId = tab.id;
    sendTabsChanged();
    persistTabs();
    return cloneTab(tab);
  }

  function closeTab(id: string): void {
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    if (tabs[index]!.owner === 'session') {
      throw codedError('session-tab', 'env-browser: 会话标签不可关闭');
    }
    tabs.splice(index, 1);
    const wcId = tabToWc.get(id);
    if (wcId !== undefined) {
      tabToWc.delete(id);
      wcToTab.delete(wcId);
    }
    guestByTab.delete(id);
    if (activeTabId === id) {
      const next = tabs[Math.min(index, tabs.length - 1)] ?? tabs[index - 1] ?? null;
      activeTabId = next ? next.id : null;
    }
    sendTabsChanged();
    persistTabs();
  }

  function guestForTab(id: string): WebContentsLike | undefined {
    const wcId = tabToWc.get(id);
    if (wcId !== undefined) {
      const guest = guests.get(wcId);
      if (guest) return guest;
    }
    return guestByTab.get(id);
  }

  function navigateTab(id: string, rawUrl: unknown): void {
    const tab = findTab(id);
    if (!tab) throw new Error(`env-browser: tab not found: ${id}`);
    if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
      throw new Error('env-browser: navigate url must be a non-empty string');
    }
    const url = rawUrl.trim();
    if (!isAllowedTabProtocol(url)) {
      throw new Error(`env-browser: unsupported tab URL protocol: ${url}`);
    }
    const internal = isInternalTabUrl(url);
    const changed = applyTabPatchFields(tab, internal ? { url, loading: false } : { url, loading: true });
    if (changed) {
      sendTabsChanged();
      persistTabs();
    }
    if (internal) return;
    const guest = guestForTab(id);
    if (guest && typeof guest.loadURL === 'function') {
      try {
        const result = guest.loadURL(url);
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          void (result as Promise<unknown>).catch((error: unknown) => {
            logBrowser(`guest loadURL failed: ${errorMessage(error)}`);
            updateTab(id, { loading: false }, { persist: false });
          });
        }
      } catch (error) {
        logBrowser(`guest loadURL threw: ${errorMessage(error)}`);
        updateTab(id, { loading: false }, { persist: false });
        throw error;
      }
    }
  }

  function attachGuest(id: string, rawWcId: unknown): void {
    const tab = findTab(id);
    if (!tab) throw new Error(`env-browser: tab not found: ${id}`);
    const wcId = typeof rawWcId === 'number' ? rawWcId : Number(rawWcId);
    if (!Number.isInteger(wcId) || wcId <= 0) {
      throw new Error('env-browser: attachGuest requires a numeric webContentsId');
    }
    const previousWc = tabToWc.get(id);
    if (previousWc !== undefined && previousWc !== wcId) {
      wcToTab.delete(previousWc);
      guestByTab.delete(id);
    }
    const guest = guests.get(wcId) ?? electron?.webContents?.fromId?.(wcId);
    knownGuestIds.add(wcId);
    tabToWc.set(id, wcId);
    wcToTab.set(wcId, id);
    if (guest) {
      guests.set(wcId, guest);
      registerGuest(guest, wcId);
      guestByTab.set(id, guest);
      if (guestReady.has(wcId)) injectCapabilitiesForGuest(guest, wcId, id);
    }
  }

  function guestAction(id: string, method: 'goBack' | 'goForward' | 'reload' | 'stop'): unknown {
    const guest = guestForTab(id);
    if (!guest) return undefined;
    if (method === 'goBack') return typeof guest.goBack === 'function' ? guest.goBack() : undefined;
    if (method === 'goForward') {
      return typeof guest.goForward === 'function' ? guest.goForward() : undefined;
    }
    if (method === 'reload') return typeof guest.reload === 'function' ? guest.reload() : undefined;
    return typeof guest.stop === 'function' ? guest.stop() : undefined;
  }

  // -------------------------------------------------------------------------
  // Guest events and capability injection
  // -------------------------------------------------------------------------

  function cleanupGuest(wcId: number): void {
    guests.delete(wcId);
    registeredGuests.delete(wcId);
    knownGuestIds.delete(wcId);
    guestReady.delete(wcId);
    revokeCapabilityGrantsForGuest(wcId);
    const tabId = wcToTab.get(wcId);
    if (tabId !== undefined) {
      wcToTab.delete(wcId);
      if (tabToWc.get(tabId) === wcId) tabToWc.delete(tabId);
      guestByTab.delete(tabId);
    }
  }

  function clearGuestMaps(): void {
    tabToWc.clear();
    wcToTab.clear();
    guests.clear();
    guestByTab.clear();
    registeredGuests.clear();
    knownGuestIds.clear();
    guestReady.clear();
    capabilityGrants.clear();
  }

  function recordHistoryVisit(rawUrl: string, title?: string): void {
    try {
      const url = rawUrl.trim();
      if (!url) return;
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:') {
        return;
      }
      const entries = loadHistory();
      const next = recordVisit(entries, {
        url,
        title: typeof title === 'string' ? title : '',
        visitedAt: Date.now(),
      });
      saveHistory(next);
    } catch (error) {
      logBrowser(`record history failed: ${errorMessage(error)}`);
    }
  }

  function registerGuest(guest: WebContentsLike, wcId: number): void {
    if (registeredGuests.has(wcId)) return;
    registeredGuests.add(wcId);
    if (typeof guest.setWindowOpenHandler === 'function') {
      guest.setWindowOpenHandler((details) => {
        const record = readObject(details);
        const rawUrl = record && typeof record.url === 'string' ? record.url.trim() : '';
        if (rawUrl && isAllowedGuestUrl(rawUrl)) {
          try {
            createTab({ url: rawUrl, activate: record?.disposition !== 'background-tab' });
          } catch (error) {
            logBrowser(`open new tab failed: ${errorMessage(error)}`);
          }
        }
        return { action: 'deny' };
      });
    }
    const on = (event: string, listener: (...args: unknown[]) => void): void => {
      if (typeof guest.on === 'function') guest.on(event, listener);
    };
    const tabIdFor = (): string | undefined => wcToTab.get(wcId);
    const currentUrl = (event?: unknown, url?: unknown): string => {
      if (typeof url === 'string' && url) return url;
      const record = readObject(event);
      if (record && typeof record.url === 'string' && record.url) return record.url;
      if (typeof guest.getURL === 'function') {
        try {
          const fromGuest = guest.getURL();
          if (typeof fromGuest === 'string') return fromGuest;
        } catch {
          // ignore
        }
      }
      return '';
    };
    const readTitle = (event: unknown, title: unknown): string => {
      if (typeof title === 'string') return title;
      const record = readObject(event);
      return record && typeof record.title === 'string' ? record.title : '';
    };

    on('did-start-loading', () => {
      const tabId = tabIdFor();
      if (tabId) updateTab(tabId, { loading: true }, { persist: false });
    });
    on('did-stop-loading', () => {
      const tabId = tabIdFor();
      if (tabId) updateTab(tabId, { loading: false }, { persist: false });
    });
    on('did-finish-load', () => {
      let title = '';
      try {
        title = typeof guest.getTitle === 'function' ? guest.getTitle() : '';
      } catch {
        title = '';
      }
      logBrowser(
        `guest loaded tab=${tabIdFor() ?? '?'} url=${currentUrl().slice(0, 300)} title=${title.slice(0, 120)}`,
      );
    });
    on('did-navigate', (event, url) => {
      const nextUrl = currentUrl(event, url);
      const tabId = tabIdFor();
      if (tabId && nextUrl) {
        updateTab(tabId, { url: nextUrl, loading: false });
        recordHistoryVisit(nextUrl, findTab(tabId)?.title);
      } else if (nextUrl) {
        recordHistoryVisit(nextUrl);
      }
    });
    on('did-navigate-in-page', (event, url, isMainFrame) => {
      if (isMainFrame === false) return;
      const nextUrl = currentUrl(event, url);
      if (!nextUrl) return;
      const tabId = tabIdFor();
      if (tabId) updateTab(tabId, { url: nextUrl });
      recordHistoryVisit(nextUrl, tabId ? findTab(tabId)?.title : undefined);
    });
    on('page-title-updated', (event, title) => {
      const tabId = tabIdFor();
      if (!tabId) return;
      updateTab(tabId, { title: readTitle(event, title) });
    });
    on('page-favicon-updated', (event, favicons) => {
      const tabId = tabIdFor();
      if (!tabId) return;
      const record = readObject(event);
      const list = Array.isArray(favicons)
        ? favicons
        : record && Array.isArray(record.favicons)
          ? record.favicons
          : [];
      const first = list.find((item): item is string => typeof item === 'string' && item.length > 0);
      if (first) updateTab(tabId, { faviconUrl: first });
    });
    on('did-fail-load', (event, errorCode, _description, validatedUrl, isMainFrame) => {
      if (isMainFrame === false) return;
      if (typeof errorCode === 'number' && errorCode === -3) return;
      const failedUrl = typeof validatedUrl === 'string' ? validatedUrl : currentUrl(event);
      logBrowser(
        `guest load failed tab=${tabIdFor() ?? '?'} code=${diagnosticText(errorCode)} url=${failedUrl.slice(0, 300)} desc=${diagnosticText(_description).slice(0, 200)}`,
      );
      const tabId = tabIdFor();
      if (!tabId) return;
      const patch: AnyRecord = { loading: false };
      if (failedUrl && isAllowedTabProtocol(failedUrl)) patch.url = failedUrl;
      updateTab(tabId, patch);
    });
    on('console-message', (...args: unknown[]) => {
      const first = readObject(args[1]);
      const details = first ?? readObject(args[0]) ?? {};
      const levelRaw = first ? details.level : args[1];
      const level =
        typeof levelRaw === 'number' ? levelRaw : levelRaw === 'error' ? 3 : levelRaw === 'warning' ? 2 : 0;
      if (level < 2) return;
      const message = typeof details.message === 'string' ? details.message : diagnosticText(args[2]);
      if (!message.trim()) return;
      const source = typeof details.sourceId === 'string' ? details.sourceId : diagnosticText(args[4]);
      const line = typeof details.lineNumber === 'number' ? details.lineNumber : Number(args[3] ?? 0) || 0;
      logBrowser(
        `guest console tab=${tabIdFor() ?? '?'} level=${level} ${source.slice(0, 200)}:${line} ${message.slice(0, 500)}`,
      );
    });
    on('render-process-gone', (...args: unknown[]) => {
      const details = readObject(args[1]) ?? readObject(args[0]) ?? {};
      logBrowser(
        `guest renderer gone tab=${tabIdFor() ?? '?'} reason=${diagnosticText(details.reason)} exit=${diagnosticText(details.exitCode)}`,
      );
    });
    on('unresponsive', () => {
      logBrowser(`guest unresponsive tab=${tabIdFor() ?? '?'} url=${currentUrl().slice(0, 300)}`);
    });
    on('dom-ready', () => {
      guestReady.add(wcId);
      injectCapabilitiesForGuest(guest, wcId, tabIdFor());
    });
    on('destroyed', () => {
      cleanupGuest(wcId);
    });
  }

  function registerAttachedGuest(rawGuest: unknown): void {
    const guest = readObject(rawGuest) as WebContentsLike | null;
    if (!guest) return;
    const wcId = typeof guest.id === 'number' ? guest.id : -1;
    if (wcId < 0) return;
    knownGuestIds.add(wcId);
    guests.set(wcId, guest);
    registerGuest(guest, wcId);
    if (!wcToTab.has(wcId)) {
      let current = '';
      if (typeof guest.getURL === 'function') {
        try {
          const value = guest.getURL();
          if (typeof value === 'string') current = value;
        } catch {
          current = '';
        }
      }
      if (current) {
        const candidate = tabs.find((tab) => tab.url === current && !tabToWc.has(tab.id));
        if (candidate) {
          tabToWc.set(candidate.id, wcId);
          wcToTab.set(wcId, candidate.id);
          guestByTab.set(candidate.id, guest);
        }
      }
    }
  }

  interface PreparedPageInjection {
    pageIndex: number;
    world: CapabilityWorld;
    runAt: CapabilityRunAt;
    javascript: string;
    css: string;
  }

  function preparePageInjections(
    cap: CapabilityRecord,
    url: string,
    context: string,
    runAtFilter?: CapabilityRunAt,
    guestId?: number,
  ): PreparedPageInjection[] {
    const pages = cap.manifest.page;
    if (!Array.isArray(pages) || pages.length === 0) return [];
    const versionDir = paths.capabilityVersionDir('browser', cap.id, cap.version);
    const runtimeManifest: RuntimeCapabilityManifest = {
      id: cap.id,
      version: cap.version,
      entries: pages.map((page, index) => ({
        id: entryIdForPage(index),
        matches: page.matches,
        runAt: page.runAt,
        world: page.world,
      })),
    };
    const prepared: PreparedPageInjection[] = [];
    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index]!;
      if (!pageMatches(page.matches, url)) continue;
      let world: CapabilityWorld;
      let runAt: CapabilityRunAt;
      try {
        world = normalizeWorld(page.world);
        runAt = normalizeRunAt(page.runAt);
      } catch (error) {
        logCapability(
          `inject skipped capability=${cap.id} version=${cap.version} page=${index} (${context}): ${errorMessage(error)}`,
        );
        continue;
      }
      if (runAtFilter && runAt !== runAtFilter) continue;
      if (world === 'main' && !capabilityHasPermission(cap, 'main-world')) {
        logCapability(
          `inject skipped capability=${cap.id} version=${cap.version} page=${index} (${context}): main world requires permission main-world`,
        );
        continue;
      }
      let jsText: string | null = page.js === undefined ? '' : null;
      let cssText: string | null = page.css === undefined ? '' : null;
      if (page.js !== undefined) {
        try {
          const target = resolvePackagePath(versionDir, page.js, join);
          jsText = fs.readFileSync(target, 'utf8');
        } catch (error) {
          logCapability(
            `inject read failed capability=${cap.id} page=${index} file=${page.js}: ${errorMessage(error)}`,
          );
        }
      }
      if (page.css !== undefined) {
        try {
          const target = resolvePackagePath(versionDir, page.css, join);
          cssText = fs.readFileSync(target, 'utf8');
        } catch (error) {
          logCapability(
            `inject read failed capability=${cap.id} page=${index} file=${page.css}: ${errorMessage(error)}`,
          );
        }
      }
      if (jsText === null && cssText === null) continue;
      const entry = runtimeManifest.entries[index]!;
      let injection: PageInjection;
      try {
        const token =
          guestId === undefined ? null : issueCapabilityGrant(guestId, cap.id, entryIdForPage(index));
        injection = buildPageInjection(runtimeManifest, entry, jsText ?? '', cssText ?? '', { token });
      } catch (error) {
        logCapability(`inject build failed capability=${cap.id} page=${index}: ${errorMessage(error)}`);
        continue;
      }
      prepared.push({
        pageIndex: index,
        world: injection.world,
        runAt: injection.runAt,
        javascript: injection.javascript,
        css: injection.css,
      });
    }
    return prepared;
  }

  function injectCapabilitiesForGuest(guest: WebContentsLike, wcId: number, tabId?: string): void {
    let guestUrl = '';
    if (typeof guest.getURL === 'function') {
      try {
        const value = guest.getURL();
        if (typeof value === 'string') guestUrl = value;
      } catch {
        guestUrl = '';
      }
    }
    if (!guestUrl && tabId) guestUrl = findTab(tabId)?.url ?? '';
    let listResult;
    try {
      listResult = manager.listCapabilities('browser');
    } catch (error) {
      logCapability(`inject list failed: ${errorMessage(error)}`);
      return;
    }
    if (!listResult.ok) {
      logCapability(`inject list failed: ${listResult.message}`);
      return;
    }
    for (const cap of listResult.capabilities) {
      if (!cap.enabled) continue;
      const pages = cap.manifest.page;
      if (!Array.isArray(pages) || pages.length === 0) continue;
      const prepared = preparePageInjections(cap, guestUrl, `wc=${wcId}`, undefined, wcId);
      for (const item of prepared) {
        const label = `inject capability=${cap.id} version=${cap.version} page=${item.pageIndex} url=${guestUrl || '(unknown)'} wc=${wcId}`;
        if (item.runAt !== 'document_start') {
          if (typeof guest.executeJavaScript === 'function') {
            try {
              const result = guest.executeJavaScript(item.javascript, true);
              if (result && typeof (result as Promise<unknown>).catch === 'function') {
                void (result as Promise<unknown>).catch((error: unknown) => {
                  logCapability(`inject execute failed ${label}: ${errorMessage(error)}`);
                });
              }
              logCapability(label);
            } catch (error) {
              logCapability(`inject execute failed ${label}: ${errorMessage(error)}`);
            }
          } else {
            logCapability(`inject skipped (no executeJavaScript) ${label}`);
          }
        }
        if (item.css && typeof guest.insertCSS === 'function') {
          try {
            const result = guest.insertCSS(item.css);
            if (result && typeof (result as Promise<unknown>).catch === 'function') {
              void (result as Promise<unknown>).catch((error: unknown) => {
                logCapability(`inject css failed ${label}: ${errorMessage(error)}`);
              });
            }
          } catch (error) {
            logCapability(`inject css failed ${label}: ${errorMessage(error)}`);
          }
        }
      }
    }
  }

  function handleGuestBootstrap(event: unknown, rawPayload: unknown): { scripts: string[] } {
    const senderId = senderIdOf(event);
    if (senderId === undefined || (!guests.has(senderId) && !knownGuestIds.has(senderId))) {
      return { scripts: [] };
    }
    const record = readObject(rawPayload);
    const rawUrl = record && typeof record.url === 'string' ? record.url.trim() : '';
    if (!rawUrl || rawUrl.toLowerCase() === 'about:blank') return { scripts: [] };
    if (!isAllowedTabProtocol(rawUrl)) return { scripts: [] };
    let listResult;
    try {
      listResult = manager.listCapabilities('browser');
    } catch (error) {
      logCapability(`bootstrap list failed: ${errorMessage(error)}`);
      return { scripts: [] };
    }
    if (!listResult.ok) {
      logCapability(`bootstrap list failed: ${listResult.message}`);
      return { scripts: [] };
    }
    const scripts: string[] = [];
    let totalChars = 0;
    for (const cap of listResult.capabilities) {
      if (!cap.enabled) continue;
      const prepared = preparePageInjections(
        cap,
        rawUrl,
        `wc=${senderId} bootstrap`,
        'document_start',
        senderId,
      );
      for (const item of prepared) {
        const length = item.javascript.length;
        if (length > MAX_BOOTSTRAP_SCRIPT_CHARS) {
          logCapability(
            `bootstrap skipped capability=${cap.id} version=${cap.version} page=${item.pageIndex}: script exceeds ${MAX_BOOTSTRAP_SCRIPT_CHARS} chars`,
          );
          continue;
        }
        if (totalChars + length > MAX_BOOTSTRAP_TOTAL_CHARS) {
          logCapability(
            `bootstrap truncated capability=${cap.id} version=${cap.version} page=${item.pageIndex}: total size limit reached`,
          );
          return { scripts };
        }
        totalChars += length;
        scripts.push(item.javascript);
      }
    }
    return { scripts };
  }

  function isGuestAlive(guest: WebContentsLike): boolean {
    if (typeof guest.isDestroyed !== 'function') return true;
    try {
      return !guest.isDestroyed();
    } catch {
      return true;
    }
  }

  function injectAllGuests(): void {
    for (const [wcId, guest] of [...guests.entries()]) {
      if (!isGuestAlive(guest)) continue;
      injectCapabilitiesForGuest(guest, wcId, wcToTab.get(wcId));
    }
  }

  function reloadAllGuests(): void {
    for (const [wcId, guest] of [...guests.entries()]) {
      if (!isGuestAlive(guest)) continue;
      if (typeof guest.reload === 'function') {
        try {
          guest.reload();
          continue;
        } catch (error) {
          logCapability(`reload guest failed wc=${wcId}: ${errorMessage(error)}; re-injecting`);
        }
      }
      injectCapabilitiesForGuest(guest, wcId, wcToTab.get(wcId));
    }
  }

  // -------------------------------------------------------------------------
  // Bookmarks, history, password vault
  // -------------------------------------------------------------------------

  function loadBookmarkTree(): BookmarkFolder {
    try {
      if (!fs.existsSync(bookmarksFile)) return createBookmarkRoot({ title: '书签' });
      return parseBookmarks(fs.readFileSync(bookmarksFile, 'utf8'));
    } catch (error) {
      throw new Error(`env-browser: failed to load bookmarks: ${errorMessage(error)}`);
    }
  }

  function saveBookmarkTree(tree: BookmarkFolder): void {
    ensurePrivateDir(fs, stateDir);
    writeFileAtomic(fs, bookmarksFile, `${serializeBookmarks(tree)}\n`, 0o600);
  }

  function firefoxHomeDir(): string {
    const override = data.firefoxHome;
    if (typeof override === 'string' && isSafeAbsolutePath(override.trim())) return override.trim();
    try {
      const os = host.require('node:os') as { homedir?(): string };
      const home = typeof os.homedir === 'function' ? os.homedir() : '';
      if (typeof home === 'string' && home.trim()) return home.trim();
    } catch (error) {
      logBrowser(`resolve firefox home failed: ${errorMessage(error)}`);
    }
    throw new Error('无法确定当前用户主目录，无法查找 Firefox 配置文件');
  }

  function discoverFirefoxProfiles(): FirefoxProfile[] {
    const home = firefoxHomeDir();
    const env = readProcessEnv();
    try {
      return findFirefoxProfiles({
        home,
        env,
        fs: {
          existsSync: (target: string) => fs.existsSync(target),
          readFileSync: (target: string, encoding: 'utf8') => fs.readFileSync(target, encoding),
          readdirSync: (target: string) => fs.readdirSync(target),
        },
        path: { join: (...parts: string[]) => join(...parts) },
      });
    } catch (error) {
      throw new Error(`读取 Firefox 配置文件失败：${errorMessage(error)}`);
    }
  }

  function resolveFirefoxProfilePath(rawProfileDir: unknown): string {
    const requested = typeof rawProfileDir === 'string' ? rawProfileDir.trim() : '';
    if (requested && isSafeAbsolutePath(requested)) return requested;
    const profiles = discoverFirefoxProfiles();
    const selected = profiles.find((profile) => profile.isDefault) ?? profiles[0];
    if (!selected) {
      throw new Error('未找到 Firefox 配置文件，请确认本机已安装并使用过 Firefox');
    }
    return selected.path;
  }

  function createFirefoxRunner(): FirefoxRunner {
    const override = data.firefoxRunner;
    if (typeof override === 'function') return override as FirefoxRunner;
    return (script, args): FirefoxRunnerResult => {
      try {
        const childProcess = host.require('node:child_process') as {
          spawnSync?: (
            command: string,
            args: string[],
            options: { timeout: number; maxBuffer: number; encoding: 'utf8' },
          ) => { status?: number | null; stdout?: unknown; stderr?: unknown; error?: unknown };
        };
        if (typeof childProcess.spawnSync !== 'function') {
          return { status: null, stdout: '', stderr: 'node:child_process.spawnSync is unavailable' };
        }
        const result = childProcess.spawnSync('python3', ['-c', script, ...args], {
          timeout: 60000,
          maxBuffer: 64 * 1024 * 1024,
          encoding: 'utf8',
        });
        const stdout = typeof result?.stdout === 'string' ? result.stdout : '';
        let stderr = typeof result?.stderr === 'string' ? result.stderr : '';
        if (!stderr && result?.error) stderr = errorMessage(result.error);
        return {
          status: typeof result?.status === 'number' ? result.status : null,
          stdout,
          stderr,
        };
      } catch (error) {
        return { status: null, stdout: '', stderr: errorMessage(error) };
      }
    };
  }

  function describeFirefoxError(action: string, error: string): string {
    switch (error) {
      case 'missing-profile-dir':
        return `${action}失败：Firefox 配置文件路径无效`;
      case 'missing-places-db':
        return `${action}失败：未找到 Firefox 的 places.sqlite 数据库`;
      case 'missing-cookies-db':
        return `${action}失败：未找到 Firefox 的 cookies.sqlite 数据库`;
      case 'cookies-copy-failed':
        return `${action}失败：无法读取 Firefox 的 cookies.sqlite 数据库`;
      case 'missing-key4-db':
        return `${action}失败：未找到 Firefox 的 key4.db 密钥数据库`;
      case 'missing-logins-json':
        return `${action}失败：未找到 Firefox 的 logins.json 登录文件`;
      case 'master-password-required':
        return `${action}失败：Firefox 已设置主密码（master-password-required），无法自动解密，请先在 Firefox 中移除主密码后重试`;
      case 'nss-library-unavailable':
        return `${action}失败：无法加载本机 NSS 加密库`;
      default:
        return `${action}失败：${error}`;
    }
  }

  const SHARED_COOKIE_PARTITION = 'persist:zcode-embedded-browser';
  const MULTI_PART_SUFFIXES = new Set([
    'com.cn',
    'net.cn',
    'org.cn',
    'gov.cn',
    'edu.cn',
    'ac.cn',
    'co.uk',
    'org.uk',
    'ac.uk',
    'co.jp',
    'co.kr',
    'com.hk',
    'com.tw',
    'com.au',
    'com.sg',
    'com.br',
    'co.in',
    'co.nz',
  ]);

  function sharedBrowserSession(): ElectronBrowserSessionLike {
    const sessionApi = electron?.session?.fromPartition?.(SHARED_COOKIE_PARTITION);
    if (!sessionApi || !sessionApi.cookies) throw new Error('共享浏览器会话不可用');
    return sessionApi;
  }

  function cookieSiteBase(host: string): string {
    let value = String(host || '')
      .trim()
      .toLowerCase();
    while (value.startsWith('.')) value = value.slice(1);
    if (!value) return '';
    if (/^[0-9.]+$/.test(value)) return value;
    const parts = value.split('.');
    if (parts.length < 2) return value;
    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (parts.length >= 3 && MULTI_PART_SUFFIXES.has(lastTwo)) {
      return `${parts[parts.length - 3]}.${lastTwo}`;
    }
    return lastTwo;
  }

  function normalizeCookieRecord(raw: unknown): ElectronCookieRecord | null {
    const record = readObject(raw);
    if (!record) return null;
    if (typeof record.name !== 'string' || !record.name) return null;
    const value = typeof record.value === 'string' ? record.value : '';
    const result: ElectronCookieRecord = { name: record.name, value };
    if (typeof record.domain === 'string') result.domain = record.domain;
    if (typeof record.path === 'string') result.path = record.path;
    if (typeof record.secure === 'boolean') result.secure = record.secure;
    if (typeof record.httpOnly === 'boolean') result.httpOnly = record.httpOnly;
    if (typeof record.session === 'boolean') result.session = record.session;
    if (typeof record.hostOnly === 'boolean') result.hostOnly = record.hostOnly;
    if (typeof record.expirationDate === 'number' && Number.isFinite(record.expirationDate)) {
      result.expirationDate = record.expirationDate;
    }
    if (typeof record.sameSite === 'string') result.sameSite = record.sameSite;
    return result;
  }

  async function readSharedCookies(): Promise<ElectronCookieRecord[]> {
    const sessionApi = sharedBrowserSession();
    const raw = await sessionApi.cookies!.get({});
    if (!Array.isArray(raw)) return [];
    const cookies: ElectronCookieRecord[] = [];
    for (const entry of raw) {
      const cookie = normalizeCookieRecord(entry);
      if (cookie) cookies.push(cookie);
    }
    return cookies;
  }

  function cookieDetailsFromRecord(
    cookie: ElectronCookieRecord | FirefoxCookieRecord,
  ): ElectronCookieSetDetails {
    const host = ('host' in cookie ? cookie.host : cookie.domain || '').trim();
    const cleanHost = host.startsWith('.') ? host.slice(1) : host;
    const cookiePath = cookie.path && cookie.path.startsWith('/') ? cookie.path : '/';
    const secure = 'isSecure' in cookie ? cookie.isSecure === true : cookie.secure === true;
    const httpOnly = 'isHttpOnly' in cookie ? cookie.isHttpOnly === true : cookie.httpOnly === true;
    const details: ElectronCookieSetDetails = {
      url: `${secure ? 'https' : 'http'}://${cleanHost}${cookiePath}`,
      name: cookie.name,
      value: cookie.value,
      path: cookiePath,
      secure,
      httpOnly,
    };
    if (host.startsWith('.')) details.domain = host;
    let sameSite = typeof cookie.sameSite === 'string' ? cookie.sameSite : 'unspecified';
    if (!['unspecified', 'no_restriction', 'lax', 'strict'].includes(sameSite)) sameSite = 'unspecified';
    if (sameSite === 'no_restriction' && !secure) sameSite = 'unspecified';
    details.sameSite = sameSite;
    if (typeof cookie.expirationDate === 'number' && cookie.expirationDate > 0) {
      details.expirationDate = cookie.expirationDate;
    }
    return details;
  }

  function cookieRemovalUrl(cookie: ElectronCookieRecord): string {
    const host = (cookie.domain || '').trim().replace(/^\./, '');
    const cookiePath = cookie.path && cookie.path.startsWith('/') ? cookie.path : '/';
    return `${cookie.secure ? 'https' : 'http'}://${host}${cookiePath}`;
  }

  async function setSharedCookie(details: ElectronCookieSetDetails): Promise<void> {
    await sharedBrowserSession().cookies!.set(details);
  }

  async function flushSharedCookies(): Promise<void> {
    try {
      await sharedBrowserSession().cookies!.flushStore?.();
    } catch {
      // Flush is best-effort; Chromium also commits after cookie mutations settle.
    }
  }

  async function clearSharedCookies(): Promise<void> {
    const sessionApi = sharedBrowserSession();
    if (typeof sessionApi.clearStorageData === 'function') {
      await sessionApi.clearStorageData({ storages: ['cookies'] });
      return;
    }
    const cookies = await readSharedCookies();
    for (const cookie of cookies) {
      try {
        await sessionApi.cookies!.remove(cookieRemovalUrl(cookie), cookie.name);
      } catch {
        // Skip cookies that vanish concurrently.
      }
    }
  }

  function cookiesBackupRoot(): string {
    const override = data.cookiesBackupDir;
    if (typeof override === 'string' && isSafeAbsolutePath(override.trim())) return override.trim();
    try {
      return join(firefoxHomeDir(), '.zcode', 'browser-session', 'backups');
    } catch {
      return join(stateDir, 'cookie-backups');
    }
  }

  function backupStamp(): string {
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, '0');
    return (
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
      `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
    );
  }

  const MAX_COOKIE_BACKUPS = 20;

  function encodeCookieBackup(
    cookies: readonly ElectronCookieRecord[],
    createdAt: number,
    label: string,
  ): string {
    const body = JSON.stringify({ schemaVersion: 1, cookies });
    const safe = electron?.safeStorage;
    if (safeStorageAvailable() && safe && typeof safe.encryptString === 'function') {
      const encrypted = safe.encryptString(body);
      return `${JSON.stringify({
        schemaVersion: 2,
        createdAt,
        label,
        mode: 'safe',
        data: Buffer.from(encrypted).toString('base64'),
      })}\n`;
    }
    return `${JSON.stringify({ schemaVersion: 1, createdAt, label, cookies })}\n`;
  }

  function decodeCookieBackup(
    parsed: Record<string, unknown>,
  ): { cookies: unknown[]; createdAt: number; label: string } | null {
    let rawCookies: unknown = parsed.cookies;
    if (parsed.mode === 'safe') {
      const safe = electron?.safeStorage;
      if (
        typeof parsed.data !== 'string' ||
        !safe ||
        typeof safe.decryptString !== 'function' ||
        !safeStorageAvailable()
      ) {
        return null;
      }
      let plain = '';
      try {
        plain = safe.decryptString(Buffer.from(parsed.data, 'base64'));
      } catch {
        return null;
      }
      try {
        const inner = readObject(JSON.parse(plain));
        if (!inner) return null;
        rawCookies = inner.cookies;
      } catch {
        return null;
      }
    }
    if (!Array.isArray(rawCookies)) return null;
    return {
      cookies: rawCookies,
      createdAt:
        typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt) ? parsed.createdAt : 0,
      label: typeof parsed.label === 'string' ? parsed.label : '',
    };
  }

  function pruneSharedCookieBackups(root: string): void {
    try {
      const backups = listSharedCookieBackups();
      for (const backup of backups.slice(MAX_COOKIE_BACKUPS)) {
        if (!isPathWithin(root, backup.path)) continue;
        try {
          fs.rmSync(backup.path, { recursive: true, force: true });
        } catch {
          // Retention cleanup is best-effort.
        }
      }
    } catch {
      // Retention cleanup is best-effort.
    }
  }

  async function backupSharedCookies(label = '手动备份'): Promise<{
    ok: true;
    path: string;
    count: number;
    label: string;
  }> {
    const cookies = await readSharedCookies();
    const root = cookiesBackupRoot();
    ensurePrivateDir(fs, root);
    const cleaned =
      String(label || '手动备份')
        .replace(/[\\/'\0\r\n]/g, '')
        .trim()
        .slice(0, 40) || '手动备份';
    let dir = join(root, `${backupStamp()}-${cleaned}`);
    let suffix = 2;
    while (fs.existsSync(dir)) {
      dir = join(root, `${backupStamp()}-${cleaned}-${suffix}`);
      suffix += 1;
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Best-effort mode.
    }
    const file = join(dir, 'cookies.json');
    fs.writeFileSync(file, encodeCookieBackup(cookies, Date.now(), cleaned), { mode: 0o600 });
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      // Best-effort mode.
    }
    pruneSharedCookieBackups(root);
    return { ok: true, path: dir, count: cookies.length, label: cleaned };
  }

  function countLegacyCookieFile(filePath: string): number {
    try {
      const sqlite = host.require('node:sqlite') as {
        DatabaseSync?: new (
          path: string,
          options?: Record<string, unknown>,
        ) => { prepare(sql: string): { all(): unknown[] }; close(): void };
      };
      if (typeof sqlite.DatabaseSync !== 'function') return 0;
      const db = new sqlite.DatabaseSync(filePath, { readOnly: true });
      try {
        const rows = db.prepare('SELECT COUNT(*) AS n FROM cookies').all();
        const row = readObject(rows[0]);
        const raw = row?.n;
        return typeof raw === 'bigint' ? Number(raw) : typeof raw === 'number' ? raw : Number(raw ?? 0);
      } finally {
        db.close();
      }
    } catch {
      return 0;
    }
  }

  function readLegacyCookieFile(filePath: string): ElectronCookieRecord[] {
    const sqlite = host.require('node:sqlite') as {
      DatabaseSync?: new (
        path: string,
        options?: Record<string, unknown>,
      ) => { prepare(sql: string): { all(): unknown[] }; close(): void };
    };
    if (typeof sqlite.DatabaseSync !== 'function') throw new Error('当前环境无法读取旧版 Cookie 备份');
    const db = new sqlite.DatabaseSync(filePath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          'SELECT host_key, name, value, hex(encrypted_value) AS enc, path, ' +
            'CAST(expires_utc AS TEXT) AS expires, is_secure, is_httponly, samesite FROM cookies',
        )
        .all();
      const cookies: ElectronCookieRecord[] = [];
      for (const raw of rows) {
        const row = readObject(raw);
        if (!row) continue;
        if (typeof row.host_key !== 'string' || typeof row.name !== 'string') continue;
        if (typeof row.enc !== 'string' || row.enc.length > 0) continue;
        const expires = typeof row.expires === 'string' && row.expires ? BigInt(row.expires) : 0n;
        const unixSeconds =
          expires > 11644473600000000n ? Number((expires - 11644473600000000n) / 1000000n) : 0;
        const secure = Number(row.is_secure) === 1;
        const httpOnly = Number(row.is_httponly) === 1;
        const sameSiteRaw = Number(row.samesite);
        const sameSite =
          sameSiteRaw === 0
            ? secure
              ? 'no_restriction'
              : 'unspecified'
            : sameSiteRaw === 1
              ? 'lax'
              : sameSiteRaw === 2
                ? 'strict'
                : 'unspecified';
        const cookie: ElectronCookieRecord = {
          name: row.name,
          value: typeof row.value === 'string' ? row.value : '',
          domain: row.host_key,
          path: typeof row.path === 'string' && row.path ? row.path : '/',
          secure,
          httpOnly,
          sameSite,
        };
        if (unixSeconds > 0) cookie.expirationDate = unixSeconds;
        cookies.push(cookie);
      }
      return cookies;
    } finally {
      db.close();
    }
  }

  function listSharedCookieBackups(): Array<{
    path: string;
    name: string;
    label: string;
    createdAt: number;
    count: number;
    legacy: boolean;
  }> {
    const root = cookiesBackupRoot();
    if (!fs.existsSync(root)) return [];
    let names: string[] = [];
    try {
      names = fs.readdirSync(root);
    } catch {
      return [];
    }
    const backups: Array<{
      path: string;
      name: string;
      label: string;
      createdAt: number;
      count: number;
      legacy: boolean;
    }> = [];
    for (const name of names) {
      const dir = join(root, name);
      try {
        if (!fs.statSync(dir).isDirectory()) continue;
      } catch {
        continue;
      }
      const jsonFile = join(dir, 'cookies.json');
      const legacyFile = join(dir, 'Cookies');
      let label = name;
      let createdAt = 0;
      let count = 0;
      let legacy = false;
      if (fs.existsSync(jsonFile)) {
        try {
          const parsed = readObject(JSON.parse(fs.readFileSync(jsonFile, 'utf8')));
          if (!parsed) continue;
          const decoded = decodeCookieBackup(parsed);
          if (!decoded) continue;
          if (decoded.label) label = decoded.label;
          createdAt = decoded.createdAt;
          count = decoded.cookies.length;
        } catch {
          continue;
        }
      } else if (fs.existsSync(legacyFile)) {
        legacy = true;
        count = countLegacyCookieFile(legacyFile);
      } else {
        continue;
      }
      backups.push({ path: dir, name, label, createdAt, count, legacy });
    }
    backups.sort((left, right) => right.name.localeCompare(left.name));
    return backups;
  }

  function deleteSharedCookieBackup(rawPath: unknown): { ok: true; path: string } {
    const root = cookiesBackupRoot().replace(/\/+$/u, '');
    const requested = typeof rawPath === 'string' ? rawPath.trim().replace(/\/+$/u, '') : '';
    if (!requested || !isSafeAbsolutePath(requested) || !isPathWithin(root, requested)) {
      throw new Error('备份路径无效');
    }
    const slash = requested.lastIndexOf('/');
    if (slash <= 0 || requested.slice(0, slash) !== root || requested === root) {
      throw new Error('备份路径无效');
    }
    let stat: { isDirectory(): boolean; isSymbolicLink(): boolean };
    try {
      stat = fs.lstatSync(requested);
    } catch {
      throw new Error('备份不存在或已被删除');
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('备份路径无效');
    if (!fs.existsSync(join(requested, 'cookies.json')) && !fs.existsSync(join(requested, 'Cookies'))) {
      throw new Error('备份目录中没有 Cookie 数据');
    }
    fs.rmSync(requested, { recursive: true, force: true });
    return { ok: true, path: requested };
  }

  async function restoreSharedCookiesFromBackup(rawPath: unknown): Promise<unknown> {
    const root = cookiesBackupRoot();
    const requested = typeof rawPath === 'string' ? rawPath.trim() : '';
    let dir = requested;
    if (!dir) {
      const latest = listSharedCookieBackups()[0];
      if (!latest) throw new Error('没有可回滚的登录状态备份');
      dir = latest.path;
    }
    if (!isSafeAbsolutePath(dir) || !isPathWithin(root, dir)) {
      throw new Error('备份路径无效');
    }
    const jsonFile = join(dir, 'cookies.json');
    const legacyFile = join(dir, 'Cookies');
    let cookies: ElectronCookieRecord[] = [];
    if (fs.existsSync(jsonFile)) {
      const parsed = readObject(JSON.parse(fs.readFileSync(jsonFile, 'utf8')));
      const decoded = parsed ? decodeCookieBackup(parsed) : null;
      if (!decoded) throw new Error('备份中的 Cookie 数据无效');
      for (const item of decoded.cookies) {
        const cookie = normalizeCookieRecord(item);
        if (cookie) cookies.push(cookie);
      }
    } else if (fs.existsSync(legacyFile)) {
      cookies = readLegacyCookieFile(legacyFile);
    } else {
      throw new Error('备份目录中没有 Cookie 数据');
    }
    const safety = await backupSharedCookies('回滚前');
    await clearSharedCookies();
    let restored = 0;
    let failed = 0;
    for (const cookie of cookies) {
      try {
        await setSharedCookie(cookieDetailsFromRecord(cookie));
        restored += 1;
      } catch {
        failed += 1;
      }
    }
    await flushSharedCookies();
    const applied = await reloadSharedCookieNetwork();
    return {
      ok: true,
      restored,
      failed,
      backup: safety.path,
      source: dir,
      applied,
    };
  }

  function serializeNetscapeCookies(cookies: readonly ElectronCookieRecord[]): string {
    const lines = ['# Netscape HTTP Cookie File', '# Exported by ZCode Browser', ''];
    const sorted = cookies.slice().sort((left, right) => {
      const domain = (left.domain || '').localeCompare(right.domain || '');
      return domain !== 0 ? domain : left.name.localeCompare(right.name);
    });
    for (const cookie of sorted) {
      const domain = cookie.domain || '';
      if (!domain) continue;
      const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
      const pathValue = cookie.path && cookie.path.startsWith('/') ? cookie.path : '/';
      const expires =
        typeof cookie.expirationDate === 'number' && cookie.expirationDate > 0
          ? Math.floor(cookie.expirationDate)
          : 0;
      const clean = (value: string): string => value.replace(/[\t\r\n]/g, '');
      lines.push(
        [
          domain,
          includeSubdomains,
          pathValue,
          cookie.secure ? 'TRUE' : 'FALSE',
          String(expires),
          clean(cookie.name),
          clean(cookie.value),
        ].join('\t'),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  async function reloadSharedCookieNetwork(): Promise<{
    ok: boolean;
    reloaded: boolean;
    message?: string;
    pid?: number;
  }> {
    const override = data.reloadSharedNetwork;
    if (typeof override === 'function') {
      try {
        const result = await Promise.resolve((override as () => unknown)());
        const record = readObject(result);
        if (record) {
          const response: { ok: boolean; reloaded: boolean; message?: string; pid?: number } = {
            ok: record.ok !== false,
            reloaded: record.reloaded === true,
          };
          if (typeof record.message === 'string' && record.message) response.message = record.message;
          if (typeof record.pid === 'number') response.pid = record.pid;
          return response;
        }
        return { ok: true, reloaded: true };
      } catch (error) {
        return { ok: false, reloaded: false, message: errorMessage(error) };
      }
    }
    try {
      const childProcess = host.require('node:child_process') as {
        execFileSync?: (command: string, args: string[], options: Record<string, unknown>) => unknown;
      };
      if (typeof childProcess.execFileSync !== 'function') {
        return { ok: false, reloaded: false, message: '无法检查 ZCode 网络服务' };
      }
      const psOutput = (): string => {
        const raw = childProcess.execFileSync!('ps', ['-eww', '-o', 'pid,ppid,args', '--no-headers'], {
          encoding: 'utf8',
          timeout: 5000,
          env: { ...readProcessEnv(), LC_ALL: 'C', LANG: 'C' },
        });
        return typeof raw === 'string' ? raw : '';
      };
      const parsePs = (output: string): Array<{ pid: string; ppid: string; args: string }> => {
        const rows: Array<{ pid: string; ppid: string; args: string }> = [];
        for (const line of output.split(/\r?\n/)) {
          const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
          if (match) rows.push({ pid: match[1]!, ppid: match[2]!, args: match[3]! });
        }
        return rows;
      };
      const findMainPid = (rows: Array<{ pid: string; ppid: string; args: string }>): string => {
        for (const row of rows) {
          if (
            row.args === 'ZCode' ||
            row.args === '/opt/ZCode/zcode' ||
            row.args.startsWith('/opt/ZCode/zcode ')
          ) {
            return row.pid;
          }
        }
        return '';
      };
      const findNetworkPid = (
        rows: Array<{ pid: string; ppid: string; args: string }>,
        mainPid: string,
      ): string => {
        for (const row of rows) {
          if (row.ppid === mainPid && row.args.includes('--utility-sub-type=network.mojom.NetworkService')) {
            return row.pid;
          }
        }
        return '';
      };
      const firstRows = parsePs(psOutput());
      const mainPid = findMainPid(firstRows);
      if (!mainPid) return { ok: true, reloaded: false, message: 'ZCode 未运行，下次启动时生效' };
      const oldPid = findNetworkPid(firstRows, mainPid);
      if (!oldPid) {
        return { ok: false, reloaded: false, message: '找不到 ZCode 网络服务，请重启 ZCode' };
      }
      process.kill(Number(oldPid), 'SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 300));
      let newPid = '';
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = findNetworkPid(parsePs(psOutput()), mainPid);
        if (candidate && candidate !== oldPid) {
          newPid = candidate;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (newPid) return { ok: true, reloaded: true, pid: Number(newPid) };
      return { ok: true, reloaded: false, message: '网络服务未自动重建，请重启 ZCode' };
    } catch (error) {
      return { ok: false, reloaded: false, message: errorMessage(error) };
    }
  }

  function cookiesCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'status':
        return (async () => {
          const cookies = await readSharedCookies();
          const counts = new Map<string, number>();
          for (const cookie of cookies) {
            const site = cookieSiteBase(cookie.domain || '');
            if (!site) continue;
            counts.set(site, (counts.get(site) || 0) + 1);
          }
          const sites = [...counts.entries()]
            .map(([domain, count]) => ({ domain, count }))
            .sort((left, right) => right.count - left.count || left.domain.localeCompare(right.domain));
          return { ok: true, total: cookies.length, sites, partition: SHARED_COOKIE_PARTITION };
        })();
      case 'importFirefox':
        return (async () => {
          const profile = resolveFirefoxProfilePath(args[0]);
          const read = readFirefoxCookies(profile, createFirefoxRunner());
          if (!read.ok) throw new Error(describeFirefoxError('读取 Firefox 登录状态', read.error));
          const before = await readSharedCookies();
          const beforeSites = new Set(
            before.map((cookie) => cookieSiteBase(cookie.domain || '')).filter(Boolean),
          );
          const backup = await backupSharedCookies('导入前');
          let imported = 0;
          let failed = 0;
          for (const record of read.records) {
            try {
              await setSharedCookie(cookieDetailsFromRecord(record));
              imported += 1;
            } catch {
              failed += 1;
            }
          }
          await flushSharedCookies();
          const after = await readSharedCookies();
          const afterSites = new Set(
            after.map((cookie) => cookieSiteBase(cookie.domain || '')).filter(Boolean),
          );
          const newSites = [...afterSites].filter((site) => !beforeSites.has(site)).length;
          const applied = await reloadSharedCookieNetwork();
          return {
            ok: true,
            imported,
            failed,
            newSites,
            total: after.length,
            sites: afterSites.size,
            profile,
            backup: backup.path,
            applied,
          };
        })();
      case 'removeSite':
        return (async () => {
          const target = (typeof args[0] === 'string' ? args[0] : '').trim().toLowerCase().replace(/^\./, '');
          if (!target || !/^[a-z0-9.-]+$/.test(target)) throw new Error('域名无效');
          const cookies = await readSharedCookies();
          const matched = cookies.filter((cookie) => {
            const host = (cookie.domain || '').trim().toLowerCase().replace(/^\./, '');
            return cookieSiteBase(host) === target || host === target || host.endsWith(`.${target}`);
          });
          if (!matched.length) return { ok: true, removed: 0, applied: { ok: true, reloaded: false } };
          const backup = await backupSharedCookies('删除前');
          const sessionApi = sharedBrowserSession();
          let removed = 0;
          for (const cookie of matched) {
            try {
              await sessionApi.cookies!.remove(cookieRemovalUrl(cookie), cookie.name);
              removed += 1;
            } catch {
              // Skip cookies that disappear concurrently.
            }
          }
          await flushSharedCookies();
          const applied = await reloadSharedCookieNetwork();
          return { ok: true, removed, backup: backup.path, applied };
        })();
      case 'clearAll':
        return (async () => {
          const backup = await backupSharedCookies('清空前');
          await clearSharedCookies();
          await flushSharedCookies();
          const applied = await reloadSharedCookieNetwork();
          return { ok: true, backup: backup.path, applied };
        })();
      case 'exportNetscape':
        return (async () => serializeNetscapeCookies(await readSharedCookies()))();
      case 'backup':
        return backupSharedCookies(typeof args[0] === 'string' ? args[0] : '手动备份');
      case 'listBackups':
        return Promise.resolve({ ok: true, backups: listSharedCookieBackups() });
      case 'restoreBackup':
        return restoreSharedCookiesFromBackup(args[0]);
      case 'deleteBackup':
        return deleteSharedCookieBackup(args[0]);
      case 'undo':
        return restoreSharedCookiesFromBackup(undefined);
      case 'apply':
        return reloadSharedCookieNetwork();
      default:
        throw new Error(`env-browser: unknown cookies method: ${method}`);
    }
  }

  function mergeBookmarkRecords(
    tree: BookmarkFolder,
    items: readonly FirefoxBookmarkRecord[],
  ): { tree: BookmarkFolder; added: number } {
    const now = Date.now();
    const usedIds = new Set<string>([tree.id]);
    const foldersByPath = new Map<string, BookmarkFolder>();
    const folderKey = (parentId: string, title: string): string => `${parentId}\u0000${title}`;
    const visit = (folder: BookmarkFolder): void => {
      for (const child of folder.children) {
        if (usedIds.has(child.id)) continue;
        usedIds.add(child.id);
        if (child.kind !== 'folder') continue;
        const key = folderKey(folder.id, child.title);
        if (!foldersByPath.has(key)) foldersByPath.set(key, child);
        visit(child);
      }
    };
    visit(tree);
    const nextId = (base: string): string => {
      let candidate = base;
      let suffix = 2;
      while (usedIds.has(candidate)) {
        candidate = `${base}-${suffix}`;
        suffix += 1;
      }
      usedIds.add(candidate);
      return candidate;
    };
    const existingUrls = new Set(flattenBookmarks(tree).map((item) => item.url));
    let added = 0;
    for (const item of items) {
      if (existingUrls.has(item.url)) continue;
      let parent = tree;
      for (const folderTitle of item.folderPath) {
        const title = folderTitle.trim();
        const key = folderKey(parent.id, title);
        let folder = foldersByPath.get(key);
        if (!folder) {
          const folderNow = item.updatedAt || now;
          const id = nextId(stableBookmarkId('folder', `${parent.id}|${title}|${folderNow}`));
          folder = { kind: 'folder', id, title, addedAt: folderNow, updatedAt: folderNow, children: [] };
          parent.children.push(folder);
          parent.updatedAt = Math.max(parent.updatedAt, folderNow);
          foldersByPath.set(key, folder);
        }
        parent = folder;
      }
      const url = item.url.trim();
      const title = (item.title || item.url).trim();
      const bookmarkNow = item.addedAt || now;
      const id = nextId(stableBookmarkId('bookmark', `${parent.id}|${title}|${url}|${bookmarkNow}`));
      const node: BookmarkItem = {
        kind: 'bookmark',
        id,
        title,
        url,
        addedAt: bookmarkNow,
        updatedAt: bookmarkNow,
      };
      parent.children.push(node);
      parent.updatedAt = Math.max(parent.updatedAt, bookmarkNow);
      existingUrls.add(item.url);
      added += 1;
    }
    return { tree, added };
  }

  function bookmarksAdd(input: unknown): unknown {
    const record = readObject(input) ?? {};
    const title =
      typeof record.title === 'string' && record.title.trim()
        ? record.title
        : typeof record.url === 'string'
          ? record.url
          : '';
    if (record.kind === 'folder' || typeof record.url !== 'string' || record.url.trim().length === 0) {
      return bookmarksAddFolder(input);
    }
    const tree = loadBookmarkTree();
    const parentId = typeof record.parentId === 'string' && record.parentId ? record.parentId : tree.id;
    const result = addBookmark(tree, parentId, { title, url: record.url }, { now: Date.now() });
    saveBookmarkTree(result.tree);
    return result.node;
  }

  function bookmarksAddFolder(input: unknown): unknown {
    const record = readObject(input) ?? {};
    const title = nonEmptyString(record.title, 'bookmark folder title');
    const tree = loadBookmarkTree();
    const parentId = typeof record.parentId === 'string' && record.parentId ? record.parentId : tree.id;
    const result = addFolder(tree, parentId, { title }, { now: Date.now() });
    saveBookmarkTree(result.tree);
    return result.node;
  }

  function bookmarksUpdate(id: string, rawPatch: unknown): unknown {
    const record = readObject(rawPatch) ?? {};
    const patch: { title?: string; url?: string } = {};
    if (typeof record.title === 'string') patch.title = record.title;
    if (typeof record.url === 'string') patch.url = record.url;
    const tree = loadBookmarkTree();
    const next = updateBookmarkNode(tree, id, patch, { now: Date.now() });
    saveBookmarkTree(next);
    const node = findBookmarkNode(next, id);
    return node;
  }

  function bookmarksRemove(id: string): void {
    const tree = loadBookmarkTree();
    const result = removeBookmarkNode(tree, id, { now: Date.now() });
    saveBookmarkTree(result.tree);
  }

  function bookmarksMove(id: string, parentId: string, index?: number): unknown {
    const tree = loadBookmarkTree();
    const next = moveBookmarkNode(tree, id, parentId, index, { now: Date.now() });
    saveBookmarkTree(next);
    return { ok: true, node: findBookmarkNode(next, id) };
  }

  function bookmarksImportFirefox(html: string): unknown {
    if (typeof html !== 'string') throw new Error('env-browser: bookmarks HTML must be a string');
    const now = Date.now();
    const importedTree = parseNetscapeBookmarks(html, { now });
    const merged = mergeBookmarkRecords(loadBookmarkTree(), flattenBookmarks(importedTree));
    if (merged.added > 0) saveBookmarkTree(merged.tree);
    return { ok: true, imported: merged.added };
  }

  function bookmarksImportFirefoxProfile(rawProfileDir: unknown): unknown {
    const profile = resolveFirefoxProfilePath(rawProfileDir);
    const read = readFirefoxBookmarks(profile, createFirefoxRunner());
    if (!read.ok) throw new Error(describeFirefoxError('读取 Firefox 书签', read.error));
    const merged = mergeBookmarkRecords(loadBookmarkTree(), read.records);
    if (merged.added > 0) saveBookmarkTree(merged.tree);
    return { ok: true, imported: merged.added, profile };
  }

  function bookmarksListFirefoxProfiles(): unknown[] {
    return discoverFirefoxProfiles().map((profile) => ({
      name: profile.name,
      path: profile.path,
      isDefault: profile.isDefault,
    }));
  }

  function loadHistory(): HistoryEntry[] {
    try {
      if (!fs.existsSync(historyFile)) return [];
      return parseHistory(fs.readFileSync(historyFile, 'utf8'));
    } catch (error) {
      logBrowser(`load history failed: ${errorMessage(error)}`);
      return [];
    }
  }

  function saveHistory(entries: readonly HistoryEntry[]): void {
    try {
      ensurePrivateDir(fs, stateDir);
      writeFileAtomic(fs, historyFile, `${serializeHistory(entries)}\n`, 0o600);
    } catch (error) {
      logBrowser(`save history failed: ${errorMessage(error)}`);
    }
  }

  function historyImportFirefoxProfile(rawProfileDir: unknown): unknown {
    const profile = resolveFirefoxProfilePath(rawProfileDir);
    const read = readFirefoxHistory(profile, createFirefoxRunner());
    if (!read.ok) throw new Error(describeFirefoxError('读取 Firefox 历史记录', read.error));
    const merged = mergeImported(loadHistory(), read.records);
    saveHistory(merged);
    return { ok: true, imported: read.records.length };
  }

  const nodeCrypto = crypto as unknown as Parameters<typeof createNodeVaultCrypto>[0];
  const vaultFs: VaultFs = {
    existsSync: (filePath: string) => fs.existsSync(filePath),
    readFileSync: (filePath: string, encoding: 'utf8') => fs.readFileSync(filePath, encoding),
    writeFileSync: (filePath: string, text: string, options?: { encoding?: 'utf8'; mode?: number }) => {
      fs.writeFileSync(filePath, text, options);
    },
    renameSync: (oldPath: string, newPath: string) => fs.renameSync(oldPath, newPath),
    unlinkSync: (filePath: string) => fs.unlinkSync(filePath),
  };
  const vaultStore = createVaultStore({
    fs: vaultFs,
    path: vaultFile,
    crypto: createNodeVaultCrypto(nodeCrypto),
  });
  let unlockedEntries: PasswordEntry[] | null = null;
  let unlockedPassphrase: string | null = null;

  function requireUnlocked(): PasswordEntry[] {
    if (unlockedEntries === null) throw new Error('密码库已锁定');
    return unlockedEntries;
  }

  function safeStorageAvailable(): boolean {
    const safe = electron?.safeStorage;
    if (!safe || typeof safe.encryptString !== 'function' || typeof safe.decryptString !== 'function') {
      return false;
    }
    try {
      return typeof safe.isEncryptionAvailable !== 'function' || safe.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  function rememberUnlockedPassphrase(passphrase: string): void {
    try {
      const safe = electron?.safeStorage;
      if (!safeStorageAvailable() || !safe || typeof safe.encryptString !== 'function') return;
      const encrypted = safe.encryptString(passphrase);
      const record = {
        schemaVersion: 1,
        mode: 'safe' as const,
        data: Buffer.from(encrypted).toString('base64'),
      };
      ensurePrivateDir(fs, stateDir);
      writeFileAtomic(fs, rememberedUnlockFile, `${JSON.stringify(record)}\n`, 0o600);
    } catch (error) {
      logBrowser(`remember vault unlock failed: ${errorMessage(error)}`);
    }
  }

  function forgetRememberedPassphrase(): void {
    try {
      if (fs.existsSync(rememberedUnlockFile)) fs.rmSync(rememberedUnlockFile, { force: true });
    } catch (error) {
      logBrowser(`forget vault unlock failed: ${errorMessage(error)}`);
    }
  }

  function readRememberedPassphrase(): string | null {
    try {
      if (!fs.existsSync(rememberedUnlockFile)) return null;
      const raw = JSON.parse(fs.readFileSync(rememberedUnlockFile, 'utf8')) as unknown;
      const record = readObject(raw);
      if (!record || record.schemaVersion !== 1 || typeof record.data !== 'string') return null;
      if (record.mode !== 'safe') {
        // Drop legacy plain-base64 unlock records instead of trusting them.
        forgetRememberedPassphrase();
        return null;
      }
      const safe = electron?.safeStorage;
      if (!safe || typeof safe.decryptString !== 'function' || !safeStorageAvailable()) return null;
      const text = safe.decryptString(Buffer.from(record.data, 'base64'));
      return typeof text === 'string' && text.length > 0 ? text : null;
    } catch (error) {
      logBrowser(`read vault unlock failed: ${errorMessage(error)}`);
      return null;
    }
  }

  function tryAutoUnlockVault(): void {
    if (unlockedEntries !== null) return;
    const passphrase = readRememberedPassphrase();
    if (!passphrase) return;
    try {
      if (!vaultStore.exists()) return;
      const entries = vaultStore.load(passphrase);
      unlockedEntries = entries;
      unlockedPassphrase = passphrase;
    } catch (error) {
      logBrowser(`auto unlock vault failed: ${errorMessage(error)}`);
    }
  }

  function saveVaultEntries(next: PasswordEntry[]): void {
    if (unlockedPassphrase === null) throw new Error('密码库已锁定');
    ensurePrivateDir(fs, stateDir);
    vaultStore.save(next, unlockedPassphrase);
    unlockedEntries = next;
  }

  function passwordsImportFirefoxProfile(rawProfileDir: unknown): unknown {
    if (unlockedEntries === null) throw new Error('密码库已锁定，请先在密码页解锁');
    const entries = requireUnlocked();
    const profile = resolveFirefoxProfilePath(rawProfileDir);
    const read = readFirefoxLogins(profile, createFirefoxRunner());
    if (!read.ok) throw new Error(describeFirefoxError('读取 Firefox 密码', read.error));
    const now = Date.now();
    const imported = importFirefoxPasswords(read.records, { now });
    let merged = entries;
    let added = 0;
    let skipped = 0;
    for (const item of imported) {
      const existing = merged.find(
        (entry) => entry.origin === item.origin && entry.username === item.username,
      );
      if (existing) {
        skipped += 1;
        if (existing.password !== item.password) {
          merged = updateEntry(merged, existing.id, { password: item.password }, { now });
        }
        continue;
      }
      merged = addEntry(
        merged,
        { origin: item.origin, username: item.username, password: item.password },
        { now },
      );
      added += 1;
    }
    if (added > 0 || skipped > 0) saveVaultEntries(merged);
    return { ok: true, imported: added, skipped };
  }

  // -------------------------------------------------------------------------
  // Capability management
  // -------------------------------------------------------------------------

  function safeCapabilityId(raw: unknown): string {
    const id = nonEmptyString(raw, 'capability id');
    if (!SAFE_SEGMENT.test(id)) throw new Error(`env-browser: invalid capability id: ${id}`);
    return id;
  }

  function capabilityPermissions(cap: CapabilityRecord): string[] {
    const raw = cap.manifest.permissions;
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
  }

  function capabilityHasPermission(cap: CapabilityRecord, permission: string): boolean {
    return capabilityPermissions(cap).includes(permission);
  }

  function capabilityView(cap: CapabilityRecord): AnyRecord {
    const view: AnyRecord = {
      id: cap.id,
      version: cap.version,
      app: cap.appId,
      enabled: cap.enabled,
      status: cap.enabled ? 'active' : 'disabled',
      permissions: Array.isArray(cap.manifest.permissions) ? [...cap.manifest.permissions] : [],
      hasVersions: cap.versions.length > 1,
    };
    if (cap.manifest.name !== undefined) view.name = cap.manifest.name;
    if (cap.manifest.description !== undefined) view.description = cap.manifest.description;
    if (Array.isArray(cap.manifest.actions) && cap.manifest.actions.length > 0) {
      view.actions = cap.manifest.actions.map((action) => {
        const item: AnyRecord = { id: action.id, label: action.label };
        if (action.description !== undefined) item.description = action.description;
        return item;
      });
    }
    return view;
  }

  function capabilitiesList(): unknown[] {
    const result = manager.listCapabilities('browser');
    if (!result.ok) throw new Error(result.message);
    return result.capabilities.map(capabilityView);
  }

  function capabilitiesSetEnabled(id: string, enabledFlag: boolean): unknown {
    const result = manager.setCapabilityEnabled('browser', id, enabledFlag === true);
    if (!result.ok) throw new Error(result.message);
    if (enabledFlag === true) injectAllGuests();
    startBackgroundFor(result.capability);
    return { ok: true };
  }

  function capabilitiesRollback(id: string): unknown {
    const result = manager.rollbackCapability('browser', id);
    if (!result.ok) throw new Error(result.message);
    if (result.capability.enabled) injectAllGuests();
    startBackgroundFor(result.capability);
    return { ok: true };
  }

  function capabilitiesRemove(id: string): unknown {
    const result = manager.removeCapability('browser', id);
    if (!result.ok) throw new Error(result.message);
    stopBackgroundFor(id);
    return { ok: true };
  }

  function capabilitiesReload(id: string): unknown {
    const result = manager.readCapability('browser', id);
    if (!result.ok) throw new Error(result.message);
    reloadAllGuests();
    startBackgroundFor(result.capability);
    return { ok: true };
  }

  async function capabilitiesExecuteAction(id: string, actionId: string): Promise<unknown> {
    const found = manager.readCapability('browser', id);
    if (!found.ok) throw new Error(found.message);
    const cap = found.capability;
    if (!cap.enabled) throw codedError('disabled', `能力 ${cap.manifest.name || cap.id} 已停用`);
    const actions = Array.isArray(cap.manifest.actions) ? cap.manifest.actions : [];
    const action = actions.find((item) => item.id === actionId);
    if (!action) throw codedError('action-not-found', `能力没有动作：${actionId}`);
    const target = resolveCapabilityTarget();
    const versionDir = paths.capabilityVersionDir('browser', cap.id, cap.version);
    let source = '';
    try {
      const sourcePath = resolvePackagePath(versionDir, action.js, join);
      source = fs.readFileSync(sourcePath, 'utf8');
    } catch (error) {
      throw codedError('action-source', `读取能力动作失败：${errorMessage(error)}`);
    }
    const guestId = typeof target.guest.id === 'number' ? target.guest.id : tabToWc.get(target.tab.id);
    if (guestId === undefined) throw codedError('page-not-ready', '当前页面尚未就绪');
    const token = issueCapabilityGrant(guestId, cap.id, `action:${actionId}`);
    try {
      let script = '';
      try {
        script = buildCapabilityActionScript(cap.manifest, action, source, token);
      } catch (error) {
        throw codedError('action-build', `构建能力动作失败：${errorMessage(error)}`);
      }
      try {
        const result = await executeGuestScript<unknown>(target.guest, script);
        logCapability(
          `action capability=${cap.id} version=${cap.version} action=${actionId} url=${target.pageUrl}`,
        );
        return { ok: true, result: result === undefined ? null : result };
      } catch (error) {
        throw codedError('action-failed', `执行能力动作失败：${errorMessage(error)}`);
      }
    } finally {
      capabilityGrants.delete(token);
    }
  }

  function handleCapabilityReloadRequest(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      logCapability(`reload request ignored: malformed JSON (${errorMessage(error)})`);
      return;
    }
    const record = readObject(parsed);
    if (!record) {
      logCapability('reload request ignored: expected a JSON object');
      return;
    }
    const capabilityId = typeof record.capabilityId === 'string' ? record.capabilityId.trim() : '';
    if (!capabilityId || !SAFE_SEGMENT.test(capabilityId)) {
      logCapability(`reload request ignored: invalid capabilityId=${safeLogValue(record.capabilityId)}`);
      return;
    }
    const found = manager.readCapability('browser', capabilityId);
    if (!found.ok) {
      logCapability(`reload request ignored: capability=${capabilityId} not installed (${found.code})`);
      return;
    }
    try {
      capabilitiesReload(capabilityId);
      logCapability(`reload request applied capability=${capabilityId}`);
    } catch (error) {
      logCapability(`reload request failed capability=${capabilityId}: ${errorMessage(error)}`);
    }
  }

  function pollCapabilityReloadRequest(): void {
    let raw: string | null = null;
    try {
      if (fs.existsSync(capabilityReloadFile)) raw = fs.readFileSync(capabilityReloadFile, 'utf8');
    } catch (error) {
      logCapability(`reload request read failed: ${errorMessage(error)}`);
      return;
    }
    if (raw === null) {
      lastReloadRequestRaw = null;
      return;
    }
    if (raw === lastReloadRequestRaw) return;
    lastReloadRequestRaw = raw;
    handleCapabilityReloadRequest(raw);
  }

  function startCapabilityReloadPolling(): void {
    if (reloadPollTimer !== null || !enabled) return;
    pollCapabilityReloadRequest();
    const timer = setInterval(pollCapabilityReloadRequest, reloadPollIntervalMs);
    const maybeUnref = (timer as unknown as { unref?: () => void }).unref;
    if (typeof maybeUnref === 'function') maybeUnref.call(timer);
    reloadPollTimer = timer;
  }

  function stopCapabilityReloadPolling(): void {
    if (reloadPollTimer === null) return;
    clearInterval(reloadPollTimer);
    reloadPollTimer = null;
  }

  // -------------------------------------------------------------------------
  // File-based browser IPC (MCP tools in env-session)
  // -------------------------------------------------------------------------

  function logBrowserIpc(message: string): void {
    logBrowser(`browser ipc: ${message}`);
  }

  function ipcNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw codedError('invalid-params', `${label} must be a non-empty string`);
    }
    return value;
  }

  function ipcRequiredString(value: unknown, label: string): string {
    if (typeof value !== 'string') throw codedError('invalid-params', `${label} must be a string`);
    return value;
  }

  function requireUnlockedIpc(): void {
    if (unlockedEntries === null) {
      throw codedError('locked', '密码库已锁定，请先在浏览器密码页解锁');
    }
  }

  function browserIpcFailure(error: unknown): { code: string; message: string } {
    const message = errorMessage(error);
    if (message.includes('密码库已锁定')) {
      return { code: 'locked', message: '密码库已锁定，请先在浏览器密码页解锁' };
    }
    return { code: errorCode(error), message };
  }

  function executeBrowserIpcAction(action: string, params: Record<string, unknown>): unknown {
    switch (action) {
      case 'bookmarks.list':
        return loadBookmarkTree();
      case 'bookmarks.add': {
        const title = ipcNonEmptyString(params.title, 'bookmark title');
        const url = ipcNonEmptyString(params.url, 'bookmark url');
        const input: Record<string, unknown> = { title, url };
        if (params.parentId !== undefined) {
          input.parentId = ipcNonEmptyString(params.parentId, 'parentId');
        }
        return bookmarksAdd(input);
      }
      case 'bookmarks.addFolder': {
        const title = ipcNonEmptyString(params.title, 'bookmark folder title');
        const input: Record<string, unknown> = { title };
        if (params.parentId !== undefined) {
          input.parentId = ipcNonEmptyString(params.parentId, 'parentId');
        }
        return bookmarksAddFolder(input);
      }
      case 'bookmarks.update': {
        const id = ipcNonEmptyString(params.id, 'bookmark id');
        const patch: { title?: string; url?: string } = {};
        if (params.title !== undefined) patch.title = ipcRequiredString(params.title, 'bookmark title');
        if (params.url !== undefined) patch.url = ipcRequiredString(params.url, 'bookmark url');
        return bookmarksUpdate(id, patch);
      }
      case 'bookmarks.remove': {
        bookmarksRemove(ipcNonEmptyString(params.id, 'bookmark id'));
        return { ok: true };
      }
      case 'bookmarks.move': {
        const id = ipcNonEmptyString(params.id, 'bookmark id');
        const parentId = ipcNonEmptyString(params.parentId, 'parentId');
        if (params.index !== undefined && typeof params.index !== 'number') {
          throw codedError('invalid-params', 'bookmark move index must be a number');
        }
        return bookmarksMove(id, parentId, typeof params.index === 'number' ? params.index : undefined);
      }
      case 'bookmarks.importFirefoxHtml': {
        const html = ipcRequiredString(params.html, 'bookmarks HTML');
        return bookmarksImportFirefox(html);
      }
      case 'bookmarks.exportHtml':
        return serializeNetscapeBookmarks(loadBookmarkTree());
      case 'history.search': {
        if (params.query !== undefined && typeof params.query !== 'string') {
          throw codedError('invalid-params', 'history query must be a string');
        }
        const query = typeof params.query === 'string' ? params.query : '';
        let limit = 200;
        if (params.limit !== undefined) {
          if (typeof params.limit !== 'number' || !Number.isFinite(params.limit) || params.limit < 0) {
            throw codedError('invalid-params', 'history limit must be a non-negative number');
          }
          limit = Math.floor(params.limit);
        }
        return searchHistory(loadHistory(), query, limit).map(cloneHistoryEntry);
      }
      case 'history.remove': {
        const target = ipcNonEmptyString(params.target, 'history url or id');
        saveHistory(removeHistory(loadHistory(), target));
        return { ok: true };
      }
      case 'history.clear':
        saveHistory([]);
        return { ok: true };
      case 'passwords.status':
        return { unlocked: unlockedEntries !== null };
      case 'passwords.unlock': {
        const passphrase = typeof params.passphrase === 'string' ? params.passphrase : '';
        const result = passwordsCall('unlock', [passphrase]);
        const record = readObject(result);
        if (record && record.ok === false) {
          const message =
            typeof record.error === 'string' && record.error.length > 0 ? record.error : '主口令不正确';
          throw codedError('invalid-passphrase', message);
        }
        return record ?? { ok: true };
      }
      case 'passwords.lock':
        return passwordsCall('lock', []);
      case 'passwords.list': {
        requireUnlockedIpc();
        if (params.query !== undefined && typeof params.query !== 'string') {
          throw codedError('invalid-params', 'password query must be a string');
        }
        return passwordsCall('list', [typeof params.query === 'string' ? params.query : '']);
      }
      case 'passwords.add': {
        requireUnlockedIpc();
        const input: Record<string, unknown> = {
          origin: ipcNonEmptyString(params.origin, 'password origin'),
          username: ipcRequiredString(params.username, 'password username'),
          password: ipcRequiredString(params.password, 'password password'),
        };
        if (params.notes !== undefined) input.notes = ipcRequiredString(params.notes, 'password notes');
        return passwordsCall('add', [input]);
      }
      case 'passwords.update': {
        requireUnlockedIpc();
        const id = ipcNonEmptyString(params.id, 'password entry id');
        const patch: Record<string, unknown> = {};
        if (params.origin !== undefined) {
          patch.origin = ipcNonEmptyString(params.origin, 'password origin');
        }
        if (params.username !== undefined) {
          patch.username = ipcRequiredString(params.username, 'password username');
        }
        if (params.password !== undefined) {
          patch.password = ipcRequiredString(params.password, 'password password');
        }
        if (Object.prototype.hasOwnProperty.call(params, 'notes') && params.notes !== undefined) {
          if (params.notes !== null && typeof params.notes !== 'string') {
            throw codedError('invalid-params', 'password notes must be a string or null');
          }
          patch.notes = params.notes;
        }
        if (Object.keys(patch).length === 0) {
          throw codedError('invalid-params', 'password update patch is empty');
        }
        return passwordsCall('update', [id, patch]);
      }
      case 'passwords.remove': {
        requireUnlockedIpc();
        const id = ipcNonEmptyString(params.id, 'password entry id');
        return passwordsCall('remove', [id]);
      }
      case 'passwords.exportJson': {
        requireUnlockedIpc();
        return passwordsCall('exportJson', []);
      }
      case 'passwords.importJson': {
        requireUnlockedIpc();
        const text = ipcRequiredString(params.text, 'password import text');
        return passwordsCall('importJson', [text]);
      }
      default:
        throw codedError('unsupported', `unsupported browser IPC action: ${action}`);
    }
  }

  function processBrowserIpcRequestFile(name: string): void {
    const requestPath = browserIpcChildPath(browserIpcDirs.requestsDir, name);
    const id = browserIpcIdFromFileName(name);
    if (id === null) {
      removeBrowserIpcFile(browserIpcFs, requestPath);
      if (!name.endsWith('.tmp')) logBrowserIpc(`ignored invalid request file=${safeLogValue(name)}`);
      return;
    }
    let raw: string;
    try {
      const stat = fs.lstatSync(requestPath);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        removeBrowserIpcFile(browserIpcFs, requestPath);
        logBrowserIpc(`ignored non-file request id=${id}`);
        return;
      }
      if (typeof stat.size === 'number' && stat.size > MAX_BROWSER_IPC_REQUEST_BYTES) {
        removeBrowserIpcFile(browserIpcFs, requestPath);
        logBrowserIpc(`ignored oversized request id=${id} bytes=${stat.size}`);
        return;
      }
      raw = fs.readFileSync(requestPath, 'utf8');
    } catch (error) {
      if (!fs.existsSync(requestPath)) return;
      logBrowserIpc(`failed to read request id=${id}: ${errorMessage(error)}`);
      return;
    }
    const ipcRequest: BrowserIpcRequest | null = parseBrowserIpcRequest(raw, id);
    if (!ipcRequest) {
      removeBrowserIpcFile(browserIpcFs, requestPath);
      logBrowserIpc(`ignored malformed request id=${id}`);
      return;
    }
    let response: BrowserIpcResponse;
    try {
      const result = executeBrowserIpcAction(ipcRequest.action, ipcRequest.params);
      response = { id, ok: true, result: result === undefined ? null : result };
    } catch (error) {
      response = { id, ok: false, error: browserIpcFailure(error) };
    }
    const responseFile = browserIpcDirs.responseFile(id);
    try {
      writeBrowserIpcJson(browserIpcFs, responseFile, response);
    } catch (error) {
      logBrowserIpc(`failed to write response id=${id}: ${errorMessage(error)}`);
    }
    removeBrowserIpcFile(browserIpcFs, requestPath);
    if (!response.ok) {
      logBrowserIpc(
        `request id=${id} action=${safeLogValue(ipcRequest.action)} failed code=${response.error.code}`,
      );
    }
  }

  function listBrowserIpcRequestFiles(): string[] {
    let names: string[];
    try {
      names = fs.readdirSync(browserIpcDirs.requestsDir);
    } catch {
      return [];
    }
    const entries: Array<{ name: string; mtimeMs: number }> = [];
    for (const name of names) {
      if (name.endsWith('.tmp')) continue;
      const target = browserIpcChildPath(browserIpcDirs.requestsDir, name);
      try {
        const stat = fs.lstatSync(target);
        if (!stat.isFile() || stat.isSymbolicLink()) {
          if (stat.isSymbolicLink()) removeBrowserIpcFile(browserIpcFs, target);
          continue;
        }
        entries.push({ name, mtimeMs: typeof stat.mtimeMs === 'number' ? stat.mtimeMs : 0 });
      } catch {
        // The entry vanished between readdir and stat.
      }
    }
    entries.sort((left, right) => {
      if (left.mtimeMs !== right.mtimeMs) return left.mtimeMs - right.mtimeMs;
      return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
    });
    return entries.map((entry) => entry.name);
  }

  function pollBrowserIpcRequests(): void {
    if (!enabled) return;
    try {
      cleanupStaleBrowserIpcFiles(browserIpcFs, browserIpcDirs, BROWSER_IPC_STALE_MS);
    } catch (error) {
      logBrowserIpc(`stale cleanup failed: ${errorMessage(error)}`);
    }
    for (const name of listBrowserIpcRequestFiles()) {
      if (!enabled) return;
      try {
        processBrowserIpcRequestFile(name);
      } catch (error) {
        logBrowserIpc(`request processing failed file=${safeLogValue(name)}: ${errorMessage(error)}`);
      }
    }
  }

  function startBrowserIpcPolling(): void {
    if (browserIpcPollTimer !== null || !enabled) return;
    try {
      ensureBrowserIpcDirs(browserIpcFs, browserIpcDirs);
      cleanupStaleBrowserIpcFiles(browserIpcFs, browserIpcDirs, BROWSER_IPC_STALE_MS);
    } catch (error) {
      logBrowserIpc(`startup cleanup failed: ${errorMessage(error)}`);
    }
    pollBrowserIpcRequests();
    const timer = setInterval(pollBrowserIpcRequests, browserIpcPollIntervalMs);
    const maybeUnref = (timer as unknown as { unref?: () => void }).unref;
    if (typeof maybeUnref === 'function') maybeUnref.call(timer);
    browserIpcPollTimer = timer;
  }

  function stopBrowserIpcPolling(): void {
    if (browserIpcPollTimer === null) return;
    clearInterval(browserIpcPollTimer);
    browserIpcPollTimer = null;
  }

  // -------------------------------------------------------------------------
  // Session tabs reported by the ZCode main window
  // -------------------------------------------------------------------------

  function parseSessionTabsReport(raw: string): EnvBrowserTabInfo[] | null {
    if (!raw.trim()) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const record = readObject(parsed);
    if (!record || record.schemaVersion !== 1) return null;
    const reportOwnerTaskId =
      typeof record.ownerTaskId === 'string' ? record.ownerTaskId.trim().slice(0, 256) : '';
    const reportSessionTitle =
      typeof record.sessionTitle === 'string' && record.sessionTitle.trim()
        ? record.sessionTitle.trim().slice(0, 512)
        : typeof record.title === 'string' && record.title.trim()
          ? record.title.trim().slice(0, 512)
          : '';
    const rawTabs = Array.isArray(record.tabs) ? record.tabs.slice(0, MAX_SESSION_TABS) : [];
    const result: EnvBrowserTabInfo[] = [];
    const seen = new Set<string>();
    for (const item of rawTabs) {
      const tab = readObject(item);
      if (!tab) continue;
      const rawId = typeof tab.id === 'string' ? tab.id.trim() : '';
      if (!rawId || rawId.length > 256) continue;
      const id = `session:${rawId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const rawUrl = typeof tab.url === 'string' ? tab.url.trim() : '';
      const url = rawUrl && isAllowedTabProtocol(rawUrl) ? rawUrl : '';
      const info: EnvBrowserTabInfo = {
        id,
        url,
        title: typeof tab.title === 'string' ? tab.title.slice(0, 512) : '',
        owner: 'session',
        loading: false,
        delivered: false,
      };
      const sessionId =
        typeof tab.sessionId === 'string' && tab.sessionId.trim()
          ? tab.sessionId.trim().slice(0, 256)
          : typeof tab.ownerTaskId === 'string' && tab.ownerTaskId.trim()
            ? tab.ownerTaskId.trim().slice(0, 256)
            : reportOwnerTaskId;
      if (sessionId) info.sessionId = sessionId;
      const sessionTitle =
        typeof tab.sessionTitle === 'string' && tab.sessionTitle.trim()
          ? tab.sessionTitle.trim().slice(0, 512)
          : reportSessionTitle;
      if (sessionTitle) info.sessionTitle = sessionTitle;
      if (typeof tab.faviconUrl === 'string' && tab.faviconUrl.trim()) {
        info.faviconUrl = tab.faviconUrl.trim().slice(0, 2048);
      }
      result.push(info);
    }
    return result;
  }

  function sessionTabsSignature(list: EnvBrowserTabInfo[]): string {
    return JSON.stringify(
      list.map((tab) => [
        tab.id,
        tab.url,
        tab.title,
        tab.sessionId ?? '',
        tab.sessionTitle ?? '',
        tab.faviconUrl ?? '',
      ]),
    );
  }

  function applySessionTabs(nextSession: EnvBrowserTabInfo[]): void {
    const currentSession = tabs.filter((tab) => tab.owner === 'session');
    if (sessionTabsSignature(currentSession) === sessionTabsSignature(nextSession)) return;
    const userTabs = tabs.filter((tab) => tab.owner !== 'session');
    const userIds = new Set(userTabs.map((tab) => tab.id));
    const filtered = nextSession.filter((tab) => !userIds.has(tab.id));
    for (const tab of currentSession) {
      if (filtered.some((next) => next.id === tab.id)) continue;
      const wcId = tabToWc.get(tab.id);
      if (wcId !== undefined) {
        tabToWc.delete(tab.id);
        wcToTab.delete(wcId);
      }
      guestByTab.delete(tab.id);
    }
    tabs = [...userTabs, ...filtered];
    if (activeTabId !== null && !tabs.some((tab) => tab.id === activeTabId)) {
      activeTabId = userTabs[0]?.id ?? filtered[0]?.id ?? null;
    }
    sendTabsChanged();
  }

  function pollSessionTabsReport(): void {
    if (!enabled) return;
    let raw: string;
    try {
      raw = fs.existsSync(sessionTabsFile) ? fs.readFileSync(sessionTabsFile, 'utf8') : '';
    } catch (error) {
      logBrowser(`session tabs read failed: ${errorMessage(error)}`);
      return;
    }
    if (raw === lastSessionTabsRaw) return;
    lastSessionTabsRaw = raw;
    const parsed = parseSessionTabsReport(raw);
    if (parsed === null) {
      logBrowser('ignored malformed session tabs report');
      return;
    }
    applySessionTabs(parsed);
  }

  function startSessionTabsPolling(): void {
    if (sessionTabsPollTimer !== null || !enabled) return;
    pollSessionTabsReport();
    const timer = setInterval(pollSessionTabsReport, sessionTabsPollIntervalMs);
    const maybeUnref = (timer as unknown as { unref?: () => void }).unref;
    if (typeof maybeUnref === 'function') maybeUnref.call(timer);
    sessionTabsPollTimer = timer;
  }

  function stopSessionTabsPolling(): void {
    if (sessionTabsPollTimer === null) return;
    clearInterval(sessionTabsPollTimer);
    sessionTabsPollTimer = null;
  }

  function readCapabilitySource(id: string): unknown {
    const result = manager.readCapability('browser', id);
    if (!result.ok) throw new Error(result.message);
    const cap = result.capability;
    const versionDir = paths.capabilityVersionDir('browser', cap.id, cap.version);
    const files: Array<{ path: string; text: string }> = [];
    let totalBytes = 0;
    const walk = (dir: string, relativeDir: string): void => {
      if (files.length >= MAX_CAPABILITY_FILES || totalBytes >= MAX_CAPABILITY_TOTAL_BYTES) return;
      let names: string[];
      try {
        names = fs.readdirSync(dir).sort();
      } catch {
        return;
      }
      for (const name of names) {
        if (files.length >= MAX_CAPABILITY_FILES || totalBytes >= MAX_CAPABILITY_TOTAL_BYTES) return;
        if (!name || name.startsWith('.') || name.includes('\0') || name.includes('/')) continue;
        const fullPath = join(dir, name);
        if (!isPathWithin(versionDir, fullPath)) continue;
        const relativePath = relativeDir ? `${relativeDir}/${name}` : name;
        let stat;
        try {
          stat = fs.lstatSync(fullPath);
        } catch {
          continue;
        }
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          walk(fullPath, relativePath);
          continue;
        }
        if (!stat.isFile()) continue;
        const size = typeof stat.size === 'number' ? stat.size : 0;
        if (size > MAX_CAPABILITY_FILE_BYTES) continue;
        if (totalBytes + size > MAX_CAPABILITY_TOTAL_BYTES) continue;
        let bytes: Buffer;
        try {
          const data = fs.readFileSync(fullPath) as unknown;
          if (typeof data === 'string') bytes = Buffer.from(data, 'utf8');
          else if (data instanceof Uint8Array) bytes = Buffer.from(data);
          else continue;
        } catch {
          continue;
        }
        if (bytes.includes(0)) continue;
        let text: string;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          continue;
        }
        totalBytes += bytes.length;
        files.push({ path: relativePath, text });
      }
    };
    walk(versionDir, '');
    return { manifest: cap.manifest, files };
  }

  // -------------------------------------------------------------------------
  // Capability request bridge (guest -> main)
  // -------------------------------------------------------------------------

  function capabilityFailure(code: string, message: string): EnvBrowserCapabilityFailure {
    return { ok: false, error: { code, message } };
  }

  function capabilityStorageFile(capabilityId: string): string {
    if (!SAFE_SEGMENT.test(capabilityId)) throw codedError('invalid-id', 'invalid capability id');
    const file = join(storageDir, `${capabilityId}.json`);
    if (!isPathWithin(storageDir, file))
      throw codedError('unsafe-path', 'capability storage escapes directory');
    return file;
  }

  function readCapabilityStorage(capabilityId: string): Record<string, unknown> {
    const file = capabilityStorageFile(capabilityId);
    if (!fs.existsSync(file)) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      throw codedError('corrupt', `capability storage is malformed: ${errorMessage(error)}`);
    }
    if (!isPlainObject(parsed) || !isPlainObject(parsed.values)) {
      throw codedError('corrupt', 'capability storage has an unexpected shape');
    }
    const values: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsed.values)) {
      if (isJsonValue(value)) values[key] = value;
    }
    return values;
  }

  function writeCapabilityStorage(capabilityId: string, values: Record<string, unknown>): void {
    const file = capabilityStorageFile(capabilityId);
    ensurePrivateDir(fs, storageDir);
    const payload: { schemaVersion: number; values: Record<string, JsonValue> } = {
      schemaVersion: 1,
      values: values as Record<string, JsonValue>,
    };
    writeJsonAtomic(envFs, file, payload);
  }

  function autofillOriginUrl(event: unknown, guest: WebContentsLike): string {
    const eventRecord = readObject(event);
    const frame = eventRecord ? readObject(eventRecord.senderFrame) : null;
    const frameUrl = frame && typeof frame.url === 'string' ? frame.url.trim() : '';
    if (frameUrl.startsWith('http://') || frameUrl.startsWith('https://')) return frameUrl;
    try {
      const value = typeof guest.getURL === 'function' ? guest.getURL() : '';
      return typeof value === 'string' ? value : '';
    } catch {
      return '';
    }
  }

  function handleAutofillRequest(event: unknown): unknown {
    const senderId = senderIdOf(event);
    if (senderId === undefined) return { ok: false, error: 'unauthorized' };
    const guest = guests.get(senderId) ?? electron?.webContents?.fromId?.(senderId);
    if (!guest || (!guests.has(senderId) && !knownGuestIds.has(senderId))) {
      return { ok: false, error: 'unauthorized' };
    }
    const pageUrl = autofillOriginUrl(event, guest);
    const origin = normalizePasswordOrigin(pageUrl);
    if (!origin.startsWith('http://') && !origin.startsWith('https://')) {
      return { ok: true, unlocked: unlockedEntries !== null, entries: [] };
    }
    if (unlockedEntries === null) return { ok: true, unlocked: false, entries: [] };
    const entries = searchEntries(unlockedEntries, '', { origin }).map((entry) => ({
      id: entry.id,
      origin: entry.origin,
      username: entry.username,
      password: entry.password,
    }));
    return { ok: true, unlocked: true, entries };
  }

  function handleSavePasswordRequest(event: unknown, rawPayload: unknown): unknown {
    const senderId = senderIdOf(event);
    if (senderId === undefined) return { ok: false, error: 'unauthorized' };
    const guest = guests.get(senderId) ?? electron?.webContents?.fromId?.(senderId);
    if (!guest || (!guests.has(senderId) && !knownGuestIds.has(senderId))) {
      return { ok: false, error: 'unauthorized' };
    }
    const pageUrl = autofillOriginUrl(event, guest);
    const origin = normalizePasswordOrigin(pageUrl);
    if (!origin.startsWith('http://') && !origin.startsWith('https://')) {
      return { ok: false, error: 'unsupported-origin' };
    }
    const record = readObject(rawPayload) ?? {};
    const username = typeof record.username === 'string' ? record.username.trim() : '';
    const password = typeof record.password === 'string' ? record.password : '';
    if (!password) return { ok: false, error: 'empty-password' };
    if (unlockedEntries === null) return { ok: false, error: 'locked' };
    const existing = unlockedEntries.find((entry) => entry.origin === origin && entry.username === username);
    if (existing) {
      if (existing.password === password) return { ok: true, saved: false, existing: true, id: existing.id };
      const next = updateEntry(unlockedEntries, existing.id, { password }, { now: Date.now() });
      saveVaultEntries(next);
      return { ok: true, saved: true, updated: true, id: existing.id };
    }
    const next = addEntry(unlockedEntries, { origin, username, password }, { now: Date.now() });
    saveVaultEntries(next);
    const added = next[next.length - 1]!;
    return { ok: true, saved: true, id: added.id };
  }

  function handleCapabilityRequest(
    event: unknown,
    rawRequest: unknown,
  ): EnvBrowserCapabilityResponse | Promise<EnvBrowserCapabilityResponse> {
    try {
      const senderId = senderIdOf(event);
      if (senderId === undefined || (!guests.has(senderId) && !knownGuestIds.has(senderId))) {
        return capabilityFailure('unauthorized', 'capability request came from an unknown guest');
      }
      const record = readObject(rawRequest);
      if (!record) return capabilityFailure('invalid-request', 'capability request must be an object');
      const request = record as EnvBrowserCapabilityRequest;
      const channel = typeof request.channel === 'string' ? request.channel : '';
      if (!channel) return capabilityFailure('invalid-request', 'capability channel is required');
      const token = typeof request.token === 'string' ? request.token.trim() : '';
      if (!token)
        return capabilityFailure('unauthorized', 'capability request is missing an injection token');
      const grant = capabilityGrants.get(token);
      if (!grant || grant.guestId !== senderId) {
        return capabilityFailure('unauthorized', 'capability request is not bound to this guest');
      }
      const found = manager.readCapability('browser', grant.capabilityId);
      if (!found.ok) return capabilityFailure(found.code, found.message);
      const capability = found.capability;
      if (!capability.enabled) {
        return capabilityFailure('disabled', `capability ${capability.id} is disabled`);
      }
      if (!grantEntryExists(capability, grant.entryId)) {
        return capabilityFailure('unauthorized', 'capability entry is no longer available');
      }
      const requiredPermission = CAPABILITY_CHANNEL_PERMISSIONS[channel];
      if (requiredPermission !== undefined && !capabilityHasPermission(capability, requiredPermission)) {
        return capabilityFailure('not-permitted', `capability lacks permission: ${requiredPermission}`);
      }
      const payload = readObject(request.payload) ?? {};
      switch (channel) {
        case 'storage.get': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          if (!key) return capabilityFailure('invalid-params', 'storage.get requires a non-empty key');
          const values = readCapabilityStorage(capability.id);
          const found = Object.hasOwn(values, key);
          return { ok: true, value: found ? values[key] : null, found };
        }
        case 'storage.set': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          if (!key) return capabilityFailure('invalid-params', 'storage.set requires a non-empty key');
          if (!isJsonValue(payload.value)) {
            return capabilityFailure('invalid-params', 'storage.set value must be JSON-serializable');
          }
          const values = readCapabilityStorage(capability.id);
          values[key] = payload.value;
          writeCapabilityStorage(capability.id, values);
          return { ok: true };
        }
        case 'storage.remove': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          if (!key) return capabilityFailure('invalid-params', 'storage.remove requires a non-empty key');
          const values = readCapabilityStorage(capability.id);
          const removed = Object.hasOwn(values, key);
          if (removed) {
            delete values[key];
            writeCapabilityStorage(capability.id, values);
          }
          return { ok: true, removed };
        }
        case 'storage.keys': {
          const keys = Object.keys(readCapabilityStorage(capability.id));
          return { ok: true, keys, value: keys };
        }
        case 'storage.clear': {
          writeCapabilityStorage(capability.id, {});
          return { ok: true };
        }
        case 'notify': {
          logCapability(`notify capability=${capability.id} message=${safeLogValue(payload.message)}`);
          return { ok: true };
        }
        case 'sendMessage': {
          logCapability(`sendMessage capability=${capability.id} message=${safeLogValue(payload.message)}`);
          return { ok: true };
        }
        case 'page.fetch':
          return handleCapabilityPageFetch(event, payload);
        case 'page.capture':
          return handleCapabilityPageCapture(event, payload);
        case 'downloads.save':
          return handleCapabilityDownloadsSave(payload);
        default:
          return capabilityFailure('unsupported', `unsupported capability channel: ${channel}`);
      }
    } catch (error) {
      return capabilityFailure(errorCode(error), errorMessage(error));
    }
  }

  // -------------------------------------------------------------------------
  // Background services
  // -------------------------------------------------------------------------

  function backgroundStorageKey(raw: unknown, method: string): string {
    if (typeof raw !== 'string' || raw.length === 0) {
      throw codedError('invalid-params', `${method} requires a non-empty key`);
    }
    return raw;
  }

  function trackBackgroundOperation<T>(
    cap: CapabilityRecord,
    permission: string,
    action: () => T | Promise<T>,
  ): Promise<T> {
    let promise: Promise<T>;
    if (!capabilityHasPermission(cap, permission)) {
      promise = Promise.reject(codedError('not-permitted', `capability lacks permission: ${permission}`));
    } else {
      try {
        promise = Promise.resolve(action());
      } catch (error) {
        promise = Promise.reject(error instanceof Error ? error : new Error(describeBackgroundError(error)));
      }
    }
    void promise.catch((error: unknown) => {
      logCapability(
        `background capability=${cap.id} version=${cap.version} error: ${describeBackgroundError(error)}`,
      );
    });
    return promise;
  }

  function buildBackgroundCap(cap: CapabilityRecord): Record<string, unknown> {
    const guarded =
      <T>(permission: string, action: (...args: unknown[]) => T | Promise<T>) =>
      (...args: unknown[]): Promise<T> =>
        trackBackgroundOperation(cap, permission, () => action(...args));

    const storage = Object.freeze({
      get: guarded('storage', (...args: unknown[]) => {
        const key = backgroundStorageKey(args[0], 'storage.get');
        const values = readCapabilityStorage(cap.id);
        return Object.hasOwn(values, key) ? values[key] : null;
      }),
      set: guarded('storage', (...args: unknown[]) => {
        const key = backgroundStorageKey(args[0], 'storage.set');
        const value = args[1];
        if (!isJsonValue(value)) {
          throw codedError('invalid-params', 'storage.set value must be JSON-serializable');
        }
        const values = readCapabilityStorage(cap.id);
        values[key] = value;
        writeCapabilityStorage(cap.id, values);
        return undefined;
      }),
      remove: guarded('storage', (...args: unknown[]) => {
        const key = backgroundStorageKey(args[0], 'storage.remove');
        const values = readCapabilityStorage(cap.id);
        if (!Object.hasOwn(values, key)) return false;
        delete values[key];
        writeCapabilityStorage(cap.id, values);
        return true;
      }),
      keys: guarded('storage', () => Object.keys(readCapabilityStorage(cap.id))),
      clear: guarded('storage', () => {
        writeCapabilityStorage(cap.id, {});
        return undefined;
      }),
    });

    const notify = guarded('notify', (...args: unknown[]) => {
      const options = args[1];
      const suffix = options === undefined ? '' : ` options=${safeLogValue(options)}`;
      logCapability(`notify capability=${cap.id} message=${safeLogValue(args[0])}${suffix}`);
      return true;
    });

    const sendMessage = guarded('messages', (...args: unknown[]) => {
      const options = args[1];
      const suffix = options === undefined ? '' : ` options=${safeLogValue(options)}`;
      logCapability(`sendMessage capability=${cap.id} message=${safeLogValue(args[0])}${suffix}`);
      return true;
    });

    const bookmarks = Object.freeze({
      list: guarded('bookmarks', () => flattenBookmarks(loadBookmarkTree()).map((item) => ({ ...item }))),
      add: guarded('bookmarks', (...args: unknown[]) => {
        const record = readObject(args[0]) ?? {};
        const title = typeof record.title === 'string' ? record.title : '';
        const url = typeof record.url === 'string' ? record.url : '';
        const tree = loadBookmarkTree();
        const parentId = typeof record.parentId === 'string' && record.parentId ? record.parentId : tree.id;
        const result = addBookmark(tree, parentId, { title, url }, { now: Date.now() });
        saveBookmarkTree(result.tree);
        return { ...result.node };
      }),
      remove: guarded('bookmarks', (...args: unknown[]) => {
        bookmarksRemove(nonEmptyString(args[0], 'bookmark id'));
        return { ok: true };
      }),
    });

    const history = Object.freeze({
      search: guarded('history', (...args: unknown[]) => {
        const query = typeof args[0] === 'string' ? args[0] : '';
        let limit = 200;
        if (typeof args[1] === 'number' && Number.isFinite(args[1])) {
          limit = Math.max(0, Math.floor(args[1]));
        }
        return searchHistory(loadHistory(), query, limit).map(cloneHistoryEntry);
      }),
      remove: guarded('history', (...args: unknown[]) => {
        const target = nonEmptyString(args[0], 'history url or id');
        saveHistory(removeHistory(loadHistory(), target));
        return { ok: true };
      }),
    });

    const log = (...args: unknown[]): void => {
      logCapability(
        `background capability=${cap.id} version=${cap.version} log: [background:${cap.id}] ${args.map(formatBackgroundValue).join(' ')}`,
      );
    };

    let manifestSnapshot: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(JSON.stringify(cap.manifest)) as unknown;
      if (isPlainObject(parsed)) manifestSnapshot = Object.freeze(parsed);
    } catch {
      // Keep an empty snapshot when the manifest is not serializable.
    }

    return Object.freeze({
      id: cap.id,
      version: cap.version,
      manifest: manifestSnapshot,
      log,
      storage,
      notify,
      sendMessage,
      bookmarks,
      history,
    });
  }

  function readBackgroundSource(
    cap: CapabilityRecord,
    relative: string,
  ): { source: string; filename: string } | null {
    let filename: string;
    try {
      const versionDir = paths.capabilityVersionDir('browser', cap.id, cap.version);
      filename = resolvePackagePath(versionDir, relative, join);
    } catch (error) {
      logCapability(
        `background capability=${cap.id} version=${cap.version} path failed: ${errorMessage(error)}`,
      );
      return null;
    }
    try {
      if (!fs.existsSync(filename)) {
        logCapability(`background capability=${cap.id} version=${cap.version} script missing: ${relative}`);
        return null;
      }
      if (typeof fs.statSync === 'function') {
        const stat = fs.statSync(filename);
        if (typeof stat.size === 'number' && stat.size > MAX_BACKGROUND_SCRIPT_BYTES) {
          logCapability(
            `background capability=${cap.id} version=${cap.version} script too large (${stat.size} bytes)`,
          );
          return null;
        }
      }
      const raw = fs.readFileSync(filename, 'utf8') as unknown;
      const source = typeof raw === 'string' ? raw : '';
      if (Buffer.byteLength(source, 'utf8') > MAX_BACKGROUND_SCRIPT_BYTES) {
        logCapability(`background capability=${cap.id} version=${cap.version} script too large`);
        return null;
      }
      return { source, filename };
    } catch (error) {
      logCapability(
        `background capability=${cap.id} version=${cap.version} read failed: ${errorMessage(error)}`,
      );
      return null;
    }
  }

  function startBackgroundFor(cap: CapabilityRecord): void {
    stopBackgroundFor(cap.id);
    if (!enabled || !cap.enabled) return;
    const relative = cap.manifest.background;
    if (typeof relative !== 'string' || relative.trim().length === 0) return;
    if (!backgroundManager) {
      logCapability(`background capability=${cap.id} version=${cap.version} skipped: node:vm is unavailable`);
      return;
    }
    const source = readBackgroundSource(cap, relative);
    if (!source) return;
    backgroundManager.start({
      id: cap.id,
      version: cap.version,
      source: source.source,
      filename: source.filename,
      cap: buildBackgroundCap(cap),
    });
  }

  function stopBackgroundFor(id: string): void {
    if (backgroundManager) backgroundManager.stop(id);
  }

  function startAllBackgrounds(): void {
    stopAllBackgrounds();
    if (!enabled || !backgroundManager) return;
    let listed;
    try {
      listed = manager.listCapabilities('browser');
    } catch (error) {
      logCapability(`background list failed: ${errorMessage(error)}`);
      return;
    }
    if (!listed.ok) {
      logCapability(`background list failed: ${listed.message}`);
      return;
    }
    for (const cap of listed.capabilities) {
      if (!cap.enabled) continue;
      if (typeof cap.manifest.background !== 'string' || cap.manifest.background.trim().length === 0) {
        continue;
      }
      startBackgroundFor(cap);
    }
  }

  function stopAllBackgrounds(): void {
    if (backgroundManager) backgroundManager.stopAll();
  }

  // -------------------------------------------------------------------------
  // Window lifecycle
  // -------------------------------------------------------------------------

  function hasLiveWindow(): boolean {
    if (!win) return false;
    if (typeof win.isDestroyed === 'function') {
      try {
        if (win.isDestroyed()) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  function materializeAppIcon(): string | null {
    if (!appIconBase64) return null;
    try {
      ensurePrivateDir(fs, join(root, 'apps', 'browser'));
    } catch {
      return null;
    }
    return materializeBrowserIcon({ fs, iconPath: appIconPath, iconBase64: appIconBase64 });
  }

  function materializeUi(): {
    uiDir: string;
    htmlPath: string;
    windowPreloadPath: string;
    guestPreloadPath: string;
  } {
    if (!htmlText || !preloadCode || !guestPreloadCode) {
      throw new Error('env-browser: UI assets or preload payload code are missing');
    }
    const hash = contentHashPrefix(
      crypto,
      `${htmlText}\n${cssText}\n${jsText}\n${preloadCode}\n${guestPreloadCode}\n${versionText}`,
    );
    const uiDir = join(uiBaseDir, hash);
    ensurePrivateDir(fs, uiDir);
    const htmlPath = join(uiDir, 'browser.html');
    writeIfChanged(fs, htmlPath, htmlText, 0o600);
    writeIfChanged(fs, join(uiDir, 'browser.css'), cssText, 0o600);
    writeIfChanged(fs, join(uiDir, 'browser.js'), jsText, 0o600);
    const dataJson = JSON.stringify({ version: versionText });
    const windowPreload = `'use strict';\n(${preloadCode})({electron: require('electron')}, ${dataJson});\n`;
    const guestPreload = `'use strict';\n(${guestPreloadCode})({electron: require('electron')}, ${dataJson});\n`;
    const windowPreloadPath = join(uiDir, 'preload.cjs');
    writeIfChanged(fs, windowPreloadPath, windowPreload, 0o600);
    const guestPreloadPath = join(uiDir, 'guest-preload.cjs');
    writeIfChanged(fs, guestPreloadPath, guestPreload, 0o600);
    return { uiDir, htmlPath, windowPreloadPath, guestPreloadPath };
  }

  function isAllowedUiUrl(url: string, uiDir: string): boolean {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'file:') return false;
      const target = decodeURIComponent(parsed.pathname);
      return target.startsWith('/') && isPathWithin(uiDir, target);
    } catch {
      return false;
    }
  }

  function handleWillAttachWebview(args: unknown[], guestPreloadPath: string): void {
    const event = readObject(args[0]);
    const webPreferences = readObject(args[1]);
    const params = readObject(args[2]);
    if (!webPreferences || !params) return;
    const src = typeof params.src === 'string' ? params.src : '';
    if (!isAllowedGuestUrl(src)) {
      if (event && typeof event.preventDefault === 'function') {
        (event.preventDefault as () => void)();
      }
      logBrowser(`blocked webview attach: ${src}`);
      return;
    }
    webPreferences.preload = guestPreloadPath;
    webPreferences.contextIsolation = true;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = true;
    webPreferences.sandbox = true;
    delete params.preload;
    delete params.nodeintegration;
    params.nodeintegrationinsubframes = 'true';
    params.allowpopups = 'true';
  }

  function openWindowInternal(url?: string | null): BrowserWindowLike | null {
    if (!enabled) return null;
    const requestedUrl = typeof url === 'string' && isAllowedTabProtocol(url) ? url : null;
    if (hasLiveWindow()) {
      try {
        win?.show?.();
        win?.focus?.();
      } catch {
        // Focusing an existing window is best effort.
      }
      if (requestedUrl) {
        try {
          createTab({ url: requestedUrl, activate: true });
        } catch (error) {
          logBrowser(`open tab from request failed: ${errorMessage(error)}`);
        }
      }
      return win;
    }
    if (!BrowserWindowCtor) {
      logBrowser('BrowserWindow is unavailable');
      return null;
    }
    let materialized: ReturnType<typeof materializeUi>;
    try {
      materialized = materializeUi();
    } catch (error) {
      logBrowser(`materialize UI failed: ${errorMessage(error)}`);
      return null;
    }
    loadTabsOnce();
    try {
      try {
        electron?.Menu?.setApplicationMenu?.(null);
      } catch {
        // The standalone window also hides its own menu bar below.
      }
      const iconPath = materializeAppIcon();
      const windowOptions: Record<string, unknown> = {
        width: 1280,
        height: 860,
        minWidth: 800,
        minHeight: 560,
        title: 'ZCode Browser',
        autoHideMenuBar: true,
        webPreferences: {
          preload: materialized.windowPreloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: true,
          sandbox: false,
        },
      };
      if (iconPath) windowOptions.icon = iconPath;
      const browserWin = new BrowserWindowCtor(windowOptions);
      win = browserWin;
      try {
        browserWin.setMenu?.(null);
        browserWin.setMenuBarVisibility?.(false);
      } catch {
        // Not every Electron build exposes both window menu methods.
      }
      const webContents = browserWin.webContents;
      if (webContents) {
        if (typeof webContents.setWindowOpenHandler === 'function') {
          webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        }
        if (typeof webContents.on === 'function') {
          webContents.on('will-navigate', (...args: unknown[]) => {
            const url =
              typeof args[1] === 'string'
                ? args[1]
                : (() => {
                    const record = readObject(args[0]);
                    if (record && typeof record.url === 'string') return record.url;
                    try {
                      return typeof webContents.getURL === 'function' ? (webContents.getURL() ?? '') : '';
                    } catch {
                      return '';
                    }
                  })();
            if (!isAllowedUiUrl(url, materialized.uiDir)) {
              const event = readObject(args[0]);
              if (event && typeof event.preventDefault === 'function') {
                (event.preventDefault as () => void)();
              }
              logBrowser(`blocked window navigation: ${url}`);
            }
          });
          webContents.on('will-attach-webview', (...args: unknown[]) => {
            handleWillAttachWebview(args, materialized.guestPreloadPath);
          });
          webContents.on('did-attach-webview', (...args: unknown[]) => {
            registerAttachedGuest(args[1]);
          });
        }
      }
      if (typeof browserWin.on === 'function') {
        browserWin.on('close', () => {
          persistTabs();
        });
        browserWin.on('closed', () => {
          stopCapabilityReloadPolling();
          stopBrowserIpcPolling();
          stopSessionTabsPolling();
          if (win === browserWin) win = null;
          clearGuestMaps();
        });
      }
      const startupTabUrl = requestedUrl ?? pendingStartupUrl;
      pendingStartupUrl = null;
      if (startupTabUrl) {
        try {
          createTab({ url: startupTabUrl, activate: true });
        } catch (error) {
          logBrowser(`create startup tab failed: ${errorMessage(error)}`);
        }
      }
      if (typeof browserWin.loadFile === 'function') {
        const loading = browserWin.loadFile(materialized.htmlPath);
        if (loading && typeof (loading as Promise<unknown>).catch === 'function') {
          void (loading as Promise<unknown>).catch((error: unknown) => {
            logBrowser(`loadFile failed: ${errorMessage(error)}`);
          });
        }
      }
      startCapabilityReloadPolling();
      startBrowserIpcPolling();
      startSessionTabsPolling();
      return browserWin;
    } catch (error) {
      logBrowser(`create window failed: ${errorMessage(error)}`);
      win = null;
      return null;
    }
  }

  function openWindowWithUrl(url?: string | null): BrowserWindowLike | null {
    if (!enabled) return null;
    let targetUrl: string | null = null;
    if (typeof url === 'string' && url.trim()) {
      const candidate = url.trim();
      if (isAllowedTabProtocol(candidate)) targetUrl = candidate;
      else logBrowser(`ignored unsupported browser launch URL: ${candidate}`);
    }
    if (!appReady) {
      pendingOpen = true;
      if (targetUrl) pendingStartupUrl = targetUrl;
      return null;
    }
    pendingOpen = false;
    return openWindowInternal(targetUrl);
  }

  function openWindow(url?: string): BrowserWindowLike | null {
    return openWindowWithUrl(url);
  }

  function closeWindow(): void {
    stopCapabilityReloadPolling();
    stopBrowserIpcPolling();
    stopSessionTabsPolling();
    const target = win;
    win = null;
    if (!target) {
      clearGuestMaps();
      return;
    }
    persistTabs();
    try {
      if (typeof target.close === 'function') target.close();
      else if (typeof target.destroy === 'function') target.destroy();
    } catch (error) {
      logBrowser(`close window failed: ${errorMessage(error)}`);
      try {
        target.destroy?.();
      } catch {
        // Best effort.
      }
    }
    clearGuestMaps();
  }

  const statusPayload = (): AnyRecord => {
    const payload: AnyRecord = { open: hasLiveWindow() };
    if (hasLiveWindow() && win && typeof win.id === 'number') payload.windowId = win.id;
    return payload;
  };

  function setSwitchedOn(next: boolean): void {
    if (next === enabled) return;
    enabled = next;
    if (enabled) {
      if (appReady) {
        openWindowInternal();
        startAllBackgrounds();
      } else {
        pendingOpen = true;
      }
    } else {
      pendingOpen = false;
      stopAllBackgrounds();
      closeWindow();
    }
  }

  function connectRuntime(): void {
    if (subscribed) return;
    const runtime = globalThis.__zcodePatches;
    if (!runtime || typeof runtime.subscribe !== 'function') return;
    subscribed = true;
    runtime.subscribe((state) => {
      setSwitchedOn(state.flags[ENV_BROWSER_UNIT] === true);
    });
  }

  function maybeRegisterDefaultBrowser(): void {
    if (data.standalone === true) return;
    if (defaultBrowserAttempted) return;
    if (!flag(ENV_BROWSER_UNIT, false)) return;
    if (!value('env-browser.defaultBrowser', true)) return;
    defaultBrowserAttempted = true;
    try {
      const childProcess = host.require('node:child_process') as { execFile?: ExecFileLike };
      const os = host.require('node:os') as { homedir?(): string };
      const env = readProcessEnv();
      const home = typeof os.homedir === 'function' ? os.homedir() : undefined;
      const execPath =
        typeof process !== 'undefined' && typeof process.execPath === 'string' ? process.execPath : '';
      const iconPath = materializeAppIcon();
      void registerDefaultBrowser({
        fs,
        path,
        env,
        home,
        execPath,
        iconPath,
        execFile: childProcess.execFile,
        onLog: (message) => {
          logBrowser(message);
        },
      }).catch((error: unknown) => {
        logBrowser(`default browser registration failed: ${errorMessage(error)}`);
      });
    } catch (error) {
      logBrowser(`default browser registration failed: ${errorMessage(error)}`);
    }
  }

  let shutdownRequested = false;
  function shutdownStandalone(signal: string): void {
    if (shutdownRequested) return;
    shutdownRequested = true;
    logBrowser(`received ${signal}, saving state before exit`);
    try {
      persistTabs();
    } catch (error) {
      logBrowser(`persist tabs on shutdown failed: ${errorMessage(error)}`);
    }
    stopCapabilityReloadPolling();
    stopBrowserIpcPolling();
    stopSessionTabsPolling();
    stopAllBackgrounds();
    const target = win;
    if (target) {
      try {
        if (typeof target.isDestroyed === 'function' && target.isDestroyed()) {
          // Window already gone; nothing left to close.
        } else if (typeof target.close === 'function') {
          target.close();
        } else {
          target.destroy?.();
        }
      } catch (error) {
        logBrowser(`close window on shutdown failed: ${errorMessage(error)}`);
        try {
          target.destroy?.();
        } catch {
          // Best effort while shutting down.
        }
      }
    }
    const quitApp = typeof app?.quit === 'function' ? app.quit.bind(app) : null;
    if (!quitApp) return;
    try {
      setTimeout(() => {
        try {
          quitApp();
        } catch {
          // Best effort; the window close already quits by default.
        }
      }, 80);
    } catch {
      try {
        quitApp();
      } catch {
        // Best effort.
      }
    }
  }

  if (data.standalone === true && typeof process !== 'undefined' && typeof process.on === 'function') {
    try {
      process.on('SIGTERM', () => {
        shutdownStandalone('SIGTERM');
      });
      process.on('SIGINT', () => {
        shutdownStandalone('SIGINT');
      });
    } catch (error) {
      logBrowser(`register shutdown handlers failed: ${errorMessage(error)}`);
    }
  }

  if (app && typeof app.on === 'function') {
    try {
      app.on('second-instance', (_event: unknown, commandLine: unknown) => {
        if (!flag(ENV_BROWSER_UNIT, false)) return;
        const argv = Array.isArray(commandLine)
          ? commandLine.filter((item): item is string => typeof item === 'string')
          : [];
        const parsed = parseBrowserLaunchArgv(argv);
        if (!parsed.request) return;
        openWindowWithUrl(parsed.url);
      });
    } catch (error) {
      logBrowser(`register second-instance listener failed: ${errorMessage(error)}`);
    }
    try {
      app.on('will-quit', () => {
        stopCapabilityReloadPolling();
        stopBrowserIpcPolling();
        stopSessionTabsPolling();
      });
    } catch (error) {
      logBrowser(`register will-quit listener failed: ${errorMessage(error)}`);
    }
  }

  // -------------------------------------------------------------------------
  // IPC dispatch
  // -------------------------------------------------------------------------

  function assertBrowserSender(event: unknown): void {
    if (!hasLiveWindow() || !win) throw new Error('env-browser: browser window is not open');
    const sender = senderOf(event);
    const current = win.webContents;
    const same =
      sender !== undefined &&
      (sender === current ||
        (typeof current.id === 'number' && typeof sender.id === 'number' && sender.id === current.id));
    if (!same) throw new Error('env-browser: untrusted sender');
    const record = readObject(event);
    const senderFrame = record?.senderFrame;
    if (senderFrame !== undefined && current.mainFrame !== undefined && senderFrame !== current.mainFrame) {
      throw new Error('env-browser: untrusted sender frame');
    }
  }

  function assertAppSender(event: unknown): void {
    const sender = senderOf(event);
    if (!sender || typeof sender.getURL !== 'function') {
      throw new Error('env-browser: untrusted sender');
    }
    let url = '';
    try {
      url = String(sender.getURL() ?? '');
    } catch {
      throw new Error('env-browser: untrusted sender');
    }
    if (!isAppWindow(url)) throw new Error('env-browser: untrusted sender');
    const record = readObject(event);
    const senderRecord = sender as unknown as AnyRecord;
    if (typeof senderRecord.getType === 'function') {
      const getType = senderRecord.getType as (this: unknown) => unknown;
      if (getType.call(senderRecord) !== 'window') throw new Error('env-browser: untrusted sender');
    }
    if (
      record?.senderFrame !== undefined &&
      senderRecord.mainFrame !== undefined &&
      record.senderFrame !== senderRecord.mainFrame
    ) {
      throw new Error('env-browser: untrusted sender frame');
    }
  }

  function tabsCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'list':
        return tabsPayload();
      case 'create':
        return createTab(args[0]);
      case 'close':
        closeTab(nonEmptyString(args[0], 'tab id'));
        return { ok: true };
      case 'activate': {
        const id = nonEmptyString(args[0], 'tab id');
        const tab = findTab(id);
        if (!tab) throw new Error(`env-browser: tab not found: ${id}`);
        if (activeTabId !== id) {
          activeTabId = id;
          sendTabsChanged();
          persistTabs();
        }
        return { ok: true };
      }
      case 'navigate':
        navigateTab(nonEmptyString(args[0], 'tab id'), args[1]);
        return { ok: true };
      case 'back':
      case 'forward':
      case 'reload':
      case 'stop': {
        const id = nonEmptyString(args[0], 'tab id');
        const fnName: 'goBack' | 'goForward' | 'reload' | 'stop' =
          method === 'back'
            ? 'goBack'
            : method === 'forward'
              ? 'goForward'
              : method === 'reload'
                ? 'reload'
                : 'stop';
        return guestAction(id, fnName);
      }
      case 'updateState': {
        const id = nonEmptyString(args[0], 'tab id');
        const patch = readObject(args[1]) ?? {};
        const allowed: AnyRecord = {};
        for (const key of TAB_ALLOWED_FIELDS) {
          if (Object.hasOwn(patch, key)) allowed[key] = patch[key];
        }
        return updateTab(id, allowed);
      }
      case 'attachGuest': {
        const id = nonEmptyString(args[0], 'tab id');
        attachGuest(id, args[1]);
        return { ok: true };
      }
      default:
        throw new Error(`env-browser: unknown tabs method: ${method}`);
    }
  }

  function bookmarksCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'getTree':
        return loadBookmarkTree();
      case 'add':
        return bookmarksAdd(args[0]);
      case 'addFolder':
        return bookmarksAddFolder(args[0]);
      case 'update':
        return bookmarksUpdate(nonEmptyString(args[0], 'bookmark id'), args[1]);
      case 'remove':
        bookmarksRemove(nonEmptyString(args[0], 'bookmark id'));
        return { ok: true };
      case 'move':
        return bookmarksMove(
          nonEmptyString(args[0], 'bookmark id'),
          nonEmptyString(args[1], 'bookmark parent id'),
          typeof args[2] === 'number' ? args[2] : undefined,
        );
      case 'importFirefoxHtml':
        return bookmarksImportFirefox(args[0] as string);
      case 'importFirefoxProfile':
        return bookmarksImportFirefoxProfile(args[0]);
      case 'listFirefoxProfiles':
        return bookmarksListFirefoxProfiles();
      case 'exportHtml':
        return serializeNetscapeBookmarks(loadBookmarkTree());
      default:
        throw new Error(`env-browser: unknown bookmarks method: ${method}`);
    }
  }

  function historyCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'search': {
        const query = typeof args[0] === 'string' ? args[0] : '';
        let limit = 200;
        if (typeof args[1] === 'number' && Number.isFinite(args[1])) {
          limit = Math.max(0, Math.floor(args[1]));
        }
        return searchHistory(loadHistory(), query, limit).map(cloneHistoryEntry);
      }
      case 'remove': {
        const target = nonEmptyString(args[0], 'history url or id');
        const next = removeHistory(loadHistory(), target);
        saveHistory(next);
        return { ok: true };
      }
      case 'clear':
        saveHistory([]);
        return { ok: true };
      case 'importFirefoxProfile':
        return historyImportFirefoxProfile(args[0]);
      default:
        throw new Error(`env-browser: unknown history method: ${method}`);
    }
  }

  function passwordsCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'status':
        return { unlocked: unlockedEntries !== null };
      case 'unlock': {
        const passphrase = args[0];
        if (typeof passphrase !== 'string' || passphrase.length === 0) {
          return { ok: false, error: '主口令不能为空' };
        }
        try {
          ensurePrivateDir(fs, stateDir);
          if (!vaultStore.exists()) {
            vaultStore.save([], passphrase);
            unlockedEntries = [];
            unlockedPassphrase = passphrase;
          } else {
            const entries = vaultStore.load(passphrase);
            unlockedEntries = entries;
            unlockedPassphrase = passphrase;
          }
          rememberUnlockedPassphrase(passphrase);
          return { ok: true };
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
      }
      case 'lock':
        unlockedEntries = null;
        unlockedPassphrase = null;
        forgetRememberedPassphrase();
        return { ok: true };
      case 'list': {
        const entries = requireUnlocked();
        const query = typeof args[0] === 'string' ? args[0] : '';
        return searchEntries(entries, query).map((entry) => ({ ...entry }));
      }
      case 'add': {
        const entries = requireUnlocked();
        const input = (readObject(args[0]) ?? {}) as unknown as AddPasswordEntryInput;
        const next = addEntry(entries, input, { now: Date.now() });
        saveVaultEntries(next);
        return { ...next[next.length - 1]! };
      }
      case 'update': {
        const entries = requireUnlocked();
        const id = nonEmptyString(args[0], 'password entry id');
        const patch = (readObject(args[1]) ?? {}) as unknown as UpdatePasswordEntryPatch;
        const next = updateEntry(entries, id, patch, { now: Date.now() });
        saveVaultEntries(next);
        const updated = next.find((entry) => entry.id === id);
        if (!updated) throw new Error(`env-browser: password entry not found: ${id}`);
        return { ...updated };
      }
      case 'remove': {
        const entries = requireUnlocked();
        const id = nonEmptyString(args[0], 'password entry id');
        const next = removeEntry(entries, id);
        saveVaultEntries(next);
        return { ok: true };
      }
      case 'exportJson': {
        const entries = requireUnlocked();
        return exportPlain(entries);
      }
      case 'importJson': {
        const entries = requireUnlocked();
        if (typeof args[0] !== 'string') throw new Error('env-browser: password import must be text');
        const imported = importPlain(args[0]);
        const seen = new Set(entries.map((entry) => `${entry.origin}\u0000${entry.username}`));
        let merged = entries;
        let added = 0;
        const now = Date.now();
        for (const item of imported) {
          const key = `${item.origin}\u0000${item.username}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged = addEntry(
            merged,
            {
              origin: item.origin,
              username: item.username,
              password: item.password,
              notes: item.notes,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
            },
            { now },
          );
          added += 1;
        }
        saveVaultEntries(merged);
        return { ok: true, imported: imported.length, added, total: merged.length };
      }
      case 'importFirefoxProfile':
        return passwordsImportFirefoxProfile(args[0]);
      default:
        throw new Error(`env-browser: unknown passwords method: ${method}`);
    }
  }

  function capabilitiesCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'list':
        return capabilitiesList();
      case 'setEnabled': {
        const id = safeCapabilityId(args[0]);
        return capabilitiesSetEnabled(id, args[1] === true);
      }
      case 'reload':
        return capabilitiesReload(safeCapabilityId(args[0]));
      case 'rollback':
        return capabilitiesRollback(safeCapabilityId(args[0]));
      case 'remove':
        return capabilitiesRemove(safeCapabilityId(args[0]));
      case 'readSource':
        return readCapabilitySource(safeCapabilityId(args[0]));
      case 'execute':
        return capabilitiesExecuteAction(
          safeCapabilityId(args[0]),
          nonEmptyString(args[1], 'capability action id'),
        );
      default:
        throw new Error(`env-browser: unknown capabilities method: ${method}`);
    }
  }

  function uiCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'getTheme':
        return currentThemeName();
      case 'favicon':
        return discoverSiteFavicon(typeof args[0] === 'string' ? args[0] : '');
      case 'openExternal': {
        const url = nonEmptyString(args[0], 'external url').trim();
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          throw new Error('env-browser: invalid external URL');
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('env-browser: only http and https URLs can be opened externally');
        }
        const shell = electron?.shell;
        if (!shell || typeof shell.openExternal !== 'function') {
          throw new Error('env-browser: shell.openExternal is unavailable');
        }
        const result = shell.openExternal(url);
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          void (result as Promise<unknown>).catch((error: unknown) => {
            logBrowser(`openExternal failed: ${errorMessage(error)}`);
          });
        }
        return { ok: true };
      }
      default:
        throw new Error(`env-browser: unknown ui method: ${method}`);
    }
  }

  function resolveOpenDialog(): ((targetWindow: unknown, options: unknown) => unknown) | null {
    if (typeof data.showOpenDialog === 'function') {
      return data.showOpenDialog as (targetWindow: unknown, options: unknown) => unknown;
    }
    const dialog = electron?.dialog;
    if (dialog && typeof dialog.showOpenDialog === 'function') {
      return (targetWindow, options) => dialog.showOpenDialog!(targetWindow, options);
    }
    return null;
  }

  function resolveSaveDialog(): ((targetWindow: unknown, options: unknown) => unknown) | null {
    if (typeof data.showSaveDialog === 'function') {
      return data.showSaveDialog as (targetWindow: unknown, options: unknown) => unknown;
    }
    const dialog = electron?.dialog;
    if (dialog && typeof dialog.showSaveDialog === 'function') {
      return (targetWindow, options) => dialog.showSaveDialog!(targetWindow, options);
    }
    return null;
  }

  function resolveZcodeSpawn(): SpawnFn | undefined {
    if (typeof data.zcodeSpawn === 'function') return data.zcodeSpawn as SpawnFn;
    const hostSpawn = (host as unknown as { spawn?: unknown }).spawn;
    if (typeof hostSpawn === 'function') return hostSpawn as SpawnFn;
    try {
      const childProcess = host.require('node:child_process') as { spawn?: unknown };
      if (typeof childProcess.spawn === 'function') return childProcess.spawn as SpawnFn;
    } catch {
      // Missing child_process leaves ZCode unable to spawn the workspace draft.
    }
    return undefined;
  }

  function resolveZcodeConfigDir(): string {
    const env = readProcessEnv();
    const override = readObject(data)?.zcodeDataBaseDir;
    let base = typeof override === 'string' && isSafeAbsolutePath(override.trim()) ? override.trim() : '';
    if (!base) {
      const envBase = typeof env.ZCODE_DATA_BASE_DIR === 'string' ? env.ZCODE_DATA_BASE_DIR.trim() : '';
      if (envBase && isSafeAbsolutePath(envBase)) base = envBase;
    }
    if (!base) {
      try {
        const os = host.require('node:os') as { homedir?(): string };
        const home = typeof os.homedir === 'function' ? os.homedir() : '';
        if (home && isSafeAbsolutePath(home)) base = home;
      } catch {
        // Fall through to empty config dir.
      }
    }
    return base ? join(base, '.zcode', 'v2') : '';
  }

  function withTasksDatabase<T>(
    run: (db: { prepare(sql: string): { all(...args: unknown[]): unknown[] } }) => T,
    fallback: T,
  ): T {
    const configDir = resolveZcodeConfigDir();
    if (!configDir) return fallback;
    const dbPath = join(configDir, 'tasks-index.sqlite');
    try {
      if (!fs.existsSync(dbPath)) return fallback;
    } catch {
      return fallback;
    }
    let db: { prepare(sql: string): { all(...args: unknown[]): unknown[] }; close?(): void } | null = null;
    try {
      const sqlite = host.require('node:sqlite') as {
        DatabaseSync?: new (
          path: string,
          options: { readOnly: boolean },
        ) => { prepare(sql: string): { all(...args: unknown[]): unknown[] }; close?(): void };
      };
      if (typeof sqlite.DatabaseSync !== 'function') return fallback;
      db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
      return run(db);
    } catch (error) {
      logBrowser(`read tasks database failed: ${errorMessage(error)}`);
      return fallback;
    } finally {
      try {
        db?.close?.();
      } catch {
        // Best-effort close.
      }
    }
  }

  function workspaceBaseName(workspacePath: string): string {
    const parts = workspacePath.replace(/\/+$/u, '').split('/').filter(Boolean);
    return parts[parts.length - 1] || workspacePath;
  }

  function listWorkspaces(): { workspaces: Array<{ id: string; name: string; path: string }> } {
    const workspaces: Array<{ id: string; name: string; path: string }> = [];
    const seen = new Set<string>();
    const add = (name: string, rawPath: unknown): void => {
      if (typeof rawPath !== 'string') return;
      const workspacePath = rawPath.trim();
      if (!workspacePath || !isSafeAbsolutePath(workspacePath) || seen.has(workspacePath)) return;
      try {
        if (!fs.existsSync(workspacePath) || !fs.statSync(workspacePath).isDirectory()) return;
      } catch {
        return;
      }
      seen.add(workspacePath);
      workspaces.push({
        id: workspacePath,
        name: name.trim() || workspaceBaseName(workspacePath),
        path: workspacePath,
      });
    };
    withTasksDatabase((db) => {
      const rows = db
        .prepare(
          'SELECT p.project_id AS projectId, p.name AS name, pr.root_path AS rootPath ' +
            'FROM projects p JOIN project_roots pr ON pr.project_id = p.project_id ' +
            'WHERE p.deleted = 0 ORDER BY p.position ASC, p.created_at ASC, pr.is_primary DESC, pr.position ASC',
        )
        .all();
      const projects = new Map<string, { name: string; path: string }>();
      for (const rawRow of rows) {
        const row = readObject(rawRow);
        const projectId = row && typeof row.projectId === 'string' ? row.projectId : '';
        const rootPath = row && typeof row.rootPath === 'string' ? row.rootPath : '';
        if (!projectId || !rootPath || projects.has(projectId)) continue;
        projects.set(projectId, {
          name: row && typeof row.name === 'string' ? row.name : '',
          path: rootPath,
        });
      }
      for (const project of projects.values()) add(project.name, project.path);
    }, undefined);
    try {
      const settingPath = join(resolveZcodeConfigDir(), 'setting.json');
      if (resolveZcodeConfigDir() && fs.existsSync(settingPath)) {
        const setting = readObject(JSON.parse(fs.readFileSync(settingPath, 'utf8')));
        const recent = setting && Array.isArray(setting.recentProjects) ? setting.recentProjects : [];
        for (const item of recent) add('', item);
      }
    } catch (error) {
      logBrowser(`read recent workspaces failed: ${errorMessage(error)}`);
    }
    withTasksDatabase((db) => {
      const rows = db
        .prepare(
          'SELECT workspace_path AS workspacePath, MAX(updated_at) AS updatedAt FROM tasks ' +
            'WHERE deleted = 0 AND archived = 0 GROUP BY workspace_path ORDER BY updatedAt DESC LIMIT 100',
        )
        .all();
      for (const rawRow of rows) {
        const row = readObject(rawRow);
        if (row && typeof row.workspacePath === 'string') add('', row.workspacePath);
      }
    }, undefined);
    return { workspaces };
  }

  function listSessions(rawWorkspacePath: unknown): {
    sessions: Array<{ id: string; title: string; updatedAt: number }>;
  } {
    const workspacePath = typeof rawWorkspacePath === 'string' ? rawWorkspacePath.trim() : '';
    if (!isSafeAbsolutePath(workspacePath)) {
      throw codedError('invalid-workspace', 'env-browser: 工作区路径无效');
    }
    const sessions: Array<{ id: string; title: string; updatedAt: number }> = [];
    withTasksDatabase((db) => {
      const rows = db
        .prepare(
          "SELECT task_id AS id, COALESCE(NULLIF(trim(title), ''), NULLIF(trim(cli_title), ''), '') AS title, " +
            'updated_at AS updatedAt FROM tasks WHERE deleted = 0 AND archived = 0 AND workspace_path = ? ' +
            'ORDER BY pinned DESC, updated_at DESC LIMIT 80',
        )
        .all(workspacePath);
      for (const rawRow of rows) {
        const row = readObject(rawRow);
        const id = row && typeof row.id === 'string' ? row.id : '';
        if (!id) continue;
        const title = row && typeof row.title === 'string' ? row.title.trim().slice(0, 300) : '';
        const updatedAt =
          row && typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : 0;
        sessions.push({ id, title, updatedAt });
      }
    }, undefined);
    return { sessions };
  }

  function isPromptUrl(value: string): boolean {
    try {
      const parsed = new URL(value);
      return ['http:', 'https:', 'file:'].includes(parsed.protocol);
    } catch {
      return false;
    }
  }

  async function openSessionHere(rawOptions: unknown): Promise<{
    ok: boolean;
    canceled?: boolean;
    workspacePath?: string;
    taskId?: string;
  }> {
    const options = readObject(rawOptions) ?? {};
    const zcodeExecPath = typeof data.zcodeExecPath === 'string' ? data.zcodeExecPath.trim() : '';
    if (!isSafeAbsolutePath(zcodeExecPath)) {
      throw codedError('zcode-exec-missing', 'env-browser: 缺少 ZCode 可执行文件路径，无法打开工作区');
    }
    const requestedWorkspace = typeof options.workspacePath === 'string' ? options.workspacePath.trim() : '';
    const chooseDirectory = options.chooseDirectory === true || !requestedWorkspace;
    let workspacePath = requestedWorkspace;
    if (chooseDirectory) {
      const showDialog = resolveOpenDialog();
      if (!showDialog) {
        throw codedError('dialog-unavailable', 'env-browser: 目录选择对话框不可用');
      }
      let selection: unknown;
      try {
        selection = await showDialog(win ?? undefined, {
          title: '选择工作区',
          properties: ['openDirectory', 'createDirectory'],
        });
      } catch (error) {
        throw codedError('dialog-failed', `env-browser: 选择工作区失败：${errorMessage(error)}`);
      }
      const result = readObject(selection);
      const filePaths =
        result && Array.isArray(result.filePaths)
          ? result.filePaths.filter((item): item is string => typeof item === 'string')
          : [];
      if (result?.canceled === true || filePaths.length === 0) {
        return { ok: false, canceled: true };
      }
      workspacePath = filePaths[0]!.trim();
    }
    if (!isSafeAbsolutePath(workspacePath)) {
      throw codedError('invalid-workspace', 'env-browser: 选择的工作区路径无效');
    }
    const workspaceIdentity =
      typeof options.workspaceIdentity === 'string' ? options.workspaceIdentity.trim().slice(0, 4096) : '';
    const taskId = typeof options.taskId === 'string' ? options.taskId.trim().slice(0, 512) : '';
    const pageUrl = typeof options.url === 'string' ? options.url.trim().slice(0, 4096) : '';
    const prompt = !taskId && pageUrl && isPromptUrl(pageUrl) ? `请查看这个页面：${pageUrl}` : '';
    const handoff: EnvBrowserOpenSessionHandoff = { workspacePath };
    if (workspaceIdentity) handoff.workspaceIdentity = workspaceIdentity;
    if (taskId) handoff.taskId = taskId;
    if (prompt) handoff.prompt = prompt;
    if (pageUrl) handoff.url = pageUrl;
    const spawnFn = resolveZcodeSpawn();
    if (!spawnFn) {
      throw codedError('spawn-unavailable', 'env-browser: 无法启动 ZCode 打开工作区');
    }
    const env = readProcessEnv();
    try {
      const child = spawnFn(
        zcodeExecPath,
        [`${ENV_BROWSER_HANDOFF_ARG}${encodeURIComponent(JSON.stringify(handoff))}`],
        { detached: true, stdio: 'ignore', env },
      );
      if (!child) throw new Error('spawn returned no child');
      if (typeof child.unref === 'function') child.unref();
      if (typeof child.on === 'function') {
        child.on('error', (error: unknown) => {
          logBrowser(`open session child error: ${errorMessage(error)}`);
        });
      }
    } catch (error) {
      throw codedError('spawn-failed', `env-browser: 打开工作区失败：${errorMessage(error)}`);
    }
    return { ok: true, workspacePath, ...(taskId ? { taskId } : {}) };
  }

  function appCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'listWorkspaces':
        return listWorkspaces();
      case 'listSessions':
        return listSessions(args[0]);
      case 'openSessionHere':
        return openSessionHere(args[0]);
      default:
        throw new Error(`env-browser: unknown app method: ${method}`);
    }
  }

  interface ExportFetchResponseLike {
    ok?: boolean;
    status?: number;
    url?: string;
    headers?: { get?(name: string): string | null };
    arrayBuffer?(): Promise<ArrayBuffer>;
  }

  const MAX_FAVICON_PAGE_BYTES = 4 * 1024 * 1024;
  const MAX_FAVICON_ICON_BYTES = 512 * 1024;
  const faviconCache = new Map<string, { dataUrl: string | null; expiresAt: number }>();

  function htmlAttrValue(tag: string, name: string): string {
    const pattern = new RegExp(
      `(?:^|[\\s<])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\x60]+))`,
      'i',
    );
    const match = pattern.exec(tag);
    return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
  }

  function decodeHtmlAttribute(value: string): string {
    return value
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .trim();
  }

  function extractFaviconCandidates(html: string, pageUrl: string): string[] {
    const head = html.slice(0, 300_000);
    let base = pageUrl;
    const baseTag = /<base\b[^>]*>/i.exec(head);
    if (baseTag) {
      const href = decodeHtmlAttribute(htmlAttrValue(baseTag[0], 'href'));
      if (href) {
        try {
          base = new URL(href, pageUrl).href;
        } catch {
          // Keep the page URL as base.
        }
      }
    }
    const candidates: string[] = [];
    const linkPattern = /<link\b[^>]*>/gi;
    let match: RegExpExecArray | null;
    while ((match = linkPattern.exec(head))) {
      const tag = match[0];
      const rel = decodeHtmlAttribute(htmlAttrValue(tag, 'rel')).toLowerCase();
      if (!rel) continue;
      const tokens = rel.split(/\s+/);
      if (
        !tokens.some(
          (token) =>
            token === 'icon' ||
            token === 'shortcut' ||
            token === 'apple-touch-icon' ||
            token === 'apple-touch-icon-precomposed' ||
            token === 'mask-icon',
        )
      ) {
        continue;
      }
      const href = decodeHtmlAttribute(htmlAttrValue(tag, 'href'));
      if (!href || /^data:/i.test(href)) continue;
      try {
        const absolute = new URL(href, base).href;
        if (/^https?:/i.test(absolute)) candidates.push(absolute);
      } catch {
        // Skip malformed href values.
      }
    }
    return [...new Set(candidates)];
  }

  function faviconMime(bytes: Uint8Array, contentType: string | null, url: string): string | null {
    const header = contentType ? contentType.split(';')[0]!.trim().toLowerCase() : '';
    if (header.startsWith('image/')) return header;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
    if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00)
      return 'image/x-icon';
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    const text = Buffer.from(bytes.slice(0, 200)).toString('utf8').trimStart();
    if (text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'))) {
      return 'image/svg+xml';
    }
    if (/\.ico(\?|$)/i.test(url)) return 'image/x-icon';
    return null;
  }

  async function fetchFaviconDataUrl(
    candidate: string,
    doFetch: (url: string) => Promise<unknown>,
  ): Promise<string | null> {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    } catch {
      return null;
    }
    try {
      const response = await doFetch(candidate);
      const info = response as ExportFetchResponseLike | null;
      const status = typeof info?.status === 'number' ? info.status : 0;
      if (info?.ok === false || status >= 400 || typeof info?.arrayBuffer !== 'function') return null;
      let contentType: string | null = null;
      try {
        contentType =
          typeof info.headers?.get === 'function' ? (info.headers.get('content-type') ?? null) : null;
      } catch {
        contentType = null;
      }
      const bytes = new Uint8Array(await info.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_FAVICON_ICON_BYTES) return null;
      const mime = faviconMime(bytes, typeof contentType === 'string' ? contentType : null, candidate);
      if (!mime) return null;
      return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
    } catch {
      return null;
    }
  }

  async function discoverSiteFavicon(rawUrl: string): Promise<string | null> {
    const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    let page: URL;
    try {
      page = new URL(trimmed);
    } catch {
      return null;
    }
    if (page.protocol !== 'http:' && page.protocol !== 'https:') return null;
    const key = page.origin;
    const cached = faviconCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.dataUrl;
    const doFetch = resolveExportFetch();
    let dataUrl: string | null = null;
    if (doFetch) {
      try {
        const response = await doFetch(page.href);
        const info = response as ExportFetchResponseLike | null;
        const status = typeof info?.status === 'number' ? info.status : 0;
        if (info && info.ok !== false && status < 400 && typeof info.arrayBuffer === 'function') {
          const pageBytes = new Uint8Array(await info.arrayBuffer());
          if (pageBytes.byteLength > 0 && pageBytes.byteLength <= MAX_FAVICON_PAGE_BYTES) {
            const html = Buffer.from(pageBytes).toString('utf8');
            const resolvedBase = typeof info.url === 'string' && info.url ? info.url : page.href;
            const candidates = extractFaviconCandidates(html, resolvedBase);
            for (const candidate of candidates.slice(0, 4)) {
              dataUrl = await fetchFaviconDataUrl(candidate, doFetch);
              if (dataUrl) break;
            }
          }
        }
      } catch {
        // Fall through to the conventional root icon paths.
      }
      if (!dataUrl) {
        for (const suffix of ['/apple-touch-icon.png', '/favicon.ico']) {
          let candidate = '';
          try {
            candidate = new URL(suffix, page.origin).href;
          } catch {
            candidate = '';
          }
          if (!candidate) continue;
          dataUrl = await fetchFaviconDataUrl(candidate, doFetch);
          if (dataUrl) break;
        }
      }
    }
    if (faviconCache.size >= 256) faviconCache.clear();
    faviconCache.set(key, {
      dataUrl,
      expiresAt: Date.now() + (dataUrl ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000),
    });
    return dataUrl;
  }

  function resolveExportFetch(): ((url: string) => Promise<unknown>) | null {
    try {
      const session = electron?.session?.fromPartition?.(SHARED_COOKIE_PARTITION);
      if (session && typeof session.fetch === 'function') {
        return (url) => session.fetch!(url);
      }
    } catch {
      // Fall back to the main-process fetch below.
    }
    if (typeof fetch === 'function') return (url) => fetch(url);
    return null;
  }

  function exportFilePathFromUrl(rawUrl: string): string | null {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'file:') return null;
      const decoded = decodeURIComponent(parsed.pathname);
      return isSafeAbsolutePath(decoded) ? decoded : null;
    } catch {
      return null;
    }
  }

  function guessCapabilityMime(rawUrl: string, contentType: string | null): string {
    const header = typeof contentType === 'string' ? contentType.split(';')[0]!.trim().toLowerCase() : '';
    if (header && header !== 'application/octet-stream') return header;
    let pathname = rawUrl;
    try {
      pathname = new URL(rawUrl).pathname;
    } catch {
      // Keep raw URL when it is not parsable.
    }
    const lower = pathname.toLowerCase();
    const dot = lower.lastIndexOf('.');
    const extension = dot >= 0 ? lower.slice(dot + 1) : '';
    return RESOURCE_MIME_TYPES[extension] ?? 'application/octet-stream';
  }

  /**
   * Loopback, private and link-local hosts name the browser's own machine or
   * network. A public page reaching them through the capability channel would
   * turn the browser into an SSRF proxy, so only pages that are themselves
   * local (a file page or one served from such a host) may fetch them.
   */
  function isPrivateNetworkHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost')) return true;
    if (host.includes(':')) {
      if (host === '::1' || host === '::') return true;
      const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
      if (mapped) return isPrivateNetworkHost(mapped[1]!);
      return /^(fc|fd|fe[89ab])/.test(host);
    }
    const parts = host.split('.');
    if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
    const [first = 0, second = 0] = parts.map(Number);
    return (
      first === 0 ||
      first === 10 ||
      first === 127 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168)
    );
  }

  function isLocalNetworkPage(pageUrl: string): boolean {
    if (pageUrl.startsWith('file:')) return true;
    try {
      return isPrivateNetworkHost(new URL(pageUrl).hostname);
    } catch {
      return false;
    }
  }

  async function fetchCapabilityResource(
    rawUrl: string,
    pageUrl: string,
  ): Promise<{ bytes: Uint8Array; mime: string }> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw codedError('invalid-params', '资源地址无效');
    }
    if (parsed.protocol === 'file:') {
      if (!pageUrl.startsWith('file:')) {
        throw codedError('not-permitted', '只有本地页面才能读取本地文件');
      }
      const filePath = exportFilePathFromUrl(rawUrl);
      if (!filePath) throw codedError('invalid-params', '本地资源路径无效');
      const bytes = fs.readFileSync(filePath);
      if (bytes.byteLength > MAX_CAPABILITY_RESOURCE_BYTES) {
        throw codedError('too-large', '资源超过大小限制');
      }
      if (bytes.byteLength === 0) throw codedError('fetch-failed', '资源为空');
      return { bytes, mime: guessCapabilityMime(rawUrl, null) };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw codedError('invalid-params', '只支持读取 http(s) 与本地文件资源');
    }
    if (isPrivateNetworkHost(parsed.hostname) && !isLocalNetworkPage(pageUrl)) {
      throw codedError('not-permitted', '只允许本机或内网页面访问本机与内网地址');
    }
    const doFetch = resolveExportFetch();
    if (!doFetch) throw codedError('fetch-unavailable', '网络请求不可用');
    const response = await doFetch(rawUrl);
    const info: ExportFetchResponseLike | null = response as ExportFetchResponseLike | null;
    const status = typeof info?.status === 'number' ? info.status : 0;
    if (info?.ok === false || status >= 400 || typeof info?.arrayBuffer !== 'function') {
      throw codedError('fetch-failed', `资源请求失败（${status || 'network'}）`);
    }
    let contentType: string | null = null;
    try {
      contentType =
        typeof info.headers?.get === 'function' ? (info.headers.get('content-type') ?? null) : null;
    } catch {
      contentType = null;
    }
    const bytes = new Uint8Array(await info.arrayBuffer());
    if (bytes.byteLength > MAX_CAPABILITY_RESOURCE_BYTES) {
      throw codedError('too-large', '资源超过大小限制');
    }
    if (bytes.byteLength === 0) throw codedError('fetch-failed', '资源为空');
    return {
      bytes,
      mime: guessCapabilityMime(rawUrl, typeof contentType === 'string' ? contentType : null),
    };
  }

  function resolveCapabilityTarget(): {
    guest: WebContentsLike;
    tab: EnvBrowserTabInfo;
    pageUrl: string;
  } {
    const tab = activeTabId ? findTab(activeTabId) : undefined;
    if (!tab) throw codedError('no-tab', '没有可用的当前标签页');
    const guest = guestForTab(tab.id);
    if (!guest || (typeof guest.isDestroyed === 'function' && guest.isDestroyed())) {
      throw codedError('page-not-ready', '当前页面尚未就绪');
    }
    let pageUrl = typeof tab.url === 'string' ? tab.url : '';
    try {
      const current = typeof guest.getURL === 'function' ? guest.getURL() : '';
      if (typeof current === 'string' && current) pageUrl = current;
    } catch {
      // Fall back to the tab URL recorded by navigation events.
    }
    return { guest, tab, pageUrl };
  }

  function resolveCapabilityGuestBySender(event: unknown): {
    guest: WebContentsLike;
    pageUrl: string;
  } {
    const senderId = senderIdOf(event);
    if (senderId === undefined) {
      throw codedError('unauthorized', 'capability request came from an unknown guest');
    }
    const guest = guests.get(senderId) ?? electron?.webContents?.fromId?.(senderId);
    if (!guest || (!guests.has(senderId) && !knownGuestIds.has(senderId))) {
      throw codedError('unauthorized', 'capability request came from an unknown guest');
    }
    let pageUrl = '';
    try {
      const value = typeof guest.getURL === 'function' ? guest.getURL() : '';
      if (typeof value === 'string') pageUrl = value;
    } catch {
      pageUrl = '';
    }
    return { guest, pageUrl };
  }

  async function executeGuestScript<T>(guest: WebContentsLike, code: string): Promise<T> {
    if (typeof guest.executeJavaScript !== 'function') {
      throw new Error('当前页面不支持脚本执行');
    }
    const result = await Promise.resolve(guest.executeJavaScript(code, true));
    return result as T;
  }

  async function chooseExportPath(
    title: string,
    defaultName: string,
    extension: string,
    filterName: string,
  ): Promise<string | null> {
    const showDialog = resolveSaveDialog();
    if (!showDialog) throw codedError('dialog-unavailable', 'env-browser: 保存对话框不可用');
    let directory = '';
    try {
      const fromApp = electron?.app?.getPath?.('downloads') ?? '';
      if (fromApp && isSafeAbsolutePath(fromApp)) directory = fromApp;
    } catch {
      directory = '';
    }
    if (!directory) {
      try {
        const os = host.require('node:os') as { homedir?(): string };
        const home = typeof os.homedir === 'function' ? os.homedir() : '';
        if (home && isSafeAbsolutePath(home)) directory = join(home, 'Downloads');
      } catch {
        directory = '';
      }
    }
    let selection: unknown;
    try {
      selection = await showDialog(win ?? undefined, {
        title,
        defaultPath: directory ? join(directory, defaultName) : defaultName,
        filters: [{ name: filterName, extensions: [extension] }],
      });
    } catch (error) {
      throw codedError('dialog-failed', `env-browser: 保存对话框失败：${errorMessage(error)}`);
    }
    const record = readObject(selection);
    if (!record || record.canceled === true) return null;
    const filePath = typeof record.filePath === 'string' ? record.filePath.trim() : '';
    if (!filePath || !isSafeAbsolutePath(filePath)) {
      throw codedError('invalid-path', 'env-browser: 保存路径无效');
    }
    return filePath.toLowerCase().endsWith(`.${extension}`) ? filePath : `${filePath}.${extension}`;
  }

  function sanitizeSaveBaseName(raw: string): string {
    let filtered = '';
    for (let index = 0; index < raw.length; index += 1) {
      const character = raw[index]!;
      const forbidden = character.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(character);
      filtered += forbidden ? ' ' : character;
    }
    return filtered.replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80);
  }

  async function captureGuestPage(guest: WebContentsLike): Promise<{
    base64: string;
    width: number;
    height: number;
    truncated: boolean;
  }> {
    const debuggerApi = guest.debugger;
    if (
      !debuggerApi ||
      typeof debuggerApi.attach !== 'function' ||
      typeof debuggerApi.sendCommand !== 'function'
    ) {
      throw codedError('capture-unavailable', '当前页面不支持长截图');
    }
    let metrics: unknown;
    try {
      metrics = await executeGuestScript<unknown>(guest, SCREENSHOT_METRICS_SCRIPT);
    } catch (error) {
      throw codedError('capture-failed', `读取页面尺寸失败：${errorMessage(error)}`);
    }
    const m = readObject(metrics) ?? {};
    const finiteNumber = (value: unknown, fallback: number): number =>
      typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    const rawWidth = finiteNumber(m.width, 0);
    const rawHeight = finiteNumber(m.height, 0);
    const width = Math.max(1, Math.min(MAX_LONG_SCREENSHOT_WIDTH, rawWidth));
    const fullHeight = Math.max(1, rawHeight);
    const height = Math.min(fullHeight, MAX_LONG_SCREENSHOT_HEIGHT);
    const truncated = fullHeight > height;
    const viewportWidth = Math.max(1, Math.min(width, finiteNumber(m.viewportWidth, width) || width));
    const viewportHeight = Math.max(1, Math.min(height, finiteNumber(m.viewportHeight, height) || height));
    const dpr = Math.max(0.5, Math.min(4, finiteNumber(m.devicePixelRatio, 1) || 1));
    let scale = Math.min(
      dpr,
      MAX_CAPTURE_CANVAS_SIDE / width,
      MAX_CAPTURE_CANVAS_SIDE / height,
      Math.sqrt(MAX_CAPTURE_CANVAS_PIXELS / (width * height)),
    );
    if (!Number.isFinite(scale) || scale <= 0) scale = 0.01;
    const pixelWidth = Math.max(1, Math.round(width * scale));
    const pixelHeight = Math.max(1, Math.round(height * scale));
    const columns = Math.max(1, Math.ceil(width / viewportWidth));
    const rows = Math.max(1, Math.ceil(height / viewportHeight));
    if (columns * rows > MAX_CAPTURE_TILES) {
      throw codedError('too-large', '页面分片过多，无法导出长截图');
    }
    const scrollX = Math.max(0, finiteNumber(m.scrollX, 0));
    const scrollY = Math.max(0, finiteNumber(m.scrollY, 0));
    let attachedHere = false;
    let alreadyAttached = false;
    try {
      alreadyAttached = typeof debuggerApi.isAttached === 'function' ? debuggerApi.isAttached() : false;
    } catch {
      alreadyAttached = false;
    }
    if (!alreadyAttached) {
      try {
        debuggerApi.attach('1.3');
        attachedHere = true;
      } catch (error) {
        throw codedError('capture-busy', `无法附加页面调试通道：${errorMessage(error)}`);
      }
    }
    let stateInstalled = false;
    const stateRef = `window[${JSON.stringify(CAPTURE_STATE_KEY)}]`;
    try {
      try {
        await executeGuestScript(guest, SCREENSHOT_SCROLL_SCRIPT);
        await executeGuestScript(guest, SCREENSHOT_LAZY_SETTLE_SCRIPT);
      } catch {
        // Lazy-load pass is best-effort.
      }
      try {
        await executeGuestScript(
          guest,
          buildCaptureSetupScript(CAPTURE_STATE_KEY, width, height, pixelWidth, pixelHeight),
        );
        stateInstalled = true;
      } catch (error) {
        throw codedError('capture-failed', `初始化截图画布失败：${errorMessage(error)}`);
      }
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const tileIndex = row * columns + column;
          const requestedX = column * viewportWidth;
          const requestedY = row * viewportHeight;
          let actual: unknown;
          try {
            actual = await executeGuestScript<unknown>(
              guest,
              `(function () {
                var state = ${stateRef};
                if (!state) throw new Error('CAPTURE_STATE_MISSING');
                state.applyVisibility(${tileIndex > 0 ? 'true' : 'false'});
                return state.scrollTo(${requestedX}, ${requestedY});
              })()`,
            );
          } catch (error) {
            throw codedError('capture-failed', `滚动页面失败：${errorMessage(error)}`);
          }
          const actualRecord = readObject(actual) ?? {};
          const actualX = Math.max(0, finiteNumber(actualRecord.x, requestedX));
          const actualY = Math.max(0, finiteNumber(actualRecord.y, requestedY));
          try {
            await executeGuestScript(guest, `${stateRef}.wait()`);
          } catch {
            // Frame settling is best-effort; the capture below still serializes a frame.
          }
          let response: unknown;
          try {
            response = await debuggerApi.sendCommand('Page.captureScreenshot', {
              format: 'png',
              fromSurface: true,
            });
          } catch (error) {
            throw codedError('capture-failed', `长截图失败：${errorMessage(error)}`);
          }
          const shot = readObject(response) ?? {};
          const data = typeof shot.data === 'string' ? shot.data : '';
          if (!data) throw codedError('capture-failed', '长截图数据为空');
          let tileX = requestedX;
          let tileY = requestedY;
          let sourceX = requestedX - actualX;
          let sourceY = requestedY - actualY;
          if (sourceX < 0) {
            tileX = actualX;
            sourceX = 0;
          }
          if (sourceY < 0) {
            tileY = actualY;
            sourceY = 0;
          }
          const tileWidth = Math.min(viewportWidth, width - tileX);
          const tileHeight = Math.min(viewportHeight, height - tileY);
          if (tileWidth <= 0 || tileHeight <= 0) continue;
          try {
            await executeGuestScript(
              guest,
              `${stateRef}.addTile(${JSON.stringify(data)}, ${tileX}, ${tileY}, ${sourceX}, ${sourceY}, ${tileWidth}, ${tileHeight})`,
            );
          } catch (error) {
            throw codedError('capture-failed', `拼接截图失败：${errorMessage(error)}`);
          }
        }
      }
      let result: unknown;
      try {
        result = await executeGuestScript<unknown>(guest, `${stateRef}.finish()`);
      } catch (error) {
        throw codedError('capture-failed', `生成长截图失败：${errorMessage(error)}`);
      }
      const base64 = typeof result === 'string' ? result : '';
      if (!base64) throw codedError('capture-failed', '长截图数据为空');
      return { base64, width: pixelWidth, height: pixelHeight, truncated };
    } finally {
      if (stateInstalled) {
        try {
          await executeGuestScript(
            guest,
            `(function () {
              var state = ${stateRef};
              return state && typeof state.cleanup === 'function' ? state.cleanup() : true;
            })()`,
          );
        } catch {
          // Cleanup is best-effort; the guest may have navigated away.
        }
      }
      if (attachedHere && typeof debuggerApi.detach === 'function') {
        try {
          debuggerApi.detach();
        } catch {
          // The guest may have closed while capturing.
        }
      }
      try {
        await executeGuestScript(
          guest,
          `(function () {
            try { window.scrollTo({ left: ${scrollX}, top: ${scrollY}, behavior: 'instant' }); }
            catch (error) { window.scrollTo(${scrollX}, ${scrollY}); }
            return true;
          })()`,
        );
      } catch {
        // Restoring scroll is best-effort.
      }
    }
  }

  async function saveCapabilityDownload(rawOptions: unknown): Promise<{
    canceled: boolean;
    path?: string;
    bytes?: number;
  }> {
    const options = readObject(rawOptions) ?? {};
    const mimeRaw = typeof options.mime === 'string' ? options.mime.trim().toLowerCase() : '';
    const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mimeRaw) ? mimeRaw : 'application/octet-stream';
    let bytes: Uint8Array;
    if (typeof options.base64 === 'string') {
      const rawBase64 = options.base64.replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(rawBase64) || rawBase64.length % 4 !== 0) {
        throw codedError('invalid-params', 'base64 数据无效');
      }
      if (rawBase64.length > Math.ceil((MAX_CAPABILITY_SAVE_BYTES * 4) / 3) + 4) {
        throw codedError('too-large', '文件超过大小限制');
      }
      bytes = Buffer.from(rawBase64, 'base64');
    } else if (typeof options.text === 'string') {
      if (Buffer.byteLength(options.text, 'utf8') > MAX_CAPABILITY_SAVE_BYTES) {
        throw codedError('too-large', '文件超过大小限制');
      }
      bytes = Buffer.from(options.text, 'utf8');
    } else {
      throw codedError('invalid-params', 'downloads.save 需要 text 或 base64');
    }
    if (bytes.length > MAX_CAPABILITY_SAVE_BYTES) {
      throw codedError('too-large', '文件超过大小限制');
    }
    const rawName = typeof options.filename === 'string' ? options.filename.trim() : '';
    const dot = rawName.lastIndexOf('.');
    const baseInput = dot > 0 ? rawName.slice(0, dot) : rawName;
    let extension = dot > 0 ? rawName.slice(dot + 1).toLowerCase() : '';
    if (!/^[a-z0-9]{1,10}$/.test(extension)) {
      extension =
        mime === 'text/html'
          ? 'html'
          : mime === 'image/png'
            ? 'png'
            : mime === 'application/json'
              ? 'json'
              : mime === 'text/plain'
                ? 'txt'
                : 'bin';
    }
    const baseName = sanitizeSaveBaseName(baseInput) || 'download';
    const chosen = await chooseExportPath(
      '保存文件',
      `${baseName}.${extension}`,
      extension,
      `${extension.toUpperCase()} 文件`,
    );
    if (!chosen) return { canceled: true };
    try {
      fs.writeFileSync(chosen, bytes, { mode: 0o600 });
    } catch (error) {
      throw codedError('write-failed', `写入文件失败：${errorMessage(error)}`);
    }
    return { canceled: false, path: chosen, bytes: bytes.length };
  }

  function handleCapabilityPageFetch(
    event: unknown,
    payload: AnyRecord,
  ): Promise<EnvBrowserCapabilityResponse> {
    return (async () => {
      try {
        const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
        if (!rawUrl || !/^(https?:|file:)/i.test(rawUrl)) {
          return capabilityFailure('invalid-params', 'page.fetch requires an http(s) or file URL');
        }
        const target = resolveCapabilityGuestBySender(event);
        const fetched = await fetchCapabilityResource(rawUrl, target.pageUrl);
        return {
          ok: true,
          value: {
            contentType: fetched.mime,
            base64: Buffer.from(fetched.bytes).toString('base64'),
          },
        };
      } catch (error) {
        return capabilityFailure(errorCode(error), errorMessage(error));
      }
    })();
  }

  function handleCapabilityPageCapture(
    event: unknown,
    _payload?: AnyRecord,
  ): Promise<EnvBrowserCapabilityResponse> {
    return (async () => {
      try {
        const target = resolveCapabilityGuestBySender(event);
        const shot = await captureGuestPage(target.guest);
        return { ok: true, value: shot };
      } catch (error) {
        return capabilityFailure(errorCode(error), errorMessage(error));
      }
    })();
  }

  function handleCapabilityDownloadsSave(payload: AnyRecord): Promise<EnvBrowserCapabilityResponse> {
    return (async () => {
      try {
        const saved = await saveCapabilityDownload(payload);
        return { ok: true, value: saved };
      } catch (error) {
        return capabilityFailure(errorCode(error), errorMessage(error));
      }
    })();
  }

  function dispatchCall(rawRequest: unknown): unknown {
    const request = readObject(rawRequest);
    if (!request) throw new Error('env-browser: request must be an object');
    const moduleName = request.module;
    const method = request.method;
    if (typeof moduleName !== 'string' || typeof method !== 'string') {
      throw new Error('env-browser: request module and method must be strings');
    }
    const args = Array.isArray(request.args) ? request.args : [];
    switch (moduleName) {
      case 'tabs':
        return tabsCall(method, args);
      case 'bookmarks':
        return bookmarksCall(method, args);
      case 'history':
        return historyCall(method, args);
      case 'passwords':
        return passwordsCall(method, args);
      case 'cookies':
        return cookiesCall(method, args);
      case 'capabilities':
        return capabilitiesCall(method, args);
      case 'ui':
        return uiCall(method, args);
      case 'app':
        return appCall(method, args);
      default:
        throw new Error(`env-browser: unknown module: ${moduleName}`);
    }
  }

  if (ipcMain && typeof ipcMain.handle === 'function') {
    ipcMain.handle(ENV_BROWSER_IPC.call, (event, request) => {
      assertBrowserSender(event);
      return dispatchCall(request);
    });
    ipcMain.handle(ENV_BROWSER_IPC.capRequest, (event, request) => {
      return handleCapabilityRequest(event, request);
    });
    ipcMain.handle(ENV_BROWSER_IPC.autofill, (event) => {
      return handleAutofillRequest(event);
    });
    ipcMain.handle(ENV_BROWSER_IPC.autofillSave, (event, payload) => {
      return handleSavePasswordRequest(event, payload);
    });
    ipcMain.handle(ENV_BROWSER_IPC.open, (event) => {
      assertAppSender(event);
      const opened = openWindow();
      return opened !== null || hasLiveWindow();
    });
    ipcMain.handle(ENV_BROWSER_IPC.status, (event) => {
      assertAppSender(event);
      return statusPayload();
    });
  }
  if (ipcMain && typeof ipcMain.on === 'function') {
    ipcMain.on(ENV_BROWSER_BOOTSTRAP_CHANNEL, (event, payload) => {
      let response: { scripts: string[] };
      try {
        response = handleGuestBootstrap(event, payload);
      } catch (error) {
        logCapability(`bootstrap failed: ${errorMessage(error)}`);
        response = { scripts: [] };
      }
      const record = readObject(event);
      if (record) {
        try {
          // ipcRenderer.sendSync blocks the guest preload until returnValue is set.
          record.returnValue = response;
        } catch {
          // Keep the returned value for test doubles with readonly events.
        }
      }
      return response;
    });
  }

  connectRuntime();

  let resolveReady: (() => void) | null = null;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const readiness = app && typeof app.whenReady === 'function' ? app.whenReady() : undefined;
  Promise.resolve(readiness).then(
    () => {
      appReady = true;
      installRequestDiagnostics();
      installThemeWatcher();
      connectRuntime();
      enabled = flag(ENV_BROWSER_UNIT, false);
      tryAutoUnlockVault();
      if (enabled) {
        maybeRegisterDefaultBrowser();
        const openOnStartup = value('env-browser.openOnStartup', true);
        if (pendingOpen || initialLaunch.request || (openOnStartup && !startupOpened)) {
          startupOpened = true;
          pendingOpen = false;
          openWindowInternal();
        }
        startAllBackgrounds();
      }
      if (resolveReady) {
        resolveReady();
        resolveReady = null;
      }
    },
    (error: unknown) => {
      logBrowser(`app readiness failed: ${errorMessage(error)}`);
      appReady = true;
      installThemeWatcher();
      connectRuntime();
      tryAutoUnlockVault();
      if (enabled) startAllBackgrounds();
      if (resolveReady) {
        resolveReady();
        resolveReady = null;
      }
    },
  );

  const controller: BrowserController = {
    root,
    openWindow,
    closeWindow,
    hasLiveWindow,
    getWindow: () => (hasLiveWindow() ? win : null),
    ready,
  };
  (globalThis as { __zcodeEnvBrowser?: BrowserController }).__zcodeEnvBrowser = controller;
  return controller;
}
