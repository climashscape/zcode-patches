/**
 * Runtime helpers for the linux-cua unit. The CLI bundle is a plain Node
 * script outside app.asar, so these helpers receive Node modules through the
 * payload host binding and stay testable with a tiny fake filesystem.
 */

import { patchNodeReplHostSource } from './node-repl-host.js';

export const LINUX_CUA_ID = 'linux-cua';

// The CLI launches plugin MCP servers through __zcode-plugin-host, whose startup
// env sanitizer strips ZCODE_CUA_PERMISSION_BROKER_SOCKET. Only the official
// captured-credential pair survives: plugin authority + node_repl host marker
// let the plugin host restore the socket right before loading the server.
export const CUA_PLUGIN_ID = 'computer-use@zcode-plugins-official';
export const CUA_NODE_REPL_HOST = '1';

export interface CuaFs {
  existsSync(path: string): boolean;
  readFileSync(path: string): Buffer;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(fd: number, data: Uint8Array | string): void;
  mkdirSync(path: string, options: { recursive: true; mode: number }): unknown;
  openSync(path: string, flags: string, mode: number): number;
  closeSync(fd: number): void;
  fsyncSync(fd: number): void;
  renameSync(from: string, to: string): void;
  unlinkSync(path: string): void;
  chmodSync(path: string, mode: number): void;
  statSync(path: string): { isFile(): boolean; size: number };
  readdirSync(path: string): string[];
}

export interface CuaPath {
  join(...parts: string[]): string;
  dirname(input: string): string;
  resolve(...parts: string[]): string;
}

export interface CuaOs {
  homedir(): string;
}

export interface CuaHost {
  fs: CuaFs;
  path: CuaPath;
  os: CuaOs;
}

export interface LinuxCuaData {
  addonBase64: string;
  addonSha256: string;
  addonSize: number;
}

export interface NodeReplEnvArgs {
  cuaPlugin?: string;
}

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

function envRecord(): Record<string, string | undefined> {
  return typeof process !== 'undefined' ? process.env : {};
}

function safeAbsolute(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw || !raw.startsWith('/') || raw.split('/').includes('..')) return undefined;
  return raw;
}

function dataDir(path: CuaPath, os: CuaOs, env: Record<string, string | undefined>): string {
  return safeAbsolute(env.ZCODE_DATA_DIR) ?? path.join(os.homedir(), '.zcode');
}

export function resolveCacheDir(
  path: CuaPath,
  os: CuaOs,
  env: Record<string, string | undefined> = envRecord(),
): string {
  const override = safeAbsolute(env.ZCODE_PATCHES_HOME);
  if (override) return override;
  const cacheHome = safeAbsolute(env.XDG_CACHE_HOME) ?? path.join(os.homedir(), '.cache');
  return path.join(cacheHome, 'zcode-patches');
}

export function settingsEnabled(
  fs: CuaFs,
  path: CuaPath,
  os: CuaOs,
  env: Record<string, string | undefined> = envRecord(),
): boolean {
  try {
    const file = path.join(dataDir(path, os, env), 'zcode-patches', 'settings.json');
    if (!fs.existsSync(file)) return false;
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return false;
    const record = parsed as { schemaVersion?: unknown; version?: unknown; units?: unknown };
    const schemaVersion = record.schemaVersion ?? record.version ?? 1;
    if (typeof schemaVersion === 'number' && schemaVersion > 1) return false;
    const units = record.units;
    if (typeof units !== 'object' || units === null) return false;
    return (units as Record<string, unknown>)[LINUX_CUA_ID] === true;
  } catch {
    return false;
  }
}

function validPluginRoot(fs: CuaFs, path: CuaPath, root: string): boolean {
  try {
    return fs.existsSync(path.join(root, 'scripts', 'computer-use-client.mjs'));
  } catch {
    return false;
  }
}

function versionCompare(left: string, right: string): number {
  const parse = (value: string): number[] =>
    value
      .split(/[^0-9]+/u)
      .filter((part) => part.length > 0)
      .map((part) => Number.parseInt(part, 10));
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    if (x !== y) return x - y;
  }
  return left.localeCompare(right);
}

