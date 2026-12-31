import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { flag, value } from '../../../src/payload-kit/flags.js';
import { buildModelCatalog } from '../../../src/payload-kit/model-catalog.js';
import { createCapabilityManager } from '../../env-kernel/lib/capability.js';
import {
  envPaths,
  isPathWithin,
  isSafeAbsolutePath,
  normalizeSafeRelativePath,
  resolvePackagePath,
  type EnvPaths,
} from '../../env-kernel/lib/paths.js';
import { writeJsonAtomic, type EnvFs } from '../../env-kernel/lib/store.js';
import {
  isJsonValue,
  isPlainObject,
  type CapabilityRecord,
  type CapabilityService,
  type CapabilitySetting,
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
  installCookieSyncBridge,
  urlMatchesCookieDomains,
  type CookieSyncBridge,
  type SyncCookieStore,
} from '../lib/cookie-sync.js';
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
  type CapabilityActionTrigger,
  type CapabilityManifest as RuntimeCapabilityManifest,
  type CapabilityRunAt,
  type CapabilityWorld,
  type PageInjection,
} from '../lib/capability-runtime.js';
import {
  addDownloadRecord,
  clearDownloadHistory,
  countSearchDownloads,
  filenameFromDownloadUrl,
  isHandoffEligibleDownloadUrl,
  parseDownloads,
  sanitizeDownloadFilename,
  searchDownloads,
  serializeDownloads,
  uniqueDownloadPath,
  updateDownloadRecord,
  type CreateDownloadInput,
  type DownloadRecord,
  type DownloadStatus,
  type UpdateDownloadPatch,
} from '../lib/downloads.js';
import {
  countSearchHistory,
  mergeImported,
  parseHistory,
  recordVisit,
  removeHistory,
  searchHistory,
  serializeHistory,
  type HistoryEntry,
} from '../lib/history.js';
import {
  buildPageBatchMessages,
  buildSelectionMessages,
  MAX_SELECTION_CHARS,
  MAX_TRANSLATION_BATCH_CHARS,
  MAX_TRANSLATION_SEGMENT_CHARS,
  MAX_TRANSLATION_SEGMENTS,
  maxTokensForTranslation,
  parsePageBatchResponse,
  parseSelectionResponse,
  parseTranslationSettings,
  shouldSkipPageTranslation,
  type TranslationSegment,
} from '../lib/translation.js';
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
import {
  createNodeVaultCrypto,
  createNodeWebAuthnCrypto,
  type NodeWebAuthnCryptoModule,
} from '../lib/node-crypto.js';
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
  WebAuthnError,
  appendPasskeyCredential,
  createEmptyPasskeyStore,
  createPasskey,
  getPasskeyAssertion,
  hostAllowedByDomainList,
  normalizeWebAuthnOrigin,
  parsePasskeyStore,
  replacePasskeyCredential,
  serializePasskeyStore,
  type PasskeyStore,
  type WebAuthnCryptoFacade,
} from '../lib/webauthn.js';
import {
  CAPABILITY_SCHEME,
  CAPABILITY_SCHEME_HOST,
  CAPABILITY_WORLD_ID,
  DEFAULT_BROWSER_PROFILE_ID,
  ENV_BROWSER_HANDOFF_ARG,
  ENV_BROWSER_IPC,
  ENV_BROWSER_UNIT,
  PAGE_EDIT_COMMANDS,
  type EnvBrowserCapabilityFailure,
  type EnvBrowserCapabilityRequest,
  type EnvBrowserCapabilityResponse,
  type EnvBrowserOpenSessionHandoff,
  type EnvBrowserPageContextMenu,
  type EnvBrowserProfileInfo,
  type EnvBrowserTabInfo,
  type EnvBrowserTabsPayload,
  type EnvBrowserTranslationResponse,
  type EnvBrowserTranslationState,
  type PageMenuContextType,
  type TranslationTabStatus,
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
  getType?(): string;
  getTitle?(): string;
  isDestroyed?(): boolean;
  loadURL?(url: string): unknown;
  reload?(): unknown;
  goBack?(): unknown;
  goForward?(): unknown;
  stop?(): unknown;
  cut?(): unknown;
  copy?(): unknown;
  paste?(): unknown;
  selectAll?(): unknown;
  executeJavaScript?(code: string, userGesture?: boolean): unknown;
  executeJavaScriptInIsolatedWorld?(
    worldId: number,
    scripts: Array<{ code: string }>,
    userGesture?: boolean,
  ): unknown;
  insertCSS?(css: string): unknown;
  setWindowOpenHandler?(handler: (details: unknown) => unknown): void;
  downloadURL?(url: string): unknown;
  getUserAgent?(): string;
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
  isFocused?(): boolean;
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
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
}

interface ElectronWebRequestLike {
  onCompleted?(filter: { urls: string[] }, listener: (details: unknown) => void): void;
  onErrorOccurred?(filter: { urls: string[] }, listener: (details: unknown) => void): void;
}

interface ElectronBrowserSessionLike {
  cookies?: ElectronCookiesLike;
  clearStorageData?(options?: unknown): Promise<unknown>;
  clearCache?(): Promise<unknown>;
  clearAuthCache?(): Promise<unknown>;
  fetch?(url: string, init?: unknown): Promise<unknown>;
  webRequest?: ElectronWebRequestLike;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
  getUserAgent?(): string;
  setDownloadPath?(path: string): unknown;
}

interface DownloadItemLike {
  getURL?(): string;
  getURLChain?(): string[];
  getFilename?(): string;
  getMimeType?(): string;
  getTotalBytes?(): number;
  getReceivedBytes?(): number;
  getSavePath?(): string;
  setSavePath?(path: string): void;
  getState?(): string;
  canResume?(): boolean;
  isPaused?(): boolean;
  pause?(): void;
  resume?(): void;
  cancel?(): void;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  once?(event: string, listener: (...args: unknown[]) => void): unknown;
}

interface HttpClientResponseLike {
  statusCode?: number;
  headers?: Record<string, unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

interface HttpClientRequestLike {
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  end?(data?: string): void;
  destroy?(): void;
  setTimeout?(ms: number, callback?: () => void): unknown;
}

interface DownloadHandoffDecision {
  accepted: boolean;
  fallback: boolean;
  message: string;
  handoffId: string;
  capabilityId: string;
}

interface ResolvedCapabilityService {
  service: CapabilityService;
  port: number;
  token: string;
  pid: number | null;
  pidAlive: boolean | null;
}

interface ElectronLike {
  app?: ElectronAppLike;
  ipcMain?: IpcMainLike;
  BrowserWindow?: new (options: Record<string, unknown>) => BrowserWindowLike;
  Menu?: { setApplicationMenu?(menu: unknown): unknown };
  dialog?: ElectronDialogLike;
  shell?: {
    openExternal?(url: string): unknown;
    openPath?(path: string): unknown;
    showItemInFolder?(path: string): unknown;
  };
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
  protocol?: { handle?(scheme: string, handler: (request: unknown) => unknown): unknown };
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
  aiConfigDir?: unknown;
  builtinProviderConfig?: unknown;
  zcodeDataDir?: unknown;
  translationSettingsFile?: unknown;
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
  profileId?: string;
}

interface BrowserProfile {
  id: string;
  name: string;
  color: string;
}

const DEFAULT_PROFILE_NAME = '默认配置';
const DEFAULT_PROFILE_COLOR = '#4099ff';
const PROFILE_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const PROFILE_COLORS = [
  '#4099ff',
  '#42c8c8',
  '#46bf72',
  '#ff8a30',
  '#ff5c5c',
  '#7b5ce5',
  '#a888f2',
  '#747474',
] as const;
const LEGACY_PROFILE_COLOR_MAP: Readonly<Record<string, string>> = {
  '#ef4444': '#ff5c5c',
  '#f97316': '#ff8a30',
  '#eab308': '#ff8a30',
  '#22c55e': '#46bf72',
  '#06b6d4': '#42c8c8',
  '#3b82f6': '#4099ff',
  '#8b5cf6': '#7b5ce5',
  '#ec4899': '#a888f2',
  '#64748b': '#747474',
};
const MAX_PROFILE_NAME_LENGTH = 40;

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_CAPABILITY_FILES = 100;
const MAX_CAPABILITY_TOTAL_BYTES = 1024 * 1024;
const MAX_CAPABILITY_FILE_BYTES = 256 * 1024;
const MAX_CAPABILITY_ICON_BYTES = 64 * 1024;
const MAX_SETTING_TEXT_LENGTH = 4096;
const MAX_SECRET_LENGTH = 8192;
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
  'downloads.handoff': 'downloads-handoff',
  'net.request': 'net',
  'ai.complete': 'ai',
  'assets.url': 'assets',
  'assets.source': 'assets',
  openExternal: 'open-external',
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

function containsControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 127) return true;
  }
  return false;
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

const ACTION_CONTEXT_STRING_KEYS = [
  'pageUrl',
  'frameUrl',
  'linkUrl',
  'linkText',
  'srcUrl',
  'mediaType',
  'selectionText',
] as const;
const ACTION_CONTEXT_TYPES = ['page', 'link', 'image', 'video', 'audio', 'selection', 'frame'];
const MAX_ACTION_CONTEXT_TEXT = 4096;

/** Keep only bounded plain values from a context-menu hit before it reaches an action script. */
function sanitizeActionContext(raw: unknown): Record<string, unknown> {
  const record = readObject(raw);
  const context: Record<string, unknown> = {};
  if (!record) return context;
  for (const key of ACTION_CONTEXT_STRING_KEYS) {
    const value = record[key];
    if (typeof value === 'string') context[key] = value.slice(0, MAX_ACTION_CONTEXT_TEXT);
  }
  if (typeof record.contextType === 'string' && ACTION_CONTEXT_TYPES.includes(record.contextType)) {
    context.contextType = record.contextType;
  }
  for (const key of ['x', 'y'] as const) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) context[key] = Math.round(value);
  }
  return context;
}

/**
 * Validate the UI slot that started an action. Only context-menu triggers carry
 * a page context; a trigger is always host supplied, never page supplied.
 */
function normalizeActionTrigger(raw: unknown): CapabilityActionTrigger | null {
  if (raw === undefined || raw === null) return null;
  const record = readObject(raw);
  const source = record ? record.source : undefined;
  if (source !== 'menu' && source !== 'toolbar' && source !== 'context-menu') {
    throw codedError('invalid-params', '能力动作来源无效');
  }
  let id: string | null = null;
  if (source !== 'menu') {
    const rawId = record ? record.id : undefined;
    if (typeof rawId !== 'string' || !SAFE_SEGMENT.test(rawId)) {
      throw codedError('invalid-params', '能力动作来源缺少有效标识');
    }
    id = rawId;
  }
  return {
    source,
    id,
    context: source === 'context-menu' ? sanitizeActionContext(record ? record.context : null) : null,
  };
}

const CONTEXT_MEDIA_TYPES: ReadonlySet<string> = new Set<PageMenuContextType>(['image', 'video', 'audio']);

function boundedText(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value.slice(0, MAX_ACTION_CONTEXT_TEXT) : '';
}

/**
 * Collapse Electron's context-menu params into the plain shape the window
 * renders. The click target decides the context type; an image wins over a
 * link because a linked image is both.
 */
function summarizeContextMenuParams(
  raw: unknown,
): Omit<EnvBrowserPageContextMenu, 'tabId' | 'webContentsId'> {
  const record = readObject(raw) ?? {};
  const mediaType = boundedText(record, 'mediaType');
  const linkUrl = boundedText(record, 'linkURL');
  const selectionText = boundedText(record, 'selectionText');
  let contextType: PageMenuContextType = 'page';
  if (CONTEXT_MEDIA_TYPES.has(mediaType)) contextType = mediaType as PageMenuContextType;
  else if (linkUrl) contextType = 'link';
  else if (selectionText) contextType = 'selection';
  const point = (key: string): number => {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0;
  };
  return {
    x: point('x'),
    y: point('y'),
    contextType,
    pageUrl: boundedText(record, 'pageURL'),
    frameUrl: boundedText(record, 'frameURL'),
    linkUrl,
    linkText: boundedText(record, 'linkText'),
    srcUrl: boundedText(record, 'srcURL'),
    mediaType,
    selectionText,
    isEditable: record.isEditable === true,
  };
}

// ---------------------------------------------------------------------------
// AI channels: read from the ZCode config files; keys stay in this process
// ---------------------------------------------------------------------------

interface AiChannel {
  id: string;
  label: string;
  models: string[];
  apiType: 'openai' | 'anthropic';
  baseUrl: string;
  apiKey: string;
  headers: Record<string, string>;
  /** Command GOAT only accepts explicit effort levels; `off` skips reasoning. */
  reasoningOff: boolean;
  /** Models whose ZCode config rule maps a reasoning level to `reasoning_effort`. */
  reasoningEffortModels?: ReadonlySet<string>;
  /** Set after the upstream rejects `reasoning_effort`, so later calls omit it. */
  reasoningEffortRejected?: boolean;
}

function objRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeAiApiType(raw: string): 'openai' | 'anthropic' | null {
  const value = raw.trim().toLowerCase();
  if (value === 'openai-chat-completions' || value === 'openai' || value === 'openai-completions') {
    return 'openai';
  }
  if (value === 'anthropic-messages' || value === 'anthropic') return 'anthropic';
  return null;
}

/** Start Plan and other plan endpoints are excluded from capability AI calls. */
function isPlanAiChannel(id: string, baseUrl: string): boolean {
  const lower = `${id} ${baseUrl}`.toLowerCase();
  return id.toLowerCase().includes('-plan') || lower.includes('zcode-plan');
}

function aiChannelHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function aiChannelHeaders(baseUrl: string): Record<string, string> {
  const headers: Record<string, string> = {};
  // OpenCode Go rejects chat requests without a session header on its canonical base URL.
  if (baseUrl.replace(/\/+$/, '') === 'https://opencode.ai/zen/go/v1') {
    aiSessionCounter += 1;
    headers['x-opencode-session'] =
      `zcode-browser-${Date.now().toString(36)}-${aiSessionCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return headers;
}

let aiSessionCounter = 0;

/** Template-based provider rules get their API type and base URL from the official catalog. */
function builtinApiCatalog(raw: unknown): {
  byTemplate: Map<string, { type: string; baseUrl: string }>;
  byProvider: Map<string, { type: string; baseUrl: string }>;
} {
  const byTemplate = new Map<string, { type: string; baseUrl: string }>();
  const byProvider = new Map<string, { type: string; baseUrl: string }>();
  const rules = objRecord(objRecord(objRecord(raw)?.config)?.providerConfigRules);
  const collect = (list: unknown, key: 'templateId' | 'providerId'): void => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const record = objRecord(item);
      if (!record) continue;
      const id = textOf(record[key]);
      const api = objRecord(objRecord(record.config)?.api);
      if (!id || !api) continue;
      const entry = { type: textOf(api.type), baseUrl: textOf(api.baseUrl) };
      if (key === 'templateId') byTemplate.set(id, entry);
      else byProvider.set(id, entry);
    }
  };
  collect(rules?.templateRules, 'templateId');
  collect(rules?.providerRules, 'providerId');
  return { byTemplate, byProvider };
}

/** Models whose rule maps a reasoning level to the OpenAI `reasoning_effort` field. */
function providerReasoningEffortModels(providerConfigRaw: unknown): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  const rules = objRecord(objRecord(objRecord(providerConfigRaw)?.config)?.modelConfigRules);
  if (!rules) return result;
  for (const listKey of ['providerModelRules', 'manualProviderModelRules']) {
    const list = rules[listKey];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const record = objRecord(item);
      if (!record) continue;
      const providerId = textOf(record.providerId);
      const modelId = textOf(record.modelId);
      if (!providerId || !modelId) continue;
      const optionSpecs = objRecord(objRecord(record.config)?.optionSpecs);
      const reasoningLevel = objRecord(optionSpecs?.reasoningLevel);
      const map = typeof reasoningLevel?.map === 'string' ? reasoningLevel.map : '';
      if (!map.includes('reasoning_effort')) continue;
      let models = result.get(providerId);
      if (!models) {
        models = new Set<string>();
        result.set(providerId, models);
      }
      models.add(modelId);
    }
  }
  return result;
}

function providerConfigAiChannels(providerConfigRaw: unknown, builtinRaw: unknown): AiChannel[] {
  const channels: AiChannel[] = [];
  const catalog = builtinApiCatalog(builtinRaw);
  const config = objRecord(objRecord(providerConfigRaw)?.config);
  if (!config) return channels;
  const modelsByProvider = new Map<string, string[]>();
  for (const provider of buildModelCatalog(providerConfigRaw).providers) {
    modelsByProvider.set(
      provider.providerId,
      provider.models.map((model) => model.modelId),
    );
  }
  const reasoningModelsByProvider = providerReasoningEffortModels(providerConfigRaw);
  const providerRules = objRecord(config.providerConfigRules)?.providerRules;
  if (!Array.isArray(providerRules)) return channels;
  for (const item of providerRules) {
    const record = objRecord(item);
    if (!record || record.enabled === false) continue;
    const providerId = textOf(record.providerId);
    if (!providerId) continue;
    const ruleConfig = objRecord(record.config) ?? {};
    const templateId = textOf(record.templateId);
    const api =
      objRecord(ruleConfig.api) ??
      (templateId ? catalog.byTemplate.get(templateId) : undefined) ??
      catalog.byProvider.get(providerId);
    if (!api) continue;
    const apiType = normalizeAiApiType(textOf(api.type));
    const baseUrl = textOf(api.baseUrl).trim();
    const apiKey = textOf(objRecord(ruleConfig.access)?.apiKey).trim();
    if (!apiType || !baseUrl || !apiKey || apiKey.startsWith('enc:')) continue;
    if (isPlanAiChannel(providerId, baseUrl)) continue;
    const models = modelsByProvider.get(providerId) ?? [];
    if (models.length === 0) continue;
    const reasoningEffortModels = reasoningModelsByProvider.get(providerId);
    channels.push({
      id: providerId,
      label: textOf(record.providerName) || providerId,
      models,
      apiType,
      baseUrl,
      apiKey,
      headers: aiChannelHeaders(baseUrl),
      reasoningOff: aiChannelHost(baseUrl) === 'api.commandcode.ai',
      ...(reasoningEffortModels && reasoningEffortModels.size > 0 ? { reasoningEffortModels } : {}),
    });
  }
  return channels;
}

function builtinConfigAiChannels(configRaw: unknown): AiChannel[] {
  const channels: AiChannel[] = [];
  const providers = objRecord(objRecord(configRaw)?.provider);
  if (!providers) return channels;
  for (const [key, value] of Object.entries(providers)) {
    const record = objRecord(value);
    if (!record || record.enabled === false) continue;
    if (record.systemDisabledReason !== undefined && record.systemDisabledReason !== null) continue;
    const options = objRecord(record.options) ?? {};
    const baseUrl = (textOf(options.baseURL) || textOf(options.baseUrl)).trim();
    const apiKey = textOf(options.apiKey).trim();
    if (!baseUrl || !apiKey || apiKey.startsWith('enc:')) continue;
    if (isPlanAiChannel(key, baseUrl)) continue;
    const apiType: 'openai' | 'anthropic' =
      textOf(record.kind).toLowerCase() === 'anthropic' ? 'anthropic' : 'openai';
    const modelMap = objRecord(record.models);
    const models = modelMap
      ? Object.entries(modelMap)
          .filter(([, model]) => objRecord(model)?.enabled !== false)
          .map(([id]) => id)
      : [];
    if (models.length === 0) continue;
    channels.push({
      id: key,
      label: textOf(record.name) || key,
      models,
      apiType,
      baseUrl,
      apiKey,
      headers: aiChannelHeaders(baseUrl),
      reasoningOff: aiChannelHost(baseUrl) === 'api.commandcode.ai',
    });
  }
  return channels;
}

interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function buildAiRequest(
  channel: AiChannel,
  model: string,
  messages: AiMessage[],
  maxTokens: number,
  temperature: number | undefined,
  options?: { reasoning?: 'off' },
): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  const base = channel.baseUrl.replace(/\/+$/, '');
  if (channel.apiType === 'anthropic') {
    const system = messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      messages: messages
        .filter((message) => message.role !== 'system')
        .map((message) => ({
          role: message.role === 'assistant' ? 'assistant' : 'user',
          content: message.content,
        })),
    };
    if (system) body.system = system;
    if (temperature !== undefined) body.temperature = temperature;
    return {
      url: `${base}/messages`,
      headers: {
        ...channel.headers,
        'content-type': 'application/json',
        'x-api-key': channel.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body,
    };
  }
  const body: Record<string, unknown> = { model, messages, max_tokens: maxTokens, stream: false };
  if (temperature !== undefined) body.temperature = temperature;
  const reasoningOff =
    channel.reasoningOff ||
    (options?.reasoning === 'off' &&
      !channel.reasoningEffortRejected &&
      channel.reasoningEffortModels?.has(model) === true);
  if (reasoningOff) body.reasoning_effort = 'off';
  return {
    url: `${base}/chat/completions`,
    headers: {
      ...channel.headers,
      'content-type': 'application/json',
      authorization: `Bearer ${channel.apiKey}`,
    },
    body,
  };
}

function extractAiCompletion(
  apiType: 'openai' | 'anthropic',
  raw: unknown,
): { text: string | null; finishReason: string | null } {
  const json = objRecord(raw);
  if (!json) return { text: null, finishReason: null };
  if (apiType === 'anthropic') {
    const content = Array.isArray(json.content) ? json.content : [];
    const parts = content
      .map((item) => objRecord(item))
      .filter(
        (item): item is Record<string, unknown> =>
          !!item && item.type === 'text' && typeof item.text === 'string',
      )
      .map((item) => item.text as string);
    return {
      text: parts.length > 0 ? parts.join('') : null,
      finishReason: typeof json.stop_reason === 'string' ? json.stop_reason : null,
    };
  }
  const choices = Array.isArray(json.choices) ? json.choices : [];
  const choice = objRecord(choices[0]);
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : null;
  const message = objRecord(choice?.message);
  if (!message) return { text: null, finishReason };
  if (typeof message.content === 'string') return { text: message.content, finishReason };
  if (Array.isArray(message.content)) {
    const parts = message.content
      .map((item) => objRecord(item))
      .filter((item): item is Record<string, unknown> => !!item && typeof item.text === 'string')
      .map((item) => item.text as string);
    return { text: parts.length > 0 ? parts.join('') : null, finishReason };
  }
  return { text: null, finishReason };
}

function extractAiText(apiType: 'openai' | 'anthropic', raw: unknown): string | null {
  return extractAiCompletion(apiType, raw).text;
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
    return [
      'bookmarks',
      'history',
      'downloads',
      'passwords',
      'capabilities',
      'cookies',
      'about',
      'settings',
      'newtab',
    ].includes(panel);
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
    profileId: tab.profileId ?? DEFAULT_BROWSER_PROFILE_ID,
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
  if (typeof record.profileId === 'string' && record.profileId.trim()) {
    tab.profileId = record.profileId.trim();
  }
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

interface PasskeyRequestHost {
  fs: MainFs;
  passkeysFile: string;
  stateDir: string;
  electron: ElectronLike | undefined;
  guests: ReadonlyMap<number, WebContentsLike>;
  knownGuestIds: ReadonlySet<number>;
  webAuthnCrypto: WebAuthnCryptoFacade;
  log: (message: string) => void;
}

function loadPasskeyStore(host: PasskeyRequestHost): PasskeyStore {
  try {
    if (!host.fs.existsSync(host.passkeysFile)) return createEmptyPasskeyStore();
    return parsePasskeyStore(host.fs.readFileSync(host.passkeysFile, 'utf8'));
  } catch (error) {
    host.log(`read passkeys failed: ${errorMessage(error)}`);
    return createEmptyPasskeyStore();
  }
}

function savePasskeyStore(host: PasskeyRequestHost, store: PasskeyStore): void {
  ensurePrivateDir(host.fs, host.stateDir);
  writeFileAtomic(host.fs, host.passkeysFile, serializePasskeyStore(store), 0o600);
}

function passkeyFailure(error: unknown): { ok: false; error: { name: string; message: string } } {
  const rawName =
    typeof error === 'object' && error !== null && 'name' in error
      ? (error as { name?: unknown }).name
      : undefined;
  const name =
    error instanceof WebAuthnError
      ? error.name
      : typeof rawName === 'string' && rawName.length > 0
        ? rawName
        : 'NotAllowedError';
  return { ok: false, error: { name, message: errorMessage(error) } };
}

function passkeyFrameUrl(event: unknown, guest: WebContentsLike): string {
  const eventRecord = readObject(event);
  const frame = eventRecord ? readObject(eventRecord.senderFrame) : null;
  const frameUrl = frame && typeof frame.url === 'string' ? frame.url.trim() : '';
  if (frameUrl.startsWith('http://') || frameUrl.startsWith('https://')) return frameUrl;
  try {
    const current = typeof guest.getURL === 'function' ? guest.getURL() : '';
    return typeof current === 'string' ? current : '';
  } catch {
    return '';
  }
}

function handlePasskeyRequest(host: PasskeyRequestHost, event: unknown, rawPayload: unknown): unknown {
  try {
    if (!flag(ENV_BROWSER_UNIT, false) || !value('env-browser.passkey', true)) {
      return { ok: false, error: { name: 'NotAllowedError', message: 'ZCode Browser 通行密钥未启用' } };
    }
    const senderId = senderIdOf(event);
    if (senderId === undefined) {
      return { ok: false, error: { name: 'NotAllowedError', message: 'unauthorized' } };
    }
    const guest = host.guests.get(senderId) ?? host.electron?.webContents?.fromId?.(senderId);
    const senderType = guest && typeof guest.getType === 'function' ? guest.getType() : '';
    // The official in-app browser pane also hosts its pages in webview guests.
    const trustedSender =
      host.guests.has(senderId) || host.knownGuestIds.has(senderId) || senderType === 'webview';
    if (!guest || !trustedSender) {
      return { ok: false, error: { name: 'NotAllowedError', message: 'unauthorized' } };
    }
    const originInfo = normalizeWebAuthnOrigin(passkeyFrameUrl(event, guest));
    if (!originInfo) {
      return { ok: false, error: { name: 'SecurityError', message: '当前页面不是安全上下文' } };
    }
    const passkeyDomains = String(value('env-browser.passkeyDomains', ''));
    if (!hostAllowedByDomainList(originInfo.hostname, passkeyDomains)) {
      return { ok: false, error: { name: 'NotAllowedError', message: '该网站不在通行密钥允许列表内' } };
    }
    const payload = readObject(rawPayload);
    const op = payload && typeof payload.op === 'string' ? payload.op : '';
    const options = payload ? readObject(payload.options) : null;
    if (!options) {
      return { ok: false, error: { name: 'DataError', message: '缺少通行密钥参数' } };
    }
    const store = loadPasskeyStore(host);
    if (op === 'create') {
      const created = createPasskey({
        origin: originInfo.origin,
        hostname: originInfo.hostname,
        options,
        credentials: store.credentials,
        crypto: host.webAuthnCrypto,
        now: Date.now(),
      });
      savePasskeyStore(host, appendPasskeyCredential(store, created.credential));
      host.log(`passkey registered rp=${created.credential.rpId} id=${created.credential.id.slice(0, 10)}…`);
      return { ok: true, credential: created.publicKeyCredential };
    }
    if (op === 'get') {
      const assertion = getPasskeyAssertion({
        origin: originInfo.origin,
        hostname: originInfo.hostname,
        options,
        credentials: store.credentials,
        crypto: host.webAuthnCrypto,
        now: Date.now(),
      });
      savePasskeyStore(host, replacePasskeyCredential(store, assertion.updated));
      host.log(
        `passkey asserted rp=${assertion.updated.rpId} id=${assertion.updated.id.slice(0, 10)}… count=${assertion.updated.signCount}`,
      );
      return { ok: true, credential: assertion.publicKeyCredential };
    }
    return { ok: false, error: { name: 'NotSupportedError', message: '不支持的通行密钥操作' } };
  } catch (error) {
    host.log(`passkey request failed: ${errorMessage(error)}`);
    return passkeyFailure(error);
  }
}

function installPasskeyIpc(ipcMain: IpcMainLike | undefined, host: PasskeyRequestHost): void {
  if (!ipcMain || typeof ipcMain.handle !== 'function') return;
  ipcMain.handle(ENV_BROWSER_IPC.passkey, (event, payload) => handlePasskeyRequest(host, event, payload));
}

/** Registers the passkey IPC in the ZCode main process, where the in-app browser webviews live. */
function installLauncherPasskeyIpc(host: PayloadHost, data: MainPayloadData): void {
  try {
    const path = host.require('node:path') as MainPath;
    const join = (...parts: string[]): string => path.join(...parts);
    const fs = host.require('node:fs') as MainFs;
    const crypto = host.require('node:crypto') as MainCrypto;
    const electron = readElectron(host);
    if (!electron?.ipcMain || typeof electron.ipcMain.handle !== 'function') return;
    const root = resolveRoot(host, rootOverride(data));
    const paths: EnvPaths = envPaths(root, join);
    const stateDir =
      typeof data.stateDir === 'string' && isSafeAbsolutePath(data.stateDir)
        ? data.stateDir
        : paths.stateDir('browser', 'personal');
    const passkeyHost: PasskeyRequestHost = {
      fs,
      passkeysFile: join(stateDir, 'passkeys.json'),
      stateDir,
      electron,
      guests: new Map<number, WebContentsLike>(),
      knownGuestIds: new Set<number>(),
      webAuthnCrypto: createNodeWebAuthnCrypto(crypto as unknown as NodeWebAuthnCryptoModule),
      log: (message: string): void => {
        appendLog(fs, join(root, 'apps', 'browser', 'logs', 'browser.log'), message);
      },
    };
    installPasskeyIpc(electron.ipcMain, passkeyHost);
  } catch {
    // The passkey IPC is optional; never block the launcher.
  }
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
    installLauncherPasskeyIpc(host, data);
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
  const passkeysFile = join(stateDir, 'passkeys.json');
  const capabilitySecretsFile = join(stateDir, 'capability-secrets.json');
  const rememberedUnlockFile = join(stateDir, 'passwords-unlock.json');
  const capabilityReloadFile = join(stateDir, 'capability-reload.json');
  // The UI window's localStorage lives under the per-runtime userData directory,
  // which is recreated whenever the runtime key changes; keep the theme preference
  // in the stable state directory instead.
  const themePreferenceFile = join(stateDir, 'theme-mode.json');
  const downloadsFile = join(stateDir, 'downloads.json');
  const browserSettingsFile = join(stateDir, 'browser-settings.json');
  const profilesFile = join(stateDir, 'profiles.json');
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
    if (readProcessEnv().ZCODE_BROWSER_REQUEST_DIAGNOSTICS !== '1') return;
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
  let capabilityListCache: ReturnType<typeof manager.listCapabilities> | null = null;
  let capabilityListSignature = '';

  // Each guest frame asks for capabilities synchronously at document-start and
  // again on dom-ready; re-reading every manifest from disk on those hot paths
  // stalls ZCode's main process while a page is loading. Cache the listing and
  // revalidate with the tiny active.json signature so external installs (the
  // kernel writes capability dirs behind our back) invalidate it as well.
  function capabilitySignature(): string {
    const dir = paths.capabilitiesDir('browser');
    let entries: string[] = [];
    try {
      if (!fs.existsSync(dir)) return '';
      entries = fs.readdirSync(dir).sort();
    } catch {
      return `!${Date.now()}`;
    }
    const parts: string[] = [];
    for (const name of entries) {
      try {
        const stat = fs.statSync(join(dir, name, 'active.json'));
        parts.push(`${name}:${stat.mtimeMs ?? 0}:${stat.size ?? 0}`);
      } catch {
        parts.push(`${name}:0`);
      }
    }
    return parts.join('|');
  }

  function listBrowserCapabilities(): ReturnType<typeof manager.listCapabilities> {
    const signature = capabilitySignature();
    if (capabilityListCache && capabilityListSignature === signature) return capabilityListCache;
    const result = manager.listCapabilities('browser');
    if (result.ok) {
      capabilityListCache = result;
      capabilityListSignature = signature;
    }
    return result;
  }

  function invalidateBrowserCapabilities(): void {
    capabilityListCache = null;
    capabilityListSignature = '';
  }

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
  const guestEmulatedTheme = new WeakMap<WebContentsLike, string>();
  const guestSentSiteTheme = new WeakMap<WebContentsLike, 'light' | 'dark'>();
  const pendingAuthRequests = new Map<string, (username?: string, password?: string) => void>();
  const pendingCertificateErrors = new Map<
    string,
    { key: string; wcId: number; tabId?: string; url: string }
  >();
  const approvedCertificateErrors = new Set<string>();
  let browserPromptSerial = 0;
  let browserAuthHandlersInstalled = false;
  let reloadPollTimer: ReturnType<typeof setInterval> | null = null;
  let lastReloadRequestRaw: string | null = null;
  let browserIpcPollTimer: ReturnType<typeof setInterval> | null = null;
  let sessionTabsPollTimer: ReturnType<typeof setInterval> | null = null;
  let lastSessionTabsRaw: string | null = null;
  let cookieSyncBridge: CookieSyncBridge | null = null;
  const pendingCookieSyncDomains = new Set<string>();
  let downloadRecords: DownloadRecord[] = [];
  let downloadsLoaded = false;
  const downloadHookPartitions = new Set<string>();
  const activeDownloadItems = new Map<string, DownloadItemLike>();
  const activeDownloadPaths = new Set<string>();
  const bypassHandoffUrls = new Map<string, number>();
  let downloadIdCounter = 0;
  const downloadHandlers = new Map<string, { version: string; handler: (request: unknown) => unknown }>();
  let browserSettings: { downloadDir: string } = { downloadDir: '' };
  let browserSettingsLoaded = false;
  let downloadPushTimer: ReturnType<typeof setTimeout> | null = null;

  function zcodeHostProcessRunning(): boolean {
    try {
      const pidFile = join(stateDir, 'cookie-sync', 'zcode-main.pid');
      if (!fs.existsSync(pidFile)) return false;
      const raw = fs.readFileSync(pidFile, 'utf8').trim();
      if (!/^\d+$/.test(raw)) return false;
      const pid = Number(raw);
      if (!Number.isSafeInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        const record = readObject(error);
        return record !== null && record.code === 'EPERM';
      }
    } catch {
      return false;
    }
  }

  function reloadGuestsForCookieDomains(): void {
    const domains = [...pendingCookieSyncDomains];
    pendingCookieSyncDomains.clear();
    if (domains.length === 0) return;
    for (const guest of guests.values()) {
      try {
        if (guest.isDestroyed?.()) continue;
        const url = typeof guest.getURL === 'function' ? (guest.getURL() ?? '') : '';
        if (!url || !urlMatchesCookieDomains(url, domains)) continue;
        guest.reload?.();
      } catch {
        // One guest failing to reload must not block the remaining tabs.
      }
    }
  }

  function scheduleCookieSyncReload(domains: string[]): void {
    // Only remember affected domains and refresh only while the window has
    // focus; reload-driven cookie churn cannot ping-pong between browsers.
    for (const domain of domains) {
      if (domain) pendingCookieSyncDomains.add(domain);
    }
    if (pendingCookieSyncDomains.size > 0 && win && win.isFocused?.() === true) {
      reloadGuestsForCookieDomains();
    }
  }

  function installStandaloneCookieSync(): void {
    if (cookieSyncBridge || data.standalone !== true) return;
    try {
      const sessionApi = electron?.session?.fromPartition?.(SHARED_COOKIE_PARTITION);
      const cookies = sessionApi?.cookies;
      if (!cookies || typeof cookies.set !== 'function' || typeof cookies.remove !== 'function') {
        return;
      }
      cookieSyncBridge = installCookieSyncBridge({
        fs,
        path: { join },
        stateDir,
        cookies: cookies as unknown as SyncCookieStore,
        role: 'standalone',
        peerRunning: zcodeHostProcessRunning,
        onRemoteChanges: scheduleCookieSyncReload,
        log: (message) => logBrowser(`cookie sync: ${message}`),
      });
    } catch (error) {
      logBrowser(`cookie sync setup failed: ${errorMessage(error)}`);
    }
  }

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
        if (themePreference === 'system') {
          applyEmulatedThemeToAllGuests();
          applySiteThemeToAllGuests();
        }
        broadcastCapabilityEvent('theme', { theme: currentEffectiveTheme() });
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
  // Account profiles
  // -------------------------------------------------------------------------

  let browserProfiles: BrowserProfile[] | null = null;

  function defaultProfileRecord(): BrowserProfile {
    return {
      id: DEFAULT_BROWSER_PROFILE_ID,
      name: DEFAULT_PROFILE_NAME,
      color: DEFAULT_PROFILE_COLOR,
    };
  }

  function normalizeProfileName(raw: unknown): string {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) throw new Error('配置名称不能为空');
    if (value.length > MAX_PROFILE_NAME_LENGTH) {
      throw new Error(`配置名称不能超过 ${MAX_PROFILE_NAME_LENGTH} 个字符`);
    }
    return value;
  }

  function normalizeProfileColor(raw: unknown, fallback: string): string {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!PROFILE_COLOR_PATTERN.test(value)) return fallback;
    const lower = value.toLowerCase();
    return LEGACY_PROFILE_COLOR_MAP[lower] ?? lower;
  }

  function normalizeStoredProfile(raw: unknown): BrowserProfile | null {
    const record = readObject(raw);
    if (!record) return null;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    if (!id || !SAFE_SEGMENT.test(id)) return null;
    const isDefault = id === DEFAULT_BROWSER_PROFILE_ID;
    let name = isDefault ? DEFAULT_PROFILE_NAME : '未命名配置';
    if (typeof record.name === 'string' && record.name.trim()) {
      name = record.name.trim().slice(0, MAX_PROFILE_NAME_LENGTH);
    }
    const color = normalizeProfileColor(record.color, isDefault ? DEFAULT_PROFILE_COLOR : PROFILE_COLORS[0]);
    return { id, name, color };
  }

  function ensureProfilesLoaded(): BrowserProfile[] {
    if (browserProfiles) return browserProfiles;
    const profiles: BrowserProfile[] = [];
    try {
      if (fs.existsSync(profilesFile)) {
        const parsed = readObject(JSON.parse(fs.readFileSync(profilesFile, 'utf8')));
        const list = parsed && Array.isArray(parsed.profiles) ? parsed.profiles : [];
        for (const item of list) {
          const profile = normalizeStoredProfile(item);
          if (!profile) continue;
          const existingIndex = profiles.findIndex((entry) => entry.id === profile.id);
          if (existingIndex >= 0) profiles[existingIndex] = profile;
          else profiles.push(profile);
        }
      }
    } catch (error) {
      logBrowser(`load profiles failed: ${errorMessage(error)}`);
    }
    const defaultIndex = profiles.findIndex((profile) => profile.id === DEFAULT_BROWSER_PROFILE_ID);
    if (defaultIndex < 0) {
      profiles.unshift(defaultProfileRecord());
    } else if (defaultIndex > 0) {
      profiles.unshift(profiles.splice(defaultIndex, 1)[0]!);
    }
    browserProfiles = profiles;
    return profiles;
  }

  function saveProfiles(nextProfiles: BrowserProfile[]): void {
    ensurePrivateDir(fs, stateDir);
    writeFileAtomic(
      fs,
      profilesFile,
      `${JSON.stringify({ schemaVersion: 1, profiles: nextProfiles }, null, 2)}\n`,
      0o600,
    );
    browserProfiles = nextProfiles;
  }

  function partitionForProfileId(profileId: string): string {
    return profileId === DEFAULT_BROWSER_PROFILE_ID
      ? SHARED_COOKIE_PARTITION
      : `persist:zcode-env-browser-profile-${profileId}`;
  }

  function profileView(profile: BrowserProfile): EnvBrowserProfileInfo {
    return {
      id: profile.id,
      name: profile.name,
      color: profile.color,
      isDefault: profile.id === DEFAULT_BROWSER_PROFILE_ID,
      partition: partitionForProfileId(profile.id),
    };
  }

  function findProfile(raw: unknown): BrowserProfile | undefined {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id) return undefined;
    return ensureProfilesLoaded().find((profile) => profile.id === id);
  }

  function requireProfile(raw: unknown): BrowserProfile {
    const id = typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : DEFAULT_BROWSER_PROFILE_ID;
    const profile = findProfile(id);
    if (!profile) throw new Error('账号配置不存在');
    return profile;
  }

  function profilesCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'list':
        return { ok: true, profiles: ensureProfilesLoaded().map(profileView) };
      case 'create': {
        const input = readObject(args[0]) ?? {};
        const profiles = ensureProfilesLoaded();
        const name = normalizeProfileName(input.name);
        const fallbackColor = PROFILE_COLORS[profiles.length % PROFILE_COLORS.length]!;
        const color = normalizeProfileColor(input.color, fallbackColor);
        let id = '';
        do {
          id = `p-${crypto.randomBytes(4).toString('hex')}`;
        } while (profiles.some((profile) => profile.id === id));
        const profile: BrowserProfile = { id, name, color };
        saveProfiles([...profiles, profile]);
        installDownloadHook();
        return { ok: true, profile: profileView(profile) };
      }
      case 'rename': {
        const id = nonEmptyString(args[0], 'profile id');
        const profiles = ensureProfilesLoaded();
        const profile = requireProfile(id);
        const name = normalizeProfileName(args[1]);
        const updated: BrowserProfile = { ...profile, name };
        saveProfiles(profiles.map((entry) => (entry.id === profile.id ? updated : entry)));
        return { ok: true, profile: profileView(updated) };
      }
      case 'setColor': {
        const id = nonEmptyString(args[0], 'profile id');
        const profiles = ensureProfilesLoaded();
        const profile = requireProfile(id);
        const rawColor = typeof args[1] === 'string' ? args[1].trim() : '';
        if (!PROFILE_COLOR_PATTERN.test(rawColor)) throw new Error('颜色格式无效');
        const color = normalizeProfileColor(rawColor, profile.color);
        const updated: BrowserProfile = { ...profile, color };
        saveProfiles(profiles.map((entry) => (entry.id === profile.id ? updated : entry)));
        return { ok: true, profile: profileView(updated) };
      }
      case 'remove':
        return (async () => {
          const id = nonEmptyString(args[0], 'profile id');
          const profile = requireProfile(id);
          if (profile.id === DEFAULT_BROWSER_PROFILE_ID) throw new Error('默认配置不可删除');
          const profiles = ensureProfilesLoaded();
          let removedTabs = 0;
          for (const tab of [...tabs]) {
            if (tab.owner === 'session') continue;
            if ((tab.profileId ?? DEFAULT_BROWSER_PROFILE_ID) === profile.id) {
              const guest = guestForTab(tab.id);
              closeTab(tab.id);
              try {
                guest?.destroy?.();
              } catch {
                // The renderer may already have destroyed the guest webview.
              }
              removedTabs += 1;
            }
          }
          const sessionApi = electron?.session?.fromPartition?.(partitionForProfileId(profile.id));
          if (sessionApi?.clearStorageData) await sessionApi.clearStorageData();
          if (sessionApi?.clearCache) await sessionApi.clearCache();
          if (sessionApi?.clearAuthCache) await sessionApi.clearAuthCache();
          const sessionData =
            electron?.app?.getPath?.('sessionData') || electron?.app?.getPath?.('userData') || '';
          if (isSafeAbsolutePath(sessionData)) {
            const partitionsRoot = join(sessionData, 'Partitions');
            const dirName = partitionForProfileId(profile.id).replace(/^persist:/, '');
            const target = join(partitionsRoot, dirName);
            if (target !== partitionsRoot && isPathWithin(partitionsRoot, target)) {
              fs.rmSync(target, { recursive: true, force: true });
            }
          }
          const backupRoot = cookiesBackupRoot();
          const profileBackups = join(backupRoot, 'profiles', profile.id);
          if (profileBackups !== backupRoot && isPathWithin(backupRoot, profileBackups)) {
            fs.rmSync(profileBackups, { recursive: true, force: true });
          }
          saveProfiles(profiles.filter((entry) => entry.id !== profile.id));
          return { ok: true, removedTabs };
        })();
      case 'availableForUrl':
        return (async () => {
          const rawUrl = typeof args[0] === 'string' ? args[0].trim() : '';
          let host = '';
          try {
            const parsed = new URL(rawUrl);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
              return { ok: true, matches: [] };
            }
            host = parsed.hostname.toLowerCase().replace(/^\.+|\.+$/g, '');
          } catch {
            return { ok: true, matches: [] };
          }
          if (!host) return { ok: true, matches: [] };
          const matches: string[] = [];
          for (const profile of ensureProfilesLoaded()) {
            try {
              const sessionApi = electron?.session?.fromPartition?.(partitionForProfileId(profile.id));
              const raw = await sessionApi?.cookies?.get({});
              if (!Array.isArray(raw)) continue;
              const hasCookie = raw.some((entry) => {
                const cookie = normalizeCookieRecord(entry);
                return !!cookie && cookieMatchesHost(cookie, host);
              });
              if (hasCookie) matches.push(profile.id);
            } catch {
              // A missing profile session simply has no saved cookies.
            }
          }
          return { ok: true, matches };
        })();
      default:
        throw new Error(`env-browser: unknown profiles method: ${method}`);
    }
  }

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
        const item: StoredTab = {
          id: tab.id,
          url: tab.url,
          title: tab.title,
          profileId: tab.profileId ?? DEFAULT_BROWSER_PROFILE_ID,
        };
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
        const storedProfile = findProfile(tab.profileId);
        const info: EnvBrowserTabInfo = {
          id: tab.id,
          url: tab.url,
          title: tab.title,
          owner: 'user',
          loading: false,
          profileId: storedProfile ? storedProfile.id : DEFAULT_BROWSER_PROFILE_ID,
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
    const requestedProfile =
      typeof input?.profileId === 'string' && input.profileId.trim() ? input.profileId.trim() : undefined;
    let profileId = DEFAULT_BROWSER_PROFILE_ID;
    if (requestedProfile !== undefined) {
      const profile = findProfile(requestedProfile);
      if (!profile) throw new Error(`env-browser: profile not found: ${requestedProfile}`);
      profileId = profile.id;
    } else {
      const active = activeTabId ? findTab(activeTabId) : undefined;
      if (active?.profileId && findProfile(active.profileId)) profileId = active.profileId;
    }
    const tab: EnvBrowserTabInfo = {
      id: newTabId(),
      url: rawUrl,
      title: '',
      owner: 'user' as const,
      loading: false,
      profileId,
    };
    tabs.push(tab);
    if (input?.activate !== false) activeTabId = tab.id;
    sendTabsChanged();
    persistTabs();
    return cloneTab(tab);
  }

  function setTabProfile(id: string, rawProfileId: unknown): EnvBrowserTabInfo {
    const tab = findTab(id);
    if (!tab) throw new Error(`env-browser: tab not found: ${id}`);
    if (tab.owner === 'session') throw codedError('session-tab', 'env-browser: 会话标签不可切换配置');
    const profile = requireProfile(rawProfileId);
    if ((tab.profileId ?? DEFAULT_BROWSER_PROFILE_ID) === profile.id) return cloneTab(tab);
    tab.profileId = profile.id;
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
    translationStates.delete(id);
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
      if (guestReady.has(wcId)) {
        injectCapabilitiesForGuest(guest, wcId, id);
        sendSiteThemeToGuest(guest);
      }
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
    translationStates.clear();
    tabToWc.clear();
    wcToTab.clear();
    guests.clear();
    guestByTab.clear();
    registeredGuests.clear();
    knownGuestIds.clear();
    guestReady.clear();
    capabilityGrants.clear();
    cancelBrowserPrompts();
  }

  function nextBrowserPromptId(prefix: string): string {
    browserPromptSerial += 1;
    return `${prefix}:${Date.now().toString(36)}:${browserPromptSerial.toString(36)}`;
  }

  function sendToBrowserWindow(channel: string, payload: unknown): boolean {
    const target = win;
    if (!target || (typeof target.isDestroyed === 'function' && target.isDestroyed())) return false;
    const contents = target.webContents;
    if (!contents || typeof contents.send !== 'function') return false;
    try {
      contents.send(channel, payload);
      return true;
    } catch {
      return false;
    }
  }

  function cancelBrowserPrompts(): void {
    for (const callback of pendingAuthRequests.values()) {
      try {
        callback();
      } catch {
        // The request may already be finished.
      }
    }
    pendingAuthRequests.clear();
    pendingCertificateErrors.clear();
    approvedCertificateErrors.clear();
  }

  function webContentsIdOf(value: unknown): number | undefined {
    const record = readObject(value);
    return record && typeof record.id === 'number' ? record.id : undefined;
  }

  function isManagedGuest(wcId: number): boolean {
    return knownGuestIds.has(wcId) || guests.has(wcId) || wcToTab.has(wcId);
  }

  function certificateErrorKey(rawUrl: string, error: string, certificate: unknown): string {
    let origin = rawUrl;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.origin && parsed.origin !== 'null') origin = parsed.origin;
    } catch {
      // Keep the raw URL when it cannot be parsed.
    }
    const record = readObject(certificate);
    const data = record && typeof record.data === 'string' ? record.data : '';
    let fingerprint = '';
    if (data) {
      try {
        fingerprint = crypto.createHash('sha256').update(data).digest('hex');
      } catch {
        fingerprint = '';
      }
    }
    return `${origin}|${error}|${fingerprint}`;
  }

  function respondToAuthPrompt(args: unknown[]): unknown {
    const requestId = typeof args[0] === 'string' ? args[0] : '';
    const pending = pendingAuthRequests.get(requestId);
    if (!pending) return { ok: false };
    pendingAuthRequests.delete(requestId);
    const credentials = readObject(args[1]);
    if (credentials && typeof credentials.username === 'string' && typeof credentials.password === 'string') {
      pending(credentials.username, credentials.password);
    } else {
      pending();
    }
    return { ok: true };
  }

  function resolveCertificatePrompt(args: unknown[]): unknown {
    const requestId = typeof args[0] === 'string' ? args[0] : '';
    const proceed = args[1] === true;
    const pending = pendingCertificateErrors.get(requestId);
    if (!pending) return { ok: false };
    pendingCertificateErrors.delete(requestId);
    if (!proceed) return { ok: true, proceeded: false };
    approvedCertificateErrors.add(pending.key);
    const guest = guests.get(pending.wcId);
    try {
      if (guest && typeof guest.loadURL === 'function' && pending.url) {
        const loading = guest.loadURL(pending.url);
        if (loading && typeof (loading as Promise<unknown>).catch === 'function') {
          void (loading as Promise<unknown>).catch(() => {});
        }
      } else if (guest && typeof guest.reload === 'function') {
        guest.reload();
      }
    } catch {
      // Ignore retry failures; the tab stays on the failed load.
    }
    if (pending.tabId) updateTab(pending.tabId, { url: pending.url, loading: true });
    return { ok: true, proceeded: true };
  }

  function installBrowserAuthHandlers(): void {
    if (browserAuthHandlersInstalled || !app || typeof app.on !== 'function') return;
    browserAuthHandlersInstalled = true;
    app.on('login', (...args: unknown[]) => {
      if (!enabled) return;
      const contents = args[1];
      const wcId = webContentsIdOf(contents);
      if (wcId === undefined || !isManagedGuest(wcId)) return;
      const event = readObject(args[0]);
      if (event && typeof event.preventDefault === 'function') {
        (event.preventDefault as () => void)();
      }
      const callback =
        typeof args[4] === 'function' ? (args[4] as (username?: string, password?: string) => void) : null;
      if (!callback) return;
      const details = readObject(args[2]) ?? {};
      const authInfo = readObject(args[3]) ?? {};
      const url = typeof details.url === 'string' ? details.url : '';
      const requestId = nextBrowserPromptId('auth');
      const tabId = wcToTab.get(wcId);
      const sent = sendToBrowserWindow(ENV_BROWSER_IPC.authRequest, {
        id: requestId,
        ...(tabId ? { tabId } : {}),
        url,
        host: typeof authInfo.host === 'string' ? authInfo.host : '',
        ...(typeof authInfo.port === 'number' ? { port: authInfo.port } : {}),
        realm: typeof authInfo.realm === 'string' ? authInfo.realm : '',
        scheme: typeof authInfo.scheme === 'string' ? authInfo.scheme : '',
        isProxy: authInfo.isProxy === true,
      });
      if (!sent) {
        try {
          callback();
        } catch {
          // The request may already be finished.
        }
        return;
      }
      pendingAuthRequests.set(requestId, callback);
    });
    app.on('certificate-error', (...args: unknown[]) => {
      if (!enabled) return;
      const contents = args[1];
      const wcId = webContentsIdOf(contents);
      if (wcId === undefined || !isManagedGuest(wcId)) return;
      const event = readObject(args[0]);
      if (event && typeof event.preventDefault === 'function') {
        (event.preventDefault as () => void)();
      }
      const callback = typeof args[5] === 'function' ? (args[5] as (trusted?: boolean) => void) : null;
      if (!callback) return;
      const url = typeof args[2] === 'string' ? args[2] : '';
      const error = typeof args[3] === 'string' ? args[3] : '';
      const key = certificateErrorKey(url, error, args[4]);
      if (approvedCertificateErrors.has(key)) {
        callback(true);
        return;
      }
      callback(false);
      for (const pending of pendingCertificateErrors.values()) {
        if (pending.key === key) return;
      }
      const certificate = readObject(args[4]) ?? {};
      const tabId = wcToTab.get(wcId);
      const requestId = nextBrowserPromptId('cert');
      const sent = sendToBrowserWindow(ENV_BROWSER_IPC.certificateError, {
        id: requestId,
        ...(tabId ? { tabId } : {}),
        url,
        error,
        ...(typeof certificate.subjectName === 'string' ? { subjectName: certificate.subjectName } : {}),
        ...(typeof certificate.issuerName === 'string' ? { issuerName: certificate.issuerName } : {}),
      });
      if (sent) pendingCertificateErrors.set(requestId, { key, wcId, ...(tabId ? { tabId } : {}), url });
    });
  }

  function recordHistoryVisit(rawUrl: string, title?: string): void {
    try {
      const url = rawUrl.trim();
      if (!url) return;
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:') {
        return;
      }
      const entries = readHistoryOrNull();
      if (entries === null) return;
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
      // A new document may run in a fresh renderer; forget the last emulated
      // value so dom-ready re-applies prefers-color-scheme emulation.
      guestEmulatedTheme.delete(guest);
      const nextUrl = currentUrl(event, url);
      const tabId = tabIdFor();
      if (tabId) resetTranslationState(tabId);
      if (tabId && nextUrl) {
        updateTab(tabId, { url: nextUrl, loading: false });
        recordHistoryVisit(nextUrl, findTab(tabId)?.title);
      } else if (nextUrl) {
        recordHistoryVisit(nextUrl);
      }
      if (nextUrl) insertDocumentStartStyles(guest, wcId, nextUrl);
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
    const recentConsoleLogs = new Map<string, number>();
    let consoleWindowStartedAt = 0;
    let consoleWindowCount = 0;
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
      // Live pages repeat the same warnings every frame; each write is a sync
      // disk hit on ZCode's main process, so dedupe bursts and cap the rate.
      const now = Date.now();
      const key = `${level}|${source.slice(0, 160)}|${line}|${message.slice(0, 300)}`;
      const previous = recentConsoleLogs.get(key);
      if (previous !== undefined && now - previous < 2000) return;
      if (recentConsoleLogs.size >= 200) recentConsoleLogs.clear();
      recentConsoleLogs.set(key, now);
      if (now - consoleWindowStartedAt >= 1000) {
        consoleWindowStartedAt = now;
        consoleWindowCount = 0;
      }
      if (consoleWindowCount >= 30) return;
      consoleWindowCount += 1;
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
      applyEmulatedThemeToGuest(guest);
      sendSiteThemeToGuest(guest);
    });
    on('context-menu', (event, params) => {
      forwardPageContextMenu(event, wcId, tabIdFor(), params);
    });
    on('destroyed', () => {
      cleanupGuest(wcId);
    });
    applyEmulatedThemeToGuest(guest);
  }

  /**
   * Replace the guest's native context menu with the browser's own: the window
   * draws built-in entries plus capability contributions at the click point.
   * Without a live window the native menu is left alone.
   */
  function forwardPageContextMenu(
    event: unknown,
    wcId: number,
    tabId: string | undefined,
    params: unknown,
  ): void {
    const contents =
      win && !(typeof win.isDestroyed === 'function' && win.isDestroyed()) ? win.webContents : null;
    if (!contents || typeof contents.send !== 'function') return;
    const record = readObject(event);
    if (record && typeof record.preventDefault === 'function') record.preventDefault();
    const payload: EnvBrowserPageContextMenu = {
      tabId: tabId ?? '',
      webContentsId: wcId,
      ...summarizeContextMenuParams(params),
    };
    contents.send(ENV_BROWSER_IPC.pageContextMenu, payload);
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
    runAtFilter?: CapabilityRunAt | CapabilityRunAt[],
    guestId?: number,
    options: { topFrame?: boolean } = {},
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
      if (
        runAtFilter !== undefined &&
        (Array.isArray(runAtFilter) ? !runAtFilter.includes(runAt) : runAt !== runAtFilter)
      ) {
        continue;
      }
      // Sub-frames (bootstrap request with top: false) only get allFrames entries.
      if (options.topFrame === false && page.allFrames !== true) continue;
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
        injection = buildPageInjection(runtimeManifest, entry, jsText ?? '', cssText ?? '', {
          token,
          assetBase: capabilitySchemeBase(cap),
        });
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
      listResult = listBrowserCapabilities();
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
      // document-start entries ran through the preload bootstrap; only later runAt values remain.
      const prepared = preparePageInjections(
        cap,
        guestUrl,
        `wc=${wcId}`,
        ['document_end', 'document_idle'],
        wcId,
      );
      for (const item of prepared) {
        const label = `inject capability=${cap.id} version=${cap.version} page=${item.pageIndex} url=${guestUrl || '(unknown)'} wc=${wcId}`;
        executePreparedInjection(guest, item, label);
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

  /** Run one prepared script in its own world: isolated world when the guest supports it. */
  function executePreparedInjection(
    guest: WebContentsLike,
    item: PreparedPageInjection,
    label: string,
  ): void {
    try {
      let result: unknown;
      if (item.world === 'isolated' && typeof guest.executeJavaScriptInIsolatedWorld === 'function') {
        result = guest.executeJavaScriptInIsolatedWorld(
          CAPABILITY_WORLD_ID,
          [{ code: item.javascript }],
          true,
        );
      } else if (typeof guest.executeJavaScript === 'function') {
        result = guest.executeJavaScript(item.javascript, true);
      } else {
        logCapability(`inject skipped (no executeJavaScript) ${label}`);
        return;
      }
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        void (result as Promise<unknown>).catch((error: unknown) => {
          logCapability(`inject execute failed ${label}: ${errorMessage(error)}`);
        });
      }
      logCapability(label);
    } catch (error) {
      logCapability(`inject execute failed ${label}: ${errorMessage(error)}`);
    }
  }

  /**
   * Apply document-start styles as soon as a navigation commits. insertCSS is
   * privileged so it still applies on pages whose CSP would block <style>.
   */
  function insertDocumentStartStyles(guest: WebContentsLike, wcId: number, url: string): void {
    if (typeof guest.insertCSS !== 'function') return;
    let listResult;
    try {
      listResult = listBrowserCapabilities();
    } catch (error) {
      logCapability(`inject list failed: ${errorMessage(error)}`);
      return;
    }
    if (!listResult.ok) return;
    for (const cap of listResult.capabilities) {
      if (!cap.enabled) continue;
      const pages = cap.manifest.page;
      if (!Array.isArray(pages) || pages.length === 0) continue;
      const prepared = preparePageInjections(cap, url, `wc=${wcId} document-start`, 'document_start');
      for (const item of prepared) {
        if (!item.css) continue;
        const label = `inject css capability=${cap.id} version=${cap.version} page=${item.pageIndex} url=${url || '(unknown)'} wc=${wcId}`;
        try {
          const result = guest.insertCSS(item.css);
          if (result && typeof (result as Promise<unknown>).catch === 'function') {
            void (result as Promise<unknown>).catch((error: unknown) => {
              logCapability(`inject css failed ${label}: ${errorMessage(error)}`);
            });
          }
          logCapability(label);
        } catch (error) {
          logCapability(`inject css failed ${label}: ${errorMessage(error)}`);
        }
      }
    }
  }

  function handleGuestBootstrap(
    event: unknown,
    rawPayload: unknown,
  ): { scripts: string[]; mainScripts: string[]; siteTheme?: 'light' | 'dark'; passkey?: boolean } {
    const empty = { scripts: [], mainScripts: [] };
    const senderId = senderIdOf(event);
    if (senderId === undefined || (!guests.has(senderId) && !knownGuestIds.has(senderId))) {
      return empty;
    }
    const record = readObject(rawPayload);
    const rawUrl = record && typeof record.url === 'string' ? record.url.trim() : '';
    const topFrame = !record || record.top !== false;
    if (!rawUrl || rawUrl.toLowerCase() === 'about:blank') return empty;
    if (!isAllowedTabProtocol(rawUrl)) return empty;
    const siteTheme = currentEffectiveTheme();
    let listResult;
    try {
      listResult = listBrowserCapabilities();
    } catch (error) {
      logCapability(`bootstrap list failed: ${errorMessage(error)}`);
      return empty;
    }
    if (!listResult.ok) {
      logCapability(`bootstrap list failed: ${listResult.message}`);
      return empty;
    }
    const scripts: string[] = [];
    const mainScripts: string[] = [];
    let totalChars = 0;
    for (const cap of listResult.capabilities) {
      if (!cap.enabled) continue;
      const prepared = preparePageInjections(
        cap,
        rawUrl,
        `wc=${senderId} bootstrap`,
        'document_start',
        senderId,
        { topFrame },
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
          return { scripts, mainScripts, siteTheme };
        }
        totalChars += length;
        if (item.world === 'main') mainScripts.push(item.javascript);
        else scripts.push(item.javascript);
      }
    }
    const passkeyEnabled = flag(ENV_BROWSER_UNIT, false) && value('env-browser.passkey', true);
    return passkeyEnabled
      ? { scripts, mainScripts, siteTheme, passkey: true }
      : { scripts, mainScripts, siteTheme };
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

  function profileSession(profileId: string): ElectronBrowserSessionLike {
    const sessionApi = electron?.session?.fromPartition?.(partitionForProfileId(profileId));
    if (!sessionApi || !sessionApi.cookies) throw new Error('账号配置会话不可用');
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

  function cookieMatchesHost(cookie: ElectronCookieRecord, host: string): boolean {
    const target = host
      .trim()
      .toLowerCase()
      .replace(/^\.+|\.+$/g, '');
    if (!target) return false;
    const rawDomain = (cookie.domain || '').trim().toLowerCase();
    const cookieHost = rawDomain.replace(/^\.+|\.+$/g, '');
    if (!cookieHost) return false;
    if (cookieHost === target) return true;
    const domainCookie = cookie.hostOnly !== true && rawDomain.startsWith('.');
    return domainCookie && target.endsWith(`.${cookieHost}`);
  }

  async function readProfileCookies(profileId: string): Promise<ElectronCookieRecord[]> {
    const sessionApi = profileSession(profileId);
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

  async function setProfileCookie(profileId: string, details: ElectronCookieSetDetails): Promise<void> {
    await profileSession(profileId).cookies!.set(details);
  }

  async function flushProfileCookies(profileId: string): Promise<void> {
    try {
      await profileSession(profileId).cookies!.flushStore?.();
    } catch {
      // Flush is best-effort; Chromium also commits after cookie mutations settle.
    }
  }

  async function clearProfileCookies(profileId: string): Promise<void> {
    const sessionApi = profileSession(profileId);
    if (typeof sessionApi.clearStorageData === 'function') {
      await sessionApi.clearStorageData({ storages: ['cookies'] });
      return;
    }
    const cookies = await readProfileCookies(profileId);
    for (const cookie of cookies) {
      try {
        await sessionApi.cookies!.remove(cookieRemovalUrl(cookie), cookie.name);
      } catch {
        // Skip cookies that vanish concurrently.
      }
    }
  }

  function parseNetscapeCookieText(text: string): ElectronCookieRecord[] {
    const cookies: ElectronCookieRecord[] = [];
    for (const rawLine of String(text || '').split(/\r?\n/)) {
      let line = rawLine.replace(/\r$/u, '');
      if (!line.trim()) continue;
      let httpOnly = false;
      if (line.startsWith('#HttpOnly_')) {
        httpOnly = true;
        line = line.slice('#HttpOnly_'.length);
      } else if (line.startsWith('#')) {
        continue;
      }
      const parts = line.split('\t');
      if (parts.length < 7) continue;
      const domainRaw = parts[0]!.trim();
      const includeSubdomains = parts[1]!.trim().toUpperCase() === 'TRUE';
      const pathRaw = parts[2]!.trim();
      const secure = parts[3]!.trim().toUpperCase() === 'TRUE';
      const expiresRaw = parts[4]!.trim();
      const name = parts[5]!.trim();
      if (!domainRaw || !name) continue;
      const domain = includeSubdomains && !domainRaw.startsWith('.') ? `.${domainRaw}` : domainRaw;
      const cookie: ElectronCookieRecord = {
        name,
        value: parts.slice(6).join('\t'),
        domain,
        path: pathRaw.startsWith('/') ? pathRaw : '/',
        secure,
        httpOnly,
      };
      const expires = Number(expiresRaw);
      if (Number.isFinite(expires) && expires > 0) cookie.expirationDate = expires;
      cookies.push(cookie);
    }
    return cookies;
  }

  function parseCookieImportText(text: string): ElectronCookieRecord[] {
    const raw = typeof text === 'string' ? text.trim() : '';
    if (!raw) throw new Error('导入内容为空');
    if (raw.startsWith('{') || raw.startsWith('[')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error('Cookie JSON 格式无效');
      }
      const record = readObject(parsed);
      const list = Array.isArray(parsed)
        ? parsed
        : record && Array.isArray(record.cookies)
          ? record.cookies
          : null;
      if (!list) throw new Error('Cookie JSON 缺少 cookies 数组');
      const cookies: ElectronCookieRecord[] = [];
      for (const item of list) {
        const cookie = normalizeCookieRecord(item);
        if (cookie) cookies.push(cookie);
      }
      return cookies;
    }
    return parseNetscapeCookieText(raw);
  }

  function cookieKeyOf(cookie: { domain?: string; path?: string; name?: string }): {
    domain: string;
    path: string;
    name: string;
  } {
    const domain = (cookie.domain || '').trim().toLowerCase();
    const path = cookie.path && cookie.path.startsWith('/') ? cookie.path : '/';
    const name = (cookie.name || '').trim();
    return { domain, path, name };
  }

  function findMatchingCookie(
    cookies: readonly ElectronCookieRecord[],
    key: { domain: string; path: string; name: string },
  ): ElectronCookieRecord | undefined {
    return cookies.find((cookie) => {
      const current = cookieKeyOf(cookie);
      return current.domain === key.domain && current.path === key.path && current.name === key.name;
    });
  }

  function normalizeCookieInput(raw: unknown, action: string): ElectronCookieRecord {
    const record = readObject(raw);
    if (!record) throw new Error(`${action}需要 Cookie 数据`);
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name) throw new Error('Cookie 名称不能为空');
    const rawHost =
      typeof record.domain === 'string' ? record.domain : typeof record.host === 'string' ? record.host : '';
    const host = rawHost.trim().toLowerCase();
    const cleanHost = host.replace(/^\.+/, '');
    if (!cleanHost || !/^[a-z0-9.-]+$/.test(cleanHost)) throw new Error('Cookie 域名无效');
    const cookiePath =
      typeof record.path === 'string' && record.path.trim().startsWith('/') ? record.path.trim() : '/';
    if (!/^[a-z0-9._/-]+$/i.test(cookiePath)) throw new Error('Cookie 路径无效');
    const result: ElectronCookieRecord = {
      name,
      value: typeof record.value === 'string' ? record.value : '',
      domain: host.startsWith('.') ? host : cleanHost,
      path: cookiePath,
      secure: record.secure === true,
      httpOnly: record.httpOnly === true,
    };
    if (typeof record.expirationDate === 'number' && Number.isFinite(record.expirationDate)) {
      if (record.expirationDate > 0) result.expirationDate = record.expirationDate;
    }
    if (typeof record.sameSite === 'string') {
      const allowed = ['unspecified', 'no_restriction', 'lax', 'strict'];
      result.sameSite = allowed.includes(record.sameSite) ? record.sameSite : 'unspecified';
    }
    if (typeof record.session === 'boolean') result.session = record.session;
    if (typeof record.hostOnly === 'boolean') result.hostOnly = record.hostOnly;
    return result;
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

  function profileCookieBackupRoot(profileId: string): string {
    const root = cookiesBackupRoot();
    if (profileId === DEFAULT_BROWSER_PROFILE_ID) return root;
    return join(root, 'profiles', profileId);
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

  function pruneProfileCookieBackups(profileId: string, root: string): void {
    try {
      const backups = listProfileCookieBackups(profileId);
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

  async function backupProfileCookies(
    profileId: string,
    label = '手动备份',
  ): Promise<{
    ok: true;
    path: string;
    count: number;
    label: string;
  }> {
    const cookies = await readProfileCookies(profileId);
    const root = profileCookieBackupRoot(profileId);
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
    pruneProfileCookieBackups(profileId, root);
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

  function listProfileCookieBackups(profileId: string): Array<{
    path: string;
    name: string;
    label: string;
    createdAt: number;
    count: number;
    legacy: boolean;
  }> {
    const root = profileCookieBackupRoot(profileId);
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
    backups.sort((left, right) => right.createdAt - left.createdAt || right.name.localeCompare(left.name));
    return backups;
  }

  function isDirectCookieBackupChild(rootRaw: string, requestedRaw: string): boolean {
    const root = rootRaw.replace(/\/+$/u, '');
    const requested = requestedRaw.trim().replace(/\/+$/u, '');
    if (!requested || !isSafeAbsolutePath(requested) || !isPathWithin(root, requested)) return false;
    const slash = requested.lastIndexOf('/');
    return slash > 0 && requested.slice(0, slash) === root && requested !== root;
  }

  function deleteProfileCookieBackup(profileId: string, rawPath: unknown): { ok: true; path: string } {
    const root = profileCookieBackupRoot(profileId).replace(/\/+$/u, '');
    const requested = typeof rawPath === 'string' ? rawPath.trim().replace(/\/+$/u, '') : '';
    if (!isDirectCookieBackupChild(root, requested)) {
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

  async function restoreProfileCookiesFromBackup(profileId: string, rawPath: unknown): Promise<unknown> {
    const root = profileCookieBackupRoot(profileId);
    const requested = typeof rawPath === 'string' ? rawPath.trim() : '';
    let dir = requested;
    if (!dir) {
      const latest = listProfileCookieBackups(profileId)[0];
      if (!latest) throw new Error('没有可回滚的登录状态备份');
      dir = latest.path;
    }
    if (!isDirectCookieBackupChild(root, dir)) {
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
    const safety = await backupProfileCookies(profileId, '回滚前');
    await clearProfileCookies(profileId);
    let restored = 0;
    let failed = 0;
    for (const cookie of cookies) {
      try {
        await setProfileCookie(profileId, cookieDetailsFromRecord(cookie));
        restored += 1;
      } catch {
        failed += 1;
      }
    }
    await flushProfileCookies(profileId);
    const applied = await reloadProfileCookieNetwork(profileId);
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

  async function reloadProfileCookieNetwork(profileId: string): Promise<{
    ok: boolean;
    reloaded: boolean;
    message?: string;
    pid?: number;
  }> {
    if (profileId !== DEFAULT_BROWSER_PROFILE_ID) return { ok: true, reloaded: false };
    return reloadSharedCookieNetwork();
  }

  function normalizeCookieKeyInput(raw: unknown): { domain: string; path: string; name: string } {
    const record = readObject(raw);
    if (!record) throw new Error('缺少 Cookie 标识');
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name) throw new Error('Cookie 名称不能为空');
    const rawDomain =
      typeof record.domain === 'string' ? record.domain : typeof record.host === 'string' ? record.host : '';
    const domain = rawDomain.trim().toLowerCase();
    if (!domain || !/^[a-z0-9.-]+$/.test(domain)) throw new Error('Cookie 域名无效');
    const cookiePath =
      typeof record.path === 'string' && record.path.trim().startsWith('/') ? record.path.trim() : '/';
    return { domain, path: cookiePath, name };
  }

  function cookiesCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'status':
        return (async () => {
          const profile = requireProfile(args[0]);
          const cookies = await readProfileCookies(profile.id);
          const counts = new Map<string, number>();
          for (const cookie of cookies) {
            const site = cookieSiteBase(cookie.domain || '');
            if (!site) continue;
            counts.set(site, (counts.get(site) || 0) + 1);
          }
          const sites = [...counts.entries()]
            .map(([domain, count]) => ({ domain, count }))
            .sort((left, right) => right.count - left.count || left.domain.localeCompare(right.domain));
          return {
            ok: true,
            total: cookies.length,
            sites,
            partition: partitionForProfileId(profile.id),
            profileId: profile.id,
          };
        })();
      case 'list':
        return (async () => {
          const profile = requireProfile(args[0]);
          const cookies = await readProfileCookies(profile.id);
          return {
            ok: true,
            cookies,
            profileId: profile.id,
            partition: partitionForProfileId(profile.id),
          };
        })();
      case 'add':
        return (async () => {
          const profile = requireProfile(args[1]);
          const cookie = normalizeCookieInput(args[0], '新增 Cookie ');
          const backup = await backupProfileCookies(profile.id, '新增前');
          await setProfileCookie(profile.id, cookieDetailsFromRecord(cookie));
          await flushProfileCookies(profile.id);
          const applied = await reloadProfileCookieNetwork(profile.id);
          return { ok: true, cookie, backup: backup.path, applied };
        })();
      case 'update':
        return (async () => {
          const profile = requireProfile(args[2]);
          const key = normalizeCookieKeyInput(args[0]);
          const patch = readObject(args[1]) ?? {};
          const existingList = await readProfileCookies(profile.id);
          const existing = findMatchingCookie(existingList, key);
          if (!existing) throw new Error('Cookie 不存在或已被删除');
          const merged: AnyRecord = { ...existing, ...patch };
          if (
            Object.hasOwn(patch, 'expirationDate') &&
            (patch.expirationDate === null || patch.expirationDate === 0 || patch.expirationDate === '')
          ) {
            delete merged.expirationDate;
          }
          const next = normalizeCookieInput(merged, '修改 Cookie ');
          const backup = await backupProfileCookies(profile.id, '修改前');
          const oldKey = cookieKeyOf(existing);
          const nextKey = cookieKeyOf(next);
          if (
            oldKey.domain !== nextKey.domain ||
            oldKey.path !== nextKey.path ||
            oldKey.name !== nextKey.name
          ) {
            await profileSession(profile.id).cookies!.remove(cookieRemovalUrl(existing), existing.name);
          }
          await setProfileCookie(profile.id, cookieDetailsFromRecord(next));
          await flushProfileCookies(profile.id);
          const applied = await reloadProfileCookieNetwork(profile.id);
          return { ok: true, cookie: next, backup: backup.path, applied };
        })();
      case 'remove':
        return (async () => {
          const profile = requireProfile(args[1]);
          const key = normalizeCookieKeyInput(args[0]);
          const cookies = await readProfileCookies(profile.id);
          const existing = findMatchingCookie(cookies, key);
          if (!existing) return { ok: true, removed: 0, applied: { ok: true, reloaded: false } };
          const backup = await backupProfileCookies(profile.id, '删除前');
          await profileSession(profile.id).cookies!.remove(cookieRemovalUrl(existing), existing.name);
          await flushProfileCookies(profile.id);
          const applied = await reloadProfileCookieNetwork(profile.id);
          return { ok: true, removed: 1, backup: backup.path, applied };
        })();
      case 'importFile':
        return (async () => {
          const profile = requireProfile(args[1]);
          const cookies = parseCookieImportText(typeof args[0] === 'string' ? args[0] : '');
          if (!cookies.length) throw new Error('没有可导入的 Cookie');
          const backup = await backupProfileCookies(profile.id, '导入前');
          let imported = 0;
          let failed = 0;
          for (const cookie of cookies) {
            try {
              await setProfileCookie(profile.id, cookieDetailsFromRecord(cookie));
              imported += 1;
            } catch {
              failed += 1;
            }
          }
          await flushProfileCookies(profile.id);
          const applied = await reloadProfileCookieNetwork(profile.id);
          return { ok: true, imported, failed, backup: backup.path, applied };
        })();
      case 'exportJson':
        return (async () => {
          const profile = requireProfile(args[0]);
          const cookies = await readProfileCookies(profile.id);
          return JSON.stringify(
            { schemaVersion: 1, profileId: profile.id, exportedAt: Date.now(), cookies },
            null,
            2,
          );
        })();
      case 'importFirefox':
        return (async () => {
          const profile = requireProfile(args[1]);
          const firefoxProfile = resolveFirefoxProfilePath(args[0]);
          const read = readFirefoxCookies(firefoxProfile, createFirefoxRunner());
          if (!read.ok) throw new Error(describeFirefoxError('读取 Firefox 登录状态', read.error));
          const before = await readProfileCookies(profile.id);
          const beforeSites = new Set(
            before.map((cookie) => cookieSiteBase(cookie.domain || '')).filter(Boolean),
          );
          const backup = await backupProfileCookies(profile.id, '导入前');
          let imported = 0;
          let failed = 0;
          for (const record of read.records) {
            try {
              await setProfileCookie(profile.id, cookieDetailsFromRecord(record));
              imported += 1;
            } catch {
              failed += 1;
            }
          }
          await flushProfileCookies(profile.id);
          const after = await readProfileCookies(profile.id);
          const afterSites = new Set(
            after.map((cookie) => cookieSiteBase(cookie.domain || '')).filter(Boolean),
          );
          const newSites = [...afterSites].filter((site) => !beforeSites.has(site)).length;
          const applied = await reloadProfileCookieNetwork(profile.id);
          return {
            ok: true,
            imported,
            failed,
            newSites,
            total: after.length,
            sites: afterSites.size,
            profile: firefoxProfile,
            backup: backup.path,
            applied,
          };
        })();
      case 'removeSite':
        return (async () => {
          const profile = requireProfile(args[1]);
          const target = (typeof args[0] === 'string' ? args[0] : '').trim().toLowerCase().replace(/^\./, '');
          if (!target || !/^[a-z0-9.-]+$/.test(target)) throw new Error('域名无效');
          const cookies = await readProfileCookies(profile.id);
          const matched = cookies.filter((cookie) => {
            const host = (cookie.domain || '').trim().toLowerCase().replace(/^\./, '');
            return cookieSiteBase(host) === target || host === target || host.endsWith(`.${target}`);
          });
          if (!matched.length) return { ok: true, removed: 0, applied: { ok: true, reloaded: false } };
          const backup = await backupProfileCookies(profile.id, '删除前');
          const sessionApi = profileSession(profile.id);
          let removed = 0;
          for (const cookie of matched) {
            try {
              await sessionApi.cookies!.remove(cookieRemovalUrl(cookie), cookie.name);
              removed += 1;
            } catch {
              // Skip cookies that disappear concurrently.
            }
          }
          await flushProfileCookies(profile.id);
          const applied = await reloadProfileCookieNetwork(profile.id);
          return { ok: true, removed, backup: backup.path, applied };
        })();
      case 'clearAll':
        return (async () => {
          const profile = requireProfile(args[0]);
          const backup = await backupProfileCookies(profile.id, '清空前');
          await clearProfileCookies(profile.id);
          await flushProfileCookies(profile.id);
          const applied = await reloadProfileCookieNetwork(profile.id);
          return { ok: true, backup: backup.path, applied };
        })();
      case 'exportNetscape':
        return (async () => {
          const profile = requireProfile(args[0]);
          return serializeNetscapeCookies(await readProfileCookies(profile.id));
        })();
      case 'backup': {
        const profile = requireProfile(args[1]);
        return backupProfileCookies(profile.id, typeof args[0] === 'string' ? args[0] : '手动备份');
      }
      case 'listBackups': {
        const profile = requireProfile(args[0]);
        return Promise.resolve({ ok: true, backups: listProfileCookieBackups(profile.id) });
      }
      case 'restoreBackup': {
        const profile = requireProfile(args[1]);
        return restoreProfileCookiesFromBackup(profile.id, args[0]);
      }
      case 'deleteBackup': {
        const profile = requireProfile(args[1]);
        return deleteProfileCookieBackup(profile.id, args[0]);
      }
      case 'undo': {
        const profile = requireProfile(args[0]);
        return restoreProfileCookiesFromBackup(profile.id, undefined);
      }
      case 'apply': {
        const profile = requireProfile(args[0]);
        return reloadProfileCookieNetwork(profile.id);
      }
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

  let preservedUnreadableHistorySignature: string | null = null;
  function preserveUnreadableHistory(): void {
    try {
      const stat = fs.statSync(historyFile);
      const signature = `${stat.size ?? 0}:${stat.mtimeMs ?? 0}`;
      if (signature === preservedUnreadableHistorySignature) return;
      const stamp = new Date()
        .toISOString()
        .replace(/[-:TZ.]/g, '')
        .slice(0, 14);
      const backupPath = `${historyFile}.unreadable-${stamp}`;
      fs.writeFileSync(backupPath, fs.readFileSync(historyFile, 'utf8'), { mode: 0o600 });
      preservedUnreadableHistorySignature = signature;
      logBrowser(`preserved unreadable history at ${backupPath}`);
    } catch (error) {
      logBrowser(`preserve unreadable history failed: ${errorMessage(error)}`);
    }
  }

  // Null means the file exists but failed to parse; mutating callers skip the write so
  // a broken parse can never replace the stored history with just the newest visit.
  function readHistoryOrNull(): HistoryEntry[] | null {
    try {
      if (!fs.existsSync(historyFile)) return [];
      return parseHistory(fs.readFileSync(historyFile, 'utf8'));
    } catch (error) {
      logBrowser(`load history failed: ${errorMessage(error)}`);
      preserveUnreadableHistory();
      return null;
    }
  }

  function loadHistory(): HistoryEntry[] {
    return readHistoryOrNull() ?? [];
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
    const current = readHistoryOrNull();
    if (current === null) throw new Error('env-browser: history file is unreadable; import skipped');
    const merged = mergeImported(current, read.records);
    saveHistory(merged);
    return { ok: true, imported: read.records.length };
  }

  // -------------------------------------------------------------------------
  // Browser downloads, capability handoff and declared local services
  // -------------------------------------------------------------------------

  const DOWNLOAD_HANDOFF_TIMEOUT_MS = 8000;
  const SERVICE_REQUEST_TIMEOUT_MS = 10000;
  const SERVICE_RESPONSE_MAX_BYTES = 4 * 1024 * 1024;
  const SERVICE_REQUEST_MAX_BODY_BYTES = 1024 * 1024;
  const SERVICE_MAX_HEADERS = 40;
  const SERVICE_FORBIDDEN_HEADERS = new Set([
    'authorization',
    'cookie',
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
    'proxy-authorization',
    'accept-encoding',
  ]);

  function loadBrowserSettings(): { downloadDir: string } {
    if (browserSettingsLoaded) return browserSettings;
    browserSettingsLoaded = true;
    try {
      if (!fs.existsSync(browserSettingsFile)) return browserSettings;
      const parsed: unknown = JSON.parse(fs.readFileSync(browserSettingsFile, 'utf8'));
      const record = readObject(parsed);
      const raw = record && typeof record.downloadDir === 'string' ? record.downloadDir.trim() : '';
      browserSettings = { downloadDir: raw && isSafeAbsolutePath(raw) ? raw : '' };
    } catch (error) {
      logBrowser(`load browser settings failed: ${errorMessage(error)}`);
      browserSettings = { downloadDir: '' };
    }
    return browserSettings;
  }

  function saveBrowserSettings(): void {
    try {
      ensurePrivateDir(fs, stateDir);
      writeJsonAtomic(envFs, browserSettingsFile, {
        schemaVersion: 1,
        downloadDir: loadBrowserSettings().downloadDir,
      });
    } catch (error) {
      logBrowser(`save browser settings failed: ${errorMessage(error)}`);
    }
  }

  function defaultDownloadDir(): string {
    try {
      const fromApp = electron?.app?.getPath?.('downloads') ?? '';
      if (fromApp && isSafeAbsolutePath(fromApp)) return fromApp;
    } catch {
      // Fall through to the home directory.
    }
    try {
      const os = host.require('node:os') as { homedir?(): string };
      const home = typeof os.homedir === 'function' ? os.homedir() : '';
      if (home && isSafeAbsolutePath(home)) return join(home, 'Downloads');
    } catch {
      // Fall back to the browser data directory.
    }
    return join(root, 'downloads');
  }

  function effectiveDownloadDir(): string {
    const configured = loadBrowserSettings().downloadDir;
    return configured && isSafeAbsolutePath(configured) ? configured : defaultDownloadDir();
  }

  function ensureDownloadDir(dir: string): void {
    if (!isSafeAbsolutePath(dir)) throw codedError('invalid-path', '下载目录必须是绝对路径');
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (error) {
      throw codedError('invalid-path', `下载目录不可用：${errorMessage(error)}`);
    }
  }

  function loadDownloads(): DownloadRecord[] {
    if (downloadsLoaded) return downloadRecords;
    downloadsLoaded = true;
    try {
      if (!fs.existsSync(downloadsFile)) {
        downloadRecords = [];
        return downloadRecords;
      }
      downloadRecords = parseDownloads(fs.readFileSync(downloadsFile, 'utf8'));
    } catch (error) {
      logBrowser(`load downloads failed: ${errorMessage(error)}`);
      try {
        const backup = `${downloadsFile}.unreadable-${Date.now()}`;
        fs.writeFileSync(backup, fs.readFileSync(downloadsFile, 'utf8'), { mode: 0o600 });
      } catch {
        // Keeping the original unreadable file is best-effort.
      }
      downloadRecords = [];
    }
    return downloadRecords;
  }

  function persistDownloads(): void {
    try {
      ensurePrivateDir(fs, stateDir);
      writeFileAtomic(fs, downloadsFile, `${serializeDownloads(loadDownloads())}\n`, 0o600);
    } catch (error) {
      logBrowser(`save downloads failed: ${errorMessage(error)}`);
    }
  }

  function notifyDownloadsChanged(): void {
    if (downloadPushTimer !== null) return;
    downloadPushTimer = setTimeout(() => {
      downloadPushTimer = null;
      if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
      try {
        win.webContents?.send?.(ENV_BROWSER_IPC.downloadsChanged, { changed: true });
      } catch {
        // Closing windows can drop notifications.
      }
    }, 30);
  }

  function nextDownloadId(): string {
    downloadIdCounter += 1;
    let suffix = '';
    try {
      const uuid = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : '';
      if (uuid) suffix = uuid;
    } catch {
      suffix = '';
    }
    if (!suffix) suffix = `${Date.now().toString(36)}-${downloadIdCounter.toString(36)}`;
    return `dl-${suffix}`;
  }

  function appendDownloadRecord(
    input: CreateDownloadInput,
    options: { persist?: boolean; notify?: boolean } = {},
  ): DownloadRecord {
    const id = input.id ?? nextDownloadId();
    const { records, record } = addDownloadRecord(loadDownloads(), input, {
      now: Date.now(),
      id,
    });
    downloadRecords = records;
    if (options.persist !== false) persistDownloads();
    if (options.notify !== false) notifyDownloadsChanged();
    return record;
  }

  function applyDownloadPatch(
    id: string,
    patch: UpdateDownloadPatch,
    options: { persist?: boolean; notify?: boolean } = {},
  ): DownloadRecord | null {
    const next = updateDownloadRecord(loadDownloads(), id, patch, Date.now());
    downloadRecords = next;
    if (options.persist !== false) persistDownloads();
    if (options.notify !== false) notifyDownloadsChanged();
    return next.find((entry) => entry.id === id) ?? null;
  }

  function profileIdForGuest(guest: WebContentsLike | null | undefined): string {
    try {
      const wcId = guest && typeof guest.id === 'number' ? guest.id : undefined;
      if (wcId === undefined) return DEFAULT_BROWSER_PROFILE_ID;
      const tabId = wcToTab.get(wcId);
      const tab = tabId ? findTab(tabId) : undefined;
      const profileId = tab?.profileId;
      if (profileId && findProfile(profileId)) return profileId;
    } catch {
      // Unknown guests fall back to the shared profile.
    }
    return DEFAULT_BROWSER_PROFILE_ID;
  }

  function pageUrlForGuest(guest: WebContentsLike | null | undefined): string {
    if (!guest) return '';
    try {
      if (typeof guest.id === 'number') {
        const tabId = wcToTab.get(guest.id);
        if (tabId) {
          const tab = findTab(tabId);
          if (tab && typeof tab.url === 'string' && tab.url) return tab.url;
        }
      }
      const raw = typeof guest.getURL === 'function' ? guest.getURL() : '';
      return typeof raw === 'string' ? raw : '';
    } catch {
      return '';
    }
  }

  async function collectDownloadHeaders(
    url: string,
    pageUrl: string,
    profileId: string = DEFAULT_BROWSER_PROFILE_ID,
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = {};
    const sessionApi = electron?.session?.fromPartition?.(partitionForProfileId(profileId));
    try {
      const cookiesRaw = await sessionApi?.cookies?.get?.({ url });
      if (Array.isArray(cookiesRaw)) {
        const pairs: string[] = [];
        for (const entry of cookiesRaw) {
          const record = readObject(entry);
          if (!record) continue;
          if (typeof record.name === 'string' && record.name && typeof record.value === 'string') {
            pairs.push(`${record.name}=${record.value}`);
          }
        }
        if (pairs.length > 0) headers.cookie = pairs.join('; ');
      }
    } catch {
      // Cookies are optional context for the handoff request.
    }
    try {
      const fromSession = typeof sessionApi?.getUserAgent === 'function' ? sessionApi.getUserAgent() : '';
      const fallback =
        typeof electron?.app?.userAgentFallback === 'string' ? electron.app.userAgentFallback : '';
      const agent = String(fromSession || fallback || '').trim();
      if (agent) headers['user-agent'] = agent;
    } catch {
      // User agent is optional.
    }
    if (pageUrl && /^https?:\/\//i.test(pageUrl)) headers.referer = pageUrl;
    return headers;
  }

  async function buildDownloadHandoffRequest(input: {
    source: string;
    url: string;
    filename: string;
    mime: string;
    totalBytes: number;
    pageUrl: string;
    profileId?: string;
  }): Promise<AnyRecord> {
    const headers = await collectDownloadHeaders(input.url, input.pageUrl, input.profileId);
    return {
      source: input.source,
      url: input.url,
      filename: input.filename,
      mime: input.mime,
      totalBytes: input.totalBytes,
      pageUrl: input.pageUrl,
      headers,
      defaultSaveDir: effectiveDownloadDir(),
    };
  }

  function registerBuiltinDownload(
    item: DownloadItemLike,
    meta: { url: string; filename: string; mime: string; totalBytes: number },
  ): DownloadRecord {
    const dir = effectiveDownloadDir();
    ensureDownloadDir(dir);
    let baseName = sanitizeDownloadFilename(meta.filename);
    try {
      const existingName = typeof item.getFilename === 'function' ? item.getFilename() : '';
      if (typeof existingName === 'string' && existingName.trim()) {
        baseName = sanitizeDownloadFilename(existingName, baseName);
      }
    } catch {
      // Keep the caller-provided name.
    }
    const taken = (candidate: string): boolean =>
      activeDownloadPaths.has(candidate) || fs.existsSync(candidate);
    const savePath = uniqueDownloadPath(dir, baseName, taken, join);
    if (typeof item.setSavePath === 'function') item.setSavePath(savePath);
    activeDownloadPaths.add(savePath);
    const record = appendDownloadRecord({
      url: meta.url,
      filename: baseName,
      mime: meta.mime,
      totalBytes: meta.totalBytes,
      receivedBytes: 0,
      savePath,
      status: 'downloading',
      source: 'browser',
    });
    activeDownloadItems.set(record.id, item);
    if (typeof item.on === 'function') {
      item.on('updated', () => {
        try {
          if (!activeDownloadItems.has(record.id)) return;
          const received = typeof item.getReceivedBytes === 'function' ? item.getReceivedBytes() : 0;
          const total = typeof item.getTotalBytes === 'function' ? item.getTotalBytes() : 0;
          const paused = typeof item.isPaused === 'function' ? item.isPaused() === true : false;
          const current = loadDownloads().find((entry) => entry.id === record.id);
          if (!current || current.status === 'completed' || current.status === 'cancelled') return;
          applyDownloadPatch(
            record.id,
            {
              receivedBytes: Number.isFinite(received) ? Math.max(0, Math.floor(received)) : 0,
              totalBytes: Number.isFinite(total) && total > 0 ? Math.floor(total) : (current.totalBytes ?? 0),
              status: paused ? 'paused' : 'downloading',
            },
            { persist: false },
          );
        } catch (error) {
          logBrowser(`download update failed: ${errorMessage(error)}`);
        }
      });
    }
    const onDone = (...args: unknown[]): void => {
      activeDownloadItems.delete(record.id);
      activeDownloadPaths.delete(savePath);
      const rawState = typeof args[1] === 'string' ? args[1] : '';
      const current = loadDownloads().find((entry) => entry.id === record.id);
      if (current && current.status === 'cancelled' && rawState !== 'completed') {
        applyDownloadPatch(record.id, { status: 'cancelled' });
        return;
      }
      const status: DownloadStatus =
        rawState === 'completed' ? 'completed' : rawState === 'cancelled' ? 'cancelled' : 'interrupted';
      const total = current?.totalBytes ?? 0;
      applyDownloadPatch(record.id, {
        status,
        receivedBytes:
          status === 'completed' && total > 0
            ? Math.max(current?.receivedBytes ?? 0, total)
            : (current?.receivedBytes ?? 0),
        error: status === 'interrupted' ? (current?.error ?? '下载中断') : null,
        finishedAt: Date.now(),
      });
    };
    if (typeof item.once === 'function') {
      item.once('done', onDone);
    } else if (typeof item.on === 'function') {
      item.on('done', onDone);
    }
    return record;
  }

  function listHandoffCapabilities(): CapabilityRecord[] {
    const listed = listBrowserCapabilities();
    if (!listed.ok) return [];
    return listed.capabilities
      .filter((cap) => {
        if (!cap.enabled || !capabilityHasPermission(cap, 'downloads-handoff')) return false;
        const entry = downloadHandlers.get(cap.id);
        return entry !== undefined && entry.version === cap.version;
      })
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  }

  function normalizeHandoffDecision(raw: unknown): DownloadHandoffDecision {
    if (raw === true) {
      return { accepted: true, fallback: true, message: '', handoffId: '', capabilityId: '' };
    }
    if (raw === false || raw === null || raw === undefined) {
      return { accepted: false, fallback: true, message: '', handoffId: '', capabilityId: '' };
    }
    const record = readObject(raw);
    if (!record) {
      return { accepted: false, fallback: true, message: '', handoffId: '', capabilityId: '' };
    }
    const accepted = record.accept === true || record.accepted === true;
    const message = typeof record.message === 'string' ? record.message.trim().slice(0, 400) : '';
    const handoffId =
      typeof record.handoffId === 'string'
        ? record.handoffId.trim().slice(0, 200)
        : typeof record.taskId === 'string'
          ? record.taskId.trim().slice(0, 200)
          : '';
    if (!accepted) {
      return {
        accepted: false,
        fallback: record.fallback !== false,
        message,
        handoffId: '',
        capabilityId: '',
      };
    }
    return { accepted: true, fallback: true, message, handoffId, capabilityId: '' };
  }

  async function invokeDownloadHandler(
    cap: CapabilityRecord,
    request: AnyRecord,
  ): Promise<DownloadHandoffDecision> {
    const entry = downloadHandlers.get(cap.id);
    if (!entry || entry.version !== cap.version) {
      return {
        accepted: false,
        fallback: true,
        message: '',
        handoffId: '',
        capabilityId: cap.id,
      };
    }
    let pending: Promise<unknown>;
    try {
      pending = Promise.resolve(entry.handler(request));
    } catch (error) {
      logCapability(`download handoff failed capability=${cap.id}: ${errorMessage(error)}`);
      return {
        accepted: false,
        fallback: true,
        message: errorMessage(error),
        handoffId: '',
        capabilityId: cap.id,
      };
    }
    try {
      const raw = await withTimeout(pending, DOWNLOAD_HANDOFF_TIMEOUT_MS, '下载接管处理器超时');
      const decision = normalizeHandoffDecision(raw);
      decision.capabilityId = cap.id;
      return decision;
    } catch (error) {
      logCapability(`download handoff failed capability=${cap.id}: ${errorMessage(error)}`);
      return {
        accepted: false,
        fallback: true,
        message: errorMessage(error),
        handoffId: '',
        capabilityId: cap.id,
      };
    }
  }

  async function attemptAutoHandoff(
    candidates: readonly CapabilityRecord[],
    request: AnyRecord,
  ): Promise<DownloadHandoffDecision> {
    let message = '';
    for (const cap of candidates) {
      const decision = await invokeDownloadHandler(cap, request);
      if (decision.accepted) return decision;
      if (decision.message) message = decision.message;
      if (decision.fallback === false) return { ...decision, message };
    }
    return {
      accepted: false,
      fallback: true,
      message,
      handoffId: '',
      capabilityId: candidates[0]?.id ?? '',
    };
  }

  function recordHandoffSuccess(request: AnyRecord, decision: DownloadHandoffDecision): DownloadRecord {
    const url = typeof request.url === 'string' ? request.url : '';
    const filename = sanitizeDownloadFilename(
      typeof request.filename === 'string' && request.filename
        ? request.filename
        : filenameFromDownloadUrl(url),
    );
    return appendDownloadRecord({
      url,
      filename,
      mime: typeof request.mime === 'string' ? request.mime : '',
      totalBytes:
        typeof request.totalBytes === 'number' && Number.isFinite(request.totalBytes)
          ? Math.max(0, Math.floor(request.totalBytes))
          : 0,
      receivedBytes: 0,
      status: 'handed-off',
      source: 'handoff',
      capabilityId: decision.capabilityId || undefined,
      handoffId: decision.handoffId || undefined,
      message: decision.message || undefined,
    });
  }

  function recordHandoffFailure(
    request: AnyRecord,
    decision: DownloadHandoffDecision,
    message?: string,
  ): DownloadRecord {
    const url = typeof request.url === 'string' ? request.url : '';
    const filename = sanitizeDownloadFilename(
      typeof request.filename === 'string' && request.filename
        ? request.filename
        : filenameFromDownloadUrl(url),
    );
    return appendDownloadRecord({
      url,
      filename,
      mime: typeof request.mime === 'string' ? request.mime : '',
      totalBytes:
        typeof request.totalBytes === 'number' && Number.isFinite(request.totalBytes)
          ? Math.max(0, Math.floor(request.totalBytes))
          : 0,
      receivedBytes: 0,
      status: 'failed',
      source: 'handoff',
      capabilityId: decision.capabilityId || undefined,
      error: message || decision.message || '下载接管失败',
      message: decision.message || undefined,
    });
  }

  function primaryDownloadWebContents(): WebContentsLike | null {
    for (const guest of guests.values()) {
      if (guest && typeof guest.downloadURL === 'function') return guest;
    }
    if (win && win.webContents && typeof win.webContents.downloadURL === 'function') {
      return win.webContents;
    }
    return null;
  }

  function fallbackToBuiltinDownload(url: string, webContents?: WebContentsLike | null): boolean {
    const target =
      webContents && typeof webContents.downloadURL === 'function'
        ? webContents
        : primaryDownloadWebContents();
    if (!target || typeof target.downloadURL !== 'function') return false;
    const current = bypassHandoffUrls.get(url) ?? 0;
    bypassHandoffUrls.set(url, current + 1);
    try {
      target.downloadURL(url);
      return true;
    } catch (error) {
      const next = bypassHandoffUrls.get(url) ?? 1;
      if (next <= 1) bypassHandoffUrls.delete(url);
      else bypassHandoffUrls.set(url, next - 1);
      logBrowser(`fallback download failed: ${errorMessage(error)}`);
      return false;
    }
  }

  function handleWillDownload(
    event: unknown,
    item: DownloadItemLike,
    webContents: WebContentsLike | null,
  ): void {
    const rawUrl = typeof item.getURL === 'function' ? item.getURL() : '';
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    let filename = '';
    try {
      if (typeof item.getFilename === 'function') filename = String(item.getFilename() ?? '');
    } catch {
      filename = '';
    }
    filename = sanitizeDownloadFilename(filename || filenameFromDownloadUrl(url));
    const mime = typeof item.getMimeType === 'function' ? String(item.getMimeType() ?? '') : '';
    const rawTotal = typeof item.getTotalBytes === 'function' ? item.getTotalBytes() : 0;
    const totalBytes =
      typeof rawTotal === 'number' && Number.isFinite(rawTotal) && rawTotal > 0 ? Math.floor(rawTotal) : 0;
    const meta = { url, filename, mime, totalBytes };
    if (!isHandoffEligibleDownloadUrl(url)) {
      registerBuiltinDownload(item, meta);
      return;
    }
    const bypass = bypassHandoffUrls.get(url) ?? 0;
    if (bypass > 0) {
      if (bypass <= 1) bypassHandoffUrls.delete(url);
      else bypassHandoffUrls.set(url, bypass - 1);
      registerBuiltinDownload(item, meta);
      return;
    }
    const candidates = listHandoffCapabilities();
    if (candidates.length === 0) {
      registerBuiltinDownload(item, meta);
      return;
    }
    const eventRecord = event as { preventDefault?: () => void } | null;
    if (eventRecord && typeof eventRecord.preventDefault === 'function') {
      eventRecord.preventDefault();
    } else if (typeof item.cancel === 'function') {
      item.cancel();
    } else {
      registerBuiltinDownload(item, meta);
      return;
    }
    const pageUrl = pageUrlForGuest(webContents);
    void (async () => {
      const request = await buildDownloadHandoffRequest({
        source: 'download',
        url,
        filename,
        mime,
        totalBytes,
        pageUrl,
        profileId: profileIdForGuest(webContents),
      });
      const decision = await attemptAutoHandoff(candidates, request);
      if (decision.accepted) {
        recordHandoffSuccess(request, decision);
        return;
      }
      if (decision.fallback === false) {
        recordHandoffFailure(request, decision);
        return;
      }
      if (!fallbackToBuiltinDownload(url, webContents)) {
        recordHandoffFailure(request, decision, decision.message || '回退浏览器下载失败');
      }
    })().catch((error: unknown) => {
      logBrowser(`download handoff flow failed: ${errorMessage(error)}`);
    });
  }

  function installDownloadHookForPartition(partition: string): void {
    if (downloadHookPartitions.has(partition)) return;
    const sessionApi = electron?.session?.fromPartition?.(partition);
    if (!sessionApi || typeof sessionApi.on !== 'function') return;
    downloadHookPartitions.add(partition);
    try {
      sessionApi.on('will-download', (event: unknown, item: unknown, webContents: unknown) => {
        try {
          handleWillDownload(event, item ?? {}, webContents ?? null);
        } catch (error) {
          logBrowser(`will-download failed: ${errorMessage(error)}`);
        }
      });
    } catch (error) {
      downloadHookPartitions.delete(partition);
      logBrowser(`install download hook failed: ${errorMessage(error)}`);
    }
  }

  function installDownloadHook(): void {
    installDownloadHookForPartition(SHARED_COOKIE_PARTITION);
    for (const profile of ensureProfilesLoaded()) {
      installDownloadHookForPartition(partitionForProfileId(profile.id));
    }
  }

  function downloadRecordById(id: string): DownloadRecord {
    const record = loadDownloads().find((entry) => entry.id === id);
    if (!record) throw codedError('not-found', `下载记录不存在：${id}`);
    return record;
  }

  function downloadSettingsView(): AnyRecord {
    const configured = loadBrowserSettings().downloadDir;
    return {
      saveDir: effectiveDownloadDir(),
      defaultSaveDir: defaultDownloadDir(),
      configuredSaveDir: configured,
    };
  }

  function downloadsCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'list': {
        const query = typeof args[0] === 'string' ? args[0] : '';
        const limit = typeof args[1] === 'number' ? args[1] : 50;
        const offset = typeof args[2] === 'number' ? args[2] : 0;
        const records = loadDownloads();
        const active = records.filter(
          (entry) => entry.status === 'downloading' || entry.status === 'paused',
        ).length;
        return {
          downloads: searchDownloads(records, query, limit, offset),
          total: countSearchDownloads(records, query),
          active,
        };
      }
      case 'clearHistory': {
        const records = loadDownloads();
        const next = clearDownloadHistory(records);
        const cleared = records.length - next.length;
        downloadRecords = next;
        persistDownloads();
        notifyDownloadsChanged();
        return { ok: true, cleared, remaining: next.length };
      }
      case 'pause': {
        const id = nonEmptyString(args[0], 'download id');
        const record = downloadRecordById(id);
        const item = activeDownloadItems.get(id);
        if (item && typeof item.pause === 'function') item.pause();
        const updated =
          record.status === 'downloading' || record.status === 'paused'
            ? applyDownloadPatch(id, { status: 'paused' })
            : record;
        return updated ?? record;
      }
      case 'resume': {
        const id = nonEmptyString(args[0], 'download id');
        const record = downloadRecordById(id);
        const item = activeDownloadItems.get(id);
        if (item && typeof item.resume === 'function') item.resume();
        const updated =
          record.status === 'paused' || record.status === 'downloading'
            ? applyDownloadPatch(id, { status: 'downloading' })
            : record;
        return updated ?? record;
      }
      case 'cancel': {
        const id = nonEmptyString(args[0], 'download id');
        const record = downloadRecordById(id);
        const item = activeDownloadItems.get(id);
        if (item) {
          activeDownloadItems.delete(id);
          if (typeof item.cancel === 'function') item.cancel();
        }
        return applyDownloadPatch(id, { status: 'cancelled', finishedAt: Date.now() }) ?? record;
      }
      case 'retry': {
        const id = nonEmptyString(args[0], 'download id');
        const record = downloadRecordById(id);
        if (!isHandoffEligibleDownloadUrl(record.url)) {
          throw codedError('invalid-params', '只有 http/https 下载可以重试');
        }
        const target = primaryDownloadWebContents();
        if (!target || typeof target.downloadURL !== 'function') {
          throw codedError('unsupported', '当前没有可用的页面来重新发起下载');
        }
        if (record.source === 'handoff') {
          target.downloadURL(record.url);
          return { ok: true, url: record.url };
        }
        if (!fallbackToBuiltinDownload(record.url, target)) {
          throw codedError('unsupported', '当前没有可用的页面来重新发起下载');
        }
        return { ok: true, url: record.url };
      }
      case 'open': {
        const id = nonEmptyString(args[0], 'download id');
        const record = downloadRecordById(id);
        if (!record.savePath || !isSafeAbsolutePath(record.savePath)) {
          throw codedError('invalid-path', '没有可打开的文件路径');
        }
        const shell = electron?.shell;
        if (!shell || typeof shell.openPath !== 'function') {
          throw codedError('unsupported', '无法打开文件');
        }
        try {
          const result = shell.openPath(record.savePath);
          if (result && typeof (result as Promise<unknown>).catch === 'function') {
            void (result as Promise<unknown>).catch((error: unknown) => {
              logBrowser(`open download failed: ${errorMessage(error)}`);
            });
          }
        } catch (error) {
          throw codedError('open-failed', `打开文件失败：${errorMessage(error)}`);
        }
        return { ok: true, path: record.savePath };
      }
      case 'reveal': {
        const id = nonEmptyString(args[0], 'download id');
        const record = downloadRecordById(id);
        if (!record.savePath || !isSafeAbsolutePath(record.savePath)) {
          throw codedError('invalid-path', '没有可定位的文件路径');
        }
        const shell = electron?.shell;
        if (!shell || typeof shell.showItemInFolder !== 'function') {
          throw codedError('unsupported', '无法打开所在目录');
        }
        shell.showItemInFolder(record.savePath);
        return { ok: true, path: record.savePath };
      }
      case 'getSettings':
        return downloadSettingsView();
      case 'setSaveDir': {
        const raw = typeof args[0] === 'string' ? args[0].trim() : '';
        if (raw && !isSafeAbsolutePath(raw)) {
          throw codedError('invalid-path', '保存位置必须是绝对路径');
        }
        if (raw) ensureDownloadDir(raw);
        loadBrowserSettings();
        browserSettings = { downloadDir: raw };
        saveBrowserSettings();
        return downloadSettingsView();
      }
      case 'chooseSaveDir': {
        const showDialog = resolveOpenDialog();
        if (!showDialog) throw codedError('dialog-unavailable', 'env-browser: 目录选择对话框不可用');
        return (async () => {
          let selection: unknown;
          try {
            selection = await showDialog(win ?? undefined, {
              title: '选择下载保存位置',
              defaultPath: effectiveDownloadDir(),
              properties: ['openDirectory', 'createDirectory'],
            });
          } catch (error) {
            throw codedError('dialog-failed', `选择目录失败：${errorMessage(error)}`);
          }
          const record = readObject(selection);
          if (!record || record.canceled === true) {
            return { canceled: true, ...downloadSettingsView() };
          }
          const pathsList = Array.isArray(record.filePaths) ? record.filePaths : [];
          const filePath =
            typeof pathsList[0] === 'string'
              ? pathsList[0]
              : typeof record.filePath === 'string'
                ? record.filePath
                : '';
          if (!filePath || !isSafeAbsolutePath(filePath)) {
            throw codedError('invalid-path', '所选目录无效');
          }
          ensureDownloadDir(filePath);
          loadBrowserSettings();
          browserSettings = { downloadDir: filePath };
          saveBrowserSettings();
          return { canceled: false, ...downloadSettingsView() };
        })();
      }
      default:
        throw new Error(`env-browser: unknown downloads method: ${method}`);
    }
  }

  function declaredService(cap: CapabilityRecord, rawId: unknown): CapabilityService {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    const services = Array.isArray(cap.manifest.services) ? cap.manifest.services : [];
    const service = services.find((item) => item.id === id);
    if (!service) throw codedError('invalid-params', `能力未声明该服务：${id}`);
    return service;
  }

  function resolveCapabilityService(cap: CapabilityRecord, rawId: unknown): ResolvedCapabilityService {
    const service = declaredService(cap, rawId);
    let target = service.file;
    if (target.startsWith('~/')) {
      const os = host.require('node:os') as { homedir?(): string };
      const home = typeof os.homedir === 'function' ? os.homedir() : '';
      if (!home || !isSafeAbsolutePath(home)) {
        throw codedError('service-file', `无法解析家目录：${service.file}`);
      }
      target = join(home, target.slice(2));
    }
    if (!isSafeAbsolutePath(target)) {
      throw codedError('service-file', `服务凭据文件路径无效：${service.file}`);
    }
    let parsed: unknown;
    try {
      if (!fs.existsSync(target)) {
        throw codedError('service-unavailable', `服务凭据文件不存在：${service.file}`);
      }
      parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
    } catch (error) {
      if (errorCode(error) !== 'internal-error') throw error;
      throw codedError('service-file', `服务凭据文件不可读：${errorMessage(error)}`);
    }
    const record = readObject(parsed);
    if (!record) throw codedError('service-file', '服务凭据文件格式无效');
    const rawPort = record[service.portField];
    if (typeof rawPort !== 'number' || !Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
      throw codedError('service-file', `服务端口字段无效：${service.portField}`);
    }
    const rawToken = record[service.tokenField];
    if (typeof rawToken !== 'string' || !rawToken) {
      throw codedError('service-file', `服务令牌字段无效：${service.tokenField}`);
    }
    let pid: number | null = null;
    let pidAlive: boolean | null = null;
    if (service.pidField) {
      const rawPid = record[service.pidField];
      if (typeof rawPid === 'number' && Number.isInteger(rawPid) && rawPid > 0) {
        pid = rawPid;
        try {
          process.kill(pid, 0);
          pidAlive = true;
        } catch (error) {
          const rec = readObject(error);
          pidAlive = rec !== null && rec.code === 'EPERM';
        }
      }
    }
    return { service, port: rawPort, token: rawToken, pid, pidAlive };
  }

  function capabilityServiceInfo(cap: CapabilityRecord, rawId: unknown): AnyRecord {
    const service = declaredService(cap, rawId);
    try {
      const resolved = resolveCapabilityService(cap, service.id);
      return {
        available: resolved.pidAlive !== false,
        host: service.host,
        port: resolved.port,
        pid: resolved.pid,
        pidAlive: resolved.pidAlive,
      };
    } catch (error) {
      return { available: false, host: service.host, error: errorMessage(error) };
    }
  }

  async function capabilityServiceRequest(
    cap: CapabilityRecord,
    rawId: unknown,
    rawOptions: unknown,
  ): Promise<AnyRecord> {
    const resolved = resolveCapabilityService(cap, rawId);
    if (resolved.pidAlive === false) {
      throw codedError('service-unavailable', '本地服务进程未运行');
    }
    const options = readObject(rawOptions) ?? {};
    const rawPath = typeof options.path === 'string' ? options.path.trim() : '';
    if (!rawPath || !rawPath.startsWith('/') || rawPath.includes('\\') || containsControlCharacter(rawPath)) {
      throw codedError('invalid-params', '服务请求路径必须以 / 开头');
    }
    let resolvedPath = '';
    try {
      const parsed = new URL(rawPath, 'http://127.0.0.1');
      if (parsed.host !== '127.0.0.1') throw new Error('host escape');
      resolvedPath = `${parsed.pathname}${parsed.search}`;
    } catch {
      throw codedError('invalid-params', '服务请求路径无效');
    }
    const method = typeof options.method === 'string' ? options.method.toUpperCase() : 'GET';
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      throw codedError('invalid-params', `不支持的请求方法：${method}`);
    }
    const headers: Record<string, string> = {};
    const rawHeaders = readObject(options.headers);
    if (rawHeaders) {
      let count = 0;
      for (const [name, value] of Object.entries(rawHeaders)) {
        if (count >= SERVICE_MAX_HEADERS) break;
        if (typeof value !== 'string') continue;
        if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) continue;
        if (SERVICE_FORBIDDEN_HEADERS.has(name.toLowerCase())) continue;
        headers[name] = value.slice(0, 4096);
        count += 1;
      }
    }
    const bodyRaw = options.body;
    const body = typeof bodyRaw === 'string' ? bodyRaw : '';
    if (body && Buffer.byteLength(body, 'utf8') > SERVICE_REQUEST_MAX_BODY_BYTES) {
      throw codedError('too-large', '服务请求体超过 1 MiB');
    }
    if (body && method !== 'GET') {
      headers['content-length'] = String(Buffer.byteLength(body, 'utf8'));
    }
    headers.authorization = `Bearer ${resolved.token}`;
    const http = host.require('node:http') as {
      request(
        options: Record<string, unknown>,
        callback: (response: HttpClientResponseLike) => void,
      ): HttpClientRequestLike;
    };
    const timeoutMs =
      typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
        ? Math.min(Math.max(Math.round(options.timeoutMs), 100), 30000)
        : SERVICE_REQUEST_TIMEOUT_MS;
    return new Promise<AnyRecord>((resolvePromise, rejectPromise) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (error: unknown, value?: AnyRecord): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (error) {
          rejectPromise(error instanceof Error ? error : codedError('request-failed', errorMessage(error)));
        } else {
          resolvePromise(value ?? {});
        }
      };
      let request: HttpClientRequestLike;
      try {
        request = http.request(
          {
            hostname: resolved.service.host,
            port: resolved.port,
            path: resolvedPath,
            method,
            headers,
          },
          (response) => {
            const chunks: Uint8Array[] = [];
            let total = 0;
            response.on?.('data', (chunk: unknown) => {
              if (settled) return;
              const buffer = Buffer.isBuffer(chunk)
                ? chunk
                : chunk instanceof Uint8Array
                  ? Buffer.from(chunk)
                  : Buffer.from(String(chunk));
              total += buffer.byteLength;
              if (total > SERVICE_RESPONSE_MAX_BYTES) {
                response.destroy?.();
                finish(codedError('too-large', '服务响应超过 4 MiB'));
                return;
              }
              chunks.push(buffer);
            });
            response.on?.('end', () => {
              const status = typeof response.statusCode === 'number' ? response.statusCode : 0;
              const contentType = (() => {
                const value = response.headers?.['content-type'];
                if (typeof value === 'string') return value;
                if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
                return '';
              })();
              const bytes = Buffer.concat(chunks);
              const value: AnyRecord = {
                status,
                ok: status >= 200 && status < 300,
                contentType,
              };
              if (/^(text\/|application\/(json|xml|javascript))/i.test(contentType)) {
                value.text = bytes.toString('utf8');
              } else {
                value.base64 = bytes.toString('base64');
              }
              finish(null, value);
            });
            response.on?.('error', (error: unknown) => {
              finish(codedError('request-failed', errorMessage(error)));
            });
          },
        );
      } catch (error) {
        finish(codedError('request-failed', errorMessage(error)));
        return;
      }
      request.on?.('error', (error: unknown) => {
        finish(codedError('request-failed', errorMessage(error)));
      });
      timer = setTimeout(() => {
        try {
          request.destroy?.();
        } catch {
          // Best effort.
        }
        finish(codedError('timeout', '服务请求超时'));
      }, timeoutMs);
      try {
        request.end?.(body && method !== 'GET' ? body : undefined);
      } catch (error) {
        finish(codedError('request-failed', errorMessage(error)));
      }
    });
  }

  async function handleCapabilityDownloadHandoff(
    capability: CapabilityRecord,
    payload: AnyRecord,
    event: unknown,
  ): Promise<EnvBrowserCapabilityResponse> {
    try {
      const url = typeof payload.url === 'string' ? payload.url.trim() : '';
      if (!isHandoffEligibleDownloadUrl(url)) {
        return capabilityFailure('invalid-params', 'downloads.handoff 只支持 http/https URL');
      }
      const entry = downloadHandlers.get(capability.id);
      if (!entry || entry.version !== capability.version) {
        return capabilityFailure('not-ready', '该能力尚未注册下载接管处理器');
      }
      let pageUrl = '';
      let profileId = DEFAULT_BROWSER_PROFILE_ID;
      try {
        const sender = resolveCapabilityGuestBySender(event);
        pageUrl = sender.pageUrl;
        profileId = profileIdForGuest(sender.guest);
      } catch {
        pageUrl = '';
      }
      const filenameRaw = typeof payload.filename === 'string' ? payload.filename : '';
      const filename = sanitizeDownloadFilename(filenameRaw || filenameFromDownloadUrl(url));
      const request = await buildDownloadHandoffRequest({
        source:
          typeof payload.source === 'string' && payload.source ? payload.source.slice(0, 32) : 'context-menu',
        url,
        filename,
        mime: typeof payload.mime === 'string' ? payload.mime.slice(0, 200) : '',
        totalBytes:
          typeof payload.totalBytes === 'number' && Number.isFinite(payload.totalBytes)
            ? Math.max(0, Math.floor(payload.totalBytes))
            : 0,
        pageUrl,
        profileId,
      });
      const decision = await invokeDownloadHandler(capability, request);
      if (decision.accepted) {
        const record = recordHandoffSuccess(request, decision);
        return {
          ok: true,
          value: {
            accepted: true,
            message: decision.message,
            handoffId: decision.handoffId,
            downloadId: record.id,
          },
        };
      }
      const record = recordHandoffFailure(request, decision);
      return {
        ok: true,
        value: {
          accepted: false,
          message: decision.message || '下载未被接管',
          downloadId: record.id,
        },
      };
    } catch (error) {
      return capabilityFailure(errorCode(error), errorMessage(error));
    }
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
    const declaredSettings = Array.isArray(cap.manifest.settings) ? cap.manifest.settings : [];
    const declaredSecrets = Array.isArray(cap.manifest.secrets) ? cap.manifest.secrets : [];
    if (declaredSettings.length > 0 || declaredSecrets.length > 0) {
      let stored: Record<string, unknown> = {};
      try {
        stored = readCapabilityStorage(cap.id);
      } catch (error) {
        logCapability(`settings read failed capability=${cap.id}: ${errorMessage(error)}`);
      }
      const secretValues = readCapabilitySecrets()[cap.id] ?? {};
      if (declaredSettings.length > 0) {
        view.settings = declaredSettings.map((setting) => {
          const hasStored = Object.hasOwn(stored, setting.key);
          const item: AnyRecord = { key: setting.key, type: setting.type, label: setting.label };
          if (setting.description !== undefined) item.description = setting.description;
          if (setting.default !== undefined) item.default = setting.default;
          if (setting.options !== undefined) item.options = setting.options.map((option) => ({ ...option }));
          if (setting.min !== undefined) item.min = setting.min;
          if (setting.max !== undefined) item.max = setting.max;
          if (setting.step !== undefined) item.step = setting.step;
          item.value = hasStored ? stored[setting.key] : (setting.default ?? null);
          item.stored = hasStored;
          return item;
        });
      }
      if (declaredSecrets.length > 0) {
        view.secrets = declaredSecrets.map((secret) => {
          const item: AnyRecord = { key: secret.key, label: secret.label };
          if (secret.description !== undefined) item.description = secret.description;
          item.set = typeof secretValues[secret.key] === 'string';
          return item;
        });
      }
    }
    const toolbar = Array.isArray(cap.manifest.toolbar) ? cap.manifest.toolbar : [];
    if (toolbar.length > 0) {
      view.toolbar = toolbar.map((button) => {
        const item: AnyRecord = { id: button.id, label: button.label, action: button.action };
        if (button.defaultVisible === false) item.defaultVisible = false;
        if (button.documentUrlPatterns !== undefined) {
          item.documentUrlPatterns = [...button.documentUrlPatterns];
        }
        if (button.icon !== undefined) {
          const icon = capabilityIconDataUrl(cap, button.icon);
          if (icon) item.icon = icon;
        }
        return item;
      });
    }
    const contextMenus = Array.isArray(cap.manifest.contextMenus) ? cap.manifest.contextMenus : [];
    if (contextMenus.length > 0) {
      view.contextMenus = contextMenus.map((entry) => {
        const item: AnyRecord = {
          id: entry.id,
          label: entry.label,
          contexts: [...entry.contexts],
          action: entry.action,
        };
        if (entry.documentUrlPatterns !== undefined) {
          item.documentUrlPatterns = [...entry.documentUrlPatterns];
        }
        return item;
      });
    }
    if (Array.isArray(cap.manifest.hosts) && cap.manifest.hosts.length > 0) {
      view.hosts = [...cap.manifest.hosts];
    }
    if (Array.isArray(cap.manifest.protocols) && cap.manifest.protocols.length > 0) {
      view.protocols = [...cap.manifest.protocols];
    }
    return view;
  }

  function capabilitiesList(): unknown[] {
    const result = listBrowserCapabilities();
    if (!result.ok) throw new Error(result.message);
    return result.capabilities.map(capabilityView);
  }

  function capabilitiesSetEnabled(id: string, enabledFlag: boolean): unknown {
    const result = manager.setCapabilityEnabled('browser', id, enabledFlag === true);
    if (!result.ok) throw new Error(result.message);
    invalidateBrowserCapabilities();
    if (enabledFlag === true) {
      injectAllGuests();
      startBackgroundFor(result.capability);
    } else {
      stopBackgroundFor(result.capability.id);
    }
    return { ok: true };
  }

  function capabilitiesRollback(id: string): unknown {
    const result = manager.rollbackCapability('browser', id);
    if (!result.ok) throw new Error(result.message);
    invalidateBrowserCapabilities();
    if (result.capability.enabled) injectAllGuests();
    startBackgroundFor(result.capability);
    return { ok: true };
  }

  function requireCapability(id: string): CapabilityRecord {
    const found = manager.readCapability('browser', id);
    if (!found.ok) throw new Error(found.message);
    return found.capability;
  }

  /** Store or clear one declared setting; `null` goes back to the declared default. */
  function capabilitiesSetSetting(id: string, key: string, rawValue: unknown): unknown {
    const cap = requireCapability(id);
    const setting = declaredSetting(cap, key);
    if (!setting) throw codedError('invalid-params', `能力未声明该设置：${key}`);
    const coerced = coerceSettingValue(setting, rawValue);
    if (!coerced.ok) throw codedError('invalid-params', coerced.message);
    const values = readCapabilityStorage(cap.id);
    const oldValue = Object.hasOwn(values, key) ? (values[key] ?? null) : null;
    if (coerced.value === null) delete values[key];
    else values[key] = coerced.value;
    writeCapabilityStorage(cap.id, values);
    const newValue = coerced.value === null ? null : coerced.value;
    pushCapabilityEvent(cap.id, 'storage', { key, oldValue: oldValue as JsonValue, newValue });
    logCapability(`setting capability=${cap.id} key=${key} cleared=${coerced.value === null}`);
    return {
      ok: true,
      key,
      value: coerced.value === null ? (setting.default ?? null) : coerced.value,
      isDefault: coerced.value === null,
    };
  }

  /** Secrets are write-only from the window: set or cleared, never echoed back. */
  function capabilitiesSetSecret(id: string, key: string, rawValue: unknown): unknown {
    const cap = requireCapability(id);
    if (!declaredSecret(cap, key)) throw codedError('invalid-params', `能力未声明该密钥：${key}`);
    if (typeof rawValue !== 'string' || rawValue.length === 0 || rawValue.length > MAX_SECRET_LENGTH) {
      throw codedError('invalid-params', '密钥必须是不超过 8192 字符的非空字符串');
    }
    const secrets = readCapabilitySecrets();
    const entry = secrets[cap.id] ?? {};
    entry[key] = rawValue;
    secrets[cap.id] = entry;
    writeCapabilitySecrets(secrets);
    logCapability(`secret capability=${cap.id} key=${key} action=set`);
    return { ok: true, key, set: true };
  }

  function capabilitiesClearSecret(id: string, key: string): unknown {
    const cap = requireCapability(id);
    if (!declaredSecret(cap, key)) throw codedError('invalid-params', `能力未声明该密钥：${key}`);
    const secrets = readCapabilitySecrets();
    const entry = secrets[cap.id];
    if (entry && Object.hasOwn(entry, key)) {
      delete entry[key];
      if (Object.keys(entry).length === 0) delete secrets[cap.id];
      writeCapabilitySecrets(secrets);
    }
    logCapability(`secret capability=${cap.id} key=${key} action=clear`);
    return { ok: true, key, set: false };
  }

  function capabilitiesRemove(id: string): unknown {
    const result = manager.removeCapability('browser', id);
    if (!result.ok) throw new Error(result.message);
    invalidateBrowserCapabilities();
    stopBackgroundFor(id);
    return { ok: true };
  }

  function capabilitiesReload(id: string): unknown {
    const result = manager.readCapability('browser', id);
    if (!result.ok) throw new Error(result.message);
    invalidateBrowserCapabilities();
    reloadAllGuests();
    startBackgroundFor(result.capability);
    return { ok: true };
  }

  async function capabilitiesExecuteAction(
    id: string,
    actionId: string,
    rawTrigger?: unknown,
  ): Promise<unknown> {
    const trigger = normalizeActionTrigger(rawTrigger);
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
    const sourceLabel = trigger ? ` source=${trigger.source}` : '';
    try {
      let script = '';
      try {
        script = buildCapabilityActionScript(
          cap.manifest,
          action,
          source,
          token,
          trigger,
          capabilitySchemeBase(cap),
        );
      } catch (error) {
        throw codedError('action-build', `构建能力动作失败：${errorMessage(error)}`);
      }
      try {
        const result = await executeGuestScript<unknown>(target.guest, script);
        logCapability(
          `action capability=${cap.id} version=${cap.version} action=${actionId} url=${target.pageUrl}${sourceLabel}`,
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
        const entries = readHistoryOrNull();
        if (entries === null) throw codedError('corrupt', 'history file is unreadable; remove skipped');
        saveHistory(removeHistory(entries, target));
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
        profileId: DEFAULT_BROWSER_PROFILE_ID,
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

  /**
   * Capability secrets live in one 0600 file keyed by capability id, never in
   * the capability storage the page bridge can read back. Only main touches it.
   */
  function readCapabilitySecrets(): Record<string, Record<string, string>> {
    if (!fs.existsSync(capabilitySecretsFile)) return {};
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(capabilitySecretsFile, 'utf8'));
      const record = readObject(parsed);
      const secrets = record ? readObject(record.secrets) : null;
      const result: Record<string, Record<string, string>> = {};
      if (!secrets) return result;
      for (const [capabilityId, value] of Object.entries(secrets)) {
        const entry = readObject(value);
        if (!entry || !SAFE_SEGMENT.test(capabilityId)) continue;
        const strings: Record<string, string> = {};
        for (const [key, text] of Object.entries(entry)) {
          if (typeof text === 'string' && text.length > 0) strings[key] = text;
        }
        result[capabilityId] = strings;
      }
      return result;
    } catch (error) {
      logCapability(`secrets read failed: ${errorMessage(error)}`);
      return {};
    }
  }

  function writeCapabilitySecrets(secrets: Record<string, Record<string, string>>): void {
    ensurePrivateDir(fs, stateDir);
    writeJsonAtomic(envFs, capabilitySecretsFile, { schemaVersion: 1, secrets });
  }

  function declaredSetting(cap: CapabilityRecord, key: string): CapabilitySetting | undefined {
    const declared = Array.isArray(cap.manifest.settings) ? cap.manifest.settings : [];
    return declared.find((setting) => setting.key === key);
  }

  function declaredSecret(cap: CapabilityRecord, key: string): boolean {
    const declared = Array.isArray(cap.manifest.secrets) ? cap.manifest.secrets : [];
    return declared.some((secret) => secret.key === key);
  }

  /** Validate one setting value against its declaration; `null` clears back to the default. */
  function coerceSettingValue(
    setting: CapabilitySetting,
    raw: unknown,
  ): { ok: true; value: JsonValue | null } | { ok: false; message: string } {
    if (raw === null || raw === undefined) return { ok: true, value: null };
    if (setting.type === 'boolean') {
      return typeof raw === 'boolean'
        ? { ok: true, value: raw }
        : { ok: false, message: '设置值必须是布尔值' };
    }
    if (setting.type === 'number') {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return { ok: false, message: '设置值必须是数字' };
      }
      if (setting.min !== undefined && raw < setting.min) {
        return { ok: false, message: `设置值不能小于 ${setting.min}` };
      }
      if (setting.max !== undefined && raw > setting.max) {
        return { ok: false, message: `设置值不能大于 ${setting.max}` };
      }
      return { ok: true, value: raw };
    }
    if (setting.type === 'string' || setting.type === 'ai-channel') {
      if (typeof raw !== 'string' || raw.length > MAX_SETTING_TEXT_LENGTH) {
        return { ok: false, message: '设置值必须是字符串' };
      }
      return { ok: true, value: raw };
    }
    if (setting.type === 'select') {
      const allowed = (setting.options ?? []).map((option) => option.value);
      return typeof raw === 'string' && allowed.includes(raw)
        ? { ok: true, value: raw }
        : { ok: false, message: '设置值不在可选项内' };
    }
    return { ok: false, message: '未知的设置类型' };
  }

  /** Toolbar icons reach the window as data URLs; other file types and oversize icons are dropped. */
  function capabilityIconDataUrl(cap: CapabilityRecord, relativePath: string): string | undefined {
    const lower = relativePath.toLowerCase();
    const mime = lower.endsWith('.svg') ? 'image/svg+xml' : lower.endsWith('.png') ? 'image/png' : '';
    if (!mime) return undefined;
    try {
      const versionDir = paths.capabilityVersionDir('browser', cap.id, cap.version);
      const target = resolvePackagePath(versionDir, relativePath, join);
      const stat = fs.statSync(target);
      if (!stat.isFile()) return undefined;
      const bytes = fs.readFileSync(target);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_CAPABILITY_ICON_BYTES) return undefined;
      return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  const CAPABILITY_ASSET_MIME: Record<string, string> = {
    js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    xml: 'text/xml; charset=utf-8',
    json: 'application/json; charset=utf-8',
    html: 'text/html; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
  };

  function capabilityAssetMime(relativePath: string): string {
    const dot = relativePath.lastIndexOf('.');
    const ext = dot >= 0 ? relativePath.slice(dot + 1).toLowerCase() : '';
    return CAPABILITY_ASSET_MIME[ext] ?? 'application/octet-stream';
  }

  /** Base URL of a capability's assets when the standalone runtime serves them by scheme. */
  function capabilitySchemeBase(cap: CapabilityRecord): string | null {
    if (data.standalone !== true) return null;
    return `${CAPABILITY_SCHEME}://${CAPABILITY_SCHEME_HOST}/${encodeURIComponent(cap.id)}/${encodeURIComponent(cap.version)}/`;
  }

  function readCapabilityAsset(
    cap: CapabilityRecord,
    relativePath: string,
  ): { bytes: Uint8Array; mime: string } | null {
    try {
      const versionDir = paths.capabilityVersionDir('browser', cap.id, cap.version);
      const target = resolvePackagePath(versionDir, relativePath, join);
      const stat = fs.statSync(target);
      if (!stat.isFile()) return null;
      const bytes = fs.readFileSync(target);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_CAPABILITY_RESOURCE_BYTES) return null;
      return { bytes, mime: capabilityAssetMime(relativePath) };
    } catch {
      return null;
    }
  }

  function capabilityAssetResponse(
    status: number,
    body?: Uint8Array | string,
    headers?: Record<string, string>,
  ): unknown {
    if (typeof Response !== 'function') return { status };
    return new Response((body ?? null) as BodyInit | null, { status, headers: headers ?? {} });
  }

  /** `zcode-cap://cap/<capabilityId>/<version>/<relative path>` serves enabled capability packages. */
  function handleCapabilityAssetRequest(rawRequest: unknown): unknown {
    const request = readObject(rawRequest);
    const rawUrl = request && typeof request.url === 'string' ? request.url : '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return capabilityAssetResponse(404, 'not found');
    }
    if (parsed.protocol !== `${CAPABILITY_SCHEME}:` || parsed.hostname !== CAPABILITY_SCHEME_HOST) {
      return capabilityAssetResponse(404, 'not found');
    }
    const segments: string[] = [];
    for (const part of parsed.pathname.split('/')) {
      if (!part) continue;
      try {
        segments.push(decodeURIComponent(part));
      } catch {
        return capabilityAssetResponse(404, 'not found');
      }
    }
    if (segments.length < 3) return capabilityAssetResponse(404, 'not found');
    const capabilityId = segments[0]!;
    const version = segments[1]!;
    const found = manager.readCapability('browser', capabilityId);
    if (!found.ok || !found.capability.enabled || found.capability.version !== version) {
      return capabilityAssetResponse(404, 'not found');
    }
    const asset = readCapabilityAsset(found.capability, segments.slice(2).join('/'));
    if (!asset) return capabilityAssetResponse(404, 'not found');
    return capabilityAssetResponse(200, asset.bytes, {
      'content-type': asset.mime,
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    });
  }

  function registerCapabilitySchemeHandler(): void {
    if (data.standalone !== true) return;
    const protocolApi = electron?.protocol;
    if (!protocolApi || typeof protocolApi.handle !== 'function') {
      logCapability('scheme handler unavailable: protocol.handle missing');
      return;
    }
    try {
      protocolApi.handle(CAPABILITY_SCHEME, (request: unknown) => handleCapabilityAssetRequest(request));
    } catch (error) {
      logCapability(`scheme handler failed: ${errorMessage(error)}`);
    }
  }

  // -------------------------------------------------------------------------
  // Capability channels: assets, net, AI, theme, events
  // -------------------------------------------------------------------------

  function resolveFetchWithInit():
    ((url: string, init?: Record<string, unknown>) => Promise<unknown>) | null {
    try {
      const session = electron?.session?.fromPartition?.(SHARED_COOKIE_PARTITION);
      if (session && typeof session.fetch === 'function') {
        const sessionFetch = session.fetch.bind(session);
        return (url, init) => Promise.resolve(sessionFetch(url, init));
      }
    } catch {
      // Fall back to the main-process fetch below.
    }
    if (typeof fetch === 'function') {
      return (url, init) => Promise.resolve(fetch(url, (init ?? {}) as RequestInit));
    }
    return null;
  }

  function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(codedError('timeout', `${label}（${ms} ms）`)), ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  }

  async function readResponseJson(response: unknown): Promise<unknown> {
    const reader = readObject(response)?.json;
    if (typeof reader !== 'function') return null;
    try {
      return await (reader as () => Promise<unknown>).call(response);
    } catch {
      return null;
    }
  }

  function resolveZcodeDataDir(): string {
    if (typeof data.zcodeDataDir === 'string' && isSafeAbsolutePath(data.zcodeDataDir.trim())) {
      return data.zcodeDataDir.trim();
    }
    const env = readProcessEnv();
    const envDir = typeof env.ZCODE_DATA_DIR === 'string' ? env.ZCODE_DATA_DIR.trim() : '';
    if (envDir && isSafeAbsolutePath(envDir)) return envDir;
    try {
      const os = host.require('node:os') as { homedir?(): string };
      const home = typeof os.homedir === 'function' ? os.homedir() : '';
      if (home && isSafeAbsolutePath(home)) return join(home, '.zcode');
    } catch {
      // Missing os module leaves no data directory.
    }
    return '';
  }

  function aiConfigDir(): string {
    if (typeof data.aiConfigDir === 'string' && isSafeAbsolutePath(data.aiConfigDir)) {
      return data.aiConfigDir;
    }
    const base = resolveZcodeDataDir();
    return base ? join(base, 'v2') : '';
  }

  function translationSettingsFile(): string {
    if (
      typeof data.translationSettingsFile === 'string' &&
      isSafeAbsolutePath(data.translationSettingsFile.trim())
    ) {
      return data.translationSettingsFile.trim();
    }
    const base = resolveZcodeDataDir();
    return base ? join(base, 'zcode-patches', 'settings.json') : '';
  }

  function readTranslationSettings(): ReturnType<typeof parseTranslationSettings> {
    const file = translationSettingsFile();
    if (file) {
      try {
        if (fs.existsSync(file)) return parseTranslationSettings(JSON.parse(fs.readFileSync(file, 'utf8')));
      } catch {
        // Fall through to the in-process runtime values when the file is unreadable.
      }
    }
    const runtime = (globalThis as { __zcodePatches?: { values?: unknown } }).__zcodePatches;
    return parseTranslationSettings({ values: runtime?.values ?? {} });
  }

  function builtinProviderConfigPath(): string {
    if (typeof data.builtinProviderConfig === 'string' && isSafeAbsolutePath(data.builtinProviderConfig)) {
      return data.builtinProviderConfig;
    }
    return '/opt/ZCode/resources/config/provider/zcode-builtin.json';
  }

  function readConfigJson(file: string): unknown {
    if (!file) return undefined;
    try {
      if (!fs.existsSync(file)) return undefined;
      return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    } catch {
      return undefined;
    }
  }

  /** Local OpenAI-compatible runtimes that answer `/models`; unreachable ones are skipped. */
  async function localAiChannels(
    doFetch: ((url: string, init?: Record<string, unknown>) => Promise<unknown>) | null,
  ): Promise<AiChannel[]> {
    if (!doFetch) return [];
    const presets = [
      { id: 'local:ollama', label: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
      { id: 'local:llamacpp', label: '本地 llama.cpp', baseUrl: 'http://127.0.0.1:8080/v1' },
    ];
    const results = await Promise.all(
      presets.map(async (preset): Promise<AiChannel | null> => {
        try {
          const response = await withTimeout(
            doFetch(`${preset.baseUrl}/models`, { credentials: 'omit' }),
            700,
            '本地模型探测超时',
          );
          const info = response as { ok?: boolean; status?: number } | null;
          if (!info || info.ok === false || typeof info.status !== 'number' || info.status >= 400) {
            return null;
          }
          const json = await readResponseJson(response);
          const list = Array.isArray(objRecord(json)?.data) ? (objRecord(json)!.data as unknown[]) : [];
          const models = list.map((item) => textOf(objRecord(item)?.id)).filter(Boolean);
          if (models.length === 0) return null;
          return {
            id: preset.id,
            label: preset.label,
            models,
            apiType: 'openai',
            baseUrl: preset.baseUrl,
            apiKey: '',
            headers: {},
            reasoningOff: false,
          };
        } catch {
          return null;
        }
      }),
    );
    return results.filter((item): item is AiChannel => item !== null);
  }

  let aiChannelCache: { at: number; channels: AiChannel[] } | null = null;
  let aiChannelPending: Promise<AiChannel[]> | null = null;

  function remoteAiChannels(): AiChannel[] {
    const dir = aiConfigDir();
    const providerConfig = readConfigJson(dir ? join(dir, 'provider_config.json') : '');
    const builtinConfig = readConfigJson(dir ? join(dir, 'config.json') : '');
    const builtinCatalog = readConfigJson(builtinProviderConfigPath());
    return [
      ...providerConfigAiChannels(providerConfig, builtinCatalog),
      ...builtinConfigAiChannels(builtinConfig),
    ];
  }

  async function discoverAiChannels(): Promise<AiChannel[]> {
    if (aiChannelCache && Date.now() - aiChannelCache.at < 15000) return aiChannelCache.channels;
    if (aiChannelPending) return aiChannelPending;
    aiChannelPending = (async () => {
      const remote = remoteAiChannels();
      const local = await localAiChannels(resolveFetchWithInit());
      const channels = [...remote, ...local];
      aiChannelCache = { at: Date.now(), channels };
      return channels;
    })();
    try {
      return await aiChannelPending;
    } finally {
      aiChannelPending = null;
    }
  }

  async function capabilitiesAiChannels(): Promise<unknown> {
    const channels = await discoverAiChannels();
    return channels.map((channel) => ({
      id: channel.id,
      label: channel.label,
      models: [...channel.models],
    }));
  }

  function hostAllowedForCapability(cap: CapabilityRecord, hostname: string): boolean {
    const hosts = Array.isArray(cap.manifest.hosts) ? cap.manifest.hosts : [];
    const host = hostname.toLowerCase();
    return hosts.some((pattern) => {
      const lower = pattern.toLowerCase();
      if (lower.startsWith('*.')) {
        const suffix = lower.slice(2);
        return host === suffix || host.endsWith(`.${suffix}`);
      }
      return host === lower;
    });
  }

  const NET_REQUEST_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
  const NET_REQUEST_DEFAULT_TIMEOUT_MS = 15000;
  const NET_REQUEST_MAX_TIMEOUT_MS = 60000;
  const NET_REQUEST_MAX_BODY_BYTES = 1024 * 1024;
  const NET_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;
  const AI_REQUEST_TIMEOUT_MS = 60000;
  const FORBIDDEN_REQUEST_HEADERS = new Set([
    'host',
    'cookie',
    'connection',
    'content-length',
    'transfer-encoding',
  ]);

  async function handleCapabilityNetRequest(
    cap: CapabilityRecord,
    payload: AnyRecord,
  ): Promise<EnvBrowserCapabilityResponse> {
    try {
      const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
      let target: URL;
      try {
        target = new URL(rawUrl);
      } catch {
        return capabilityFailure('invalid-params', 'net.request 需要合法的 URL');
      }
      if (target.protocol !== 'http:' && target.protocol !== 'https:') {
        return capabilityFailure('not-permitted', 'net.request 只允许 http 与 https');
      }
      if (!hostAllowedForCapability(cap, target.hostname)) {
        return capabilityFailure(
          'not-permitted',
          `net.request 目标主机未在 hosts 中声明：${target.hostname}`,
        );
      }
      const method = typeof payload.method === 'string' ? payload.method.toUpperCase() : 'GET';
      if (!NET_REQUEST_METHODS.has(method)) {
        return capabilityFailure('invalid-params', `不支持的请求方法：${method}`);
      }
      const headers: Record<string, string> = {};
      const rawHeaders = readObject(payload.headers);
      if (rawHeaders) {
        let count = 0;
        for (const [name, value] of Object.entries(rawHeaders)) {
          if (count >= 50) break;
          if (typeof value !== 'string' || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) continue;
          if (FORBIDDEN_REQUEST_HEADERS.has(name.toLowerCase())) continue;
          headers[name] = value.slice(0, 4096);
          count += 1;
        }
      }
      const body =
        method === 'GET' || method === 'HEAD'
          ? undefined
          : typeof payload.body === 'string'
            ? payload.body
            : undefined;
      if (body !== undefined && Buffer.byteLength(body) > NET_REQUEST_MAX_BODY_BYTES) {
        return capabilityFailure('invalid-params', 'net.request 请求体超过 1 MiB');
      }
      const timeoutMs =
        typeof payload.timeoutMs === 'number' && Number.isFinite(payload.timeoutMs)
          ? Math.min(Math.max(Math.round(payload.timeoutMs), 100), NET_REQUEST_MAX_TIMEOUT_MS)
          : NET_REQUEST_DEFAULT_TIMEOUT_MS;
      const doFetch = resolveFetchWithInit();
      if (!doFetch) return capabilityFailure('network-unavailable', '网络请求不可用');
      const response = await withTimeout(
        doFetch(target.toString(), { method, headers, body, credentials: 'omit' }),
        timeoutMs,
        'net.request 超时',
      );
      const info = response as ExportFetchResponseLike | null;
      const status = typeof info?.status === 'number' ? info.status : 0;
      const ok = info?.ok !== false && status < 400;
      const contentType =
        typeof info?.headers?.get === 'function' ? (info.headers.get('content-type') ?? '') : '';
      const bytes =
        typeof info?.arrayBuffer === 'function' ? new Uint8Array(await info.arrayBuffer()) : new Uint8Array();
      if (bytes.byteLength > NET_RESPONSE_MAX_BYTES) {
        return capabilityFailure('too-large', `net.request 响应超过 ${NET_RESPONSE_MAX_BYTES} 字节`);
      }
      const value: AnyRecord = { status, ok, contentType };
      if (/^(text\/|application\/(json|xml|javascript))/i.test(contentType)) {
        value.text = Buffer.from(bytes).toString('utf8');
      } else {
        value.base64 = Buffer.from(bytes).toString('base64');
      }
      return { ok: true, value };
    } catch (error) {
      return capabilityFailure(errorCode(error), errorMessage(error));
    }
  }

  /** Channel chosen for an AI capability: explicit request value, else its ai-channel setting. */
  function storedAiChannelChoice(cap: CapabilityRecord): string {
    const declared = Array.isArray(cap.manifest.settings) ? cap.manifest.settings : [];
    const setting = declared.find((item) => item.type === 'ai-channel');
    if (!setting) return '';
    try {
      const stored = readCapabilityStorage(cap.id)[setting.key];
      return typeof stored === 'string' ? stored.trim() : '';
    } catch {
      return '';
    }
  }

  async function handleCapabilityAiComplete(
    cap: CapabilityRecord,
    payload: AnyRecord,
  ): Promise<EnvBrowserCapabilityResponse> {
    try {
      const rawMessages = Array.isArray(payload.messages) ? payload.messages : [];
      const messages: AiMessage[] = [];
      for (const item of rawMessages.slice(0, 200)) {
        const record = readObject(item);
        if (!record) continue;
        const role: AiMessage['role'] =
          record.role === 'system' ? 'system' : record.role === 'assistant' ? 'assistant' : 'user';
        const content = typeof record.content === 'string' ? record.content : '';
        if (!content) continue;
        if (content.length > 200000) {
          return capabilityFailure('invalid-params', 'ai.complete 单条消息过长');
        }
        messages.push({ role, content });
      }
      if (messages.length === 0) {
        return capabilityFailure('invalid-params', 'ai.complete 需要至少一条消息');
      }
      const requested = typeof payload.channel === 'string' ? payload.channel.trim() : '';
      const channelId = requested || storedAiChannelChoice(cap);
      if (!channelId) return capabilityFailure('not-configured', '尚未为能力选择 AI 渠道');
      const channels = await discoverAiChannels();
      const channel = channels.find((item) => item.id === channelId);
      if (!channel) return capabilityFailure('channel-unavailable', `AI 渠道不可用：${channelId}`);
      const requestedModel = typeof payload.model === 'string' ? payload.model.trim() : '';
      const model =
        requestedModel && channel.models.includes(requestedModel)
          ? requestedModel
          : (channel.models[0] ?? '');
      if (!model) return capabilityFailure('channel-unavailable', 'AI 渠道没有可用模型');
      const maxTokens =
        typeof payload.maxTokens === 'number' && Number.isFinite(payload.maxTokens)
          ? Math.min(Math.max(Math.round(payload.maxTokens), 1), 8192)
          : 1024;
      const temperature =
        typeof payload.temperature === 'number' && Number.isFinite(payload.temperature)
          ? payload.temperature
          : undefined;
      const aiRequest = buildAiRequest(channel, model, messages, maxTokens, temperature);
      const doFetch = resolveFetchWithInit();
      if (!doFetch) return capabilityFailure('network-unavailable', '网络请求不可用');
      const response = await withTimeout(
        doFetch(aiRequest.url, {
          method: 'POST',
          headers: aiRequest.headers,
          body: JSON.stringify(aiRequest.body),
          credentials: 'omit',
        }),
        AI_REQUEST_TIMEOUT_MS,
        'ai.complete 超时',
      );
      const info = response as { ok?: boolean; status?: number } | null;
      const status = typeof info?.status === 'number' ? info.status : 0;
      if (!info || info.ok === false || status >= 400) {
        logCapability(
          `ai.complete upstream error capability=${cap.id} channel=${channelId} status=${status}`,
        );
        return capabilityFailure('upstream-error', `AI 渠道返回 HTTP ${status}`);
      }
      const text = extractAiText(channel.apiType, await readResponseJson(response));
      if (text === null) return capabilityFailure('upstream-error', 'AI 渠道响应无法解析');
      return { ok: true, value: { text, model, channel: channel.id } };
    } catch (error) {
      return capabilityFailure(errorCode(error), errorMessage(error));
    }
  }

  // -------------------------------------------------------------------------
  // Translation: selection and full-page translation through the chosen model
  // -------------------------------------------------------------------------

  const translationStates = new Map<string, Omit<EnvBrowserTranslationState, 'tabId'>>();

  function setTranslationState(
    tabId: string,
    state: TranslationTabStatus,
    extra: { progress?: number; total?: number; error?: string } = {},
  ): void {
    if (!tabId) return;
    const previous = translationStates.get(tabId);
    const next: Omit<EnvBrowserTranslationState, 'tabId'> = { state };
    if (typeof extra.progress === 'number' && Number.isFinite(extra.progress)) {
      next.progress = Math.max(0, Math.floor(extra.progress));
    } else if (
      state === 'translating' &&
      previous?.state === 'translating' &&
      previous.progress !== undefined
    ) {
      next.progress = previous.progress;
    }
    if (typeof extra.total === 'number' && Number.isFinite(extra.total)) {
      next.total = Math.max(0, Math.floor(extra.total));
    } else if (state === 'translating' && previous?.state === 'translating' && previous.total !== undefined) {
      next.total = previous.total;
    }
    if (extra.error) next.error = extra.error.slice(0, 500);
    if (state === 'idle') {
      translationStates.delete(tabId);
    } else {
      translationStates.set(tabId, next);
    }
    const contents =
      win && !(typeof win.isDestroyed === 'function' && win.isDestroyed()) ? win.webContents : null;
    if (contents && typeof contents.send === 'function') {
      try {
        contents.send(ENV_BROWSER_IPC.translateState, {
          tabId,
          ...next,
        } satisfies EnvBrowserTranslationState);
      } catch {
        // A closing window drops state updates.
      }
    }
  }

  function resetTranslationState(tabId: string): void {
    if (!tabId) return;
    if (!translationStates.has(tabId)) return;
    setTranslationState(tabId, 'idle');
  }

  function guestSender(event: unknown): { wcId: number; tabId?: string } | null {
    const wcId = senderIdOf(event);
    if (wcId === undefined) return null;
    if (!knownGuestIds.has(wcId) && !guests.has(wcId)) return null;
    return { wcId, tabId: wcToTab.get(wcId) };
  }

  function translationFailure(error: unknown): EnvBrowserTranslationResponse {
    return { ok: false, error: { code: errorCode(error), message: errorMessage(error) } };
  }

  async function resolveTranslationModel(): Promise<{
    channel: AiChannel;
    model: string;
    settings: ReturnType<typeof parseTranslationSettings>;
  }> {
    const settings = readTranslationSettings();
    if (!settings.providerId || !settings.modelId) {
      throw codedError(
        'not-configured',
        '请先在 ZCode「补丁设置 → ZCode Browser」里选择翻译模型的供应商与模型',
      );
    }
    const channels = settings.providerId.startsWith('local:')
      ? await discoverAiChannels()
      : remoteAiChannels();
    const channel = channels.find((item) => item.id === settings.providerId);
    if (!channel) {
      throw codedError('channel-unavailable', '翻译渠道不可用，请在补丁设置中重新选择翻译模型');
    }
    if (!channel.models.includes(settings.modelId)) {
      throw codedError('channel-unavailable', '所选翻译模型不在该渠道当前启用的模型列表中');
    }
    return { channel, model: settings.modelId, settings };
  }

  const reasoningEffortRejected = new Set<string>();

  async function requestTranslationText(
    channel: AiChannel,
    model: string,
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens: number,
  ): Promise<{ text: string; finishReason: string | null }> {
    const reasoningKey = `${channel.id}\u0000${model}`;
    const wantsReasoningOff =
      !reasoningEffortRejected.has(reasoningKey) &&
      (channel.reasoningOff || channel.reasoningEffortModels?.has(model) === true);
    const attempt = async (reasoningOff: boolean): Promise<{ response: unknown; status: number }> => {
      const aiRequest = buildAiRequest(
        channel,
        model,
        messages,
        maxTokens,
        0.2,
        reasoningOff ? { reasoning: 'off' } : undefined,
      );
      const doFetch = resolveFetchWithInit();
      if (!doFetch) throw codedError('network-unavailable', '网络请求不可用');
      let response: unknown;
      try {
        response = await withTimeout(
          doFetch(aiRequest.url, {
            method: 'POST',
            headers: aiRequest.headers,
            body: JSON.stringify(aiRequest.body),
            credentials: 'omit',
          }),
          AI_REQUEST_TIMEOUT_MS,
          '翻译请求超时',
        );
      } catch (error) {
        if (errorCode(error) !== 'internal-error') throw error;
        throw codedError('network-error', `翻译请求失败：${errorMessage(error)}`);
      }
      const info = response as { ok?: boolean; status?: number } | null;
      const status = typeof info?.status === 'number' ? info.status : 0;
      return { response, status };
    };
    let { response, status } = await attempt(wantsReasoningOff);
    if (wantsReasoningOff && (status === 400 || status === 422)) {
      // Some providers reject an unknown reasoning field; retry once without it.
      reasoningEffortRejected.add(reasoningKey);
      channel.reasoningEffortRejected = true;
      ({ response, status } = await attempt(false));
    }
    const info = response as { ok?: boolean; status?: number } | null;
    if (!info || info.ok === false || status >= 400) {
      logBrowser(`translation upstream error channel=${channel.id} status=${status}`);
      throw codedError('upstream-error', `翻译服务返回 HTTP ${status}`);
    }
    const raw = await readResponseJson(response);
    const completion = extractAiCompletion(channel.apiType, raw);
    if (completion.text === null || !completion.text.trim()) {
      if (completion.finishReason === 'length' || completion.finishReason === 'max_tokens') {
        throw codedError('truncated', '翻译结果被截断：模型在输出译文前耗尽输出额度（推理仍开启或译文过长）');
      }
      throw codedError('invalid-response', '翻译服务返回了空译文');
    }
    return { text: completion.text, finishReason: completion.finishReason };
  }

  async function requestTranslationWithBoost(
    channel: AiChannel,
    model: string,
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens: number,
  ): Promise<{ text: string; finishReason: string | null }> {
    try {
      return await requestTranslationText(channel, model, messages, maxTokens);
    } catch (error) {
      if (errorCode(error) !== 'truncated' || maxTokens >= 8192) throw error;
      const boosted = Math.min(8192, Math.max(maxTokens * 2, 2048));
      return requestTranslationText(channel, model, messages, boosted);
    }
  }

  function readPageTranslationSegments(raw: unknown): TranslationSegment[] {
    const list = Array.isArray(raw) ? raw : [];
    const segments: TranslationSegment[] = [];
    let total = 0;
    for (const item of list.slice(0, MAX_TRANSLATION_SEGMENTS)) {
      const record = readObject(item);
      if (!record) continue;
      const id = typeof record.id === 'string' ? record.id.trim() : '';
      const text = typeof record.text === 'string' ? record.text : '';
      if (!id || id.length > 96 || !text.trim()) continue;
      const clipped = text.slice(0, MAX_TRANSLATION_SEGMENT_CHARS);
      if (segments.length > 0 && total + clipped.length > MAX_TRANSLATION_BATCH_CHARS) break;
      const context = typeof record.context === 'string' ? record.context.slice(0, 800) : '';
      segments.push({ id, text: clipped, ...(context ? { context } : {}) });
      total += clipped.length;
    }
    return segments;
  }

  async function requestPageTranslationBatch(
    channel: AiChannel,
    model: string,
    language: string,
    pageUrl: string,
    segments: TranslationSegment[],
    depth = 0,
  ): Promise<Array<{ id: string; text: string }>> {
    const splitAndRetry = async (): Promise<Array<{ id: string; text: string }>> => {
      const middle = Math.ceil(segments.length / 2);
      const left = await requestPageTranslationBatch(
        channel,
        model,
        language,
        pageUrl,
        segments.slice(0, middle),
        depth + 1,
      );
      const right = await requestPageTranslationBatch(
        channel,
        model,
        language,
        pageUrl,
        segments.slice(middle),
        depth + 1,
      );
      return [...left, ...right];
    };
    const totalChars = segments.reduce((sum, segment) => sum + segment.text.length, 0);
    const messages = buildPageBatchMessages(segments, language, pageUrl);
    const ids = segments.map((segment) => segment.id);
    let completion: { text: string; finishReason: string | null };
    try {
      completion = await requestTranslationWithBoost(
        channel,
        model,
        messages,
        maxTokensForTranslation(totalChars, true),
      );
    } catch (error) {
      const code = errorCode(error);
      if (depth < 2 && segments.length > 1 && (code === 'truncated' || code === 'invalid-response')) {
        return splitAndRetry();
      }
      throw error;
    }
    if (completion.finishReason === 'length' || completion.finishReason === 'max_tokens') {
      if (depth < 2 && segments.length > 1) return splitAndRetry();
      throw codedError('truncated', '翻译结果被截断，请缩短页面内容后重试');
    }
    let map: Map<string, string>;
    try {
      map = parsePageBatchResponse(completion.text, ids);
    } catch (error) {
      if (depth < 2 && segments.length > 1) return splitAndRetry();
      throw codedError('invalid-response', errorMessage(error));
    }
    const translations: Array<{ id: string; text: string }> = [];
    const missing: TranslationSegment[] = [];
    for (const segment of segments) {
      const text = map.get(segment.id);
      if (text) translations.push({ id: segment.id, text });
      else missing.push(segment);
    }
    if (missing.length > 0 && depth < 2) {
      try {
        const retried = await requestPageTranslationBatch(
          channel,
          model,
          language,
          pageUrl,
          missing,
          depth + 1,
        );
        translations.push(...retried);
      } catch (error) {
        logBrowser(`translation missing segments retry failed code=${errorCode(error)}`);
      }
    }
    return translations;
  }

  async function handleGuestTranslate(
    event: unknown,
    rawPayload: unknown,
  ): Promise<EnvBrowserTranslationResponse> {
    const sender = guestSender(event);
    if (!sender) return { ok: false, error: { code: 'unauthorized', message: '未授权的页面翻译请求' } };
    const payload = readObject(rawPayload) ?? {};
    try {
      if (payload.kind === 'selection') {
        const text = typeof payload.text === 'string' ? payload.text : '';
        if (!text.trim()) throw codedError('invalid-params', '没有可翻译的选中文本');
        if (text.length > MAX_SELECTION_CHARS) {
          throw codedError('invalid-params', '选中文本过长，请分段翻译');
        }
        const context = typeof payload.context === 'string' ? payload.context.slice(0, 1200) : '';
        const { channel, model, settings } = await resolveTranslationModel();
        const messages = buildSelectionMessages(text, settings.targetLanguage, context);
        const completion = await requestTranslationWithBoost(
          channel,
          model,
          messages,
          maxTokensForTranslation(text.length, false),
        );
        if (completion.finishReason === 'length' || completion.finishReason === 'max_tokens') {
          throw codedError('truncated', '译文被截断，请缩短选区或分段翻译');
        }
        let translated: string;
        try {
          translated = parseSelectionResponse(completion.text);
        } catch (error) {
          throw codedError('invalid-response', errorMessage(error));
        }
        return {
          ok: true,
          text: translated,
          model,
          channel: channel.id,
        };
      }
      if (payload.kind === 'page') {
        const segments = readPageTranslationSegments(payload.segments);
        if (segments.length === 0) throw codedError('invalid-params', '没有可翻译的页面文本');
        const pageUrl = typeof payload.pageUrl === 'string' ? payload.pageUrl.slice(0, 300) : '';
        const { channel, model, settings } = await resolveTranslationModel();
        const wanted = segments.filter(
          (segment) => !shouldSkipPageTranslation(segment.text, settings.targetLanguage),
        );
        if (wanted.length === 0) {
          return { ok: true, translations: [], model, channel: channel.id };
        }
        const translations = await requestPageTranslationBatch(
          channel,
          model,
          settings.targetLanguage,
          pageUrl,
          wanted,
        );
        if (translations.length === 0) {
          throw codedError('invalid-response', '模型没有返回对应段落的译文');
        }
        return { ok: true, translations, model, channel: channel.id };
      }
      throw codedError('invalid-params', '不支持的翻译请求类型');
    } catch (error) {
      logBrowser(`translation failed code=${errorCode(error)} message=${errorMessage(error).slice(0, 240)}`);
      return translationFailure(error);
    }
  }

  function handleGuestTranslateEvent(event: unknown, rawPayload: unknown): void {
    const sender = guestSender(event);
    if (!sender?.tabId) return;
    const payload = readObject(rawPayload);
    if (!payload) return;
    const stateValue = payload.state;
    const state: TranslationTabStatus =
      stateValue === 'translating' || stateValue === 'translated' || stateValue === 'error'
        ? stateValue
        : 'idle';
    const extra: { progress?: number; total?: number; error?: string } = {};
    if (typeof payload.progress === 'number' && Number.isFinite(payload.progress)) {
      extra.progress = payload.progress;
    }
    if (typeof payload.total === 'number' && Number.isFinite(payload.total)) extra.total = payload.total;
    if (typeof payload.error === 'string') extra.error = payload.error.slice(0, 500);
    setTranslationState(sender.tabId, state, extra);
  }

  function translatePageForTab(id: string, enabled: boolean): unknown {
    const tab = findTab(id);
    if (!tab) throw new Error(`env-browser: tab not found: ${id}`);
    if (isInternalTabUrl(tab.url)) return { ok: false, reason: 'internal-page' };
    const guest = guestForTab(id);
    if (!guest || typeof guest.send !== 'function') return { ok: false, reason: 'guest-unavailable' };
    try {
      const message = enabled
        ? { enabled: true, targetLanguage: readTranslationSettings().targetLanguage }
        : { enabled: false };
      guest.send(ENV_BROWSER_IPC.pageTranslate, message);
    } catch {
      return { ok: false, reason: 'guest-unavailable' };
    }
    setTranslationState(id, enabled ? 'translating' : 'idle');
    return { ok: true, enabled };
  }

  function translateSelectionForTab(id: string): unknown {
    const tab = findTab(id);
    if (!tab) throw new Error(`env-browser: tab not found: ${id}`);
    const guest = guestForTab(id);
    if (!guest || typeof guest.send !== 'function') return { ok: false, reason: 'guest-unavailable' };
    try {
      guest.send(ENV_BROWSER_IPC.pageTranslate, { kind: 'selection' });
    } catch {
      return { ok: false, reason: 'guest-unavailable' };
    }
    return { ok: true };
  }

  function handleCapabilityAssetUrl(cap: CapabilityRecord, payload: AnyRecord): EnvBrowserCapabilityResponse {
    const relative = normalizeSafeRelativePath(payload.path);
    if (relative === null) return capabilityFailure('invalid-params', 'assets.url 需要安全的相对路径');
    const base = capabilitySchemeBase(cap);
    if (base) return { ok: true, value: `${base}${relative}` };
    const asset = readCapabilityAsset(cap, relative);
    if (!asset) return capabilityFailure('not-found', `资源不存在：${relative}`);
    return {
      ok: true,
      value: `data:${asset.mime.split(';')[0]};base64,${Buffer.from(asset.bytes).toString('base64')}`,
    };
  }

  function handleCapabilityAssetSource(
    cap: CapabilityRecord,
    payload: AnyRecord,
  ): EnvBrowserCapabilityResponse {
    const relative = normalizeSafeRelativePath(payload.path);
    if (relative === null || !/\.m?js$/i.test(relative)) {
      return capabilityFailure('invalid-params', 'assets.source 需要包内的 JS 相对路径');
    }
    const asset = readCapabilityAsset(cap, relative);
    if (!asset) return capabilityFailure('not-found', `资源不存在：${relative}`);
    return { ok: true, value: { path: relative, source: Buffer.from(asset.bytes).toString('utf8') } };
  }

  type ThemePreference = 'system' | 'light' | 'dark';

  function normalizeThemePreference(raw: unknown): ThemePreference {
    return raw === 'light' || raw === 'dark' ? raw : 'system';
  }

  function loadStoredThemePreference(): ThemePreference | null {
    try {
      if (!fs.existsSync(themePreferenceFile)) return null;
      const record = readObject(JSON.parse(fs.readFileSync(themePreferenceFile, 'utf8')));
      const value = record ? record.preference : null;
      if (value === 'light' || value === 'dark' || value === 'system') return value;
      return null;
    } catch (error) {
      logBrowser(`load theme preference failed: ${errorMessage(error)}`);
      return null;
    }
  }

  function saveStoredThemePreference(mode: ThemePreference): void {
    try {
      ensurePrivateDir(fs, stateDir);
      writeJsonAtomic(envFs, themePreferenceFile, { schemaVersion: 1, preference: mode });
    } catch (error) {
      logBrowser(`persist theme preference failed: ${errorMessage(error)}`);
    }
  }

  const initialThemePreference = loadStoredThemePreference();
  let storedThemePreference: ThemePreference | null = initialThemePreference;
  let themePreference: ThemePreference = initialThemePreference ?? 'system';

  function currentEffectiveTheme(): 'light' | 'dark' {
    if (themePreference === 'light' || themePreference === 'dark') return themePreference;
    return currentThemeName();
  }

  /** Send one event to every grant of a capability (storage changes go to all its guests). */
  function pushCapabilityEvent(capabilityId: string, event: string, payload: JsonValue): void {
    for (const [token, grant] of capabilityGrants) {
      if (grant.capabilityId !== capabilityId) continue;
      const guest = guests.get(grant.guestId);
      if (!guest || typeof guest.send !== 'function') continue;
      try {
        guest.send(ENV_BROWSER_IPC.capEvent, { token, event, payload });
      } catch {
        // A closed guest drops its grants on cleanup.
      }
    }
  }

  function broadcastCapabilityEvent(event: string, payload: JsonValue): void {
    for (const [token, grant] of capabilityGrants) {
      const guest = guests.get(grant.guestId);
      if (!guest || typeof guest.send !== 'function') continue;
      try {
        guest.send(ENV_BROWSER_IPC.capEvent, { token, event, payload });
      } catch {
        // A closed guest drops its grants on cleanup.
      }
    }
  }

  /** Attach the guest debugger once; the connection is shared by screenshots and theme emulation. */
  function ensureGuestDebugger(guest: WebContentsLike): boolean {
    const debuggerApi = guest.debugger;
    if (
      !debuggerApi ||
      typeof debuggerApi.attach !== 'function' ||
      typeof debuggerApi.sendCommand !== 'function'
    ) {
      return false;
    }
    let attached = false;
    try {
      attached = typeof debuggerApi.isAttached === 'function' ? debuggerApi.isAttached() : false;
    } catch {
      attached = false;
    }
    if (attached) return true;
    try {
      debuggerApi.attach('1.3');
      return true;
    } catch (error) {
      logBrowser(`guest debugger attach failed: ${errorMessage(error)}`);
      return false;
    }
  }

  function applyEmulatedThemeToGuest(guest: WebContentsLike): void {
    let attached = false;
    try {
      attached = typeof guest.debugger?.isAttached === 'function' && guest.debugger.isAttached() === true;
    } catch {
      attached = false;
    }
    if (themePreference === 'system' && !attached) {
      guestEmulatedTheme.delete(guest);
      return;
    }
    const value = themePreference === 'system' ? '' : themePreference;
    if (attached && guestEmulatedTheme.get(guest) === value) return;
    if (!ensureGuestDebugger(guest)) return;
    try {
      const result = guest.debugger?.sendCommand?.('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value }],
      });
      guestEmulatedTheme.set(guest, value);
      if (result && typeof result.catch === 'function') {
        void result.catch((error: unknown) => {
          guestEmulatedTheme.delete(guest);
          logBrowser(`emulated theme failed: ${errorMessage(error)}`);
        });
      }
    } catch (error) {
      logBrowser(`emulated theme failed: ${errorMessage(error)}`);
    }
  }

  function applyEmulatedThemeToAllGuests(): void {
    for (const guest of guests.values()) {
      if (isGuestAlive(guest)) applyEmulatedThemeToGuest(guest);
    }
  }

  function sendSiteThemeToGuest(guest: WebContentsLike): void {
    if (!isGuestAlive(guest) || typeof guest.send !== 'function') return;
    const theme = currentEffectiveTheme();
    if (guestSentSiteTheme.get(guest) === theme) return;
    try {
      guest.send(ENV_BROWSER_IPC.siteTheme, { theme });
      guestSentSiteTheme.set(guest, theme);
    } catch {
      // A closing guest can drop theme notifications.
    }
  }

  function applySiteThemeToAllGuests(): void {
    for (const guest of guests.values()) {
      if (isGuestAlive(guest)) sendSiteThemeToGuest(guest);
    }
  }

  function setThemePreference(raw: unknown): unknown {
    const next = normalizeThemePreference(raw);
    themePreference = next;
    if (next !== storedThemePreference) {
      storedThemePreference = next;
      saveStoredThemePreference(next);
    }
    applyEmulatedThemeToAllGuests();
    applySiteThemeToAllGuests();
    broadcastCapabilityEvent('theme', { theme: currentEffectiveTheme() });
    return { ok: true, preference: themePreference, theme: currentEffectiveTheme() };
  }

  function notifyCapabilityUi(capabilityId: string, buttonId: string, state: unknown): void {
    const contents =
      win && !(typeof win.isDestroyed === 'function' && win.isDestroyed()) ? win.webContents : null;
    if (!contents || typeof contents.send !== 'function') return;
    contents.send(ENV_BROWSER_IPC.capabilityUi, { capabilityId, buttonId, state });
  }

  function notifyCapabilityToast(capabilityId: string, message: string, kind: 'info' | 'error'): void {
    const contents =
      win && !(typeof win.isDestroyed === 'function' && win.isDestroyed()) ? win.webContents : null;
    if (!contents || typeof contents.send !== 'function') return;
    contents.send(ENV_BROWSER_IPC.capabilityNotify, { capabilityId, message, kind });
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

  // -------------------------------------------------------------------------
  // Passkeys (software WebAuthn authenticator)
  // -------------------------------------------------------------------------

  const passkeyHost: PasskeyRequestHost = {
    fs,
    passkeysFile,
    stateDir,
    electron,
    guests,
    knownGuestIds,
    webAuthnCrypto: createNodeWebAuthnCrypto(crypto as unknown as NodeWebAuthnCryptoModule),
    log: logBrowser,
  };

  function normalizeCapabilityProtocol(rawUrl: unknown): { url: string; protocol: string } | null {
    if (typeof rawUrl !== 'string') return null;
    const url = rawUrl.trim();
    if (!url) return null;
    try {
      const parsed = new URL(url);
      return { url, protocol: parsed.protocol.replace(/:$/, '').toLowerCase() };
    } catch {
      return null;
    }
  }

  function capabilityProtocolAllowed(capability: CapabilityRecord, protocol: string): boolean {
    const protocols = Array.isArray(capability.manifest.protocols) ? capability.manifest.protocols : [];
    return protocols.some((item) => typeof item === 'string' && item.toLowerCase() === protocol);
  }

  function openCapabilityExternalUrl(
    capability: CapabilityRecord,
    rawUrl: unknown,
  ): EnvBrowserCapabilityResponse {
    const target = normalizeCapabilityProtocol(rawUrl);
    if (!target) return capabilityFailure('invalid-params', 'openExternal 需要合法的 URL');
    if (!capabilityProtocolAllowed(capability, target.protocol)) {
      return capabilityFailure('not-permitted', `openExternal 协议未在 protocols 中声明：${target.protocol}`);
    }
    const shell = electron?.shell;
    if (!shell || typeof shell.openExternal !== 'function') {
      return capabilityFailure('unsupported', 'shell.openExternal is unavailable');
    }
    const result = shell.openExternal(target.url);
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      void (result as Promise<unknown>).catch((error: unknown) => {
        logCapability(`openExternal failed capability=${capability.id}: ${errorMessage(error)}`);
      });
    }
    logCapability(`openExternal capability=${capability.id} protocol=${target.protocol}`);
    return { ok: true };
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
          const oldValue = Object.hasOwn(values, key) ? (values[key] ?? null) : null;
          values[key] = payload.value;
          writeCapabilityStorage(capability.id, values);
          pushCapabilityEvent(capability.id, 'storage', {
            key,
            oldValue: oldValue as JsonValue,
            newValue: payload.value,
          });
          return { ok: true };
        }
        case 'storage.remove': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          if (!key) return capabilityFailure('invalid-params', 'storage.remove requires a non-empty key');
          const values = readCapabilityStorage(capability.id);
          const removed = Object.hasOwn(values, key);
          if (removed) {
            const oldValue = (values[key] ?? null) as JsonValue;
            delete values[key];
            writeCapabilityStorage(capability.id, values);
            pushCapabilityEvent(capability.id, 'storage', { key, oldValue, newValue: null });
          }
          return { ok: true, removed };
        }
        case 'storage.keys': {
          const keys = Object.keys(readCapabilityStorage(capability.id));
          return { ok: true, keys, value: keys };
        }
        case 'storage.clear': {
          writeCapabilityStorage(capability.id, {});
          pushCapabilityEvent(capability.id, 'storage', { key: null, oldValue: null, newValue: null });
          return { ok: true };
        }
        case 'settings.get': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          const setting = declaredSetting(capability, key);
          if (!setting) return capabilityFailure('invalid-params', `能力未声明该设置：${key}`);
          const values = readCapabilityStorage(capability.id);
          const value = Object.hasOwn(values, key) ? values[key] : (setting.default ?? null);
          return { ok: true, value };
        }
        case 'secrets.isSet': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          if (!declaredSecret(capability, key)) {
            return capabilityFailure('invalid-params', `能力未声明该密钥：${key}`);
          }
          const secrets = readCapabilitySecrets()[capability.id] ?? {};
          const stored = secrets[key];
          return { ok: true, value: typeof stored === 'string' && stored.length > 0 };
        }
        case 'theme.get':
          return { ok: true, value: currentEffectiveTheme() };
        case 'ui.setState': {
          const buttonId = typeof payload.buttonId === 'string' ? payload.buttonId : '';
          const declaredButtons = Array.isArray(capability.manifest.toolbar)
            ? capability.manifest.toolbar
            : [];
          if (!buttonId || !declaredButtons.some((button) => button.id === buttonId)) {
            return capabilityFailure('invalid-params', 'ui.setState 需要已声明的工具栏按钮 id');
          }
          const rawState = readObject(payload.state) ?? {};
          const state: AnyRecord = {};
          if (typeof rawState.title === 'string') state.title = rawState.title.trim().slice(0, 120);
          if (typeof rawState.badge === 'string' || typeof rawState.badge === 'number') {
            state.badge = String(rawState.badge).trim().slice(0, 4);
          }
          if (typeof rawState.active === 'boolean') state.active = rawState.active;
          if (typeof rawState.disabled === 'boolean') state.disabled = rawState.disabled;
          notifyCapabilityUi(capability.id, buttonId, state);
          return { ok: true };
        }
        case 'net.request':
          return handleCapabilityNetRequest(capability, payload);
        case 'ai.complete':
          return handleCapabilityAiComplete(capability, payload);
        case 'assets.url':
          return handleCapabilityAssetUrl(capability, payload);
        case 'assets.source':
          return handleCapabilityAssetSource(capability, payload);
        case 'notify': {
          const message = typeof payload.message === 'string' ? payload.message.trim().slice(0, 400) : '';
          const options = readObject(payload.options) ?? {};
          const kind = options.kind === 'error' ? 'error' : 'info';
          logCapability(`notify capability=${capability.id} message=${safeLogValue(payload.message)}`);
          if (message) notifyCapabilityToast(capability.id, message, kind);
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
        case 'downloads.handoff':
          return handleCapabilityDownloadHandoff(capability, payload, event);
        case 'openExternal':
          return openCapabilityExternalUrl(capability, payload.url);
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
        const entries = readHistoryOrNull();
        if (entries === null) throw new Error('env-browser: history file is unreadable; remove skipped');
        saveHistory(removeHistory(entries, target));
        return { ok: true };
      }),
    });

    const openExternal = guarded('open-external', (...args: unknown[]) => {
      const result = openCapabilityExternalUrl(cap, args[0]);
      if (!result.ok) throw codedError(result.error.code, result.error.message);
      return true;
    });

    const settings = Object.freeze({
      get: (key: unknown): Promise<JsonValue | null> => {
        const name = typeof key === 'string' ? key : '';
        const setting = declaredSetting(cap, name);
        if (!setting) {
          return Promise.reject(codedError('invalid-params', `能力未声明该设置：${name}`));
        }
        try {
          const values = readCapabilityStorage(cap.id);
          const value = Object.hasOwn(values, setting.key) ? values[setting.key] : (setting.default ?? null);
          return Promise.resolve((value ?? null) as JsonValue | null);
        } catch (error) {
          return Promise.reject(
            error instanceof Error ? error : codedError('internal-error', errorMessage(error)),
          );
        }
      },
    });

    const downloads = Object.freeze({
      onRequest: (handler: unknown): boolean => {
        if (!capabilityHasPermission(cap, 'downloads-handoff')) {
          throw codedError('not-permitted', 'capability lacks permission: downloads-handoff');
        }
        if (typeof handler !== 'function') {
          throw codedError('invalid-params', 'downloads.onRequest 需要一个函数');
        }
        downloadHandlers.set(cap.id, {
          version: cap.version,
          handler: handler as (request: unknown) => unknown,
        });
        logCapability(`downloads.onRequest registered capability=${cap.id} version=${cap.version}`);
        return true;
      },
    });

    const services = Object.freeze({
      info: (id: unknown): AnyRecord => capabilityServiceInfo(cap, id),
      request: (id: unknown, options: unknown): Promise<AnyRecord> =>
        capabilityServiceRequest(cap, id, options),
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
      openExternal,
      settings,
      downloads,
      services,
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
    downloadHandlers.delete(cap.id);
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
    downloadHandlers.delete(id);
    if (backgroundManager) backgroundManager.stop(id);
  }

  function startAllBackgrounds(): void {
    stopAllBackgrounds();
    if (!enabled || !backgroundManager) return;
    let listed;
    try {
      listed = listBrowserCapabilities();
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
    downloadHandlers.clear();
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
    installDownloadHook();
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
          cookieSyncBridge?.flush();
          persistTabs();
        });
        browserWin.on('focus', () => {
          if (pendingCookieSyncDomains.size > 0) reloadGuestsForCookieDomains();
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
      installStandaloneCookieSync();
      if (appReady) {
        openWindowInternal();
        startAllBackgrounds();
      } else {
        pendingOpen = true;
      }
    } else {
      pendingOpen = false;
      stopAllBackgrounds();
      cookieSyncBridge?.flush();
      cookieSyncBridge?.dispose();
      cookieSyncBridge = null;
      pendingCookieSyncDomains.clear();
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
        cookieSyncBridge?.flush();
        cookieSyncBridge?.dispose();
        cookieSyncBridge = null;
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
      case 'setProfile':
        return setTabProfile(nonEmptyString(args[0], 'tab id'), args[1]);
      case 'attachGuest': {
        const id = nonEmptyString(args[0], 'tab id');
        attachGuest(id, args[1]);
        return { ok: true };
      }
      case 'pageCommand':
        return pageCommand(nonEmptyString(args[0], 'tab id'), nonEmptyString(args[1], 'page command'));
      case 'translatePage': {
        const id = nonEmptyString(args[0], 'tab id');
        return translatePageForTab(id, args[1] === true);
      }
      case 'translateSelection':
        return translateSelectionForTab(nonEmptyString(args[0], 'tab id'));
      default:
        throw new Error(`env-browser: unknown tabs method: ${method}`);
    }
  }

  /** Run an edit command inside a guest page on behalf of the page menu. */
  function pageCommand(id: string, rawCommand: string): Promise<{ ok: boolean; reason?: string }> {
    if (!(PAGE_EDIT_COMMANDS as readonly string[]).includes(rawCommand)) {
      throw new Error(`env-browser: unknown page command: ${rawCommand}`);
    }
    const guest = guestForTab(id);
    const unavailable = (): Promise<{ ok: boolean; reason?: string }> =>
      Promise.resolve({ ok: false, reason: 'guest-unavailable' });
    if (!guest) return unavailable();
    let pending: unknown;
    if (rawCommand === 'cut') {
      if (typeof guest.cut !== 'function') return unavailable();
      pending = guest.cut();
    } else if (rawCommand === 'copy') {
      if (typeof guest.copy !== 'function') return unavailable();
      pending = guest.copy();
    } else if (rawCommand === 'paste') {
      if (typeof guest.paste !== 'function') return unavailable();
      pending = guest.paste();
    } else {
      if (typeof guest.selectAll !== 'function') return unavailable();
      pending = guest.selectAll();
    }
    return Promise.resolve(pending).then(
      () => ({ ok: true }),
      () => ({ ok: false, reason: 'guest-rejected' }),
    );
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
        const offset =
          typeof args[2] === 'number' && Number.isFinite(args[2]) ? Math.max(0, Math.floor(args[2])) : 0;
        return searchHistory(loadHistory(), query, limit, offset).map(cloneHistoryEntry);
      }
      case 'count': {
        const query = typeof args[0] === 'string' ? args[0] : '';
        return countSearchHistory(loadHistory(), query);
      }
      case 'remove': {
        const target = nonEmptyString(args[0], 'history url or id');
        const entries = readHistoryOrNull();
        if (entries === null) throw new Error('env-browser: history file is unreadable; remove skipped');
        saveHistory(removeHistory(entries, target));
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
          args[2],
        );
      case 'setSetting':
        return capabilitiesSetSetting(
          safeCapabilityId(args[0]),
          nonEmptyString(args[1], 'capability setting key'),
          args[2],
        );
      case 'setSecret':
        return capabilitiesSetSecret(
          safeCapabilityId(args[0]),
          nonEmptyString(args[1], 'capability secret key'),
          args[2],
        );
      case 'clearSecret':
        return capabilitiesClearSecret(
          safeCapabilityId(args[0]),
          nonEmptyString(args[1], 'capability secret key'),
        );
      case 'aiChannels':
        return capabilitiesAiChannels();
      default:
        throw new Error(`env-browser: unknown capabilities method: ${method}`);
    }
  }

  function uiCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'getTheme':
        return currentThemeName();
      case 'getThemePreference':
        return storedThemePreference;
      case 'setThemePreference':
        return setThemePreference(args[0]);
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
      case 'respondAuth':
        return respondToAuthPrompt(args);
      case 'resolveCertificateError':
        return resolveCertificatePrompt(args);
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
      const response = await withTimeout(Promise.resolve(doFetch(candidate)), 8000, 'favicon fetch timeout');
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
        const response = await withTimeout(
          Promise.resolve(doFetch(page.href)),
          10000,
          'favicon page timeout',
        );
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
    if (dataUrl) {
      // Only successful discoveries are cached: a miss must be retryable immediately after a
      // startup or proxy hiccup instead of sticking to the bookmark for minutes.
      faviconCache.set(key, { dataUrl, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    } else {
      faviconCache.delete(key);
    }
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
    let alreadyAttached = false;
    try {
      alreadyAttached = typeof debuggerApi.isAttached === 'function' ? debuggerApi.isAttached() : false;
    } catch {
      alreadyAttached = false;
    }
    if (!alreadyAttached) {
      try {
        debuggerApi.attach('1.3');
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
      // The debugger stays attached: screenshots and theme emulation share the connection.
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
      case 'profiles':
        return profilesCall(method, args);
      case 'capabilities':
        return capabilitiesCall(method, args);
      case 'downloads':
        return downloadsCall(method, args);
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
    installPasskeyIpc(ipcMain, passkeyHost);
    ipcMain.handle(ENV_BROWSER_IPC.open, (event) => {
      assertAppSender(event);
      const opened = openWindow();
      return opened !== null || hasLiveWindow();
    });
    ipcMain.handle(ENV_BROWSER_IPC.status, (event) => {
      assertAppSender(event);
      return statusPayload();
    });
    ipcMain.handle(ENV_BROWSER_IPC.guestTranslate, (event, payload) => {
      return handleGuestTranslate(event, payload);
    });
  }
  if (ipcMain && typeof ipcMain.on === 'function') {
    ipcMain.on(ENV_BROWSER_IPC.guestTranslateEvent, (event, payload) => {
      handleGuestTranslateEvent(event, payload);
    });
    ipcMain.on(ENV_BROWSER_BOOTSTRAP_CHANNEL, (event, payload) => {
      let response: {
        scripts: string[];
        mainScripts: string[];
        siteTheme?: 'light' | 'dark';
        passkey?: boolean;
      };
      try {
        response = handleGuestBootstrap(event, payload);
      } catch (error) {
        logCapability(`bootstrap failed: ${errorMessage(error)}`);
        response = { scripts: [], mainScripts: [] };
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

  installBrowserAuthHandlers();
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
      registerCapabilitySchemeHandler();
      connectRuntime();
      enabled = flag(ENV_BROWSER_UNIT, false);
      tryAutoUnlockVault();
      if (enabled) {
        installStandaloneCookieSync();
        installDownloadHook();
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
      registerCapabilitySchemeHandler();
      connectRuntime();
      tryAutoUnlockVault();
      if (enabled) {
        installStandaloneCookieSync();
        installDownloadHook();
        startAllBackgrounds();
      }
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
