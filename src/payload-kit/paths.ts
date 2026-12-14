import { toolPaths, type ToolPaths } from './store.js';

/** Resolve the data directory the way the client does: an explicit override, else `~/.zcode`. */
export function resolveToolPaths(
  load: <T>(id: string) => T,
  env: Record<string, string | undefined>,
): ToolPaths {
  const os = load<{ homedir(): string }>('node:os');
  const path = load<{ join(...parts: string[]): string }>('node:path');
  const home = os.homedir();
  return toolPaths({
    dataDir: env.ZCODE_DATA_DIR?.trim() || path.join(home, '.zcode'),
    cacheHome: env.XDG_CACHE_HOME?.trim() || path.join(home, '.cache'),
    env,
    join: (...parts) => path.join(...parts),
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