function listPluginCandidates(fs: CuaFs, path: CuaPath, cacheRoot: string): string[] {
  const candidates: string[] = [];
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(cacheRoot);
  } catch {
    return candidates;
  }
  const addVersions = (computerUseDir: string): void => {
    let versions: string[] = [];
    try {
      versions = fs.readdirSync(computerUseDir);
    } catch {
      return;
    }
    for (const version of versions) candidates.push(path.join(computerUseDir, version));
  };
  for (const entry of entries) {
    const base = path.join(cacheRoot, entry);
    if (entry === 'computer-use') {
      addVersions(base);
      continue;
    }
    const marketplacePlugin = path.join(base, 'computer-use');
    if (fs.existsSync(marketplacePlugin)) addVersions(marketplacePlugin);
  }
  return candidates;
}

export interface ResolvedPluginRoot {
  root: string;
  fromCache: boolean;
}

export function resolvePluginRoot(
  fs: CuaFs,
  path: CuaPath,
  os: CuaOs,
  env: Record<string, string | undefined> = envRecord(),
  explicit?: string,
): ResolvedPluginRoot | null {
  const seen = new Set<string>();
  if (explicit && validPluginRoot(fs, path, explicit)) {
    return { root: explicit, fromCache: false };
  }
  const cacheDir = resolveCacheDir(path, os, env);
  const home = os.homedir();
  const roots = new Set<string>([
    path.join(dataDir(path, os, env), 'cli', 'plugins', 'cache'),
    path.join(home, '.zcode', 'cli', 'plugins', 'cache'),
  ]);
  const zcodeHome = safeAbsolute(env.ZCODE_HOME);
  if (zcodeHome) roots.add(path.join(zcodeHome, 'cli', 'plugins', 'cache'));
  const candidates: string[] = [];
  for (const root of roots) {
    for (const candidate of listPluginCandidates(fs, path, root)) candidates.push(candidate);
  }
  candidates.sort((a, b) => versionCompare(b, a));
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (validPluginRoot(fs, path, candidate)) return { root: candidate, fromCache: false };
  }
  const cached = path.join(cacheDir, 'linux-cua', 'plugin');
  if (validPluginRoot(fs, path, cached)) return { root: cached, fromCache: true };
  return null;
}

function ensurePrivateDir(fs: CuaFs, directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: DIRECTORY_MODE });
  try {
    fs.chmodSync(directory, DIRECTORY_MODE);
  } catch {
    // Existing directories outside our control may reject chmod.
  }
}

function writeAtomic(fs: CuaFs, target: string, bytes: Uint8Array, mode: number): void {
  const temp = `${target}.${process.pid}.${Date.now().toString(36)}.${Math.random()
    .toString(36)
    .slice(2, 8)}.tmp`;
  const fd = fs.openSync(temp, 'wx', mode);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(temp, mode);
    fs.renameSync(temp, target);
  } catch (error) {
    try {
      fs.unlinkSync(temp);
    } catch {
      // The temporary file may already be gone.
    }
    throw error;
  }
}

export function materializeAddon(
  fs: CuaFs,
  path: CuaPath,
  os: CuaOs,
  env: Record<string, string | undefined>,
  data: LinuxCuaData,
): string | null {
  if (!data.addonBase64 || !data.addonSha256 || !Number.isInteger(data.addonSize)) return null;
  const directory = path.join(resolveCacheDir(path, os, env), 'linux-cua', 'native');
  const target = path.join(directory, `ax_native-${data.addonSha256.slice(0, 16)}.node`);
  try {
    if (fs.existsSync(target)) {
      const stats = fs.statSync(target);
      if (stats.isFile() && stats.size === data.addonSize) return target;
    }
  } catch {
    // Fall through and rewrite the addon.
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(data.addonBase64, 'base64');
  } catch {
    return null;
  }
  if (bytes.length !== data.addonSize) return null;
  try {
    ensurePrivateDir(fs, path.dirname(target));
    writeAtomic(fs, target, bytes, FILE_MODE);
  } catch {
    return null;
  }
  // Remove stale hashed copies and temporary files from earlier patch runs.
  try {
    for (const name of fs.readdirSync(directory)) {
      if (name === path.resolve(target).split('/').pop()) continue;
      if (/^ax_native-[0-9a-f]{16}\.node$/u.test(name) || name.endsWith('.tmp')) {
        try {
          fs.unlinkSync(path.join(directory, name));
        } catch {
          // Another process may hold or already removed the stale file.
        }
      }
    }
  } catch {
    // Cleanup is best-effort.
  }
  return target;
}

