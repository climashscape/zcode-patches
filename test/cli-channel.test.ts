import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { performPlan, type ApplyPlan } from '../src/apply.js';
import { buildArchive } from '../src/engine/build.js';
import { loadPayloads } from './helpers/payloads.js';
import { clientFixture } from './helpers/client.js';
import { buildFixtureArchive } from '../src/engine/asar/fixture.js';
import { sha256 } from '../src/engine/asar/integrity.js';
import { sha256FileStreaming } from '../src/engine/asar/rebuild.js';
import { isManifest } from '../src/engine/manifest.js';
import { locate } from '../src/engine/locate.js';
import { verifyCliText } from '../src/engine/verify.js';
import { CLI, CLI_ENTRY, type PatchUnit } from '../src/engine/unit.js';

const CLI_TEXT = '#!/usr/bin/env node\n"use strict";var state={loaded:false};function keep(){return 1}\n';

const cliUnit: PatchUnit = {
  id: 'cli-test',
  title: { zh: 'cli test', en: 'cli test' },
  description: { zh: 'cli test', en: 'cli test' },
  targets: [CLI],
  defaultEnabled: false,
  compat: ['4.2.0'],
  apply(ctx) {
    const old = 'var state={loaded:false}';
    const located = locate(ctx.text(CLI_ENTRY), /var state=\{loaded:false\}/, 'cli state anchor', 1)[0]!;
    ctx.replace(CLI_ENTRY, located, 'var state={loaded:true}', 'cli state flip');
    ctx.prependPayload(CLI_ENTRY, 'payload');
    void old;
  },
};

async function buildCli(dir: string, withCli = true) {
  const registry = await loadPayloads();
  const source = join(dir, 'official.asar');
  writeFileSync(source, buildFixtureArchive(clientFixture()));
  const cliArtifact = join(dir, 'zcode.cjs');
  return buildArchive({
    sourcePath: source,
    outputPath: join(dir, 'patched.asar'),
    manifestPath: join(dir, 'build.json'),
    queue: [cliUnit],
    selection: { only: [cliUnit.id] },
    inputs: { buildSettings: {}, skillUsage: {} },
    toolVersion: 'test',
    payloadOf: (unit, name) =>
      unit === 'cli-test' && name === 'payload'
        ? '((host,data)=>{globalThis.__cliTestPayload=true;})'
        : registry.get(unit, name),
    ...(withCli ? { cli: { sourceText: CLI_TEXT, outputPath: cliArtifact } } : {}),
  });
}

describe('CLI bundle patch channel', () => {
  it('builds, verifies and records the CLI artifact beside the archive', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-cli-channel-'));
    try {
      const { manifest, result, cliArtifact } = await buildCli(dir);
      expect(isManifest(manifest)).toBe(true);
      expect(manifest.cli?.path).toBe(CLI_ENTRY);
      expect(cliArtifact).toBe(join(dir, 'zcode.cjs'));
      expect(existsSync(cliArtifact!)).toBe(true);
      const text = readFileSync(cliArtifact!, 'utf8');
      expect(text).toContain('var state={loaded:true}');
      expect(text).toContain('zcode-patches:cli-test');
      expect(text.indexOf('zcode-patches:cli-test')).toBeLessThan(text.indexOf('var state={loaded:true}'));
      expect(manifest.cli?.units.find((unit) => unit.id === 'cli-test')?.markers[CLI_ENTRY]).toBeGreaterThan(
        0,
      );
      expect(manifest.cli?.entries[0]?.sha256).toBe(sha256(Buffer.from(text, 'utf8')));
      expect(manifest.cli?.artifactSha256).toBe(sha256FileStreaming(cliArtifact!));
      expect(manifest.cli?.sourceSha256).toBe(sha256(Buffer.from(CLI_TEXT, 'utf8')));
      expect(result.entries.some((entry) => entry.entry === CLI_ENTRY)).toBe(true);

      const checks = verifyCliText(text, manifest.cli!, CLI_TEXT);
      expect(checks.filter((check) => !check.ok)).toEqual([]);
      const tampered = verifyCliText(`${text}\n// tampered`, manifest.cli!, CLI_TEXT);
      expect(tampered.some((check) => !check.ok)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails cleanly when CLI units are selected without a CLI source', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-cli-missing-'));
    try {
      await expect(buildCli(dir, false)).rejects.toMatchObject({ code: 'target-missing' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('installs and rolls back both app.asar and the CLI bundle with backups and atomic swaps', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-cli-apply-'));
    try {
      const buildDir = join(dir, 'build');
      mkdirSync(buildDir, { recursive: true });
      const { manifest, cliArtifact } = await buildCli(buildDir);
      const resources = join(dir, 'resources');
      const cliDir = join(resources, 'glm');
      mkdirSync(cliDir, { recursive: true });
      const officialAsar = join(dir, 'official.asar');
      writeFileSync(officialAsar, buildFixtureArchive(clientFixture()));
      writeFileSync(join(resources, 'app.asar'), readFileSync(officialAsar));
      writeFileSync(join(cliDir, 'zcode.cjs'), CLI_TEXT);

      const installPlan: ApplyPlan = {
        action: 'install',
        resourcesDir: resources,
        staged: join(buildDir, 'patched.asar'),
        currentSha256: manifest.sourceSha256,
        artifactSha256: manifest.artifactSha256,
        cli: {
          staged: cliArtifact!,
          currentSha256: manifest.cli!.sourceSha256,
          artifactSha256: manifest.cli!.artifactSha256,
        },
      };
      // A stale staged hash is refused before any file changes.
      expect(() => performPlan({ ...installPlan, artifactSha256: 'deadbeef' })).toThrow(
        /staged archive changed/,
      );
      expect(() =>
        performPlan({ ...installPlan, cli: { ...installPlan.cli!, artifactSha256: 'deadbeef' } }),
      ).toThrow(/staged CLI bundle changed/);
      performPlan(installPlan);
      expect(existsSync(join(resources, 'app.asar.orig'))).toBe(true);
      expect(sha256FileStreaming(join(resources, 'app.asar'))).toBe(manifest.artifactSha256);
      expect(existsSync(join(cliDir, 'zcode.cjs.orig'))).toBe(true);
      expect(sha256FileStreaming(join(cliDir, 'zcode.cjs'))).toBe(manifest.cli!.artifactSha256);

      const rollbackPlan: ApplyPlan = {
        action: 'rollback',
        resourcesDir: resources,
        cliRollback: { backupSha256: manifest.cli!.sourceSha256 },
      };
      performPlan(rollbackPlan);
      expect(sha256FileStreaming(join(resources, 'app.asar'))).toBe(sha256FileStreaming(officialAsar));
      expect(readFileSync(join(cliDir, 'zcode.cjs'), 'utf8')).toBe(CLI_TEXT);
      expect(statSync(join(cliDir, 'zcode.cjs')).size).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
