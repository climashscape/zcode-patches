import { flag, value, type RuntimeApi } from '../../../src/payload-kit/flags.js';
import { resolveToolPaths } from '../../../src/payload-kit/paths.js';

import { STARTUP_CACHE_OPTIONS as OPTIONS } from '../options.js';

/** The slice of `node:fs` the cache needs. */
export interface Fs {
  mkdirSync(path: string, options: { recursive: boolean; mode: number }): void;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string, options: { mode: number }): void;
  readdirSync(path: string): string[];
  unlinkSync(path: string): void;
  statSync(path: string): { size: number; mtimeMs: number; isFile(): boolean };
}

interface FileStat {
  size: number;
  mtimeMs: number;
  isFile(): boolean;
}

/** The service logger of the host bundle; every entry is one structured line. */
export interface Logger {
  info(context: unknown, message: string, fields?: Record<string, unknown>): void;
}

export interface StartupCacheHost {
  logger: Logger;
  /** `import.meta.url` of the host bundle; tells where the client archive lives when the setting is empty. */
  moduleUrl: string;
}

export interface Workspace {
  workspacePath: string;
  workspaceIdentity?: string;
}

/** What the inline guards in the host bundle call; each method answers "no cache" instead of failing. */
export interface StartupCacheHooks {
  presentation(workspace: Workspace): Promise<unknown>;
  putPresentation(workspace: Workspace, data: unknown): Promise<void>;
  scenes(): Promise<unknown>;
  putScenes(response: unknown): Promise<void>;
}

interface CachedRecord {
  schema: number;
  version: string;
  savedAt: number;
  data: unknown;
}

interface Io {
  fs: Fs;
  /** `<dataDir>/zcode-patches/startup-cache`, owned by this tool. */
  dir: string;
  /** Identity of the installed client build; empty when unknown, which disables the cache. */
  stamp: () => Promise<string>;
}

type Hooked = RuntimeApi & { hooks?: Record<string, unknown> };

/** The runtime object, as the place unit hooks are installed. */
function hookSlot(runtime: RuntimeApi): Record<string, unknown> {
  return (runtime as unknown as Hooked).hooks ?? ((runtime as unknown as Hooked).hooks = {});
}

const SCHEMA = 1;
const PRUNE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** The runtime unit installs its object a few ticks after the bundle evaluated; wait for it, but not forever. */
const RUNTIME_WAIT_MS = 30_000;
const RUNTIME_POLL_MS = 50;

// A specifier in a variable stays a runtime import instead of being bundled.
const importModule = (id: string): Promise<unknown> => import(id);

/**
 * Serves the first workspace presentation read and the first client scenes
 * fetch of each process from a local copy of the previous result. Both wait
 * on the CLI process at startup while their data tolerates being a little
 * stale; later calls go to the real request again and refresh the copy.
 */
export default (host: StartupCacheHost): void => {
  const io = loadIo(host.moduleUrl);
  const served = new Set<string>();
  let servedScenes = false;

  const read = async (file: string, ttlMs: number, valid: (data: unknown) => boolean): Promise<unknown> => {
    const { fs, stamp } = await io;
    const record = parse(fs.readFileSync(file, 'utf8'));
    const age = Date.now() - (record?.savedAt ?? NaN);
    const fresh =
      !!record &&
      record.schema === SCHEMA &&
      (await stamp()) !== '' &&
      record.version === (await stamp()) &&
      age >= 0 &&
      age < ttlMs &&
      valid(record.data);
    if (!fresh) return undefined;
    return record.data;
  };

  const write = async (file: string, folder: string | undefined, data: unknown): Promise<void> => {
    const { fs, stamp } = await io;
    const version = await stamp();
    if (!version) return;
    if (folder) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const record: CachedRecord = { schema: SCHEMA, version, savedAt: Date.now(), data };
    fs.writeFileSync(file, JSON.stringify(record), { mode: 0o600 });
  };

  const presentation = async (workspace: Workspace): Promise<unknown> => {
    if (!enabled() || !workspace || typeof workspace.workspacePath !== 'string') return null;
    try {
      const key = await keyOf(workspace);
      if (served.has(key)) return null;
      const data = await read(
        `${(await io).dir}/presentation/${key}.json`,
        ttl(OPTIONS.presentationTtl),
        isPresentation,
      );
      if (data === undefined) return null;
      served.add(key);
      return data;
    } catch {
      return null;
    }
  };

  const putPresentation = async (workspace: Workspace, data: unknown): Promise<void> => {
    if (!enabled() || !workspace || typeof workspace.workspacePath !== 'string' || !isPresentation(data))
      return;
    try {
      const folder = `${(await io).dir}/presentation`;
      const file = `${folder}/${await keyOf(workspace)}.json`;
      await write(file, folder, data);
      prune((await io).fs, folder, file);
    } catch {
      // A copy that cannot be written is a miss next time, nothing worse.
    }
  };

  const scenes = async (): Promise<unknown> => {
    if (!enabled() || servedScenes) return null;
    try {
      const data = await read(`${(await io).dir}/client-scenes.json`, ttl(OPTIONS.scenesTtl), isObject);
      if (data === undefined) return null;
      servedScenes = true;
      return data;
    } catch {
      return null;
    }
  };

  const putScenes = async (response: unknown): Promise<void> => {
    if (!enabled() || !isObject(response)) return;
    try {
      await write(`${(await io).dir}/client-scenes.json`, (await io).dir, response);
    } catch {
      // Same as above.
    }
  };

  whenRuntime((runtime) => {
    hookSlot(runtime)['startup-cache'] = {
      presentation,
      putPresentation,
      scenes,
      putScenes,
    } satisfies StartupCacheHooks;
  });
};