function copyFileIfPresent(fs: CuaFs, path: CuaPath, source: string, target: string): void {
  try {
    if (!fs.existsSync(source)) return;
    const bytes = fs.readFileSync(source);
    if (fs.existsSync(target)) {
      const stats = fs.statSync(target);
      if (stats.isFile() && stats.size === bytes.length) return;
    }
    ensurePrivateDir(fs, path.dirname(target));
    writeAtomic(fs, target, bytes, FILE_MODE);
  } catch {
    // The official plugin directory remains authoritative; caching is a fallback.
  }
}

export function cachePluginSdk(fs: CuaFs, path: CuaPath, pluginRoot: string, cacheDir: string): void {
  const target = path.join(cacheDir, 'linux-cua', 'plugin');
  if (pluginRoot === target) return;
  const files: [string, string][] = [
    ['scripts/computer-use-client.mjs', 'scripts/computer-use-client.mjs'],
    ['docs/computer-use.md', 'docs/computer-use.md'],
    ['skills/computer-use/SKILL.md', 'skills/computer-use/SKILL.md'],
    ['package.json', 'package.json'],
  ];
  for (const [from, to] of files) {
    copyFileIfPresent(fs, path, path.join(pluginRoot, from), path.join(target, to));
  }
}

export function buildNodeReplEnv(
  host: CuaHost,
  data: LinuxCuaData,
  args: NodeReplEnvArgs = {},
  env: Record<string, string | undefined> = envRecord(),
): Record<string, string> {
  const { fs, path, os } = host;
  if (!settingsEnabled(fs, path, os, env)) return {};
  const resolved = resolvePluginRoot(fs, path, os, env, args.cuaPlugin);
  if (!resolved) return {};
  const addon = materializeAddon(fs, path, os, env, data);
  if (!addon) return {};
  if (!resolved.fromCache) {
    cachePluginSdk(fs, path, resolved.root, resolveCacheDir(path, os, env));
  }
  return {
    ZCODE_CUA_PERMISSION_BROKER_SOCKET: 'in-process',
    ZCODE_CUA_PLUGIN_ROOT: resolved.root,
    ZCODE_CUA_HELPER_ADDON: addon,
    ZCODE_CUA_PLUGIN_AUTHORITY: globalThis.crypto.randomUUID().replaceAll('-', ''),
    ZCODE_CUA_NODE_REPL_HOST: CUA_NODE_REPL_HOST,
    ZCODE_PLUGIN_ID: CUA_PLUGIN_ID,
  };
}

/**
 * Materialize a patched copy of the official node-repl-host server bundle so
 * the CLI can load Linux fixes without touching the plugin cache. Returns
 * undefined when the unit is off or any anchor is missing, letting the CLI
 * fall back to the official root.
 */
export function prepareNodeReplHost(
  host: CuaHost,
  officialRoot: string,
  env: Record<string, string | undefined> = envRecord(),
): string | undefined {
  const { fs, path, os } = host;
  if (!settingsEnabled(fs, path, os, env)) return undefined;
  const root = safeAbsolute(officialRoot);
  if (!root) return undefined;
  const sourceFile = path.join(root, 'dist', 'mcp', 'server.js');
  let source: string;
  try {
    if (!fs.existsSync(sourceFile)) return undefined;
    source = fs.readFileSync(sourceFile, 'utf8');
  } catch {
    return undefined;
  }
  const patched = patchNodeReplHostSource(source);
  if (!patched) return undefined;
  const version = path.resolve(root).split('/').pop() ?? 'unknown';
  const safeVersion = version.replace(/[^A-Za-z0-9._-]/gu, '_') || 'unknown';
  const patchedBytes = Buffer.byteLength(patched, 'utf8');
  const cacheRoot = path.join(
    resolveCacheDir(path, os, env),
    'linux-cua',
    `node-repl-host-${safeVersion}-${Buffer.byteLength(source, 'utf8')}`,
  );
  const target = path.join(cacheRoot, 'dist', 'mcp', 'server.js');
  try {
    if (fs.existsSync(target)) {
      const stats = fs.statSync(target);
      if (stats.isFile() && stats.size === patchedBytes) return cacheRoot;
    }
  } catch {
    // Fall through and rewrite the cached server.
  }
  try {
    ensurePrivateDir(fs, path.dirname(target));
    writeAtomic(fs, target, Buffer.from(patched, 'utf8'), FILE_MODE);
  } catch {
    return undefined;
  }
  return cacheRoot;
}
