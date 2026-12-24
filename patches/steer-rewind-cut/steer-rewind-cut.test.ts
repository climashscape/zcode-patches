import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildArchive } from '../../src/engine/build.js';
import { buildFixtureArchive } from '../../src/engine/asar/fixture.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { clientFixture, withFile } from '../../test/helpers/client.js';
import { loadPayloads } from '../../test/helpers/payloads.js';
import { runtime } from '../runtime/patch.js';
import { steerRewindCut } from './patch.js';

interface FixtureProjectionInstance {
  onRewindTriggered(event: unknown): { op: string; fromRowId: number }[];
}

interface FixtureProjectionConstructor {
  new (): FixtureProjectionInstance;
}

const requireFixture = createRequire(import.meta.url);
const originalEnv = { ...process.env };
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zp-steer-rewind-cut-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  process.env = { ...originalEnv };
  delete (globalThis as { __FixtureProjection?: FixtureProjectionConstructor }).__FixtureProjection;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ANCHOR = 'let l=this.turnHeaderRowIdByTurnId.get(c.turnId)??a,p=Math.min(l,a);';

/** Minimal CJS script carrying the projection rewind method and the switch payload executes in. */
function cliFixture(mode: 'normal' | 'missing' | 'duplicate' = 'normal'): string {
  const anchor = mode === 'missing' ? 'let l=this.turnHeaderRowIdByTurnId.get(c.turnId)??a,p=a;' : ANCHOR;
  const duplicate =
    mode === 'duplicate'
      ? `
  duplicateEntry(t) {
    let l=this.turnHeaderRowIdByTurnId.get(c.turnId)??a,p=Math.min(l,a);
    return p;
  }`
      : '';
  return `#!/usr/bin/env node
"use strict";
class FixtureProjection {
  constructor() {
    this.turnHeaderRowIdByTurnId = new Map([["t1", 10]]);
    this.messageIdByRowId = new Map([["m11", 11], ["m12", 12], ["m20", 20], ["m20b", 25]]);
    this.outputContinuationRowIdByMessageId = new Map();
    this.entityIdByRowId = new Map();
    this.hookRowIdByInvocationId = new Map();
    this.rewoundHookInvocationIds = new Set();
    this.rows = [
      { rowId: 10, turnId: "t1", kind: "turnHeader" },
      { rowId: 11, turnId: "t1", kind: "userInput" },
      { rowId: 12, turnId: "t1", kind: "assistantText" },
      { rowId: 20, turnId: "t1", kind: "userInput", guided: true },
      { rowId: 25, turnId: "t1", kind: "userInput", guided: false },
    ];
  }
  rowIdForMessageId(messageId) {
    return this.messageIdByRowId.get(messageId) ?? null;
  }
  findRow(rowId) {
    return this.rows.find((row) => row.rowId === rowId);
  }
  onRewindTriggered(event) {
    let n = event.payload;
    let o = n.branchGeneration !== void 0 && n.branchCutAfterMessageId !== void 0 || n.createdMessageId !== void 0;
    if (n.scope !== "conversation" && n.scope !== "both" || !o) return [];
    let i = n.targetMessageId;
    if (!i) return [];
    let a = this.rowIdForMessageId(i);
    if (a === null) return [];
    let c = this.findRow(a);
    if (!c) return [];
    ${anchor}
    for (let [h] of this.messageIdByRowId) h >= p && this.messageIdByRowId.delete(h);
    return [{ op: "row.removed", fromRowId: p }];
  }${duplicate}
}
globalThis.__FixtureProjection = FixtureProjection;
`;
}

async function buildFixtureCli(dir: string, sourceText: string) {
  const registry = await loadPayloads();
  const files = withFile(clientFixture(), '/package.json', '{"name":"client","version":"4.2.1"}');
  const sourcePath = join(dir, 'official.asar');
  writeFileSync(sourcePath, buildFixtureArchive(files));
  const outputPath = join(dir, 'patched.asar');
  const cliOutput = join(dir, 'zcode.cjs');
  const manifestPath = join(dir, 'build.json');
  const result = buildArchive({
    sourcePath,
    outputPath,
    manifestPath,
    queue: [runtime, steerRewindCut],
    selection: { only: [steerRewindCut.id] },
    inputs: { buildSettings: {}, skillUsage: {} },
    toolVersion: 'test',
    payloadOf: (unit, name) => registry.get(unit, name),
    cli: { sourceText, outputPath: cliOutput },
  });
  return { result, cliOutput, outputPath, manifestPath };
}

