import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { AsarReader } from './asar/archive.js';
import { rebuildArchive, sha256FileStreaming } from './asar/rebuild.js';
import { sha256 } from './asar/integrity.js';
import { fail } from './errors.js';
import { type BuildManifest, unitMarkers } from './manifest.js';
import { type PatchResult, runPatches, selectUnits, type SelectionOptions } from './pipeline.js';
import { BuildSession, moduleKind, resolveTargets } from './session.js';
import { type BuildInputs, type PatchUnit } from './unit.js';
import { verifyBuiltArchive } from './verify.js';

/** Markers left by the predecessor tool. Its patches must be rolled back before this one builds. */
export const LEGACY_MARKERS = [
  'zc-usage-hub',
  'zc-longshot',
  'zc-startup-cache',
  'zc-conversation-open-probe',
  '__zcExtDbWatchScope',
  'zc-md-media',
  'zc-linux-sidebar-tweaks',
  'zc-picker-card-rail',
  'zc-pinned-first',
  'zc-summary-open',
  'zc-file-nav-collapsed',
  'zc-link-open-in-app',
  'zc-diff-wrap',
  'zc-perf-pause-hidden',
  '___zcSlide',
  'linux-patch icon',
];

export const OWN_MARKER = 'zcode-patches:';
const PATCHABLE = /^\/out\/.*\.(?:js|cjs|mjs|css)$/;

export interface BuildOptions {
  sourcePath: string;
  outputPath: string;
  manifestPath: string;
  queue: PatchUnit[];
  selection?: SelectionOptions;
  inputs: Omit<BuildInputs, 'clientVersion'>;
  toolVersion: string;
  payloadOf?: (unit: string, name: string) => string;
  /** Scope analysis is the slowest gate; tests of unrelated engine parts turn it off. */
  checkScope?: boolean;
}

/** Read `version` from the client's package.json inside the archive. */
export function readClientVersion(archive: AsarReader): string {
  const member = archive.member('/package.json');
  if (!member || member.start < 0) return fail('not-a-client', `${archive.path} has no /package.json`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(archive.read('/package.json').toString('utf8'));
  } catch (error) {
    return fail(
      'not-a-client',
      `${archive.path}: /package.json is not valid JSON (${(error as Error).message})`,
    );
  }
  const version = (parsed as { version?: unknown }).version;
  if (typeof version !== 'string' || !version)
    return fail('not-a-client', `${archive.path}: no version in /package.json`);
  return version;
}

/** Refuse anything that already carries this tool's or its predecessor's marks. */
export function assertPristine(archive: AsarReader): void {
  for (const entry of archive.find((path) => PATCHABLE.test(path))) {
    const text = archive.read(entry).toString('latin1');
    if (text.includes(OWN_MARKER)) {
      return fail(
        'already-patched',
        `${archive.path} already contains patches (${entry}); build from the official archive`,
        {
          entry,
        },
      );
    }
    const legacy = LEGACY_MARKERS.find((marker) => text.includes(marker));
    if (legacy) {
      return fail(
        'legacy-patch',
        `${archive.path} still carries the previous patch tool (marker ${legacy} in ${entry}); roll it back first`,
        { entry, marker: legacy },
      );
    }
  }
}

/** Which archive entry each fixed target maps to in this client. */
export function describeTargets(archive: AsarReader): Partial<Record<string, string>> {
  return resolveTargets(archive);
}

/** Build the patched archive in a staging file, verify it, then move it into place. */
export function buildArchive(options: BuildOptions): { manifest: BuildManifest; result: PatchResult } {
  const archive = AsarReader.open(options.sourcePath);
  try {
    const shape = archive.intact();
    if (!shape.ok)
      return fail('corrupt-archive', `${options.sourcePath} is truncated or damaged: ${shape.reason}`);
    assertPristine(archive);
    const clientVersion = readClientVersion(archive);
    const units = selectUnits(options.queue, options.selection);
    if (units.length === 0) return fail('empty-selection', 'no patch units selected');
    const inputs: BuildInputs = { ...options.inputs, clientVersion };
    const session = new BuildSession(archive, inputs, units, options.payloadOf);
    const result = runPatches(session, { checkScope: options.checkScope });
    const overrides = new Map(
      result.entries.map((entry) => [entry.entry, { content: Buffer.from(entry.after, 'utf8') }]),
    );

    const staging = `${options.outputPath}.building`;
    rmSync(staging, { force: true });
    rebuildArchive(archive, overrides, staging);

    const manifest: BuildManifest = {
      tool: 'zcode-patches',
      toolVersion: options.toolVersion,
      clientVersion,
      builtAt: new Date().toISOString(),
      sourceSha256: sha256FileStreaming(options.sourcePath),
      artifactSha256: sha256FileStreaming(staging),
      units: unitMarkers(result),
      entries: result.entries.map((entry) => ({
        path: entry.entry,
        kind: moduleKind(entry.entry),
        sha256: sha256(Buffer.from(entry.after, 'utf8')),
      })),
    };
    const built = AsarReader.open(staging);
    let failed;
    try {
      failed = verifyBuiltArchive(built, archive, manifest).filter((check) => !check.ok);
    } finally {
      built.close();
    }
    if (failed.length > 0) {
      rmSync(staging, { force: true });
      return fail(
        'verify-failed',
        `the built archive failed ${failed.length} verification checks: ${failed.map((check) => `${check.name} (${check.detail ?? 'no detail'})`).join('; ')}`,
        failed,
      );
    }
    mkdirSync(dirname(options.outputPath), { recursive: true });
    renameSync(staging, options.outputPath);
    mkdirSync(dirname(options.manifestPath), { recursive: true });
    writeFileSync(options.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    return { manifest, result };
  } finally {
    archive.close();
  }
}
