import type { PatchResult } from './pipeline.js';

/**
 * Record of one build, stored next to the artifact and copied into the
 * installed-state file on install. Install, rollback and the health check all
 * answer "is this file patched, and with what" from this manifest plus the
 * markers it lists; none of them know any patch unit.
 */
export interface BuildManifest {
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
}

export function isManifest(value: unknown): value is BuildManifest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<BuildManifest>;
  return (
    candidate.tool === 'zcode-patches' &&
    typeof candidate.toolVersion === 'string' &&
    typeof candidate.clientVersion === 'string' &&
    typeof candidate.artifactSha256 === 'string' &&
    Array.isArray(candidate.units) &&
    Array.isArray(candidate.entries)
  );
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
