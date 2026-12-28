import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { flag, value } from '../../../src/payload-kit/flags.js';
import { envPaths, isSafeAbsolutePath } from '../../env-kernel/lib/paths.js';
import {
  appendLog,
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
  BROWSER_LAUNCH_FLAG,
  materializeBrowserIcon,
  parseBrowserLaunchArgv,
  registerDefaultBrowser,
  writeDefaultBrowserDesktopEntry,
  type ExecFileLike,
} from './defaultBrowser.js';
import {
  ENV_BROWSER_HANDOFF_ARG,
  ENV_BROWSER_IPC,
  ENV_BROWSER_UNIT,
  type EnvBrowserOpenSessionHandoff,
} from './protocol.js';
import {
  installCookieSyncBridge,
  urlMatchesCookieDomains,
  type CookieSyncBridge,
} from '../lib/cookie-sync.js';

export interface LauncherData {
  uiAssets?: unknown;
  html?: unknown;
  css?: unknown;
  js?: unknown;
  version?: unknown;
  preloadCode?: unknown;
  guestPreloadCode?: unknown;
  envRoot?: unknown;
  root?: unknown;
  stateDir?: unknown;
  argv?: unknown;
  launcher?: unknown;
  browserMainCode?: unknown;
  runtimeSourceDir?: unknown;
  zcodeUserData?: unknown;
  electronVersion?: unknown;
  spawn?: unknown;
  pidAlive?: unknown;
  kill?: unknown;
  standalone?: unknown;
}

export interface LauncherStatLike {
  isDirectory?(): boolean;
  isFile?(): boolean;
  size?: number;
}

export interface LauncherFs extends NodeFsLike {
  copyFileSync?(source: string, destination: string): void;
  readdirSync?(dir: string): string[];
  statSync?(target: string): LauncherStatLike;
}

export interface LauncherPath extends NodePathLike {
  dirname(path: string): string;
  resolve(...parts: string[]): string;
  readonly sep: string;
}

export interface SpawnedChildLike {
  pid?: number;
  unref?(): void;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
}

export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: { detached: boolean; stdio: 'ignore'; env: Record<string, string | undefined> },
) => SpawnedChildLike | undefined;

export type KillFn = (pid: number, signal?: string | number) => void;

export interface RuntimeSupportFile {
  name: string;
  mode: number;
  required: boolean;
}

export const RUNTIME_SUPPORT_FILES: readonly RuntimeSupportFile[] = [
  { name: 'zcode', mode: 0o755, required: true },
  { name: 'icudtl.dat', mode: 0o644, required: true },
  { name: 'resources.pak', mode: 0o644, required: true },
  { name: 'chrome_100_percent.pak', mode: 0o644, required: true },
  { name: 'chrome_200_percent.pak', mode: 0o644, required: true },
  { name: 'snapshot_blob.bin', mode: 0o644, required: true },
  { name: 'v8_context_snapshot.bin', mode: 0o644, required: true },
  { name: 'libffmpeg.so', mode: 0o644, required: false },
  { name: 'libvulkan.so.1', mode: 0o644, required: false },
  { name: 'libvk_swiftshader.so', mode: 0o644, required: false },
  { name: 'vk_swiftshader_icd.json', mode: 0o644, required: false },
  { name: 'chrome_crashpad_handler', mode: 0o755, required: false },
];

export interface RuntimeLayout {
  envRoot: string;
  key: string;
  runtimeRoot: string;
  resourcesDir: string;
  appDir: string;
  packageJsonPath: string;
  mainScriptPath: string;
  executablePath: string;
  iconPath: string;
  userDataDir: string;
  stateDir: string;
}

export interface LauncherHandle {
  ok: true;
  pid?: number;
}

const SIDE_PANE_REPORT_CHANNEL = 'zp:env-browser:side-pane-report';
const SESSION_TABS_FILE = 'session-tabs.json';
const MAX_SIDE_PANE_TABS = 200;
const MAX_SIDE_PANE_ID_CHARS = 256;
const MAX_SIDE_PANE_URL_CHARS = 4096;
const MAX_SIDE_PANE_TITLE_CHARS = 512;
const MAX_SIDE_PANE_FAVICON_CHARS = 2048;

function boundedText(value: unknown, maxChars: number): string | undefined {
  return typeof value === 'string' ? value.slice(0, maxChars) : undefined;
}

function normalizeSidePaneTab(
  raw: unknown,
  reportOwnerTaskId: string,
  reportSessionTitle: string,
): Record<string, unknown> | null {
  const record = readRecord(raw);
  if (!record) return null;
  const rawType = boundedText(record.type, 64)?.trim() ?? '';
  if (rawType && rawType !== 'browser' && rawType !== 'browser-use') return null;
  const type = rawType || 'browser';
  const id = boundedText(record.id, MAX_SIDE_PANE_ID_CHARS)?.trim() ?? '';
  if (!id) return null;
  const ownerTaskId = boundedText(record.ownerTaskId, MAX_SIDE_PANE_ID_CHARS)?.trim() || reportOwnerTaskId;
  const sessionId = boundedText(record.sessionId, MAX_SIDE_PANE_ID_CHARS)?.trim() || ownerTaskId;
  const tab: Record<string, unknown> = {
    id,
    owner: 'session',
    sessionId,
    ownerTaskId,
    title: boundedText(record.title, MAX_SIDE_PANE_TITLE_CHARS) ?? '',
    url: (
      boundedText(record.url, MAX_SIDE_PANE_URL_CHARS) ||
      boundedText(record.initialUrl, MAX_SIDE_PANE_URL_CHARS) ||
      boundedText(record.restoreUrl, MAX_SIDE_PANE_URL_CHARS) ||
      ''
    ).trim(),
    type,
  };
  const sessionTitle =
    boundedText(record.sessionTitle, MAX_SIDE_PANE_TITLE_CHARS)?.trim() || reportSessionTitle;
  if (sessionTitle) tab.sessionTitle = sessionTitle;
  const faviconUrl = boundedText(record.faviconUrl, MAX_SIDE_PANE_FAVICON_CHARS)?.trim();
  if (faviconUrl) tab.faviconUrl = faviconUrl;
  const remoteSessionId = boundedText(record.remoteSessionId, MAX_SIDE_PANE_ID_CHARS)?.trim();
  if (remoteSessionId) tab.remoteSessionId = remoteSessionId;
  return tab;
}

