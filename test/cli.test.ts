import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { config } from '../src/commands/config.js';
import { doctor } from '../src/commands/doctor.js';
import { install } from '../src/commands/install.js';
import { reinstall } from '../src/commands/reinstall.js';
import { rollback } from '../src/commands/rollback.js';
import { verify } from '../src/commands/verify.js';
import { AsarReader } from '../src/engine/asar/archive.js';
import { sha256FileStreaming } from '../src/engine/asar/rebuild.js';
import { buildFixtureArchive, type FixtureFile } from '../src/engine/asar/fixture.js';
import { readClientVersion } from '../src/engine/build.js';
import { acquireInstallLock } from '../src/install-lock.js';
import { toolHome } from '../src/paths.js';
import { hasEscalation } from '../src/privilege.js';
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

/** The same client archive at another version, for the official-upgrade case. */
const archiveFor = (version: string): FixtureFile[] =>
  CLIENT.map((file) =>
    file.path === '/package.json' ? { ...file, content: `{"name":"client","version":"${version}"}` } : file,
  );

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
    // A leftover temp from an interrupted run must not leak its mode onto the install.
    writeFileSync(join(resources, 'app.asar.new'), 'stale', { mode: 0o600 });
    expect(await run(install, { resources, only: 'runtime' })).toBe(0);
    const state = JSON.parse(readFileSync(statePath(), 'utf8')) as {
      schemaVersion: number;
      units: string[];
      artifactSha256: string;
      manifest: { schemaVersion: number };
    };
    expect(state.schemaVersion).toBe(1);
    expect(state.manifest.schemaVersion).toBe(1);
    expect(state.units).toEqual(['runtime']);
    expect(existsSync(join(resources, 'app.asar.orig'))).toBe(true);
    expect(sha256FileStreaming(join(resources, 'app.asar.orig'))).toBe(original);
    expect(sha256FileStreaming(join(resources, 'app.asar'))).toBe(state.artifactSha256);
    expect(statSync(join(resources, 'app.asar')).mode & 0o777).toBe(0o644);
  });

  it('verifies the installed archive against its build record', async () => {
    expect(await run(verify, { resources })).toBe(0);
  });

  it('reports a healthy installation', async () => {
    expect(await run(doctor, { resources, fast: true })).toBe(0);
  });

  it('reads legacy records without schemaVersion and fails doctor on version mismatches', async () => {
    const originalState = readFileSync(statePath(), 'utf8');
    const raw = JSON.parse(originalState) as {
      schemaVersion?: number;
      toolVersion: string;
      manifest: { schemaVersion?: number; clientVersion: string };
    };
    try {
      const legacy = structuredClone(raw);
      delete legacy.schemaVersion;
      delete legacy.manifest.schemaVersion;
      writeFileSync(statePath(), JSON.stringify(legacy), { mode: 0o600 });
      expect(await run(doctor, { resources, fast: true })).toBe(0);
      expect(JSON.parse(readFileSync(statePath(), 'utf8'))).toEqual(legacy);

      const stale = structuredClone(raw);
      stale.toolVersion = '0.0.0';
      stale.manifest.clientVersion = '4.1.0';
      writeFileSync(statePath(), JSON.stringify(stale), { mode: 0o600 });
      expect(await run(doctor, { resources, fast: true })).toBe(1);

      const newer = structuredClone(raw);
      newer.schemaVersion = 2;
      writeFileSync(statePath(), JSON.stringify(newer), { mode: 0o600 });
      expect(await run(doctor, { resources, fast: true })).toBe(1);
    } finally {
      writeFileSync(statePath(), originalState, { mode: 0o600 });
    }
  });

  it('refuses a second install from the patched archive', async () => {
    await expect(run(install, { resources, only: 'runtime' })).rejects.toMatchObject({
      code: 'already-patched',
    });
  });

  it('reinstalls over its own build after restoring the official archive', async () => {
    expect(await run(reinstall, { resources, only: 'runtime' })).toBe(0);
    const state = JSON.parse(readFileSync(statePath(), 'utf8')) as {
      schemaVersion: number;
      units: string[];
      artifactSha256: string;
      manifest: { schemaVersion: number };
    };
    expect(state.schemaVersion).toBe(1);
    expect(state.manifest.schemaVersion).toBe(1);
    expect(state.units).toEqual(['runtime']);
    expect(sha256FileStreaming(join(resources, 'app.asar.orig'))).toBe(original);
    expect(sha256FileStreaming(join(resources, 'app.asar'))).toBe(state.artifactSha256);
    expect(statSync(join(resources, 'app.asar')).mode & 0o777).toBe(0o644);
  });

  it('accepts --defer when no client is running', async () => {
    expect(await run(reinstall, { resources, only: 'runtime', defer: true, 'max-wait': '1' })).toBe(0);
  });

  it('refuses reinstall and rollback while another install lock is held', async () => {
    const held = acquireInstallLock(toolHome(), 'reinstall');
    try {
      await expect(run(reinstall, { resources, only: 'runtime' })).rejects.toMatchObject({
        code: 'install-busy',
        detail: { command: 'reinstall' },
      });
      expect(() => run(rollback, { resources })).toThrow(/install lock/);
    } finally {
      held.release();
    }
  });

  it('adopts a new official archive instead of restoring the stale copy', async () => {
    // Simulate an official update: the live app is a pristine 4.2.0, while the
    // kept official copy is still 4.1.0. Restoring it would downgrade the client.
    writeFileSync(join(resources, 'app.asar'), buildFixtureArchive(archiveFor('4.2.0')));
    writeFileSync(join(resources, 'app.asar.orig'), buildFixtureArchive(archiveFor('4.1.0')));

    expect(await run(reinstall, { resources, only: 'runtime' })).toBe(0);
    const state = JSON.parse(readFileSync(statePath(), 'utf8')) as {
      manifest: { clientVersion: string };
      artifactSha256: string;
    };
    expect(state.manifest.clientVersion).toBe('4.2.0');
    expect(sha256FileStreaming(join(resources, 'app.asar'))).toBe(state.artifactSha256);

    const archived = readdirSync(resources).find((name) =>
      name.startsWith('app.asar.orig.pre-upgrade-4.1.0-'),
    );
    expect(archived).toBeDefined();
    const old = AsarReader.open(join(resources, archived!));
    try {
      expect(readClientVersion(old)).toBe('4.1.0');
    } finally {
      old.close();
    }
    const official = AsarReader.open(join(resources, 'app.asar.orig'));
    try {
      expect(readClientVersion(official)).toBe('4.2.0');
    } finally {
      official.close();
    }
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

describe('escalation', () => {
  it('recognizes pkexec or sudo on PATH', () => {
    const fake = mkdtempSync(join(tmpdir(), 'zcode-patches-path-'));
    writeFileSync(join(fake, 'pkexec'), '', { mode: 0o755 });
    expect(hasEscalation({ PATH: fake })).toBe(true);
    expect(hasEscalation({ PATH: join(fake, 'missing') })).toBe(false);
    rmSync(fake, { recursive: true, force: true });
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
