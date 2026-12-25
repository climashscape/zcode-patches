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
  parseBrowserLaunchArgv,
  registerDefaultBrowser,
  type ExecFileLike,
} from './defaultBrowser.js';
import { ENV_BROWSER_IPC, ENV_BROWSER_UNIT } from './protocol.js';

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

interface LauncherElectronLike {
  app?: LauncherAppLike;
  ipcMain?: LauncherIpcMainLike;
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
  zcodeUserDataDir: string;
}): string {
  const { baseData, browserMainCode, ownUserDataDir, zcodeUserDataDir } = options;
  return [
    "'use strict';",
    "const { app } = require('electron');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    `const data = ${JSON.stringify(baseData)};`,
    `app.setPath('userData', ${JSON.stringify(ownUserDataDir)});`,
    `try { app.setPath('sessionData', ${JSON.stringify(zcodeUserDataDir)}); } catch {}`,
    'if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }',
    "globalThis.__zcodePatches = { version: data.version || 'standalone', catalog: [], flags: { 'env-browser': true }, values: { 'env-browser.openOnStartup': true, 'env-browser.defaultBrowser': false }, apply() {}, subscribe() { return () => {}; } };",
    "try { fs.mkdirSync(data.stateDir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(data.stateDir, 0o700); } catch {} fs.writeFileSync(path.join(data.stateDir, 'browser.pid'), String(process.pid), { mode: 0o600 }); } catch {}",
    `const payload = (${browserMainCode});`,
    'payload({ require: require }, Object.assign({}, data, { standalone: true, argv: process.argv }));',
    "app.on('will-quit', () => { try { fs.unlinkSync(path.join(data.stateDir, 'browser.pid')); } catch {} });",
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
    zcodeUserDataDir,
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
    const getType = sender.getType as () => unknown;
    if (getType() !== 'window') throw new Error('env-browser: untrusted sender');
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
      const value = app.getPath('userData');
      if (typeof value === 'string' && value.length > 0) return value;
    }
  } catch {
    // Missing userData path simply skips sharing session storage.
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

  function livePid(): number | null {
    const pid = readPid();
    if (pid === null) return null;
    try {
      return pidAlive(pid) ? pid : null;
    } catch {
      return null;
    }
  }

  function hasLiveWindow(): boolean {
    return livePid() !== null;
  }

  function statusPayload(): Record<string, unknown> {
    const pid = livePid();
    return pid === null ? { open: false } : { open: true, pid };
  }

  function closeWindow(): void {
    const pid = readPid();
    if (pid === null) return;
    try {
      killProcess(pid, 'SIGTERM');
    } catch (error) {
      log(`close standalone browser failed: ${errorMessage(error)}`);
    }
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
      return materializeRuntime({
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
    } catch (error) {
      log(`materialize runtime failed: ${errorMessage(error)}`);
      return null;
    }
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
      if (appReady) {
        const layout = ensureRuntime();
        if (layout) spawnWithLayout(layout, pendingUrl);
      } else {
        pendingOpen = true;
      }
    } else {
      pendingOpen = false;
      pendingUrl = null;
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

  function maybeRegisterDefaultBrowser(executablePath: string): void {
    if (defaultBrowserAttempted) return;
    if (!flag(ENV_BROWSER_UNIT, false)) return;
    if (!value('env-browser.defaultBrowser', true)) return;
    defaultBrowserAttempted = true;
    try {
      const childProcess = host.require('node:child_process') as { execFile?: ExecFileLike };
      const os = host.require('node:os') as { homedir?(): string };
      const env = readProcessEnv();
      const home = typeof os.homedir === 'function' ? os.homedir() : undefined;
      void registerDefaultBrowser({
        fs,
        path,
        env,
        home,
        execPath: executablePath,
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
        const layout = ensureRuntime();
        if (layout) {
          maybeRegisterDefaultBrowser(layout.executablePath);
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