function normalizeSidePaneReport(payload: unknown): Record<string, unknown> | null {
  const record = readRecord(payload);
  if (!record) return null;
  const workspaceKey = boundedText(record.workspaceKey, MAX_SIDE_PANE_ID_CHARS * 4)?.trim() ?? '';
  const ownerTaskId = boundedText(record.ownerTaskId, MAX_SIDE_PANE_ID_CHARS)?.trim() ?? '';
  if (!Array.isArray(record.tabs)) return null;
  if (!workspaceKey && !ownerTaskId && record.tabs.length === 0) return null;
  const reportSessionTitle =
    boundedText(record.sessionTitle, MAX_SIDE_PANE_TITLE_CHARS)?.trim() ||
    boundedText(record.title, MAX_SIDE_PANE_TITLE_CHARS)?.trim() ||
    '';
  const rawTabs = record.tabs.slice(0, MAX_SIDE_PANE_TABS);
  const tabs: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const rawTab of rawTabs) {
    const tab = normalizeSidePaneTab(rawTab, ownerTaskId, reportSessionTitle);
    if (!tab) continue;
    const id = tab.id as string;
    if (seen.has(id)) continue;
    seen.add(id);
    tabs.push(tab);
  }
  const rawActiveTabId = boundedText(record.activeTabId, MAX_SIDE_PANE_ID_CHARS)?.trim() ?? '';
  const activeTabId = rawActiveTabId && seen.has(rawActiveTabId) ? rawActiveTabId : null;
  return {
    schemaVersion: 1,
    activeTabId,
    workspaceKey,
    ownerTaskId,
    tabs,
  };
}

export interface LauncherController {
  root: string;
  openWindow(url?: string): LauncherHandle | null;
  closeWindow(): void;
  hasLiveWindow(): boolean;
  getWindow(): null;
  ready: Promise<void>;
}

interface LauncherAppLike {
  whenReady?(): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  getPath?(name: string): unknown;
}

interface LauncherIpcMainLike {
  handle?(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): unknown;
  on?(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): unknown;
}

interface LauncherCookiesLike {
  set(details: Record<string, unknown>): unknown;
  remove(url: string, name: string): unknown;
  flushStore?(): unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
}

interface LauncherSessionLike {
  cookies?: LauncherCookiesLike;
}

interface LauncherElectronLike {
  app?: LauncherAppLike;
  ipcMain?: LauncherIpcMainLike;
  BrowserWindow?: { getAllWindows?(): unknown[]; getFocusedWindow?(): unknown };
  session?: { fromPartition?(partition: string): LauncherSessionLike };
  webContents?: { getAllWebContents?(): unknown[] };
}

export interface MaterializeRuntimeOptions {
  fs: LauncherFs;
  path: LauncherPath;
  crypto: NodeCryptoLike;
  root: string;
  stateDir: string;
  clientVersion: string;
  electronVersion: string;
  browserMainCode: string;
  runtimeSourceDir: string;
  zcodeUserDataDir: string;
  data: LauncherData;
  log?: (message: string) => void;
}

const BASE_DATA_DROPPED_KEYS = new Set([
  'launcher',
  'browserMainCode',
  'runtimeSourceDir',
  'zcodeUserData',
  'electronVersion',
  'argv',
  'spawn',
  'pidAlive',
  'kill',
  'standalone',
  'stateDir',
  'envRoot',
]);

function sanitizeKeyPart(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._-]+/, '');
  return cleaned.length > 0 ? cleaned.slice(0, 32) : '0';
}

export function computeRuntimeKey(options: {
  clientVersion: string;
  electronVersion: string;
  browserMainCode: string;
  crypto: NodeCryptoLike;
}): string {
  const digest = options.crypto
    .createHash('sha256')
    .update(`${options.clientVersion}\u0000${options.electronVersion}\u0000${options.browserMainCode}`)
    .digest('hex')
    .slice(0, 8);
  return `${sanitizeKeyPart(options.clientVersion)}-${sanitizeKeyPart(options.electronVersion)}-${digest}`;
}

export function resolveRuntimeLayout(options: {
  root: string;
  key: string;
  stateDir: string;
  path: LauncherPath;
}): RuntimeLayout {
  const { root, key, stateDir, path } = options;
  const runtimeRoot = path.join(root, 'apps', 'browser', 'runtime', key);
  const resourcesDir = path.join(runtimeRoot, 'resources');
  const appDir = path.join(resourcesDir, 'app');
  return {
    envRoot: root,
    key,
    runtimeRoot,
    resourcesDir,
    appDir,
    packageJsonPath: path.join(appDir, 'package.json'),
    mainScriptPath: path.join(appDir, 'main.cjs'),
    executablePath: path.join(runtimeRoot, 'zcode'),
    iconPath: path.join(root, 'apps', 'browser', 'icon.png'),
    userDataDir: path.join(root, 'apps', 'browser', 'runtime-userdata', key),
    stateDir,
  };
}

export function buildStandaloneData(
  data: LauncherData,
  root: string,
  stateDir: string,
): Record<string, unknown> {
  const source = data as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (BASE_DATA_DROPPED_KEYS.has(key)) continue;
    const entry = source[key];
    if (typeof entry === 'function') continue;
    out[key] = entry;
  }
  out.envRoot = root;
  out.stateDir = stateDir;
  const execPath =
    typeof process !== 'undefined' && typeof process.execPath === 'string' && process.execPath.trim()
      ? process.execPath
      : typeof source.zcodeExecPath === 'string'
        ? source.zcodeExecPath
        : '';
  if (execPath) out.zcodeExecPath = execPath;
  return out;
}