function writeSwitch(dataDir: string, enabled: boolean): void {
  mkdirSync(join(dataDir, 'zcode-patches'), { recursive: true });
  writeFileSync(
    join(dataDir, 'zcode-patches', 'settings.json'),
    JSON.stringify({
      schemaVersion: 1,
      units: { [steerRewindCut.id]: enabled },
      values: {},
    }),
  );
}

function runFixture(cliOutput: string, home: string, dataDir: string): Record<string, number> {
  process.env = { ...originalEnv, HOME: home, ZCODE_DATA_DIR: dataDir };
  requireFixture(cliOutput);
  const Projection = (globalThis as { __FixtureProjection?: FixtureProjectionConstructor })
    .__FixtureProjection;
  if (!Projection) throw new Error('fixture projection was not installed');
  const run = (target: string): number => {
    const projection = new Projection();
    const result = projection.onRewindTriggered({
      payload: {
        scope: 'conversation',
        branchGeneration: 1,
        branchCutAfterMessageId: 'm20',
        targetMessageId: target,
      },
    });
    return result[0]!.fromRowId;
  };
  return {
    guided: run('m20'),
    unguided: run('m20b'),
    firstUser: run('m11'),
    assistant: run('m12'),
  };
}

describe('steer-rewind-cut CLI patch unit', () => {
  it('rewrites the live rewind cut once, gates it on the settings switch and passes node --check', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, cliFixture());
    expect(built.result.manifest.units.map((unit) => unit.id)).toEqual(['runtime', steerRewindCut.id]);
    expect(built.result.manifest.cli?.path).toBe(CLI_ENTRY);
    const record = built.result.manifest.cli?.units.find((unit) => unit.id === steerRewindCut.id);
    expect(record?.markers[CLI_ENTRY]).toBeGreaterThan(0);

    const text = readFileSync(built.cliOutput, 'utf8');
    expect(text).toContain('globalThis.__zcodePatchesSteerRewindCut?.enabled?.()===!0');
    expect(text).toContain('c.kind==="userInput"&&c.guided===!0?a:Math.min(l,a)');
    expect(text.slice(0, 400)).toContain('zcode-patches:steer-rewind-cut:begin');
    const checked = spawnSync(process.execPath, ['--check', built.cliOutput], { encoding: 'utf8' });
    expect(checked.status, checked.stderr).toBe(0);
  });

  it('cuts from the guided steer row when enabled and keeps the turn header cut when disabled', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, cliFixture());
    const home = join(dir, 'home');
    const dataDir = join(dir, 'data');

    writeSwitch(dataDir, true);
    expect(runFixture(built.cliOutput, home, dataDir)).toEqual({
      guided: 20,
      unguided: 10,
      firstUser: 10,
      assistant: 10,
    });

    writeSwitch(dataDir, false);
    expect(runFixture(built.cliOutput, home, dataDir)).toEqual({
      guided: 10,
      unguided: 10,
      firstUser: 10,
      assistant: 10,
    });
  });

  it('stops the build when the anchor is missing or not unique', async () => {
    const missingDir = tempDir();
    const duplicateDir = tempDir();
    await expect(buildFixtureCli(missingDir, cliFixture('missing'))).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    expect(existsSync(join(missingDir, 'patched.asar'))).toBe(false);
    expect(existsSync(join(missingDir, 'zcode.cjs'))).toBe(false);

    await expect(buildFixtureCli(duplicateDir, cliFixture('duplicate'))).rejects.toMatchObject({
      code: 'anchor-count',
    });
    expect(existsSync(join(duplicateDir, 'patched.asar'))).toBe(false);
    expect(existsSync(join(duplicateDir, 'zcode.cjs'))).toBe(false);
  });
});
