import { flag, value } from '../../../src/payload-kit/flags.js';

import { desktopId, parseDesktopEntry, toEntry } from './desktop.js';
import { isShellCommand, parseExecLine, type AppDef, type MenuAppDef } from './exec.js';
import { isMime, mimeFromExtension, mimeFromName, parseGlobs, type GlobRule } from './mime.js';

import type * as ChildModule from 'node:child_process';
import type * as FsModule from 'node:fs';
import type * as OsModule from 'node:os';
import type * as PathModule from 'node:path';

type Fs = typeof FsModule;
type Os = typeof OsModule;
type Path = typeof PathModule;
type Child = typeof ChildModule;

/** The official platform list, used only to avoid showing the same application twice. */
export interface OpenWithHost {
  staticApps(): Array<{ id: string; fileExtensions?: readonly string[] }>;
}

export interface OpenWithApi {
  /** All desktop applications discovered at run time; `undefined` until the first scan finishes. */
  apps(): AppDef[] | undefined;
  /** Directory-capable applications, shaped for the official base editor list. */
  baseApps(): MenuAppDef[] | undefined;
  /** Applications whose desktop entry declares the MIME type of `filePath`. */
  matching(filePath?: string): Promise<AppDef[] | undefined>;
  scan(): Promise<AppDef[]>;
}

declare global {
  var __zcodePatchesOpenWith: OpenWithApi | undefined;
}

interface Cache {
  at: number;
  apps: AppDef[];
  rules: GlobRule[];
}

interface Modules {
  fs: Fs;
  os: Os;
  path: Path;
  child: Child;
}

const ID = 'open-with';

/**
 * Discover the applications that can open a file from the desktop entries the
 * system declares, instead of shipping a fixed candidate list. The official
 * editor list is extended with these entries; the MIME of the requested file
 * decides which of them belong in the menu.
 */
export default (host: OpenWithHost): void => {
  if (!flag(ID, true)) return;
  const api = createApi(host);
  globalThis.__zcodePatchesOpenWith = api;
  void api.scan().catch((error: unknown) => report(`scan failed: ${String(error)}`));
};

