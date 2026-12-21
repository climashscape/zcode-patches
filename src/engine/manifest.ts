import type { PatchResult } from './pipeline.js';
import { fail } from './errors.js';

export const MANIFEST_SCHEMA_VERSION = 1 as const;

/**
 * Record of one build, stored next to the artifact and copied into the
 * installed-state file on install. Install, rollback and the health check all
 * answer "is this file patched, and with what" from this manifest plus the
 * markers it lists; none of them know any patch unit.
 */
export interface CliManifest {
  /** Live path relative to the resources directory. */
  path: string;
  sourceSha256: string;
  artifactSha256: string;
  units: Array<{ id: string; markers: Record<string, number> }>;
  entries: Array<{ path: string; kind: 'script'; sha256: string }>;
}

export interface BuildManifest {
  schemaVersion: typeof MANIFEST_SCHEMA_VERSION;
  tool: 'zcode-patches';
  toolVersion: string;
  clientVersion: string;
  builtAt: string;
  /** sha256 of the pristine archive the artifact was built from. */
  sourceSha256: string;
  /** sha256 of the artifact as a whole file. */
  artifactSha256: string;
  /** Per unit: how many times its marker appears in each archive entry it touched. */
  units: Array<{ id: string; markers: Record<string, number> }>;
  /** Per changed entry: its kind and the sha256 of its patched bytes. */
  entries: Array<{ path: string; kind: 'module' | 'script' | 'css'; sha256: string }>;
  /** Present when the build also patched the Node CLI bundle beside the archive. */
  cli?: CliManifest;
}

export function isManifest(value: unknown): value is BuildManifest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<BuildManifest>;
  if (!(
    (candidate.schemaVersion === undefined || candidate.schemaVersion === MANIFEST_SCHEMA_VERSION) &&
    candidate.tool === 'zcode-patches' &&
    typeof candidate.toolVersion === 'string' &&
    typeof candidate.clientVersion === 'string' &&
    typeof candidate.artifactSha256 === 'string' &&
    Array.isArray(candidate.units) &&
    Array.isArray(candidate.entries)
  )) {
    return false;
  }
  if (candidate.cli !== undefined) {
    const cli = candidate.cli as Partial<CliManifest>;
    if (
      typeof cli !== 'object' ||
      cli === null ||
      typeof cli.path !== 'string' ||
      typeof cli.sourceSha256 !== 'string' ||
      typeof cli.artifactSha256 !== 'string' ||
      !Array.isArray(cli.units) ||
      !Array.isArray(cli.entries)
    ) {
      return false;
    }
  }
  return true;
}

/** Read a build record, accepting schema 1 omitting the field and failing closed on newer schemas. */
export function parseManifest(value: unknown, label = 'build record'): BuildManifest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail('bad-manifest', `${label} is not a build record written by this tool`);
  }
  const rawVersion = (value as { schemaVersion?: unknown }).schemaVersion ?? 1;
  if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 1) {
    return fail('bad-manifest', `${label}: invalid schemaVersion ${JSON.stringify(rawVersion)}`);
  }
  if (rawVersion > MANIFEST_SCHEMA_VERSION) {
    return fail(
      'unsupported-schema',
      `${label}: schemaVersion ${rawVersion} is newer than this tool supports (${MANIFEST_SCHEMA_VERSION}); use the matching or a newer zcode-patches`,
    );
  }
  if (!isManifest(value)) {
    return fail('bad-manifest', `${label} is not a build record written by this tool`);
  }
  return { ...value, schemaVersion: MANIFEST_SCHEMA_VERSION };
}

/** Marker counts per unit and entry, in queue order, for every unit that changed something. */
export function unitMarkers(result: PatchResult): BuildManifest['units'] {
  const counts = new Map<string, Record<string, number>>();
  for (const entry of result.entries) {
    for (const unit of entry.units) {
      const perEntry = counts.get(unit) ?? {};
      perEntry[entry.entry] = count(entry.after, `zcode-patches:${unit}`);
      counts.set(unit, perEntry);
    }
  }
  return result.units
    .filter((unit) => counts.has(unit.id))
    .map((unit) => ({ id: unit.id, markers: counts.get(unit.id)! }));
}

function count(text: string, needle: string): number {
  let total = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) total += 1;
  return total;
}