export function buildStandaloneWrapperScript(options: {
  baseData: Record<string, unknown>;
  browserMainCode: string;
  ownUserDataDir: string;
  sessionDataDir: string;
  zcodeUserDataDir: string;
  runtimeKey: string;
}): string {
  const { baseData, browserMainCode, ownUserDataDir, sessionDataDir, zcodeUserDataDir, runtimeKey } = options;
  return [
    "'use strict';",
    "const { app } = require('electron');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    `const data = ${JSON.stringify(baseData)};`,
    `const sharedSessionDir = ${JSON.stringify(zcodeUserDataDir)};`,
    `app.setPath('userData', ${JSON.stringify(ownUserDataDir)});`,
    `try { fs.mkdirSync(${JSON.stringify(sessionDataDir)}, { recursive: true, mode: 0o700 }); } catch {}`,
    `try { app.setPath('sessionData', ${JSON.stringify(sessionDataDir)}); } catch {}`,
    'try {',
    '  if (sharedSessionDir) {',
    "    const sharedPartition = path.join(sharedSessionDir, 'Partitions', 'zcode-embedded-browser');",
    "    const sharedCookies = path.join(sharedPartition, 'Cookies');",
    `    const privatePartition = path.join(${JSON.stringify(sessionDataDir)}, 'Partitions', 'zcode-embedded-browser');`,
    "    const privateCookies = path.join(privatePartition, 'Cookies');",
    '    let linked = false;',
    '    try { linked = fs.lstatSync(privateCookies).isSymbolicLink(); } catch {}',
    '    if (!linked && !fs.existsSync(privateCookies)) {',
    '      fs.mkdirSync(sharedPartition, { recursive: true, mode: 0o700 });',
    '      fs.mkdirSync(privatePartition, { recursive: true, mode: 0o700 });',
    '      fs.symlinkSync(sharedCookies, privateCookies);',
    '    }',
    '  }',
    '} catch {}',
    'if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }',
    'try {',
    "  const { protocol } = require('electron');",
    '  protocol.registerSchemesAsPrivileged([{',
    "    scheme: 'zcode-cap',",
    '    privileges: { standard: true, secure: true, bypassCSP: true, allowServiceWorkers: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },',
    '  }]);',
    '} catch {}',
    "globalThis.__zcodePatches = { version: data.version || 'standalone', catalog: [], flags: { 'env-browser': true }, values: { 'env-browser.openOnStartup': true, 'env-browser.defaultBrowser': false }, apply() {}, subscribe() { return () => {}; } };",
    `try { fs.mkdirSync(data.stateDir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(data.stateDir, 0o700); } catch {} const pidPath = path.join(data.stateDir, 'browser.pid'); const instancePath = path.join(data.stateDir, 'browser-instance.json'); fs.writeFileSync(pidPath, String(process.pid), { mode: 0o600 }); fs.writeFileSync(instancePath, JSON.stringify({ schemaVersion: 1, pid: process.pid, runtimeKey: ${JSON.stringify(runtimeKey)}, startedAt: new Date().toISOString() }), { mode: 0o600 }); } catch {}`,
    `const payload = (${browserMainCode});`,
    'payload({ require: require }, Object.assign({}, data, { standalone: true, argv: process.argv }));',
    "app.on('will-quit', () => { try { const p = path.join(data.stateDir, 'browser.pid'); if (fs.readFileSync(p, 'utf8').trim() === String(process.pid)) fs.unlinkSync(p); } catch {} try { const i = path.join(data.stateDir, 'browser-instance.json'); const current = JSON.parse(fs.readFileSync(i, 'utf8')); if (current && current.pid === process.pid) fs.unlinkSync(i); } catch {} });",
    '',
  ].join('\n');
}

function isUpToDate(fs: LauncherFs, sourcePath: string, destPath: string): boolean {
  try {
    if (!fs.existsSync(destPath)) return false;
    if (typeof fs.statSync !== 'function') return false;
    const sourceStat = fs.statSync(sourcePath);
    const destStat = fs.statSync(destPath);
    if (typeof sourceStat.size !== 'number' || typeof destStat.size !== 'number') return false;
    return sourceStat.size === destStat.size;
  } catch {
    return false;
  }
}

function copySupportFile(fs: LauncherFs, sourcePath: string, destPath: string, mode: number): void {
  if (isUpToDate(fs, sourcePath, destPath)) {
    try {
      fs.chmodSync(destPath, mode);
    } catch {
      // Best effort; the existing copy keeps its current mode.
    }
    return;
  }
  const pid = typeof process !== 'undefined' ? process.pid : 0;
  const tempPath = `${destPath}.${pid}.tmp`;
  try {
    if (typeof fs.copyFileSync === 'function') {
      fs.copyFileSync(sourcePath, tempPath);
    } else {
      const bytes = fs.readFileSync(sourcePath);
      fs.writeFileSync(tempPath, bytes, { mode });
    }
    fs.chmodSync(tempPath, mode);
    fs.renameSync(tempPath, destPath);
    fs.chmodSync(destPath, mode);
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Best-effort cleanup of the partial copy.
    }
    throw error;
  }
}

function copyLocalesTree(
  fs: LauncherFs,
  path: LauncherPath,
  sourceDir: string,
  destDir: string,
  log: (message: string) => void,
): void {
  ensurePrivateDir(fs, destDir);
  if (typeof fs.readdirSync !== 'function') return;
  let entries: string[];
  try {
    entries = fs.readdirSync(sourceDir);
  } catch (error) {
    log(`runtime locales read failed: ${errorMessage(error)}`);
    return;
  }
  for (const name of entries) {
    if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) continue;
    const sourcePath = path.join(sourceDir, name);
    const destPath = path.join(destDir, name);
    let stat: LauncherStatLike | undefined;
    if (typeof fs.statSync === 'function') {
      try {
        stat = fs.statSync(sourcePath);
      } catch {
        stat = undefined;
      }
    }
    if (stat && typeof stat.isDirectory === 'function' && stat.isDirectory()) {
      copyLocalesTree(fs, path, sourcePath, destPath, log);
      continue;
    }
    try {
      copySupportFile(fs, sourcePath, destPath, 0o644);
    } catch (error) {
      log(`runtime locale copy failed: ${name}: ${errorMessage(error)}`);
    }
  }
}

/**
 * Materialize a self-contained copy of the Electron runtime beside a generated
 * `resources/app` entry point. The binary is copied once per key (client,
 * Electron version and browser payload hash); support files compare sizes,
 * while the generated entry point is rewritten only when its text changes.
 */
