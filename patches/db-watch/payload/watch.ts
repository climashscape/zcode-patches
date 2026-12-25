import { flag, value } from '../../../src/payload-kit/flags.js';
import { fileLog, type LogFs, type LogSink } from '../../../src/payload-kit/log.js';
import { readProcessEnv, resolveToolPaths } from '../../../src/payload-kit/paths.js';

import type * as FsModule from 'node:fs';
import type * as OsModule from 'node:os';
import type * as PathModule from 'node:path';

type Fs = typeof FsModule;
type Os = typeof OsModule;
type Path = typeof PathModule;

/** The part of the host source a watcher needs to refresh one workspace. */
export interface DbWatchScope {
  workspacePath: string;
  workspaceIdentity?: string;
}

interface TaskAddress {
  workspacePath?: string;
  workspaceIdentity?: string;
  taskId?: string;
}

interface TaskRow {
  address?: TaskAddress;
}

/** Functions the inline snippets publish on the same global object, each from its own closure. */
export interface DbWatchBridge {
  refresh?: (source: unknown, force: boolean) => Promise<unknown>;
  resolve?: (scope: DbWatchScope) => unknown;
  getTasks?: () => TaskRow[];
  notify?: (scope: DbWatchScope, meta: unknown, reason: string) => void;
}

export interface DbWatchApi extends DbWatchBridge {
  register(scope: DbWatchScope): void;
  /** Compare the database files once; refresh when they changed since the previous call. */
  tick(): Promise<void>;
  /** Refresh every registered scope immediately and report how many worked. */
  refreshAll(): Promise<number>;
  stop(): void;
  scopeCount(): number;
}

declare global {
  var __zcodePatchesDbWatch: DbWatchApi | undefined;
  var __zcodePatchesDbWatchScope: ((scope: DbWatchScope) => void) | undefined;
}

const ID = 'db-watch';
const REASON = 'task_meta_changed';
/**
 * How long after the last observed write-back the watcher keeps treating
 * database signature changes as its own refresh side effect. The host writes
 * the task index/WAL back asynchronously after refresh + list-changed; the
 * window extends while those writes continue and closes once they settle, so a
 * self-sustaining refresh loop cannot form.
 */
const SELF_INDUCE_MS = 2000;

