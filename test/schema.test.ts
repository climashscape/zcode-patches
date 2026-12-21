import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { SchemaTooNewError, migrateSchema, schemaVersionOf } from '../src/payload-kit/schema.js';
import { parseSettings, parseSecrets } from '../src/payload-kit/settings.js';
import { loadStore, writeJsonAtomic } from '../src/payload-kit/store.js';
import { nodeFs } from '../src/paths.js';

describe('schema migrations', () => {
  it('runs migrations in order and replaces legacy version with schemaVersion', () => {
    const result = migrateSchema<Record<string, unknown>>(
      { version: 1, units: {}, values: {} },
      'sample.json',
      3,
      {
        1: (doc) => ({ ...doc, step1: true }),
        2: (doc) => ({ ...doc, step2: true }),
      },
    );
    expect(result.from).toBe(1);
    expect(result.value).toEqual({ schemaVersion: 3, units: {}, values: {}, step1: true, step2: true });
    expect('version' in result.value).toBe(false);
  });

  it('fails closed on a newer schema and rejects invalid versions', () => {
    expect(() => migrateSchema({ schemaVersion: 2 }, 'settings.json', 1, {})).toThrow(SchemaTooNewError);
    expect(() => migrateSchema({ schemaVersion: 2 }, 'settings.json', 1, {})).toThrow(
      /newer than this tool supports/,
    );
    expect(() => schemaVersionOf({ schemaVersion: 0 })).toThrow(/invalid schemaVersion/);
    expect(() => schemaVersionOf([])).toThrow(/not a JSON object/);
  });

  it('reports a newer settings schema as blocking without touching the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zcode-patches-schema-'));
    try {
      const settingsFile = join(dir, 'settings.json');
      const secretsFile = join(dir, 'secrets.json');
      const newer = '{"schemaVersion":2,"units":{"a":true},"values":{}}\n';
      writeFileSync(settingsFile, newer, { mode: 0o600 });
      const store = loadStore(nodeFs, { settingsFile, secretsFile });
      expect(store.blocked).toBe(true);
      expect(store.schemas.settings).toBe(2);
      expect(store.problems[0]).toMatch(/newer than this tool supports/);
      expect(store.settings.units).toEqual({});
      expect(() => parseSettings(newer)).toThrow(SchemaTooNewError);
      expect(() =>
        writeJsonAtomic(nodeFs, settingsFile, { schemaVersion: 1, units: {}, values: {} }),
      ).toThrow(/refusing to overwrite schemaVersion 2/);
      expect(readFileSync(settingsFile, 'utf8')).toBe(newer);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('backs up an older schema once before writing the new schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zcode-patches-backup-'));
    try {
      const path = join(dir, 'settings.json');
      const old = '{"version":1,"units":{"a":true},"values":{}}\n';
      writeFileSync(path, old, { mode: 0o600 });
      writeJsonAtomic(nodeFs, path, { schemaVersion: 2, units: { a: false }, values: {} });
      const backup = `${path}.v1.bak`;
      expect(readFileSync(backup, 'utf8')).toBe(old);
      expect(statSync(backup).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ schemaVersion: 2 });
      // A repeated write at the same schema does not create another backup name.
      writeJsonAtomic(nodeFs, path, { schemaVersion: 2, units: { a: true }, values: {} });
      expect(readFileSync(backup, 'utf8')).toBe(old);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts legacy version 1 settings and secrets while emitting schemaVersion', () => {
    expect(parseSettings('{"version":1,"units":{"a":true},"values":{"k":1}}').file).toEqual({
      schemaVersion: 1,
      units: { a: true },
      values: { k: 1 },
    });
    expect(parseSecrets('{"version":1,"secrets":{"t":"abc"}}').file).toEqual({
      schemaVersion: 1,
      secrets: { t: 'abc' },
    });
  });
});