export function materializeRuntime(options: MaterializeRuntimeOptions): RuntimeLayout {
  const {
    fs,
    path,
    crypto,
    root,
    stateDir,
    clientVersion,
    electronVersion,
    browserMainCode,
    runtimeSourceDir,
    zcodeUserDataDir,
    data,
  } = options;
  const log = options.log ?? (() => undefined);
  if (typeof browserMainCode !== 'string' || browserMainCode.trim().length === 0) {
    throw new Error('env-browser: browser main payload is missing');
  }
  if (typeof runtimeSourceDir !== 'string' || runtimeSourceDir.trim().length === 0) {
    throw new Error('env-browser: runtime source directory is unavailable');
  }
  const key = computeRuntimeKey({ clientVersion, electronVersion, browserMainCode, crypto });
  const layout = resolveRuntimeLayout({ root, key, stateDir, path });
  ensurePrivateDir(fs, layout.runtimeRoot);
  ensurePrivateDir(fs, layout.resourcesDir);
  ensurePrivateDir(fs, layout.appDir);
  ensurePrivateDir(fs, layout.userDataDir);
  ensurePrivateDir(fs, stateDir);
  const sessionDataDir = path.join(stateDir, 'session-data');
  ensurePrivateDir(fs, sessionDataDir);
  const uiRecord = readRecord(data.uiAssets);
  materializeBrowserIcon({ fs, iconPath: layout.iconPath, iconBase64: uiRecord?.icon });

  const sourceRoot = path.resolve(runtimeSourceDir);
  for (const spec of RUNTIME_SUPPORT_FILES) {
    const sourcePath = path.resolve(sourceRoot, spec.name);
    if (sourceRoot !== path.sep && !sourcePath.startsWith(sourceRoot + path.sep)) {
      throw new Error(`env-browser: runtime support path escapes its directory: ${spec.name}`);
    }
    if (!fs.existsSync(sourcePath)) {
      if (spec.name === 'zcode') {
        throw new Error(`env-browser: runtime binary is missing: ${sourcePath}`);
      }
      log(`runtime support file missing, skipped: ${spec.name}`);
      continue;
    }
    const destPath = path.join(layout.runtimeRoot, spec.name);
    try {
      copySupportFile(fs, sourcePath, destPath, spec.mode);
    } catch (error) {
      const message = `runtime support file copy failed: ${spec.name}: ${errorMessage(error)}`;
      if (spec.required) throw new Error(`env-browser: ${message}`);
      log(message);
    }
  }

  const localesSource = path.join(runtimeSourceDir, 'locales');
  if (fs.existsSync(localesSource)) {
    let isDirectory = true;
    if (typeof fs.statSync === 'function') {
      try {
        const stat = fs.statSync(localesSource);
        if (typeof stat.isDirectory === 'function') isDirectory = stat.isDirectory();
      } catch {
        isDirectory = false;
      }
    }
    if (isDirectory) {
      copyLocalesTree(fs, path, localesSource, path.join(layout.runtimeRoot, 'locales'), log);
    }
  }

  const version =
    typeof data.version === 'string' && data.version.trim().length > 0 ? data.version.trim() : '1.0.0';
  const packageJson = `${JSON.stringify({ name: 'zcode-env-browser', version, main: 'main.cjs' })}\n`;
  writeIfChanged(fs, layout.packageJsonPath, packageJson, 0o600);

  const baseData = buildStandaloneData(data, root, stateDir);
  const wrapper = buildStandaloneWrapperScript({
    baseData,
    browserMainCode,
    ownUserDataDir: layout.userDataDir,
    sessionDataDir,
    zcodeUserDataDir,
    runtimeKey: layout.key,
  });
  writeIfChanged(fs, layout.mainScriptPath, wrapper, 0o600);
  return layout;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function senderOf(event: unknown): Record<string, unknown> | undefined {
  const record = readRecord(event);
  const sender = record ? readRecord(record.sender) : null;
  return sender ?? undefined;
}

function assertAppSender(event: unknown): void {
  const sender = senderOf(event);
  if (!sender || typeof sender.getURL !== 'function') {
    throw new Error('env-browser: untrusted sender');
  }
  let url = '';
  try {
    const rawUrl = (sender.getURL as () => unknown)();
    url = typeof rawUrl === 'string' ? rawUrl : '';
  } catch {
    throw new Error('env-browser: untrusted sender');
  }
  if (!isAppWindow(url)) throw new Error('env-browser: untrusted sender');
  const record = readRecord(event);
  if (typeof sender.getType === 'function') {
    const getType = sender.getType as (this: unknown) => unknown;
    if (getType.call(sender) !== 'window') throw new Error('env-browser: untrusted sender');
  }
  if (
    record?.senderFrame !== undefined &&
    sender.mainFrame !== undefined &&
    record.senderFrame !== sender.mainFrame
  ) {
    throw new Error('env-browser: untrusted sender frame');
  }
}

function readElectron(host: PayloadHost): LauncherElectronLike | undefined {
  if (host.electron !== undefined) return host.electron as LauncherElectronLike;
  try {
    return host.require('electron') as LauncherElectronLike;
  } catch {
    return undefined;
  }
}

function rootOverride(data: LauncherData): string | undefined {
  if (typeof data.envRoot === 'string') return data.envRoot;
  if (typeof data.root === 'string') return data.root;
  return undefined;
}

function resolveArgv(data: LauncherData): string[] {
  if (Array.isArray(data.argv)) {
    return data.argv.filter((item): item is string => typeof item === 'string');
  }
  if (typeof process !== 'undefined' && Array.isArray(process.argv)) {
    return process.argv.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

/** Parse the browser-side workspace/session handoff argument. */
export function parseOpenSessionHandoffArgv(argv: readonly unknown[]): EnvBrowserOpenSessionHandoff | null {
  for (const raw of argv) {
    if (typeof raw !== 'string' || !raw.startsWith(ENV_BROWSER_HANDOFF_ARG)) continue;
    const encoded = raw.slice(ENV_BROWSER_HANDOFF_ARG.length);
    if (!encoded) continue;
    let decoded = '';
    try {
      decoded = decodeURIComponent(encoded);
    } catch {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(decoded);
    } catch {
      continue;
    }
    const record = readRecord(parsed);
    if (!record) continue;
    const workspacePath = typeof record.workspacePath === 'string' ? record.workspacePath.trim() : '';
    if (!isSafeAbsolutePath(workspacePath)) continue;
    const handoff: EnvBrowserOpenSessionHandoff = { workspacePath };
    const workspaceIdentity =
      typeof record.workspaceIdentity === 'string' ? record.workspaceIdentity.trim() : '';
    if (workspaceIdentity && workspaceIdentity.length <= 4096) {
      handoff.workspaceIdentity = workspaceIdentity;
    }
    const taskId = typeof record.taskId === 'string' ? record.taskId.trim() : '';
    if (taskId && taskId.length <= 512) handoff.taskId = taskId;
    const prompt = typeof record.prompt === 'string' ? record.prompt.trim().slice(0, 8000) : '';
    if (prompt) handoff.prompt = prompt;
    const url = typeof record.url === 'string' ? record.url.trim().slice(0, 4096) : '';
    if (url) handoff.url = url;
    return handoff;
  }
  return null;
}

function isAllowedLaunchUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:', 'file:', 'about:', 'zcode-browser-restore:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function resolveSpawn(host: PayloadHost, data: LauncherData): SpawnFn | undefined {
  if (typeof data.spawn === 'function') return data.spawn as SpawnFn;
  const hostSpawn = (host as unknown as { spawn?: unknown }).spawn;
  if (typeof hostSpawn === 'function') return hostSpawn as SpawnFn;
  try {
    const childProcess = host.require('node:child_process') as { spawn?: unknown };
    if (typeof childProcess.spawn === 'function') return childProcess.spawn as SpawnFn;
  } catch {
    // Missing child_process leaves the launcher unable to spawn.
  }
  return undefined;
}

function resolveZcodeUserData(electron: LauncherElectronLike | undefined, data: LauncherData): string {
  if (typeof data.zcodeUserData === 'string' && data.zcodeUserData.trim().length > 0) {
    return data.zcodeUserData.trim();
  }
  try {
    const app = electron?.app;
    if (app && typeof app.getPath === 'function') {
      const sessionData = app.getPath('sessionData');
      if (typeof sessionData === 'string' && sessionData.length > 0) return sessionData;
      const userData = app.getPath('userData');
      if (typeof userData === 'string' && userData.length > 0) return userData;
    }
  } catch {
    // Missing sessionData/userData path simply skips sharing session storage.
  }
  return '';
}

/**
 * Launcher-mode payload for ZCode's main process. It never creates a window or
 * browser renderer IPC handlers; it materializes a standalone Electron runtime
 * under `<envRoot>/apps/browser/runtime/<key>/`, spawns the copied binary with
 * `--zcode-env-browser` (and an optional URL), checks liveness through
 * `<stateDir>/browser.pid`, and keeps the ZCode app bridge and default-browser
 * registration wired to that runtime binary.
 */
export function launcherPayload(host: PayloadHost, data: LauncherData = {}): LauncherController {
  const path = host.require('node:path') as LauncherPath;
  const fs = host.require('node:fs') as LauncherFs;
  const crypto = host.require('node:crypto') as NodeCryptoLike;
  const electron = readElectron(host);
  const app = electron?.app;
  const ipcMain = electron?.ipcMain;
  const root = resolveRoot(host, rootOverride(data));
  const join = (...parts: string[]): string => path.join(...parts);
  const paths = envPaths(root, join);
  const stateDir =
    typeof data.stateDir === 'string' && isSafeAbsolutePath(data.stateDir)
      ? data.stateDir
      : paths.stateDir('browser', 'personal');
  const pidFile = join(stateDir, 'browser.pid');
  const instanceFile = join(stateDir, 'browser-instance.json');
  const runtimeKeyFile = join(stateDir, 'runtime-key');
  const browserLogPath = join(root, 'apps', 'browser', 'logs', 'browser.log');
  const log = (message: string): void => {
    appendLog(fs, browserLogPath, message);
  };

  let appReady = false;
  let enabled = flag(ENV_BROWSER_UNIT, false);
  let subscribed = false;
  let pendingOpen = false;
  let pendingUrl: string | null = null;
  let startupOpened = false;
  let defaultBrowserAttempted = false;
  let lastDesktopSignature = '';
  let cookieSyncBridge: CookieSyncBridge | null = null;
  let sharedCookieSession: LauncherSessionLike | null = null;
  const pendingCookieSyncDomains = new Set<string>();

  function hasFocusedAppWindow(): boolean {
    try {
      if (electron?.BrowserWindow?.getFocusedWindow?.()) return true;
      const windows = electron?.BrowserWindow?.getAllWindows?.();
      if (Array.isArray(windows)) {
        for (const window of windows) {
          const record = readRecord(window);
          if (
            record &&
            typeof record.isFocused === 'function' &&
            (record.isFocused as () => unknown).call(window) === true
          ) {
            return true;
          }
        }
      }
    } catch {
      // Missing window enumeration falls through to the focus event.
    }
    return false;
  }

  function reloadEmbeddedBrowserPages(): void {
    if (pendingCookieSyncDomains.size === 0 || !hasFocusedAppWindow()) return;
    const contents = electron?.webContents?.getAllWebContents?.();
    if (!Array.isArray(contents)) return;
    const domains = [...pendingCookieSyncDomains];
    pendingCookieSyncDomains.clear();
    for (const raw of contents) {
      const contentsRecord = readRecord(raw);
      if (!contentsRecord) continue;
      if (sharedCookieSession && contentsRecord.session && contentsRecord.session !== sharedCookieSession) {
        continue;
      }
      const url =
        typeof contentsRecord.getURL === 'function' ? (contentsRecord.getURL as () => unknown).call(raw) : '';
      if (typeof url !== 'string' || !urlMatchesCookieDomains(url, domains)) continue;
      try {
        if (typeof contentsRecord.reload === 'function') {
          (contentsRecord.reload as () => unknown).call(raw);
        }
      } catch {
        // One built-in browser page failing to reload must not block the rest.
      }
    }
  }

  function scheduleCookieSyncReload(domains: string[]): void {
    // Remember affected domains and refresh only while a ZCode window has
    // focus; reload-driven cookie churn cannot ping-pong between browsers.
    for (const domain of domains) {
      if (domain) pendingCookieSyncDomains.add(domain);
    }
    if (pendingCookieSyncDomains.size > 0) reloadEmbeddedBrowserPages();
  }

  function removeCookieSyncPidFile(): void {
    try {
      const pidPath = join(stateDir, 'cookie-sync', 'zcode-main.pid');
      if (fs.existsSync(pidPath)) fs.rmSync(pidPath, { force: true });
    } catch {
      // Best-effort cleanup on quit.
    }
  }

  function installLauncherCookieSync(): void {
    if (cookieSyncBridge) return;
    try {
      const sessionApi = electron?.session?.fromPartition?.('persist:zcode-embedded-browser');
      const cookies = sessionApi?.cookies;
      if (
        !sessionApi ||
        !cookies ||
        typeof cookies.set !== 'function' ||
        typeof cookies.remove !== 'function'
      ) {
        return;
      }
      sharedCookieSession = sessionApi;
      try {
        const syncDir = join(stateDir, 'cookie-sync');
        ensurePrivateDir(fs, syncDir);
        writeFileAtomic(fs, join(syncDir, 'zcode-main.pid'), `${process.pid}\n`, 0o600);
      } catch (error) {
        log(`cookie sync pid write failed: ${errorMessage(error)}`);
      }
      cookieSyncBridge = installCookieSyncBridge({
        fs,
        path: { join },
        stateDir,
        cookies,
        role: 'zcode',
        peerRunning: () => livePid() !== null,
        onRemoteChanges: scheduleCookieSyncReload,
        log: (message) => log(`cookie sync: ${message}`),
      });
    } catch (error) {
      log(`cookie sync setup failed: ${errorMessage(error)}`);
    }
  }

  // Workspace/session handoff from the standalone browser. The official
  // --open-workspace flow only opens a draft, so this path delivers a
  // structured request to the ZCode renderer instead.
  let pendingOpenSession = parseOpenSessionHandoffArgv(resolveArgv(data));
  const trackedAppWindows: unknown[] = [];
  let openSessionWatcherInstalled = false;
  const sendOpenSessionToWindow = (window: unknown, handoff: EnvBrowserOpenSessionHandoff): boolean => {
    const win = readRecord(window);
    const wc = win ? readRecord(win.webContents) : null;
    if (!win || !wc || typeof wc.send !== 'function') return false;
    let url = '';
    try {
      const raw = typeof wc.getURL === 'function' ? (wc.getURL as () => unknown)() : '';
      url = typeof raw === 'string' ? raw : '';
    } catch {
      return false;
    }
    if (!isAppWindow(url)) return false;
    try {
      if (typeof wc.isLoading === 'function' && (wc.isLoading as () => unknown)()) return false;
    } catch {
      // Missing isLoading still allows the send below.
    }
    try {
      (wc.send as (channel: string, ...args: unknown[]) => unknown).call(
        wc,
        ENV_BROWSER_IPC.openSessionRequest,
        handoff,
      );
    } catch {
      return false;
    }
    try {
      if (typeof win.show === 'function') (win.show as () => unknown).call(win);
      if (typeof win.focus === 'function') (win.focus as () => unknown).call(win);
    } catch {
      // Focus is best effort.
    }
    return true;
  };
  const deliverPendingOpenSession = (): boolean => {
    if (!pendingOpenSession) return false;
    const handoff = pendingOpenSession;
    for (const window of [...trackedAppWindows]) {
      if (sendOpenSessionToWindow(window, handoff)) {
        pendingOpenSession = null;
        return true;
      }
    }
    return false;
  };
  const watchAppWindow = (window: unknown): void => {
    trackedAppWindows.push(window);
    const win = readRecord(window);
    const wc = win ? readRecord(win.webContents) : null;
    if (wc && typeof wc.once === 'function') {
      try {
        (wc.once as (event: string, listener: () => void) => unknown).call(wc, 'did-finish-load', () => {
          deliverPendingOpenSession();
        });
      } catch {
        // Missing event support leaves the pending handoff undelivered.
      }
    }
    deliverPendingOpenSession();
  };
  const installOpenSessionWatcher = (): void => {
    if (openSessionWatcherInstalled || !app) return;
    openSessionWatcherInstalled = true;
    if (typeof app.on === 'function') {
      try {
        app.on('browser-window-created', (_event: unknown, window: unknown) => {
          watchAppWindow(window);
        });
      } catch {
        // Event registration failure falls back to existing windows below.
      }
      try {
        app.on('second-instance', (_event: unknown, commandLine: unknown) => {
          const argv = Array.isArray(commandLine)
            ? commandLine.filter((item): item is string => typeof item === 'string')
            : [];
          const handoff = parseOpenSessionHandoffArgv(argv);
          if (!handoff) return;
          pendingOpenSession = handoff;
          if (deliverPendingOpenSession()) return;
          for (const window of [...trackedAppWindows]) {
            const wc = readRecord(readRecord(window)?.webContents);
            if (wc && typeof wc.once === 'function') {
              try {
                (wc.once as (event: string, listener: () => void) => unknown).call(
                  wc,
                  'did-finish-load',
                  () => {
                    deliverPendingOpenSession();
                  },
                );
              } catch {
                // Best effort; another window may still accept it.
              }
            }
          }
        });
      } catch {
        // Second-instance listening is required for the running-app path.
      }
      try {
        app.on('browser-window-focus', () => {
          if (pendingCookieSyncDomains.size > 0) reloadEmbeddedBrowserPages();
        });
      } catch {
        // Focus events are optional.
      }
    }
    try {
      const existing = electron?.BrowserWindow?.getAllWindows?.();
      if (Array.isArray(existing)) {
        for (const window of existing) watchAppWindow(window);
      }
    } catch {
      // Missing BrowserWindow access is fine; browser-window-created still fires.
    }
  };

  const killProcess: KillFn =
    typeof data.kill === 'function'
      ? (data.kill as KillFn)
      : (pid, signal) => {
          process.kill(pid, signal);
        };
  const pidAlive: (pid: number) => boolean =
    typeof data.pidAlive === 'function'
      ? (data.pidAlive as (pid: number) => boolean)
      : (pid) => {
          try {
            killProcess(pid, 0);
            return true;
          } catch (error) {
            const record = readRecord(error);
            return record !== null && record.code === 'EPERM';
          }
        };

  function readPid(): number | null {
    try {
      if (!fs.existsSync(pidFile)) return null;
      const raw = fs.readFileSync(pidFile, 'utf8').trim();
      if (!/^\d+$/.test(raw)) return null;
      const pid = Number(raw);
      return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  interface LiveBrowserInstance {
    pid: number;
    runtimeKey: string | null;
  }

  function readRuntimeKey(): string {
    try {
      if (!fs.existsSync(runtimeKeyFile)) return '';
      return fs.readFileSync(runtimeKeyFile, 'utf8').trim();
    } catch {
      return '';
    }
  }

  function readInstanceFile(): { pid: number; runtimeKey: string | null } | null {
    try {
      if (!fs.existsSync(instanceFile)) return null;
      const parsed = readRecord(JSON.parse(fs.readFileSync(instanceFile, 'utf8')));
      if (!parsed) return null;
      const pid =
        typeof parsed.pid === 'number' && Number.isSafeInteger(parsed.pid) && parsed.pid > 0
          ? parsed.pid
          : null;
      if (pid === null) return null;
      const key =
        typeof parsed.runtimeKey === 'string' && parsed.runtimeKey.trim() ? parsed.runtimeKey.trim() : null;
      return { pid, runtimeKey: key };
    } catch {
      return null;
    }
  }

  function pidIsAlive(pid: number): boolean {
    try {
      return pidAlive(pid);
    } catch {
      return false;
    }
  }

  function liveInstance(): LiveBrowserInstance | null {
    const instance = readInstanceFile();
    if (instance && pidIsAlive(instance.pid)) return instance;
    const pid = readPid();
    if (pid !== null && pidIsAlive(pid)) {
      return { pid, runtimeKey: readRuntimeKey() || null };
    }
    return null;
  }

  function livePid(): number | null {
    return liveInstance()?.pid ?? null;
  }

  function hasLiveWindow(): boolean {
    return livePid() !== null;
  }

  function statusPayload(): Record<string, unknown> {
    const pid = livePid();
    return pid === null ? { open: false } : { open: true, pid };
  }

  function closeWindow(): void {
    const pid = readInstanceFile()?.pid ?? readPid();
    if (pid === null || !pidIsAlive(pid)) return;
    try {
      killProcess(pid, 'SIGTERM');
    } catch (error) {
      log(`close standalone browser failed: ${errorMessage(error)}`);
    }
  }

  function removeStaleDirectories(baseDir: string, keep: Set<string>, label: string): void {
    if (typeof fs.readdirSync !== 'function') return;
    let names: string[];
    try {
      if (!fs.existsSync(baseDir)) return;
      names = fs.readdirSync(baseDir);
    } catch (error) {
      log(`stale ${label} scan failed: ${errorMessage(error)}`);
      return;
    }
    for (const name of names) {
      if (!name || keep.has(name) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) continue;
      try {
        fs.rmSync(path.join(baseDir, name), { recursive: true, force: true });
        log(`removed stale ${label}: ${name}`);
      } catch (error) {
        log(`remove stale ${label} failed: ${name}: ${errorMessage(error)}`);
      }
    }
  }

  function cleanupStaleRuntimes(layout: RuntimeLayout, liveKey: string | null): void {
    const keep = new Set<string>([layout.key]);
    if (liveKey) keep.add(liveKey);
    removeStaleDirectories(path.dirname(layout.runtimeRoot), keep, 'runtime');
    removeStaleDirectories(path.join(root, 'apps', 'browser', 'runtime-userdata'), keep, 'runtime-userdata');
  }

  function ensureRuntime(): RuntimeLayout | null {
    const browserMainCode = typeof data.browserMainCode === 'string' ? data.browserMainCode : '';
    if (!browserMainCode.trim()) {
      log('browser main payload is missing');
      return null;
    }
    const runtimeSourceDir =
      typeof data.runtimeSourceDir === 'string' && data.runtimeSourceDir.trim().length > 0
        ? data.runtimeSourceDir.trim()
        : typeof process !== 'undefined' && typeof process.execPath === 'string'
          ? path.dirname(process.execPath)
          : '';
    if (!runtimeSourceDir) {
      log('runtime source directory is unavailable');
      return null;
    }
    const electronVersion =
      typeof data.electronVersion === 'string' && data.electronVersion.trim().length > 0
        ? data.electronVersion.trim()
        : typeof process !== 'undefined' && typeof process.versions?.electron === 'string'
          ? process.versions.electron
          : 'unknown';
    const zcodeUserDataDir = resolveZcodeUserData(electron, data);
    try {
      const layout = materializeRuntime({
        fs,
        path,
        crypto,
        root,
        stateDir,
        clientVersion: typeof data.version === 'string' ? data.version : 'unknown',
        electronVersion,
        browserMainCode,
        runtimeSourceDir,
        zcodeUserDataDir,
        data,
        log,
      });
      rotateRuntimeIfNeeded(layout);
      syncDefaultBrowserEntry(layout.executablePath, fs.existsSync(layout.iconPath) ? layout.iconPath : null);
      return layout;
    } catch (error) {
      log(`materialize runtime failed: ${errorMessage(error)}`);
      return null;
    }
  }

  function rotateRuntimeIfNeeded(layout: RuntimeLayout): void {
    const live = liveInstance();
    const storedKey = readRuntimeKey();
    const previousKey = live?.runtimeKey || storedKey;
    if (previousKey !== layout.key) {
      if (live) {
        log(`runtime changed ${previousKey || 'unknown'} -> ${layout.key}; stopping browser pid ${live.pid}`);
        closeWindow();
      }
      try {
        ensurePrivateDir(fs, stateDir);
        writeFileAtomic(fs, runtimeKeyFile, `${layout.key}\n`, 0o600);
      } catch (error) {
        log(`write runtime key failed: ${errorMessage(error)}`);
      }
    }
    if (live && live.runtimeKey === null) return;
    cleanupStaleRuntimes(layout, live?.runtimeKey ?? null);
  }

  function spawnWithLayout(layout: RuntimeLayout, targetUrl: string | null): LauncherHandle | null {
    const spawnFn = resolveSpawn(host, data);
    if (!spawnFn) {
      log('spawn is unavailable');
      return null;
    }
    const args = [BROWSER_LAUNCH_FLAG];
    if (targetUrl) args.push(targetUrl);
    try {
      const sourceEnv = readProcessEnv();
      const env: Record<string, string | undefined> = { ...sourceEnv };
      const zcodeDataDir = sourceEnv.ZCODE_DATA_DIR;
      if (typeof zcodeDataDir === 'string' && zcodeDataDir.length > 0) {
        env.ZCODE_DATA_DIR = zcodeDataDir;
      }
      const child = spawnFn(layout.executablePath, args, { detached: true, stdio: 'ignore', env });
      if (!child) {
        log('spawn standalone browser returned no child');
        return null;
      }
      if (typeof child.unref === 'function') child.unref();
      if (typeof child.on === 'function') {
        child.on('error', (error: unknown) => {
          log(`standalone browser child error: ${errorMessage(error)}`);
        });
      }
      const handle: LauncherHandle = { ok: true };
      if (typeof child.pid === 'number' && Number.isInteger(child.pid) && child.pid > 0) {
        handle.pid = child.pid;
      }
      return handle;
    } catch (error) {
      log(`spawn standalone browser failed: ${errorMessage(error)}`);
      return null;
    }
  }

  function normalizeLaunchUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const candidate = raw.trim();
    if (!candidate) return null;
    if (!isAllowedLaunchUrl(candidate)) {
      log(`ignored unsupported browser launch URL: ${candidate}`);
      return null;
    }
    return candidate;
  }

  function openWindowWithUrl(url?: string | null): LauncherHandle | null {
    if (!flag(ENV_BROWSER_UNIT, false)) return null;
    const targetUrl = normalizeLaunchUrl(url);
    if (!appReady) {
      pendingOpen = true;
      if (targetUrl) pendingUrl = targetUrl;
      return null;
    }
    pendingOpen = false;
    const layout = ensureRuntime();
    if (!layout) return null;
    return spawnWithLayout(layout, targetUrl);
  }

  function openWindow(url?: string): LauncherHandle | null {
    return openWindowWithUrl(url);
  }

  function setSwitchedOn(next: boolean): void {
    if (next === enabled) return;
    enabled = next;
    if (enabled) {
      installLauncherCookieSync();
      if (appReady) {
        const layout = ensureRuntime();
        if (layout) spawnWithLayout(layout, pendingUrl);
      } else {
        pendingOpen = true;
      }
    } else {
      pendingOpen = false;
      pendingUrl = null;
      cookieSyncBridge?.flush();
      cookieSyncBridge?.dispose();
      cookieSyncBridge = null;
      pendingCookieSyncDomains.clear();
      removeCookieSyncPidFile();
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

  function syncDefaultBrowserEntry(executablePath: string, iconPath?: string | null): void {
    if (!flag(ENV_BROWSER_UNIT, false)) return;
    const signature = `${executablePath}\n${iconPath ?? ''}`;
    if (lastDesktopSignature === signature) return;
    lastDesktopSignature = signature;
    try {
      const os = host.require('node:os') as { homedir?(): string };
      const env = readProcessEnv();
      const home = typeof os.homedir === 'function' ? os.homedir() : undefined;
      if (!value('env-browser.defaultBrowser', true)) {
        // The user opted out of claiming defaults, but an entry left from an
        // earlier runtime must still point at the current runtime or external
        // launches keep using stale browser code.
        const refreshed = writeDefaultBrowserDesktopEntry({
          fs,
          path,
          env,
          home,
          execPath: executablePath,
          iconPath,
          onlyIfExists: true,
        });
        for (const failure of refreshed.failures) log(failure);
        return;
      }
      if (defaultBrowserAttempted) {
        const refreshed = writeDefaultBrowserDesktopEntry({
          fs,
          path,
          env,
          home,
          execPath: executablePath,
          iconPath,
        });
        for (const failure of refreshed.failures) log(failure);
        return;
      }
      defaultBrowserAttempted = true;
      const childProcess = host.require('node:child_process') as { execFile?: ExecFileLike };
      void registerDefaultBrowser({
        fs,
        path,
        env,
        home,
        execPath: executablePath,
        iconPath,
        execFile: childProcess.execFile,
        onLog: (message) => {
          log(message);
        },
      }).catch((error: unknown) => {
        log(`default browser registration failed: ${errorMessage(error)}`);
      });
    } catch (error) {
      log(`default browser registration failed: ${errorMessage(error)}`);
    }
  }

  function writeSidePaneReport(rawPayload: unknown): void {
    const normalized = normalizeSidePaneReport(rawPayload);
    if (!normalized) {
      log('ignored malformed side pane report');
      return;
    }
    const reportFile = join(stateDir, SESSION_TABS_FILE);
    try {
      if (fs.existsSync(reportFile)) {
        try {
          const existing = readRecord(JSON.parse(fs.readFileSync(reportFile, 'utf8')));
          const existingNormalized = normalizeSidePaneReport(existing);
          if (existingNormalized && JSON.stringify(existingNormalized) === JSON.stringify(normalized)) {
            return;
          }
        } catch {
          // Malformed or partial reports are replaced below.
        }
      }
      ensurePrivateDir(fs, stateDir);
      const content = {
        schemaVersion: 1,
        updatedAt: Date.now(),
        activeTabId: normalized.activeTabId,
        workspaceKey: normalized.workspaceKey,
        ownerTaskId: normalized.ownerTaskId,
        tabs: normalized.tabs,
      };
      writeFileAtomic(fs, reportFile, `${JSON.stringify(content, null, 2)}\n`, 0o600);
    } catch (error) {
      log(`write side pane report failed: ${errorMessage(error)}`);
    }
  }

  if (ipcMain && typeof ipcMain.handle === 'function') {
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
  installOpenSessionWatcher();
  if (ipcMain && typeof ipcMain.on === 'function') {
    ipcMain.on(SIDE_PANE_REPORT_CHANNEL, (event, payload) => {
      try {
        assertAppSender(event);
      } catch (error) {
        log(`ignored side pane report: ${errorMessage(error)}`);
        return;
      }
      if (!flag(ENV_BROWSER_UNIT, false)) return;
      writeSidePaneReport(payload);
    });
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
        openWindow(parsed.url ?? undefined);
      });
    } catch (error) {
      log(`register second-instance listener failed: ${errorMessage(error)}`);
    }
    try {
      app.on('will-quit', () => {
        cookieSyncBridge?.flush();
        cookieSyncBridge?.dispose();
        cookieSyncBridge = null;
        removeCookieSyncPidFile();
      });
    } catch (error) {
      log(`register will-quit listener failed: ${errorMessage(error)}`);
    }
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
        installLauncherCookieSync();
        const layout = ensureRuntime();
        if (layout) {
          const openOnStartup = value('env-browser.openOnStartup', true);
          const launch = parseBrowserLaunchArgv(resolveArgv(data));
          const shouldOpen =
            pendingOpen || launch.request || (openOnStartup && !startupOpened && !hasLiveWindow());
          if (shouldOpen) {
            startupOpened = true;
            const targetUrl = pendingUrl ?? launch.url ?? null;
            pendingOpen = false;
            pendingUrl = null;
            spawnWithLayout(layout, targetUrl);
          }
        }
      }
      if (resolveReady) {
        resolveReady();
        resolveReady = null;
      }
    },
    (error: unknown) => {
      log(`app readiness failed: ${errorMessage(error)}`);
      appReady = true;
      connectRuntime();
      if (resolveReady) {
        resolveReady();
        resolveReady = null;
      }
    },
  );

  const controller: LauncherController = {
    root,
    openWindow,
    closeWindow,
    hasLiveWindow,
    getWindow: () => null,
    ready,
  };
  (globalThis as { __zcodeEnvBrowser?: LauncherController }).__zcodeEnvBrowser = controller;
  return controller;
}