function createApi(host: OpenWithHost): OpenWithApi {
  let cache: Cache | undefined;
  let modules: Modules | undefined;
  let pending: Promise<AppDef[]> | undefined;

  function cacheMs(): number {
    return Math.max(5, value('open-with.cacheSeconds', 60)) * 1000;
  }

  function apps(): AppDef[] | undefined {
    if (!flag(ID, true)) return undefined;
    if (!cache) {
      void ensure().catch((error: unknown) => report(`scan failed: ${String(error)}`));
      return undefined;
    }
    if (Date.now() - cache.at > cacheMs()) {
      void ensure().catch((error: unknown) => report(`rescan failed: ${String(error)}`));
    }
    return cache.apps;
  }

  function baseApps(): MenuAppDef[] | undefined {
    const list = apps();
    if (!list) return undefined;
    const known = staticApps(host);
    return list
      .filter((app) => !sameAsStatic(app, known) && app.mimeTypes.includes('inode/directory'))
      .map((app) => ({
        id: app.id,
        name: app.name,
        appPath: app.appPath,
        command: app.command,
        executableNames: app.executableNames,
        ...(app.launchArgs ? { launchArgs: app.launchArgs } : {}),
      }));
  }

  async function mimeOf(filePath: string): Promise<string | undefined> {
    if (!modules) return undefined;
    const { fs, child } = modules;
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.isDirectory()) return 'inode/directory';
    } catch {
      // A missing path still has a name; the MIME databases can classify it.
    }
    const command = value('open-with.mimeCommand', 'xdg-mime').trim();
    if (command) {
      const output = await run(child, command, ['query', 'filetype', filePath]);
      const first = output?.split(/\r?\n/)[0]?.trim().toLowerCase();
      // `application/octet-stream` means "unknown"; the shared database may know better.
      if (first && isMime(first) && first !== 'application/octet-stream') return first;
    }
    const name = filePath.slice(Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1);
    return mimeFromName(name, cache?.rules ?? []) ?? mimeFromExtension(name);
  }

  async function matching(filePath?: string): Promise<AppDef[] | undefined> {
    if (!flag(ID, true) || !filePath) return undefined;
    try {
      await ensure();
    } catch (error) {
      report(`scan failed: ${String(error)}`);
      return [];
    }
    const list = cache?.apps ?? [];
    const mime = await mimeOf(filePath);
    if (!mime) return [];
    const known = staticApps(host);
    const extension = extensionOf(filePath);
    return list.filter((app) => !sameAsStatic(app, known, extension) && declares(app.mimeTypes, mime));
  }

  async function scan(): Promise<AppDef[]> {
    const [fs, os, path, child] = await Promise.all([
      import('node:fs'),
      import('node:os'),
      import('node:path'),
      import('node:child_process'),
    ]);
    modules = { fs, os, path, child };
    const home = os.homedir();
    const dataHome = envDataHome(path, home);
    const extra = value('open-with.extraDataDirs', '')
      .split(':')
      .map((dir) => dir.trim())
      .filter(Boolean);
    const dataDirs = envDataDirs();
    const dataRoots = uniqueAbsolute([dataHome, ...extra, ...dataDirs], path);
    const roots = dataRoots.map((root) => path.join(root, 'applications'));
    const limit = 4096;
    const desktopFiles = await collectDesktopFiles(fs, path, roots, limit);
    const rules = await readGlobRules(fs, path, dataRoots);
    const includeNoDisplay = value('open-with.includeNoDisplay', false);
    const locale = envLocale();
    const searchPath = envSearchPath();
    const found: AppDef[] = [];

    for (const [id, file] of desktopFiles) {
      const text = await fs.promises.readFile(file, 'utf8').catch(() => '');
      const fields = text ? parseDesktopEntry(text) : undefined;
      if (!fields) continue;
      const entry = toEntry(id, fields, locale);
      if (!entry || entry.hidden || entry.terminal) continue;
      if (entry.noDisplay && !includeNoDisplay) continue;
      if (entry.mimeTypes.length === 0) continue;
      if (entry.tryExec && !(await resolveCommand(entry.tryExec, searchPath, fs, path))) continue;
      const parsed = parseExecLine(entry.exec);
      if (!parsed || isShellCommand(parsed.command)) continue;
      const command = await resolveCommand(parsed.command, searchPath, fs, path);
      if (!command) continue;
      found.push({
        id: `xdg:${id}`,
        name: entry.name,
        appPath: command,
        command,
        fileExtensions: [],
        executableNames: [path.basename(command)],
        ...(parsed.args.length > 0 ? { launchArgs: parsed.args } : {}),
        mimeTypes: entry.mimeTypes,
      });
    }

    found.sort((left, right) => left.name.localeCompare(right.name));
    cache = { at: Date.now(), apps: found, rules };
    return found;
  }

  async function ensure(): Promise<AppDef[]> {
    if (cache && Date.now() - cache.at <= cacheMs()) return cache.apps;
    if (!pending) {
      pending = scan().finally(() => {
        pending = undefined;
      });
    }
    return pending;
  }

  return { apps, baseApps, matching, scan };
}

async function collectDesktopFiles(
  fs: Fs,
  path: Path,
  roots: readonly string[],
  limit: number,
): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  async function walk(root: string, relative: string, depth: number): Promise<void> {
    if (depth > 8 || files.size >= limit) return;
    const base = path.resolve(root);
    const directory = path.resolve(base, relative || '.');
    // Entries come from the file system itself; refuse a directory that
    // escaped the applications root through a symlink or a hostile name.
    if (!directory.startsWith(`${base}${path.sep}`) && directory !== base) return;
    const entries = await fs.promises.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.size >= limit) return;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(root, child, depth + 1);
      } else if (entry.name.endsWith('.desktop')) {
        const id = desktopId(child);
        if (!files.has(id)) files.set(id, path.resolve(base, child));
      }
    }
  }
  for (const root of roots) {
    if (files.size >= limit) break;
    await walk(root, '', 0);
  }
  return files;
}