type WatchHandle = {
  close(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
};

/**
 * Refresh the task list when an external program writes the session database.
 * The watcher never reads the database itself: it asks the official source
 * object to re-read it and then emits the official list-changed event.
 */
export default async (): Promise<void> => {
  if (!flag(ID, true)) return;
  try {
    await boot();
  } catch (error) {
    try {
      process.stderr.write(`[zcode-patches db-watch] install failed: ${String(error)}\n`);
    } catch {
      // stderr may be closed; nothing else to do.
    }
  }
};

async function boot(): Promise<void> {
  const [fs, os, path] = await Promise.all([import('node:fs'), import('node:os'), import('node:path')]);
  const dataDir =
    value('db-watch.dataDir', '').trim() ||
    readProcessEnv().ZCODE_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.zcode');
  const debounceMs = Math.max(10, value('db-watch.debounceMs', 60));
  const fallbackMs = Math.max(30, value('db-watch.fallbackSeconds', 300)) * 1000;
  const log = createLog(fs, os, path);

  const scopes = new Map<string, DbWatchScope>();
  let stopped = false;
  let busy = false;
  let baseline: string | undefined;
  let selfUntil = 0;
  let selfLogged = false;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const specs = [
    {
      dir: path.join(dataDir, 'v2'),
      names: ['tasks-index.sqlite', 'tasks-index.sqlite-wal'],
    },
    {
      dir: path.join(dataDir, 'cli', 'db'),
      names: ['db.sqlite', 'db.sqlite-wal', 'db.sqlite-shm'],
    },
  ];
  const files = specs.flatMap((spec) => spec.names.map((name) => path.join(spec.dir, name)));
  const watchers: WatchHandle[] = [];
  const watched = new Set<number>();

  function keyOf(scope: DbWatchScope): string {
    return `${scope.workspacePath}\u0000${scope.workspaceIdentity ?? ''}`;
  }

  function register(scope: DbWatchScope): void {
    if (!scope || typeof scope.workspacePath !== 'string' || !scope.workspacePath) return;
    const key = keyOf(scope);
    if (!scopes.has(key)) log(`scope registered ${scope.workspacePath}`);
    scopes.set(key, {
      workspacePath: scope.workspacePath,
      ...(scope.workspaceIdentity ? { workspaceIdentity: scope.workspaceIdentity } : {}),
    });
  }

  /** A workspace without a task row never calls refreshSource, so seed from the store too. */
  function seedFromTasks(): void {
    try {
      for (const row of globalThis.__zcodePatchesDbWatch?.getTasks?.() ?? []) {
        const address = row?.address;
        if (!address || typeof address.workspacePath !== 'string' || !address.workspacePath) continue;
        register({
          workspacePath: address.workspacePath,
          ...(address.workspaceIdentity ? { workspaceIdentity: address.workspaceIdentity } : {}),
        });
      }
    } catch (error) {
      log(`scope scan failed: ${String(error)}`);
    }
  }

  async function refreshAll(): Promise<number> {
    if (scopes.size === 0) seedFromTasks();
    const bridge = globalThis.__zcodePatchesDbWatch;
    if (!bridge?.resolve || !bridge.refresh) return 0;
    let refreshed = 0;
    for (const scope of [...scopes.values()]) {
      if (stopped) break;
      try {
        const source = bridge.resolve(scope);
        if (!source) continue;
        await bridge.refresh(source, true);
        bridge.notify?.(scope, undefined, REASON);
        refreshed += 1;
      } catch (error) {
        log(`refresh failed ${scope.workspacePath}: ${String(error)}`);
      }
    }
    if (refreshed > 0) log(`refreshed scopes=${refreshed}`);
    return refreshed;
  }

  async function signature(): Promise<string> {
    const parts = await Promise.all(
      files.map(async (file) => {
        try {
          const stat = await fs.promises.stat(file);
          return `${stat.mtimeMs}:${stat.size}`;
        } catch {
          return '-';
        }
      }),
    );
    return parts.join('|');
  }

  async function tick(): Promise<void> {
    if (stopped || busy) return;
    busy = true;
    try {
      const next = await signature();
      if (baseline === undefined) {
        baseline = next;
        return;
      }
      if (next === baseline) return;
      const now = Date.now();
      if (now < selfUntil) {
        // The host is writing its own index/WAL back after our refresh and
        // list-changed notification, not an external program changing the
        // database. Absorb it as the new baseline and stay quiet; refreshing
        // again would re-emit the event and sustain an endless refresh loop.
        // Keep extending the quiet window while the write-back is still landing.
        baseline = next;
        selfUntil = now + SELF_INDUCE_MS;
        // A busy session can keep this window open for a long time. Log the
        // first absorbed write only; one line per burst is enough to diagnose.
        if (!selfLogged) {
          log('absorbed self-induced index write-back');
          selfLogged = true;
        }
        return;
      }
      selfLogged = false;
      baseline = next;
      const refreshed = await refreshAll();
      // The refresh itself can write the index; absorb those writes so they do not loop.
      baseline = await signature();
      // Cover the delayed, event-driven write-back that the synchronous re-read
      // above cannot see; without this the next watch event refreshes and
      // notifies again and loops forever. Only arm it when a refresh actually ran.
      if (refreshed > 0) {
        selfUntil = Date.now() + SELF_INDUCE_MS;
        selfLogged = false;
      }
    } catch (error) {
      log(`tick failed: ${String(error)}`);
    } finally {
      busy = false;
    }
  }

  function schedule(): void {
    if (stopped) return;
    if (debounce !== undefined) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = undefined;
      void tick();
    }, debounceMs);
    (debounce as unknown as { unref?: () => void }).unref?.();
  }

  function ensureWatchers(): void {
    if (stopped) return;
    specs.forEach((spec, index) => {
      if (watched.has(index) || !fs.existsSync(spec.dir)) return;
      try {
        const watcher = fs.watch(spec.dir, { persistent: false }, (_event, filename) => {
          if (filename === null || filename === undefined) {
            schedule();
            return;
          }
          const name = String(filename);
          if (spec.names.some((candidate) => name.includes(candidate))) schedule();
        });
        watcher.on('error', (error) => {
          log(`watch error ${spec.dir}: ${String(error)}`);
          watched.delete(index);
        });
        watchers.push(watcher);
        watched.add(index);
      } catch (error) {
        log(`watch failed ${spec.dir}: ${String(error)}`);
      }
    });
    if (stopped || watched.size === specs.length || retry !== undefined) return;
    retry = setTimeout(() => {
      retry = undefined;
      ensureWatchers();
    }, 5000);
    (retry as unknown as { unref?: () => void }).unref?.();
  }

  const fallback = setInterval(() => {
    void tick();
  }, fallbackMs);
  (fallback as unknown as { unref?: () => void }).unref?.();

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (debounce !== undefined) clearTimeout(debounce);
    if (retry !== undefined) clearTimeout(retry);
    clearInterval(fallback);
    for (const watcher of watchers) {
      try {
        watcher.close();
      } catch {
        // A watcher closed by the OS is already gone.
      }
    }
    watchers.length = 0;
    watched.clear();
    if (globalThis.__zcodePatchesDbWatch === api) globalThis.__zcodePatchesDbWatch = undefined;
    if (globalThis.__zcodePatchesDbWatchScope === register) {
      globalThis.__zcodePatchesDbWatchScope = undefined;
    }
  }

  const api: DbWatchApi = {
    ...(globalThis.__zcodePatchesDbWatch ?? {}),
    register,
    tick,
    refreshAll,
    stop,
    scopeCount: () => scopes.size,
  };

  const previous = globalThis.__zcodePatchesDbWatch;
  if (typeof previous?.stop === 'function') previous.stop();
  globalThis.__zcodePatchesDbWatch = api;
  globalThis.__zcodePatchesDbWatchScope = register;
  ensureWatchers();
  log(`watching ${dataDir}`);
  await tick();
}

function createLog(fs: Fs, os: Os, path: Path): LogSink {
  if (!value('db-watch.log', true)) return () => undefined;
  const load = <T>(id: string): T => (id === 'node:os' ? os : id === 'node:path' ? path : undefined) as T;
  const logDir = resolveToolPaths(load).logDir;
  try {
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
  } catch {
    // A read-only cache directory only costs the log file.
  }
  const base = path.resolve(logDir);
  /** Only the log file inside the cache directory is addressable; anything else is ignored. */
  const within = (file: string): string | undefined => {
    const target = path.resolve(file);
    return target.startsWith(base + path.sep) ? target : undefined;
  };
  const logFs: LogFs = {
    appendFileSync: (file, text) => {
      const target = within(file);
      if (target) fs.appendFileSync(target, text);
    },
    readFileSync: (file) => fs.readFileSync(within(file) ?? path.join(base, 'db-watch.log'), 'utf8'),
    writeFileSync: (file, text) => {
      const target = within(file);
      if (target) fs.writeFileSync(target, text);
    },
  };
  return fileLog(path.join(logDir, 'db-watch.log'), logFs);
}
