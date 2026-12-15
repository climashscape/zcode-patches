import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it, vi } from 'vitest';

vi.mock('../../test/helpers/payloads.js', async () => {
  const { loadPickerPayloads } = await import('./test-payloads.js');
  return { loadPayloads: loadPickerPayloads };
});

import { buildReal, real } from '../../test/helpers/real.js';
import { picker } from './patch.js';

real('picker unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'picker-real-'));
    const databasePath = join(dir, 'db.sqlite');
    const database = new DatabaseSync(databasePath);
    try {
      database.exec('create table message(id text primary key, data text not null)');
      database.exec('create table part(id text primary key, message_id text not null, data text not null)');
      database
        .prepare('insert into message(id, data) values (?, ?)')
        .run('m1', JSON.stringify({ role: 'user' }));
      database
        .prepare('insert into part(id, message_id, data) values (?, ?, ?)')
        .run(
          'p1',
          'm1',
          JSON.stringify({ type: 'tool', tool: 'Skill', state: { input: { skill: 'plugin:alpha' } } }),
        );
      database
        .prepare('insert into part(id, message_id, data) values (?, ?, ?)')
        .run('p2', 'm1', JSON.stringify({ type: 'text', text: '/goal now' }));
    } finally {
      database.close();
    }
    const previous = process.env.ZCODE_PICKER_DB;
    process.env.ZCODE_PICKER_DB = databasePath;
    try {
      const build = await buildReal([picker]);
      expect(build.manifest.units.map((unit) => unit.id)).toContain('picker');
      const renderer = [...build.entries.entries()].find(([entry]) =>
        /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry),
      );
      expect(renderer).toBeDefined();
      expect(renderer![1]).toContain('/*zcode-patches:picker:begin*/');
      expect(renderer![1]).toContain('"skill:alpha":1');
      expect(renderer![1]).toContain('"command:goal":1');
      expect(renderer![1]).toContain('horizontal:zcCfg.cards');
      expect(renderer![1]).toContain('zc-picker-boards');
      expect(renderer![1]).toContain('zc-picker-multi');
      expect(renderer![1]).toContain('zc-picker-compact');
      expect(renderer![1]).toContain('zc-picker-stack');
      expect(renderer![1]).toContain('zcConfirm');
      expect(renderer![1]).toContain('data-zc-picked');
      expect(renderer![1]).toContain('zcFlat.length===0');
      expect(renderer![1]).toContain('skill:');
      expect(renderer![1]).toContain('command:');
      expect(
        [...build.entries.keys()].some((entry) =>
          /^\/out\/renderer\/assets\/styles-[\w-]+\.css$/.test(entry),
        ),
      ).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.ZCODE_PICKER_DB;
      else process.env.ZCODE_PICKER_DB = previous;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
