import { installRuntime } from '../../../src/payload-kit/flags.js';
import { resolveToolPaths, watchDirectory } from '../../../src/payload-kit/paths.js';
import { computeState, type UnitCatalogEntry } from '../../../src/payload-kit/settings.js';
import { loadStore, type LoadedStore, type StoreFs, type ToolPaths } from '../../../src/payload-kit/store.js';

export interface HostData {
  version: string;
  catalog: UnitCatalogEntry[];
}

type HostFs = StoreFs & {
  watch(path: string, listener: () => void): { on(event: 'error', listener: (error: Error) => void): void };
};

/**
 * The host is a separate process with no bridge to the main process, so it
 * reads the same settings file itself and keeps watching it. Secrets are not
 * available here. The signature is `(host, data)` like every payload; the host
 * process has no injected bindings, so the first argument is unused.
 */
export default async (_host: unknown, data: HostData): Promise<void> => {
  const [fs, os, path] = await Promise.all([import('node:fs'), import('node:os'), import('node:path')]);
  const files = fs as unknown as HostFs;
  const modules: Record<string, unknown> = { 'node:os': os, 'node:path': path };
  const paths: ToolPaths = resolveToolPaths(<T>(id: string): T => modules[id] as T, process.env);
  const stateOf = (store: LoadedStore) =>
    computeState(store.settings.units, store.settings.values, data.catalog);
  const runtime = installRuntime(data.version, data.catalog, stateOf(loadStore(files, paths)));
  watchDirectory(files, paths.patchesDir, () => runtime.apply(stateOf(loadStore(files, paths))));
};
