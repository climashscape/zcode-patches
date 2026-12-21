import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe } from 'vitest';

import { findClient, officialArchive } from '../../src/client.js';
import { buildArchive } from '../../src/engine/build.js';
import { type BuildManifest } from '../../src/engine/manifest.js';
import { CLI, type PatchUnit } from '../../src/engine/unit.js';
import { TOOL_VERSION } from '../../src/version.js';
import { runtime } from '../../patches/runtime/patch.js';
import { loadPayloads } from './payloads.js';

/**
 * `describe` for tests that build against the real client installed on this
 * machine. Skipped unless `ZCODE_PATCHES_REAL=1`, so CI needs no installer.
 */
function realMode(): boolean {
  return process.env.ZCODE_PATCHES_REAL === '1';
}

export const real = realMode() ? describe : describe.skip;

/** Where the official archive of the installed client is, for assertions that name it. */
export function realClient(): { resourcesDir: string; archivePath: string } {
  const client = findClient();
  return { resourcesDir: client.resourcesDir, archivePath: officialArchive(client) };
}

/**
 * Build `units` into a temporary archive through the real pipeline, including
 * every post-build verification check, and delete the archive afterwards.
 * `runtime` is always part of the build because units depend on its switches.
 */
export async function buildReal(
  units: PatchUnit[],
): Promise<{ manifest: BuildManifest; entries: Map<string, string> }> {
  const registry = await loadPayloads();
  const dir = mkdtempSync(join(tmpdir(), 'zcode-patches-real-'));
  const client = findClient();
  const sourcePath = officialArchive(client);
  let cli: { sourceText: string; outputPath: string } | undefined;
  if (units.some((unit) => unit.targets.includes(CLI))) {
    const cliSource = client.backupCli ?? client.liveCli;
    if (!cliSource || !existsSync(cliSource)) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error('real test needs the installed client CLI bundle');
    }
    const sourceText = readFileSync(cliSource, 'utf8');
    if (sourceText.includes('zcode-patches:')) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error('real test needs a pristine CLI bundle (roll back first)');
    }
    cli = { sourceText, outputPath: join(dir, 'zcode.cjs') };
  }
  try {
    const { manifest, result } = buildArchive({
      sourcePath,
      outputPath: join(dir, 'patched.asar'),
      manifestPath: join(dir, 'build.json'),
      queue: [runtime, ...units.filter((unit) => unit.id !== runtime.id)],
      selection: { only: units.map((unit) => unit.id) },
      inputs: { buildSettings: {}, skillUsage: {}, resourcesDir: client.resourcesDir },
      toolVersion: TOOL_VERSION,
      payloadOf: (unit, name) => registry.get(unit, name),
      ...(cli ? { cli } : {}),
    });
    return { manifest, entries: new Map(result.entries.map((entry) => [entry.entry, entry.after])) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
