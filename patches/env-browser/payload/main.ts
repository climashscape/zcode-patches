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
  parseBookmarks,
  parseNetscapeBookmarks,
  removeBookmarkNode,
  serializeBookmarks,
  serializeNetscapeBookmarks,
  updateBookmarkNode,
  type BookmarkFolder,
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
  readFirefoxHistory,
  readFirefoxLogins,
  type FirefoxBookmarkRecord,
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
  removeEntry,
  searchEntries,
  updateEntry,
  type AddPasswordEntryInput,
  type PasswordEntry,
  type UpdatePasswordEntryPatch,
  type VaultFs,
} from '../lib/password-vault.js';
import {
  ENV_BROWSER_IPC,
  ENV_BROWSER_UNIT,
  type EnvBrowserCapabilityFailure,
  type EnvBrowserCapabilityRequest,
  type EnvBrowserCapabilityResponse,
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
import { parseBrowserLaunchArgv, registerDefaultBrowser, type ExecFileLike } from './defaultBrowser.js';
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
}

interface ElectronAppLike {
  whenReady?(): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
}

interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): unknown;
  on?(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): unknown;
}

interface ElectronDialogLike {
  showOpenDialog?(...args: unknown[]): unknown;
}

interface ElectronLike {
  app?: ElectronAppLike;
  ipcMain?: IpcMainLike;
  BrowserWindow?: new (options: Record<string, unknown>) => BrowserWindowLike;
  dialog?: ElectronDialogLike;
  shell?: { openExternal?(url: string): unknown };
  nativeTheme?: { shouldUseDarkColors?: boolean };
  webContents?: { fromId?(id: number): WebContentsLike | undefined };
}

