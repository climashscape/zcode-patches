import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { isManifest, type BuildManifest } from './engine/manifest.js';
import { fail } from './output.js';

/** What is installed right now. The build record travels with it so verify and rollback need nothing else. */
export interface InstalledState {
  tool: 'zcode-patches';
  toolVersion: string;
  installedAt: string;
  resourcesDir: string;
  /** sha256 of the file that was put in place; the backup of the official archive has `sourceSha256`. */
  artifactSha256: string;
  units: string[];
  manifest: BuildManifest;
}

export function readInstalled(path: string): InstalledState | undefined {
  if (!existsSync(path)) return undefined;
  const state = JSON.parse(readFileSync(path, 'utf8')) as Partial<InstalledState>;
  if (state.tool !== 'zcode-patches' || !isManifest(state.manifest)) {
    return fail('bad-state', `${path} is not a record written by this tool`);
  }
  return state as InstalledState;
}

export function writeInstalled(path: string, state: InstalledState): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

export function clearInstalled(path: string): void {
  if (existsSync(path)) renameSync(path, `${path}.removed`);
}
