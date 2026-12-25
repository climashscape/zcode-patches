import { toolPaths, type ToolPaths } from './store.js';

/**
 * Accept only an absolute directory without `..` segments. Overrides come from
 * the process environment, so anything relative or traversing falls back to the
 * default instead of reaching the file system.
 */
export function safeDirectory(
  value: string | undefined,
  fallback: string,
  join: (...parts: string[]) => string,
): string {
  const raw = value?.trim();
  if (!raw || !raw.startsWith('/') || raw.split('/').includes('..')) return fallback;
  return join(raw);
}

/** Read the process environment where a host process exists. */
export function readProcessEnv(): Record<string, string | undefined> {
  return typeof process !== 'undefined' && process.env ? process.env : {};
}

/** Resolve the data directory the way the client does: an explicit override, else `~/.zcode`. */
export function resolveToolPaths(load: <T>(id: string) => T): ToolPaths {
  const os = load<{ homedir(): string }>('node:os');
  const path = load<{ join(...parts: string[]): string }>('node:path');
  const join = (...parts: string[]): string => path.join(...parts);
  const home = os.homedir();
  const env = readProcessEnv();
  return toolPaths({
    dataDir: safeDirectory(env.ZCODE_DATA_DIR, join(home, '.zcode'), join),
    cacheHome: safeDirectory(env.XDG_CACHE_HOME, join(home, '.cache'), join),
    env: { ...env, ZCODE_PATCHES_HOME: safeDirectory(env.ZCODE_PATCHES_HOME, '', join) },
    join,
  });
}

/**
 * Watch a directory for change events and call `onChange` once things settle.
 * A missing directory is retried later, so the watcher still comes up after the
 * first settings write creates it.
 */
export interface WatchableFs {
  existsSync(path: string): boolean;
  watch(
    path: string,
    listener: () => void,
  ): { on(event: 'error', listener: (error: Error) => void): unknown; close?(): void };
}

export function watchDirectory(fs: WatchableFs, directory: string, onChange: () => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let watcher: ReturnType<WatchableFs['watch']> | undefined;
  const settle = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      onChange();
    }, 150);
  };
  const schedule = (): void => {
    if (retry !== undefined) return;
    retry = setTimeout(() => {
      retry = undefined;
      start();
    }, 5000);
    (retry as unknown as { unref?: () => void }).unref?.();
  };
  const start = (): void => {
    if (watcher) return;
    if (!fs.existsSync(directory)) {
      schedule();
      return;
    }
    try {
      const next = fs.watch(directory, settle);
      watcher = next;
      next.on('error', () => {
        try {
          next.close?.();
        } catch {
          // A watcher the OS already closed has nothing left to release.
        }
        if (watcher === next) watcher = undefined;
        schedule();
      });
    } catch {
      watcher = undefined;
      schedule();
    }
  };
  start();
}