function enabled(): boolean {
  return flag('startup-cache', true);
}

function ttl(option: { key: string; hours: number }): number {
  return value(option.key, option.hours) * HOUR_MS;
}

function isObject(data: unknown): data is Record<string, unknown> {
  return !!data && typeof data === 'object';
}

/** The presentation carries the workspace it was read for, so a copy of another workspace never passes. */
function isPresentation(data: unknown): data is Record<string, unknown> {
  return (
    isObject(data) &&
    data.mode !== undefined &&
    Array.isArray(data.slashCommands) &&
    isObject(data.workspace) &&
    typeof data.workspace.workspacePath === 'string'
  );
}

function parse(text: string): CachedRecord | undefined {
  try {
    const record = JSON.parse(text) as Partial<CachedRecord> | null;
    return record && typeof record === 'object' ? (record as CachedRecord) : undefined;
  } catch {
    return undefined;
  }
}

/** Drop copies of workspaces that have not been opened for a week. */
function prune(fs: Fs, folder: string, keep: string): void {
  const cut = Date.now() - PRUNE_AFTER_MS;
  for (const name of fs.readdirSync(folder)) {
    const other = `${folder}/${name}`;
    try {
      if (name.endsWith('.json') && other !== keep && fs.statSync(other).mtimeMs < cut) fs.unlinkSync(other);
    } catch {
      // A file that vanished meanwhile was never ours to delete.
    }
  }
}

async function keyOf(workspace: Workspace): Promise<string> {
  const bytes = new TextEncoder().encode(
    `${workspace.workspacePath}\u0000${workspace.workspaceIdentity ?? ''}`,
  );
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Buffer.from(digest).toString('hex');
}

function loadIo(moduleUrl: string): Promise<Io> {
  return (async () => {
    const [fs, os, path] = await Promise.all([import('node:fs'), import('node:os'), import('node:path')]);
    const modules: Record<string, unknown> = { 'node:os': os, 'node:path': path };
    const paths = resolveToolPaths(<T>(id: string): T => modules[id] as T, process.env);
    const files = fs as unknown as Fs;
    let stamp: Promise<string> | undefined;
    return {
      fs: files,
      dir: path.join(paths.patchesDir, 'startup-cache'),
      stamp: () => (stamp ??= archiveStamp(moduleUrl, files)),
    };
  })();
}

/**
 * `size:mtimeMs` of the client archive, so a client upgrade invalidates every copy.
 * Electron answers stat() for a path inside an `app.asar` with size 0; the
 * unpatched `original-fs` module sees the real file, and failing that the
 * folder's modification time stands in, because an install replaces the entry.
 */
async function archiveStamp(moduleUrl: string, fs: Fs): Promise<string> {
  try {
    const archive =
      value(OPTIONS.archive.key, OPTIONS.archive.path).trim() ||
      process.env.ZCODE_APP_ASAR?.trim() ||
      archiveOf(moduleUrl);
    if (!archive) return '';
    const real = (await importModule('original-fs').catch(() => undefined)) as
      { statSync(path: string): FileStat } | undefined;
    const stat = (real?.statSync ? real : fs).statSync(archive);
    if (stat.isFile() && stat.size > 0) return `${stat.size}:${stat.mtimeMs}`;
    return `d:${fs.statSync(archive.replace(/\/[^/]+$/, '')).mtimeMs}`;
  } catch {
    return '';
  }
}

/** The host bundle lives at `<resources>/app.asar/out/host/index.js` inside an installed client. */
function archiveOf(moduleUrl: string): string | undefined {
  const match = /^file:\/\/(.+?\/app\.asar)\//.exec(moduleUrl);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

/** Call `listener` with the runtime object, now or as soon as the runtime unit has installed it. */
function whenRuntime(listener: (runtime: RuntimeApi) => void): void {
  const current = (): Hooked | undefined => globalThis.__zcodePatches;
  const runtime = current();
  if (runtime) return void listener(runtime);
  const started = Date.now();
  const timer = setInterval(() => {
    const found = current();
    if (!found) {
      if (Date.now() - started >= RUNTIME_WAIT_MS) clearInterval(timer);
      return;
    }
    clearInterval(timer);
    listener(found);
  }, RUNTIME_POLL_MS);
  timer.unref?.();
}