async function readGlobRules(fs: Fs, path: Path, roots: readonly string[]): Promise<GlobRule[]> {
  const rules: GlobRule[] = [];
  for (const root of roots) {
    for (const name of ['globs2', 'globs']) {
      const target = path.resolve(root, 'mime', name);
      const base = path.resolve(root);
      if (target !== base && !target.startsWith(base + path.sep)) continue;
      const text = await fs.promises.readFile(target, 'utf8').catch(() => '');
      if (text) rules.push(...parseGlobs(text, name === 'globs'));
    }
  }
  return rules;
}

async function resolveCommand(
  token: string,
  searchPath: string,
  fs: Fs,
  path: Path,
): Promise<string | undefined> {
  if (!token) return undefined;
  if (path.isAbsolute(token)) return (await executable(token, fs)) ? token : undefined;
  for (const root of searchPath.split(':').filter(Boolean)) {
    const candidate = path.join(root, token);
    if (await executable(candidate, fs)) return candidate;
  }
  return undefined;
}

async function executable(file: string, fs: Fs): Promise<boolean> {
  try {
    await fs.promises.access(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function declares(types: readonly string[], mime: string): boolean {
  return types.some((type) => type === mime || (type.endsWith('/*') && mime.startsWith(type.slice(0, -1))));
}

function staticApps(host: OpenWithHost): Map<string, readonly string[]> {
  const known = new Map<string, readonly string[]>();
  try {
    for (const app of host.staticApps() ?? []) {
      known.set(String(app.id), app.fileExtensions ?? []);
    }
  } catch {
    // An official list that cannot be read only costs the duplicate check.
  }
  return known;
}

function sameAsStatic(
  app: AppDef,
  known: ReadonlyMap<string, readonly string[]>,
  extension?: string,
): boolean {
  const id = app.id.startsWith('xdg:') ? app.id.slice(4) : app.id;
  for (const candidate of [id, id.replace(/\.desktop$/i, '')]) {
    const extensions = known.get(candidate);
    if (!extensions) continue;
    if (!extension || extensions.includes(extension)) return true;
  }
  return false;
}

function extensionOf(filePath: string): string | undefined {
  const name = filePath.slice(Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1);
  const at = name.lastIndexOf('.');
  if (at <= 0 || at === name.length - 1) return undefined;
  return name.slice(at + 1).toLowerCase();
}

/** XDG data home: an absolute directory without `..`, else the usual home fallback. */
function envDataHome(path: Path, home: string): string {
  const raw = process.env.XDG_DATA_HOME?.trim();
  if (!raw || !raw.startsWith('/') || raw.split('/').includes('..')) return path.join(home, '.local/share');
  return raw;
}

/** XDG data directories: keep only absolute, non-climbing entries; empty falls back to the standard pair. */
function envDataDirs(): string[] {
  const fallback = ['/usr/local/share', '/usr/share'];
  const raw = process.env.XDG_DATA_DIRS?.trim();
  if (!raw) return fallback;
  const dirs = raw
    .split(':')
    .map((dir) => dir.trim())
    .filter((dir) => dir && dir.startsWith('/') && !dir.split('/').includes('..'));
  return dirs.length > 0 ? dirs : fallback;
}

function envLocale(): string {
  return process.env.LC_ALL || process.env.LANG || '';
}

/** PATH entries are looked up as executable roots; keep only absolute, non-climbing directories. */
function envSearchPath(): string {
  const raw = process.env.PATH ?? '';
  return raw
    .split(':')
    .map((dir) => dir.trim())
    .filter((dir) => dir && dir.startsWith('/') && !dir.split('/').includes('..'))
    .join(':');
}

function uniqueAbsolute(values: readonly string[], path: Path): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!path.isAbsolute(value)) continue;
    // Normalise first so `/a/../b` and `/a/./b` collapse; a value that still
    // climbs stays out, and no entry can address anything but its own tree.
    const normalized = path.normalize(value);
    if (normalized.split(path.sep).includes('..') || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function run(child: Child, command: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    try {
      child.execFile(
        command,
        [...args],
        {
          encoding: 'utf8',
          timeout: 1500,
          env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
        },
        (error, stdout) => resolve(error ? undefined : String(stdout)),
      );
    } catch {
      resolve(undefined);
    }
  });
}

function report(message: string): void {
  try {
    process.stderr.write(`[zcode-patches open-with] ${message}\n`);
  } catch {
    // stderr may be closed.
  }
}