export interface MainPayloadData {
  uiAssets?: unknown;
  html?: unknown;
  css?: unknown;
  js?: unknown;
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
  sessionTabsPollIntervalMs?: unknown;
  sessionTabsPollMs?: unknown;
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
const CAPABILITY_CHANNEL_PERMISSIONS: Readonly<Record<string, string>> = Object.freeze({
  'storage.get': 'storage',
  'storage.set': 'storage',
  'storage.remove': 'storage',
  'storage.keys': 'storage',
  'storage.clear': 'storage',
  notify: 'notify',
  sendMessage: 'messages',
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

function isAllowedTabProtocol(url: string): boolean {
  try {
    const parsed = new URL(url);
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
  const versionText = typeof data.version === 'string' ? data.version : 'unknown';
  const preloadCode = typeof data.preloadCode === 'string' ? data.preloadCode : '';
  const guestPreloadCode = typeof data.guestPreloadCode === 'string' ? data.guestPreloadCode : '';

  const logBrowser = (message: string): void => {
    appendLog(fs, browserLogPath, message);
  };
  const logCapability = (message: string): void => {
    appendLog(fs, capabilityLogPath, message);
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
    const changed = applyTabPatchFields(tab, { url, loading: true });
    if (changed) {
      sendTabsChanged();
      persistTabs();
    }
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
      const tabId = tabIdFor();
      if (!tabId) return;
      const patch: AnyRecord = { loading: false };
      const failedUrl = typeof validatedUrl === 'string' ? validatedUrl : currentUrl(event);
      if (failedUrl && isAllowedTabProtocol(failedUrl)) patch.url = failedUrl;
      updateTab(tabId, patch);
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
        injection = buildPageInjection(runtimeManifest, entry, jsText ?? '', cssText ?? '');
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
      const prepared = preparePageInjections(cap, guestUrl, `wc=${wcId}`);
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
      const prepared = preparePageInjections(cap, rawUrl, `wc=${senderId} bootstrap`, 'document_start');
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
    const env: Record<string, string | undefined> =
      typeof process !== 'undefined' && process.env ? process.env : {};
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
          timeout: 15000,
          maxBuffer: 16 * 1024 * 1024,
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

  function mergeBookmarkRecords(
    tree: BookmarkFolder,
    items: readonly FirefoxBookmarkRecord[],
  ): { tree: BookmarkFolder; added: number } {
    const now = Date.now();
    let nextTree = tree;
    const existingUrls = new Set(flattenBookmarks(nextTree).map((item) => item.url));
    let added = 0;
    for (const item of items) {
      if (existingUrls.has(item.url)) continue;
      let parentId = nextTree.id;
      for (const folderTitle of item.folderPath) {
        const parent = findBookmarkNode(nextTree, parentId);
        if (!parent || parent.kind !== 'folder') break;
        const existing = parent.children.find(
          (child): child is BookmarkFolder => child.kind === 'folder' && child.title === folderTitle,
        );
        if (existing) {
          parentId = existing.id;
          continue;
        }
        const created = addFolder(nextTree, parentId, { title: folderTitle }, { now: item.updatedAt || now });
        nextTree = created.tree;
        parentId = created.node.id;
      }
      const result = addBookmark(
        nextTree,
        parentId,
        { title: item.title || item.url, url: item.url },
        { now: item.addedAt || now },
      );
      nextTree = result.tree;
      existingUrls.add(item.url);
      added += 1;
    }
    return { tree: nextTree, added };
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
    const request: BrowserIpcRequest | null = parseBrowserIpcRequest(raw, id);
    if (!request) {
      removeBrowserIpcFile(browserIpcFs, requestPath);
      logBrowserIpc(`ignored malformed request id=${id}`);
      return;
    }
    let response: BrowserIpcResponse;
    try {
      const result = executeBrowserIpcAction(request.action, request.params);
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
        `request id=${id} action=${safeLogValue(request.action)} failed code=${response.error.code}`,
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

  function resolveRequestCapability(
    request: EnvBrowserCapabilityRequest,
  ): { ok: true; capability: CapabilityRecord } | EnvBrowserCapabilityFailure {
    const manifestId = typeof request.manifestId === 'string' ? request.manifestId : '';
    const capabilityId = typeof request.capabilityId === 'string' ? request.capabilityId : '';
    const entryId = typeof request.entryId === 'string' ? request.entryId : '';
    const candidates: string[] = [];
    const pushCandidate = (value: string): void => {
      if (value && !candidates.includes(value)) candidates.push(value);
    };
    pushCandidate(manifestId);
    pushCandidate(capabilityId);
    pushCandidate(entryId);
    if (capabilityId.includes(':')) pushCandidate(capabilityId.slice(0, capabilityId.indexOf(':')));
    if (entryId.includes(':')) pushCandidate(entryId.slice(0, entryId.indexOf(':')));
    let lastFailure: EnvBrowserCapabilityFailure = capabilityFailure(
      'not-found',
      'capability is not installed',
    );
    for (const candidate of candidates) {
      if (!SAFE_SEGMENT.test(candidate)) continue;
      const result = manager.readCapability('browser', candidate);
      if (!result.ok) {
        lastFailure = capabilityFailure(result.code, result.message);
        continue;
      }
      if (!result.capability.enabled) {
        return capabilityFailure('disabled', `capability ${result.capability.id} is disabled`);
      }
      return { ok: true, capability: result.capability };
    }
    for (const reference of [capabilityId, entryId]) {
      const match = /^page-(\d+)$/.exec(reference);
      if (!match) continue;
      const index = Number(match[1]);
      const listed = manager.listCapabilities('browser');
      if (!listed.ok) continue;
      for (const candidate of listed.capabilities) {
        if (!candidate.enabled) continue;
        const pageCount = candidate.manifest.page?.length ?? 0;
        if (Number.isInteger(index) && index >= 0 && index < pageCount) {
          return { ok: true, capability: candidate };
        }
      }
    }
    return lastFailure;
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

  function handleCapabilityRequest(event: unknown, rawRequest: unknown): EnvBrowserCapabilityResponse {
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
      const resolved = resolveRequestCapability(request);
      if (resolved.ok === false) return resolved;
      const capability = resolved.capability;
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
      const browserWin = new BrowserWindowCtor({
        width: 1280,
        height: 860,
        minWidth: 800,
        minHeight: 560,
        title: 'ZCode 浏览器',
        webPreferences: {
          preload: materialized.windowPreloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: true,
          sandbox: false,
        },
      });
      win = browserWin;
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
      const env = typeof process !== 'undefined' && process.env ? process.env : {};
      const home = typeof os.homedir === 'function' ? os.homedir() : undefined;
      const execPath =
        typeof process !== 'undefined' && typeof process.execPath === 'string' ? process.execPath : '';
      void registerDefaultBrowser({
        fs,
        path,
        env,
        home,
        execPath,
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
      const getType = senderRecord.getType as () => unknown;
      if (getType() !== 'window') throw new Error('env-browser: untrusted sender');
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
            return { ok: true };
          }
          const entries = vaultStore.load(passphrase);
          unlockedEntries = entries;
          unlockedPassphrase = passphrase;
          return { ok: true };
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
      }
      case 'lock':
        unlockedEntries = null;
        unlockedPassphrase = null;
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
      default:
        throw new Error(`env-browser: unknown capabilities method: ${method}`);
    }
  }

  function uiCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'getTheme':
        return electron?.nativeTheme?.shouldUseDarkColors === true ? 'dark' : 'light';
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

  async function openSessionHere(_options: unknown): Promise<{
    ok: boolean;
    canceled?: boolean;
    workspacePath?: string;
  }> {
    const zcodeExecPath = typeof data.zcodeExecPath === 'string' ? data.zcodeExecPath.trim() : '';
    if (!isSafeAbsolutePath(zcodeExecPath)) {
      throw codedError('zcode-exec-missing', 'env-browser: 缺少 ZCode 可执行文件路径，无法打开工作区');
    }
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
    const workspacePath = filePaths[0]!.trim();
    if (!isSafeAbsolutePath(workspacePath)) {
      throw codedError('invalid-workspace', 'env-browser: 选择的工作区路径无效');
    }
    const spawnFn = resolveZcodeSpawn();
    if (!spawnFn) {
      throw codedError('spawn-unavailable', 'env-browser: 无法启动 ZCode 打开工作区');
    }
    const env = typeof process !== 'undefined' && process.env ? process.env : {};
    try {
      const child = spawnFn(zcodeExecPath, ['--open-workspace', workspacePath], {
        detached: true,
        stdio: 'ignore',
        env,
      });
      if (!child) throw new Error('spawn returned no child');
      if (typeof child.unref === 'function') child.unref();
      if (typeof child.on === 'function') {
        child.on('error', (error: unknown) => {
          logBrowser(`open workspace child error: ${errorMessage(error)}`);
        });
      }
    } catch (error) {
      throw codedError('spawn-failed', `env-browser: 打开工作区失败：${errorMessage(error)}`);
    }
    return { ok: true, workspacePath };
  }

  function appCall(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'openSessionHere':
        return openSessionHere(args[0]);
      default:
        throw new Error(`env-browser: unknown app method: ${method}`);
    }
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
      try {
        return handleGuestBootstrap(event, payload);
      } catch (error) {
        logCapability(`bootstrap failed: ${errorMessage(error)}`);
        return { scripts: [] };
      }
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
      connectRuntime();
      enabled = flag(ENV_BROWSER_UNIT, false);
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
      connectRuntime();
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
