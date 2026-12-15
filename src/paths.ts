import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { loadStore, toolPaths, type StoreFs, type ToolPaths } from './payload-kit/store.js';
import { safeDirectory } from './payload-kit/paths.js';

/** Directories this tool owns, honouring the same overrides as the injected runtime. */
export interface ToolHome extends ToolPaths {
  buildDir: string;
}

export function toolHome(env: Record<string, string | undefined> = process.env): ToolHome {
  const home = homedir();
  const paths = toolPaths({
    dataDir: safeDirectory(env.ZCODE_DATA_DIR, join(home, '.zcode'), join),
    cacheHome: safeDirectory(env.XDG_CACHE_HOME, join(home, '.cache'), join),
    env: { ...env, ZCODE_PATCHES_HOME: safeDirectory(env.ZCODE_PATCHES_HOME, '', join) },
    join,
  });
  return { ...paths, buildDir: join(paths.cacheDir, 'build') };
}

/** The real file system as the store helpers expect it. */
export const nodeFs: StoreFs = {
  existsSync,
  readFileSync: (path) => readFileSync(path, 'utf8'),
  // Atomic writes always land on a fresh temp file, so the mode is never inherited.
  writeFileSync: (path, text, options) => void writeFileSync(path, text, options),
  mkdirSync: (path, options) => void mkdirSync(path, { recursive: options.recursive, mode: options.mode }),
  renameSync,
};

/** Settings as the user saved them, with unreadable files replaced by defaults. */
export function savedSettings(
  paths: Pick<ToolPaths, 'settingsFile' | 'secretsFile'>,
): Record<string, unknown> {
  return loadStore(nodeFs, paths).settings.values;
}
