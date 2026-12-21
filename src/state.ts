import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { parseManifest, type BuildManifest } from './engine/manifest.js';
import { fail } from './output.js';

export const INSTALLED_SCHEMA_VERSION = 1 as const;

/** What is installed right now. The build record travels with it so verify and rollback need nothing else. */
export interface InstalledState {
  schemaVersion: typeof INSTALLED_SCHEMA_VERSION;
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
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<InstalledState> & {
    schemaVersion?: unknown;
  };
  if (raw.tool !== 'zcode-patches') {
    return fail('bad-state', `${path} is not a record written by this tool`);
  }
  const rawVersion = raw.schemaVersion ?? 1;
  if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 1) {
    return fail('bad-state', `${path}: invalid schemaVersion ${JSON.stringify(rawVersion)}`);
  }
  if (rawVersion > INSTALLED_SCHEMA_VERSION) {
    return fail(
      'unsupported-schema',
      `${path}: schemaVersion ${rawVersion} is newer than this tool supports (${INSTALLED_SCHEMA_VERSION}); use the matching or a newer zcode-patches`,
    );
  }
  const manifest = parseManifest(raw.manifest, `${path} manifest`);
  return {
    ...(raw as InstalledState),
    schemaVersion: INSTALLED_SCHEMA_VERSION,
    manifest,
  };
}

export function writeInstalled(path: string, state: InstalledState): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (existsSync(path)) {
    const oldText = readFileSync(path, 'utf8');
    let oldVersion: number | undefined;
    try {
      const raw = JSON.parse(oldText) as { schemaVersion?: unknown };
      oldVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;
    } catch {
      oldVersion = undefined;
    }
    if (oldVersion !== undefined && oldVersion > INSTALLED_SCHEMA_VERSION) {
      fail(
        'unsupported-schema',
        `${path}: schemaVersion ${oldVersion} is newer than this tool supports (${INSTALLED_SCHEMA_VERSION}); use the matching or a newer zcode-patches`,
      );
    }
    if (oldVersion !== undefined && oldVersion < INSTALLED_SCHEMA_VERSION) {
      writeFileSync(`${path}.v${oldVersion}.bak`, oldText, { mode: 0o600 });
    }
  }
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ ...state, schemaVersion: INSTALLED_SCHEMA_VERSION }, null, 2)}\n`, {
    mode: 0o600,
  });
  renameSync(temp, path);
}

export function clearInstalled(path: string): void {
  if (existsSync(path)) renameSync(path, `${path}.removed`);
}
