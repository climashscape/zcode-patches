import { assertParses, introducedGlobals, RUNTIME_GLOBALS, unresolvedGlobals } from './js-analysis.js';
import { sha256 } from './asar/integrity.js';
import type { AsarReader } from './asar/archive.js';
import { LEGACY_MARKERS, OWN_MARKER } from './build.js';
import type { BuildManifest, CliManifest } from './manifest.js';

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface VerifyOptions {
  /** Recompute every entry's integrity; the default and the slow part of the check. */
  deep?: boolean;
}

/**
 * Decide whether an archive is a sound build of `original` as described by
 * `manifest`. Without `original` only self-consistency is checked: structure,
 * the recorded entries and their markers.
 */
export function verifyArchive(
  target: AsarReader,
  manifest: BuildManifest,
  original: AsarReader | null,
  options: VerifyOptions = {},
): Check[] {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail?: string): void => {
    checks.push(ok ? { name, ok } : { name, ok, detail });
  };

  const shape = target.intact();
  add(
    'structure: every member lies inside the file without overlap',
    shape.ok,
    shape.ok ? undefined : shape.reason,
  );

  const deep = options.deep ?? true;
  const digest = target.digestMembers(deep);
  add(
    'integrity: every declared entry hash matches its content',
    deep ? digest.integrityFailures.length === 0 : true,
    deep && digest.integrityFailures.length > 0 ? digest.integrityFailures.slice(0, 5).join(', ') : undefined,
  );

  if (original) {
    const theirs = new Set(original.members.map((member) => member.path));
    const ours = new Set(target.members.map((member) => member.path));
    const onlyTheirs = [...theirs].filter((path) => !ours.has(path));
    const onlyOurs = [...ours].filter((path) => !theirs.has(path));
    add(
      'entries: same file list as the official archive',
      onlyTheirs.length === 0 && onlyOurs.length === 0,
      [...onlyTheirs.map((path) => `missing ${path}`), ...onlyOurs.map((path) => `extra ${path}`)].join('; '),
    );

    const originalDigest = original.digestMembers(false);
    const changed = target.members
      .filter(
        (member) =>
          member.start >= 0 && originalDigest.hashes.get(member.path) !== digest.hashes.get(member.path),
      )
      .map((member) => member.path)
      .sort();
    const expected = manifest.entries.map((entry) => entry.path).sort();
    add(
      'scope: only the entries the manifest lists differ from the official archive',
      changed.join('\n') === expected.join('\n'),
      `changed: ${changed.join(', ') || 'none'}`,
    );
  }

  for (const entry of manifest.entries) {
    const member = target.member(entry.path);
    if (!member || member.start < 0) {
      add(`entry ${entry.path}: present`, false, 'missing from the archive');
      continue;
    }
    const text = target.read(entry.path);
    add(`entry ${entry.path}: bytes match the build`, digest.hashes.get(entry.path) === entry.sha256);
    for (const unit of manifest.units) {
      const expected = unit.markers[entry.path] ?? 0;
      if (expected === 0) continue;
      add(
        `entry ${entry.path}: marker of ${unit.id} occurs ${expected} times`,
        count(text.toString('latin1'), `zcode-patches:${unit.id}`) === expected,
      );
    }
    if (entry.kind !== 'css') {
      const parsed = parses(text.toString('utf8'), entry.kind);
      add(`entry ${entry.path}: parses as ${entry.kind}`, parsed.ok, parsed.ok ? undefined : parsed.error);
    }
    const legacy = LEGACY_MARKERS.find((marker) => text.toString('latin1').includes(marker));
    add(`entry ${entry.path}: free of predecessor markers`, legacy === undefined, legacy ?? undefined);
  }

  if (original) {
    for (const entry of manifest.entries) {
      if (!original.member(entry.path)) continue;
      const before = original.read(entry.path).toString('latin1');
      add(`entry ${entry.path}: official copy carries no patch marker`, !before.includes('zcode-patches:'));
    }
  }

  const known = new Set(manifest.units.map((unit) => unit.id));
  for (const entry of manifest.entries) {
    const member = target.member(entry.path);
    if (!member || member.start < 0) continue;
    const text = target.read(entry.path).toString('latin1');
    const foreign = new Set<string>();
    for (const match of text.matchAll(/zcode-patches:([a-z0-9-]+)/g)) {
      if (!known.has(match[1]!)) foreign.add(match[1]!);
    }
    add(
      `entry ${entry.path}: no markers of units outside the manifest`,
      foreign.size === 0,
      [...foreign].join(', '),
    );
  }
  return checks;
}

function parses(text: string, kind: 'module' | 'script'): { ok: true } | { ok: false; error: string } {
  try {
    assertParses(text, kind, 'entry');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

function count(text: string, needle: string): number {
  let total = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) total += 1;
  return total;
}

export function verifyBuiltArchive(
  built: AsarReader,
  original: AsarReader,
  manifest: BuildManifest,
): Check[] {
  return verifyArchive(built, manifest, original, { deep: true });
}

/** Verify the patched Node CLI bundle against its build record and (when supplied) its pristine source. */
export function verifyCliText(built: string, manifest: CliManifest, original?: string | null): Check[] {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail?: string): void => {
    checks.push(ok ? { name, ok } : { name, ok, detail });
  };
  const entry = manifest.entries[0];
  add('cli: build record carries one entry', manifest.entries.length === 1 && entry?.path === manifest.path);
  if (entry) {
    const digest = sha256Text(built);
    add('cli: bytes match the build', digest === entry.sha256);
    add('cli: artifact hash matches the build', digest === manifest.artifactSha256);
  }
  for (const unit of manifest.units) {
    const expected = unit.markers[manifest.path] ?? 0;
    add(
      `cli: marker of ${unit.id} occurs ${expected} times`,
      count(built, `zcode-patches:${unit.id}`) === expected,
    );
  }
  const parsed = parses(built, 'script');
  add('cli: parses as script', parsed.ok, parsed.ok ? undefined : parsed.error);
  if (original !== undefined && original !== null) {
    const before = unresolvedGlobals(original, 'script');
    const after = unresolvedGlobals(built, 'script');
    const introduced = introducedGlobals(before, after, RUNTIME_GLOBALS);
    add(
      'cli: references no undefined globals introduced by patching',
      introduced.length === 0,
      introduced.slice(0, 20).join(', '),
    );
    add('cli: official source carries no patch marker', !original.includes(OWN_MARKER));
    add(
      'cli: source bytes match the build record',
      sha256Text(original) === manifest.sourceSha256,
      sha256Text(original),
    );
  }
  const known = new Set(manifest.units.map((unit) => unit.id));
  const foreign = new Set<string>();
  for (const match of built.matchAll(/zcode-patches:([a-z0-9-]+)/g)) {
    if (!known.has(match[1]!)) foreign.add(match[1]!);
  }
  add('cli: no markers of units outside the manifest', foreign.size === 0, [...foreign].join(', '));
  const legacy = LEGACY_MARKERS.find((marker) => built.includes(marker));
  add('cli: free of predecessor markers', legacy === undefined, legacy);
  return checks;
}

function sha256Text(text: string): string {
  return sha256(Buffer.from(text, 'utf8'));
}
