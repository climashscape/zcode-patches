import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../test/helpers/payloads.js', async () => {
  const { loadPickerPayloads } = await import('./test-payloads.js');
  return { loadPayloads: loadPickerPayloads };
});

import type { FixtureFile } from '../../src/engine/asar/fixture.js';
import {
  buildFixture,
  clientFixture,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import pickerPayload from './payload/runtime.js';
import { createPickerUnit, picker, sanitizeUsage } from './patch.js';
import pickerCss from './styles.css.js';
import { readSkillUsage } from './usage.js';

function fixtureRenderer(): string {
  return readFileSync(new URL('./fixtures/renderer.txt', import.meta.url), 'utf8');
}

function pickerFiles(renderer = fixtureRenderer()): FixtureFile[] {
  return withFile(clientFixture(), RENDERER_JS, renderer);
}

function linesWithout(text: string, marker: string): string {
  return text
    .split('\n')
    .filter((line) => !line.includes(marker))
    .join('\n');
}

async function buildPicker(renderer = fixtureRenderer(), files?: FixtureFile[]) {
  const unit = createPickerUnit(() => ({ 'skill:alpha': 2, 'command:goal': 1 }));
  return buildFixture([runtime, unit], { only: ['picker'] }, files ?? pickerFiles(renderer));
}

afterEach(() => {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.__zcodePatches = undefined;
  scope.__zcodePicker = undefined;
  scope.document = undefined;
});

describe('picker unit build', () => {
  it('rewrites the suggestion panel, board bar and skill ordering', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    expect(renderer).toContain('/*zcode-patches:picker:begin*/');
    expect(renderer).toContain('/*zcode-patches:picker:end*/}catch(error){}');
    expect(renderer).toContain('horizontal:zcCfg.cards');
    expect(renderer).toContain('zc-picker-cards');
    expect(renderer).toContain('zc-picker-boards');
    expect(renderer).toContain('zcFlat');
    expect(renderer).toContain('globalThis.__zcodePicker');
    expect(renderer).toContain('"skill:alpha":2');
    expect(renderer).toContain('"command:goal":1');
    expect(renderer).toContain('zcSessions=btn(r,e,t,d?.query');
    expect(renderer).toContain('zcFlat=zcCfg.boards&&zcBoard===`commands`?O:');
    expect(renderer).toContain('boards:zcCfg.boards?zcBoards:void 0');
    expect(renderer).toContain('zcUsage[`command:`+(b.value');
    expect(renderer).toContain('zcUsage[`skill:`+(v.name');
    expect(build.manifest.clientVersion).toBe('4.2.0');
  });

  it('sorts skills by the embedded usage table and keeps the original order when off', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    const start = renderer.indexOf('function uen(');
    const end = renderer.indexOf('function Oen(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const context: Record<string, unknown> = {};
    context.globalThis = context;
    const rank = (frequency: boolean, usage: Record<string, number>) => {
      context.__zcodePicker = { config: () => ({ frequency }), usage };
      return runInNewContext(`${renderer.slice(start, end)};uen`, context) as (
        skills: Array<{ id: string; name: string }>,
        locale: string,
      ) => Array<{ id: string }>;
    };
    const skills = [
      { id: '1', name: 'beta' },
      { id: '2', name: 'plugin:alpha' },
      { id: '3', name: 'gamma' },
    ];
    expect(rank(true, { 'skill:alpha': 9, 'skill:beta': 2 })(skills, 'en').map((item) => item.id)).toEqual([
      'skill:2',
      'skill:1',
      'skill:3',
    ]);
    expect(rank(false, { 'skill:alpha': 9, 'skill:beta': 2 })(skills, 'en').map((item) => item.id)).toEqual([
      'skill:1',
      'skill:2',
      'skill:3',
    ]);
  });

  it('gates the card class and board bar in the patched panel code', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    const start = renderer.indexOf('function mY(');
    const end = renderer.indexOf('function Wen(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const context: Record<string, unknown> = {
      Q: { useRef: () => ({ current: null }), useState: () => [null, () => {}] },
      $: {
        jsx: (type: string, props: unknown, key?: string) => ({ type, props, key }),
        jsxs: (type: string, props: unknown, key?: string) => ({ type, props, key }),
      },
      $u: () => ({ getTotalSize: () => 0, getVirtualItems: () => [] }),
      _: () => 0,
      g: [],
      x: {},
    };
    context.globalThis = context;
    const render = (cards: boolean, boards: boolean) => {
      context.__zcodePicker = { config: () => ({ cards, boards, railHeight: 200 }) };
      const panel = runInNewContext(`${renderer.slice(start, end)};mY`, context) as (props: {
        title: string;
        description: string;
        trigger: string;
        sections: unknown[];
        emptyText: string;
        selectedIndex: number;
        selectionScope: string;
        hasActiveQuery: boolean;
        onSelect: () => void;
        boards?: Array<{ id: string; label: string }>;
      }) => { props: { className: string; children: unknown[] } };
      return panel({
        title: 'title',
        description: '',
        trigger: '/',
        sections: [],
        emptyText: '',
        selectedIndex: 0,
        selectionScope: '',
        hasActiveQuery: false,
        onSelect: () => {},
        boards: boards ? [{ id: 'skills', label: 'Skills' }] : undefined,
      });
    };
    const plain = render(false, false);
    expect(plain.props.className).not.toContain('zc-picker-cards');
    expect(plain.props.className).not.toContain('zc-picker-boards-on');
    expect(plain.props.children[0]).toBeNull();
    const decorated = render(true, true);
    expect(decorated.props.className).toContain('zc-picker-cards');
    expect(decorated.props.className).toContain('zc-picker-boards-on');
    expect(decorated.props.children[0]).toMatchObject({
      props: { className: 'zc-picker-boards' },
    });
  });

  it('adds guarded card and board styles to the renderer stylesheet', async () => {
    const build = await buildPicker();
    const css = build.files.get(RENDERER_CSS)!;
    expect(css).toContain('/*zcode-patches:picker:begin*/');
    expect(css).toContain('html:not([data-zp-off~="picker"]) .zc-picker-cards');
    expect(css).toContain('html:not([data-zp-off~="picker"]) .zc-picker-boards-on');
    expect(css).toContain('var(--zc-picker-rail-h, 200px)');
    expect(css).toContain('var(--zc-picker-board-h, 28px)');
    expect(pickerCss).toContain('-webkit-line-clamp');
  });

  it('keeps the unit on by default and exposes one switch per part', () => {
    expect(picker.defaultEnabled).toBe(true);
    expect(picker.requires).toEqual(['runtime']);
    const keys = (picker.settings ?? []).map((setting) => setting.key);
    expect(keys).toEqual([
      'picker.horizontalCards',
      'picker.boardBar',
      'picker.frequency',
      'picker.cardWidth',
      'picker.railHeight',
      'picker.descriptionLines',
      'picker.boardBarHeight',
    ]);
  });

  it('builds with an empty table when the usage reader fails', async () => {
    const unit = createPickerUnit(() => {
      throw new Error('database unavailable');
    });
    const build = await buildFixture([runtime, unit], { only: ['picker'] }, pickerFiles());
    expect(build.files.get(RENDERER_JS)).toContain('"usage":{}');
  });

  it('stops with anchor-missing when the skill map disappears', async () => {
    const renderer = linesWithout(fixtureRenderer(), 'function uen(');
    await expect(buildPicker(renderer)).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('stops with anchor-count when an anchor appears twice', async () => {
    const renderer = `${fixtureRenderer()}\n${fixtureRenderer()}`;
    await expect(buildPicker(renderer)).rejects.toMatchObject({ code: 'anchor-count' });
  });

  it('stops with target-missing when the renderer bundle is absent', async () => {
    const files = clientFixture().filter((file) => file.path !== RENDERER_JS);
    await expect(buildPicker(fixtureRenderer(), files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });
});

describe('picker runtime payload', () => {
  interface Config {
    on: boolean;
    cards: boolean;
    boards: boolean;
    frequency: boolean;
    cardWidth: number;
    railHeight: number;
    descriptionLines: number;
    boardHeight: number;
    headerWidth: number;
    statusWidth: number;
  }

  function setup(values: Record<string, unknown> = {}, flags: Record<string, boolean> = {}) {
    const scope = globalThis as unknown as Record<string, unknown>;
    const style = new Map<string, string>();
    const listeners: Array<() => void> = [];
    scope.document = {
      documentElement: { style: { setProperty: (key: string, value: string) => style.set(key, value) } },
    };
    scope.__zcodePatches = {
      flags: { picker: true, ...flags },
      values,
      subscribe: (listener: () => void) => {
        listeners.push(listener);
        return () => {};
      },
    };
    pickerPayload(undefined, { usage: { 'skill:alpha': 2 } });
    const pickerGlobal = scope.__zcodePicker as {
      usage: Record<string, number>;
      config(): Config;
    };
    return { config: () => pickerGlobal.config(), style, listeners, pickerGlobal };
  }

  it('defaults every part on and every size to the declared default', () => {
    const { config, style } = setup();
    expect(config()).toEqual({
      on: true,
      cards: true,
      boards: true,
      frequency: true,
      cardWidth: 300,
      railHeight: 200,
      descriptionLines: 6,
      boardHeight: 28,
      headerWidth: 96,
      statusWidth: 300,
    });
    expect(style.get('--zc-picker-rail-h')).toBe('200px');
    expect(style.get('--zc-picker-card-h')).toBe('184px');
    expect(style.get('--zc-picker-board-h')).toBe('28px');
    expect(style.get('--zc-picker-desc-lines')).toBe('6');
  });

  it('turns everything off with the unit switch', () => {
    const { config } = setup({}, { picker: false });
    expect(config()).toMatchObject({ on: false, cards: false, boards: false, frequency: false });
  });

  it('honours each part switch and clamps numbers to the declared range', () => {
    const { config } = setup({
      'picker.horizontalCards': false,
      'picker.boardBar': false,
      'picker.frequency': false,
      'picker.cardWidth': 9999,
      'picker.railHeight': 'not a number',
      'picker.descriptionLines': 0,
      'picker.boardBarHeight': 999,
    });
    expect(config()).toMatchObject({
      cards: false,
      boards: false,
      frequency: false,
      cardWidth: 480,
      railHeight: 200,
      descriptionLines: 1,
      boardHeight: 48,
    });
  });

  it('keeps the usage table and refreshes CSS variables on runtime changes', () => {
    const { config, style, listeners, pickerGlobal } = setup();
    expect(pickerGlobal.usage).toEqual({ 'skill:alpha': 2 });
    expect(listeners).toHaveLength(1);
    const scope = globalThis as unknown as { __zcodePatches?: { values: Record<string, unknown> } };
    scope.__zcodePatches!.values['picker.railHeight'] = 320;
    listeners[0]!();
    expect(config().railHeight).toBe(320);
    expect(style.get('--zc-picker-rail-h')).toBe('320px');
    expect(style.get('--zc-picker-card-h')).toBe('304px');
  });
});

describe('picker usage reader', () => {
  it('counts Skill calls and slash commands but returns no message text', () => {
    const dir = mkdtempSync(join(tmpdir(), 'picker-usage-'));
    const path = join(dir, 'db.sqlite');
    const database = new DatabaseSync(path);
    try {
      database.exec('create table message(id text primary key, data text not null)');
      database.exec('create table part(id text primary key, message_id text not null, data text not null)');
      const message = database.prepare('insert into message(id, data) values (?, ?)');
      message.run('m1', JSON.stringify({ role: 'user' }));
      message.run('m2', JSON.stringify({ role: 'assistant' }));
      const part = database.prepare('insert into part(id, message_id, data) values (?, ?, ?)');
      part.run(
        'p1',
        'm1',
        JSON.stringify({ type: 'tool', tool: 'Skill', state: { input: { skill: 'plugin:alpha' } } }),
      );
      part.run(
        'p2',
        'm1',
        JSON.stringify({ type: 'tool', tool: 'Skill', state: { input: { skill: 'alpha' } } }),
      );
      part.run(
        'p3',
        'm1',
        JSON.stringify({ type: 'tool', tool: 'Bash', state: { input: { command: 'ls' } } }),
      );
      part.run('p4', 'm1', JSON.stringify({ type: 'text', text: '/goal now' }));
      part.run('p5', 'm1', JSON.stringify({ type: 'text', text: '/goal' }));
      part.run('p6', 'm1', JSON.stringify({ type: 'text', text: '/media/some/path' }));
      part.run('p7', 'm1', JSON.stringify({ type: 'text', text: '/Goal' }));
      part.run('p8', 'm2', JSON.stringify({ type: 'text', text: '/compact' }));
    } finally {
      database.close();
    }
    try {
      const usage = readSkillUsage({ databasePath: path });
      expect(usage).toEqual({
        'skill:alpha': 2,
        'command:goal': 2,
      });
      expect(JSON.stringify(usage)).not.toContain('goal now');
      expect(JSON.stringify(usage)).not.toContain('media/some/path');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns an empty table when the database is missing or unreadable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'picker-usage-bad-'));
    const missing = join(dir, 'missing.sqlite');
    const broken = join(dir, 'broken.sqlite');
    writeFileSync(broken, 'this is not a database');
    try {
      expect(readSkillUsage({ databasePath: missing })).toEqual({});
      expect(readSkillUsage({ databasePath: broken })).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops keys and values that do not look like identifiers', () => {
    expect(
      sanitizeUsage({
        'skill:alpha': 2,
        'command:goal': '3',
        'session:private text': 9,
        'skill:': 1,
        'skill:beta': -1,
      }),
    ).toEqual({ 'skill:alpha': 2, 'command:goal': 3 });
  });
});
