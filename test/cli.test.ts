import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { config } from '../src/commands/config.js';
import { doctor } from '../src/commands/doctor.js';
import { install } from '../src/commands/install.js';
import { rollback } from '../src/commands/rollback.js';
import { verify } from '../src/commands/verify.js';
import { sha256FileStreaming } from '../src/engine/asar/rebuild.js';
import { buildFixtureArchive, type FixtureFile } from '../src/engine/asar/fixture.js';
import { QUEUE } from '../patches/queue.js';
import { loadPayloads } from './helpers/payloads.js';

const CLIENT: FixtureFile[] = [
  { path: '/package.json', content: '{"name":"client","version":"4.2.0"}' },
  {
    path: '/out/main/index.js',
    content: 'import{createRequire as Q}from"electron";const r=Q(import.meta.url);\n',
  },
  { path: '/out/host/index.js', content: 'const host=1;\n' },
  { path: '/out/preload/index.cjs', content: '"use strict";const r=require("electron");\n' },
  { path: '/out/renderer/assets/styles-abc.js', content: 'const a=1;\nexport{a};\n' },
  { path: '/out/renderer/assets/styles-abc.css', content: '.a{color:red}\n' },
];

let dir: string;
let resources: string;
let dataDir: string;
let original: string;

const saved = { data: process.env.ZCODE_DATA_DIR, cache: process.env.XDG_CACHE_HOME };

beforeAll(async () => {
  await loadPayloads();
  dir = mkdtempSync(join(tmpdir(), 'zcode-patches-cli-'));
  resources = join(dir, 'resources');
  dataDir = join(dir, 'data');
  mkdirSync(resources, { recursive: true });
  writeFileSync(join(resources, 'app.asar'), buildFixtureArchive(CLIENT));
  original = sha256FileStreaming(join(resources, 'app.asar'));
  process.env.ZCODE_DATA_DIR = dataDir;
  process.env.XDG_CACHE_HOME = join(dir, 'cache');
});

afterAll(() => {
  if (saved.data === undefined) delete process.env.ZCODE_DATA_DIR;
  else process.env.ZCODE_DATA_DIR = saved.data;
  if (saved.cache === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = saved.cache;
  rmSync(dir, { recursive: true, force: true });
});

const run = (command: typeof install, values: Record<string, unknown>, positionals: string[] = []) =>
  command.run({ values: values as never, positionals });

const statePath = (): string => join(dataDir, 'zcode-patches', 'installed.json');

describe('install, verify and rollback', () => {
  it('installs a verified build and keeps the official archive', async () => {
    expect(await run(install, { resources, only: 'runtime' })).toBe(0);
    const state = JSON.parse(readFileSync(statePath(), 'utf8')) as {
      units: string[];
      artifactSha256: string;
    };
    expect(state.units).toEqual(['runtime']);
    expect(existsSync(join(resources, 'app.asar.orig'))).toBe(true);
    expect(sha256FileStreaming(join(resources, 'app.asar.orig'))).toBe(original);
    expect(sha256FileStreaming(join(resources, 'app.asar'))).toBe(state.artifactSha256);
  });

  it('verifies the installed archive against its build record', async () => {
    expect(await run(verify, { resources })).toBe(0);
  });

  it('reports a healthy installation', async () => {
    expect(await run(doctor, { resources, fast: true })).toBe(0);
  });

  it('refuses a second install from the patched archive', async () => {
    await expect(run(install, { resources, only: 'runtime' })).rejects.toMatchObject({
      code: 'already-patched',
    });
  });

  it('rolls the official archive back and forgets the install', async () => {
    const state = JSON.parse(readFileSync(statePath(), 'utf8')) as { manifest: { sourceSha256: string } };
    expect(await run(rollback, { resources })).toBe(0);
    expect(sha256FileStreaming(join(resources, 'app.asar'))).toBe(state.manifest.sourceSha256);
    expect(existsSync(statePath())).toBe(false);
  });

  it('reports a missing official copy instead of writing anything', () => {
    rmSync(join(resources, 'app.asar.orig'));
    expect(() => run(rollback, { resources, force: true })).toThrow(/no official copy/);
  });

  it('fails the health check when there is no client at the given path', async () => {
    expect(await run(doctor, { resources: join(dir, 'nowhere'), fast: true })).toBe(1);
  });
});

describe('config', () => {
  /** A numeric setting any unit declares; the queue may not have one yet. */
  const sample = QUEUE.flatMap((unit) => unit.settings ?? []).find(
    (setting) => setting.kind === 'number' && typeof setting.default === 'number',
  );

  it.runIf(sample !== undefined)(
    'sets, reads and resets a value the settings page would also see',
    async () => {
      const key = sample!.key;
      const settings = join(dataDir, 'zcode-patches', 'settings.json');
      expect(await run(config, {}, ['set', key, '45'])).toBe(0);
      expect(JSON.parse(readFileSync(settings, 'utf8'))).toMatchObject({ values: { [key]: 45 } });
      expect(await run(config, {}, ['get', key])).toBe(0);
      expect(await run(config, {}, ['unset', key])).toBe(0);
      expect(JSON.parse(readFileSync(settings, 'utf8'))).toMatchObject({ values: {} });
    },
  );

  it('refuses unknown keys', async () => {
    await expect(run(config, {}, ['set', 'ghost.key', 'x'])).rejects.toMatchObject({
      code: 'unknown-setting',
    });
    await expect(run(config, {}, ['get', 'ghost.key'])).rejects.toMatchObject({ code: 'unknown-setting' });
  });
});
