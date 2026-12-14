import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AsarReader } from '../../src/engine/asar/archive.js';
import { buildFixtureArchive, type FixtureFile } from '../../src/engine/asar/fixture.js';
import { buildArchive } from '../../src/engine/build.js';
import { type BuildManifest } from '../../src/engine/manifest.js';
import type { PatchResult, SelectionOptions } from '../../src/engine/pipeline.js';
import { type PatchUnit } from '../../src/engine/unit.js';
import { loadPayloads } from './payloads.js';

export const MAIN = '/out/main/index.js';
export const HOST = '/out/host/index.js';
export const PRELOAD = '/out/preload/index.cjs';
export const RENDERER_JS = '/out/renderer/assets/styles-abc123.js';
export const RENDERER_CSS = '/out/renderer/assets/styles-abc123.css';
export const CLIENT_VERSION = '4.2.0';

/** The smallest client that has every injection point a unit can declare. */
export function clientFixture(): FixtureFile[] {
  return [
    { path: '/package.json', content: `{"name":"client","version":"${CLIENT_VERSION}"}` },
    { path: MAIN, content: 'import{createRequire as gB}from"node:module";const keep=1;\n' },
    { path: HOST, content: 'const host=1;\n' },
    { path: PRELOAD, content: '"use strict";const r=require("electron");\n' },
    { path: RENDERER_JS, content: 'const a=1;\nexport{a};\n' },
    { path: RENDERER_CSS, content: '.a{color:red}\n' },
  ];
}

export interface FixtureBuild {
  manifest: BuildManifest;
  result: PatchResult;
  /** Patched text of every changed entry. */
  files: Map<string, string>;
  archivePath: string;
}

/** Replace one fixture file's content, e.g. to give a unit the anchors it needs. */
export function withFile(files: FixtureFile[], path: string, content: string): FixtureFile[] {
  return [...files.filter((file) => file.path !== path), { path, content }];
}

let counter = 0;

/** Build a synthetic client through the real pipeline on a real archive file. */
export async function buildFixture(
  queue: PatchUnit[],
  selection: SelectionOptions = {},
  files: FixtureFile[] = clientFixture(),
): Promise<FixtureBuild> {
  const registry = await loadPayloads();
  const dir = mkdtempSync(join(tmpdir(), `zcode-patches-fixture-${counter++}-`));
  const source = join(dir, 'official.asar');
  writeFileSync(source, buildFixtureArchive(files));
  const manifest = buildArchive({
    sourcePath: source,
    outputPath: join(dir, 'patched.asar'),
    manifestPath: join(dir, 'build.json'),
    queue,
    selection,
    inputs: { buildSettings: {}, skillUsage: {} },
    toolVersion: 'test',
    payloadOf: (unit, name) => registry.get(unit, name),
  }).manifest;
  const reader = AsarReader.open(join(dir, 'patched.asar'));
  const patched = new Map<string, string>();
  for (const entry of manifest.entries) patched.set(entry.path, reader.read(entry.path).toString('utf8'));
  const result: PatchResult = {
    units: queue.filter((unit) => manifest.units.some((record) => record.id === unit.id)),
    entries: manifest.entries.map((entry) => ({
      entry: entry.path,
      before: '',
      after: patched.get(entry.path)!,
      units: manifest.units.filter((record) => record.markers[entry.path]).map((record) => record.id),
    })),
  };
  reader.close();
  return { manifest, result, files: patched, archivePath: join(dir, 'patched.asar') };
}

export function fixtureArchivePath(files: FixtureFile[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'zcode-patches-archive-'));
  const path = join(dir, 'client.asar');
  writeFileSync(path, buildFixtureArchive(files));
  return path;
}

export function readPackageVersion(): string {
  return (
    JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
  ).version;
}

export { rmSync };
