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
    expect(renderer).toContain('!Array.isArray(e)&&dY(e)');
    expect(renderer).toContain('zcItems=Array.isArray(e)?e:[e]');
    expect(renderer).toContain('zcConfirm');
    expect(renderer).toContain('data-zc-picked');
    expect(renderer).toContain('zc-picker-multi');
    expect(renderer).toContain('zcSelIds:zcSel.map(e=>e.id),zcOnToggle:zcToggle');
    expect(renderer).toContain('zcCompact:(zcCfg.cards&&zcCfg.boards&&zcBoard!==`skills`)');
    expect(renderer).toContain('zc-picker-compact');
    expect(renderer).toContain('zc-picker-stack');
    expect(renderer).toContain('n=c.registerCommand(CG,e=>zcConfirm(b)?');
    expect(renderer).toContain('r=c.registerCommand(EG,e=>F(b)?');
    expect(renderer).toContain('zc-picker-multi-count');
    expect(renderer).toContain('zcPrev=t[1]??``');
    expect(renderer).toContain('zcTrigger===`@`');
    expect(build.manifest.clientVersion).toBe('4.2.0');
  });

  it('triggers picker popups anywhere in the current input', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    const start = renderer.indexOf('function _Z(');
    const end = renderer.indexOf('function vZ(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const context: Record<string, unknown> = {
      q7t: (value: string) => (value === '¥' || value === '￥' ? '$' : value),
    };
    context.globalThis = context;
    const parse = runInNewContext(`${renderer.slice(start, end)};_Z`, context) as (
      text: string,
    ) => { trigger: string; query: string } | null;
    expect(parse('/goal')).toEqual({ trigger: '/', query: 'goal' });
    expect(parse('帮我看看/技能')).toEqual({ trigger: '/', query: '技能' });
    expect(parse('hello/world')).toEqual({ trigger: '/', query: 'world' });
    expect(parse('请 @设计')).toEqual({ trigger: '@', query: '设计' });
    expect(parse('请@设计师')).toEqual({ trigger: '@', query: '设计师' });
    expect(parse('请#文件')).toEqual({ trigger: '#', query: '文件' });
    expect(parse('请$金额')).toEqual({ trigger: '$', query: '金额' });
    expect(parse('¥预算')).toEqual({ trigger: '$', query: '预算' });
    expect(parse('https://example.com')).toBeNull();
    expect(parse('https:/example')).toBeNull();
    expect(parse('../../assets/og.png')).toBeNull();
    expect(parse('name@example.com')).toBeNull();
    expect(parse('请@example.com')).toBeNull();
  });

  it('toggles multi-select on Cmd/Ctrl+click and marks picked options', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    const start = renderer.indexOf('function Ien(');
    const end = renderer.indexOf('function mY(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const calls: { select: number[]; pick: string[] } = { select: [], pick: [] };
    const context: Record<string, unknown> = {
      $: { jsx: (type: string, props: unknown, key?: string) => ({ type, props, key }) },
      XS: (base: string, id: string) => `${base}-${id}`,
      pHe: 'prompt-suggestion-option',
      Z: (...parts: string[]) => parts.join(' '),
    };
    context.globalThis = context;
    const optionRow = runInNewContext(`${renderer.slice(start, end)};Ien`, context) as (props: {
      row: {
        option: { id: string; label: string; disabled?: boolean };
        flatOptionIndex: number;
        sectionId: string;
      };
      zcPicked?: boolean;
      zcOnToggle?: (id: string) => void;
      onSelect: (index: number) => void;
      isSelected?: boolean;
      isHovered?: boolean;
    }) => { props: { children: { props: Record<string, unknown> } } };
    const button = (extra: Record<string, unknown> = {}) =>
      optionRow({
        row: { option: { id: 'skill:alpha', label: 'alpha' }, flatOptionIndex: 2, sectionId: 'skills' },
        zcPicked: true,
        zcOnToggle: (id) => calls.pick.push(id),
        onSelect: (index) => calls.select.push(index),
        isSelected: false,
        isHovered: false,
        ...extra,
      }).props.children.props;

    const picked = button();
    expect(picked['data-zc-picked']).toBe('true');
    const fire = (target: Record<string, unknown>, event: Record<string, unknown>) =>
      (target.onMouseDown as (e: unknown) => void)({ preventDefault() {}, ...event });
    fire(picked, {});
    expect(calls.select).toEqual([2]);
    fire(picked, { ctrlKey: true });
    fire(picked, { metaKey: true });
    expect(calls.pick).toEqual(['skill:alpha', 'skill:alpha']);

    const disabled = button({
      row: {
        option: { id: 'skill:beta', label: 'beta', disabled: true },
        flatOptionIndex: 3,
        sectionId: 'skills',
      },
    });
    fire(disabled, { ctrlKey: true });
    expect(calls.pick).toEqual(['skill:alpha', 'skill:alpha']);

    const plain = button({ zcOnToggle: undefined });
    fire(plain, { ctrlKey: true });
    expect(calls.select).toEqual([2, 2]);
  });

  it('inserts every picked mention in a single update when apply receives a list', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    const start = renderer.indexOf('P=(0,Q.useCallback)');
    const end = renderer.indexOf(',F=(0,Q.useCallback)', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const inserted: Array<Array<Record<string, unknown>>> = [];
    const selection = {
      setTextNodeRange() {},
      insertNodes(nodes: Array<Record<string, unknown>>) {
        inserted.push(nodes);
      },
      removeText() {},
    };
    const state = { closed: 0, index: 0, focused: 0 };
    const context: Record<string, unknown> = {
      Q: { useCallback: (fn: unknown) => fn },
      c: {
        update: (fn: () => void) => fn(),
        focus: () => {
          state.focused += 1;
        },
      },
      s: [],
      w: { current: {} },
      S: { current: {} },
      f: () => {
        state.closed += 1;
      },
      x: (value: number) => {
        state.index = value;
      },
      hY: () => ({ node: {}, cursorOffset: 10, textAfterCursor: '', selection }),
      gY: () => null,
      cY: () => ({ trigger: '/', query: 'abc' }),
      lY: () => 0,
      dY: (item: { id?: string }) => !!item?.id?.startsWith('app-slash:'),
      fY: (value: string) => value,
      OJ: (value: unknown) => ({ kind: 'mention', value }),
      Oen: (value: unknown) => value,
      cK: (text: string) => ({ kind: 'text', text, selectEnd() {} }),
      requestAnimationFrame: (fn: () => void) => fn(),
    };
    context.globalThis = context;
    const apply = runInNewContext(`${renderer.slice(start + 2, end)}`, context) as (value: unknown) => void;
    const summarize = (nodes: Array<Record<string, unknown>>) =>
      nodes.map((node) => (node.kind === 'text' ? node.text : (node.value as { id: string }).id));
    apply([
      { id: 'skill:alpha', value: 'alpha' },
      { id: 'skill:beta', value: 'beta' },
    ]);
    expect(inserted).toHaveLength(1);
    expect(summarize(inserted[0]!)).toEqual(['skill:alpha', ' ', 'skill:beta', ' ']);
    expect(state.closed).toBe(1);
    expect(state.index).toBe(0);
    expect(state.focused).toBe(1);

    inserted.length = 0;
    apply({ id: 'skill:alpha', value: 'alpha' });
    expect(inserted).toHaveLength(1);
    expect(summarize(inserted[0]!)).toEqual(['skill:alpha', ' ']);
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
      Q: {
        useRef: () => ({ current: null }),
        useState: () => [null, () => {}],
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
      },
      $: {
        jsx: (type: string, props: unknown, key?: string) => ({ type, props, key }),
        jsxs: (type: string, props: unknown, key?: string) => ({ type, props, key }),
      },
      $u: () => ({ getTotalSize: () => 0, getVirtualItems: () => [] }),
      _: () => 0,
      Nen: () => [],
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

  it('passes picked ids and the toggle into option rows only when multi-select is on', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    const start = renderer.indexOf('function mY(');
    const end = renderer.indexOf('function Wen(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const rows = [{ kind: 'option', sectionId: 'skills', option: { id: 'skill:alpha' }, flatOptionIndex: 0 }];
    const toggle = () => {};
    const IenMock = (props: unknown) => props;
    const context: Record<string, unknown> = {
      Q: {
        useRef: () => ({ current: null }),
        useState: () => [null, () => {}],
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
      },
      $: {
        jsx: (type: unknown, props: unknown, key?: string) => ({ type, props, key }),
        jsxs: (type: unknown, props: unknown, key?: string) => ({ type, props, key }),
      },
      $u: () => ({
        getTotalSize: () => 34,
        getVirtualItems: () => [{ index: 0, key: 'row0', size: 34, start: 0 }],
      }),
      _: () => 0,
      Nen: () => rows,
      x: {},
      Ien: IenMock,
    };
    context.globalThis = context;
    const render = (multi: boolean) => {
      context.__zcodePicker = { config: () => ({ cards: true, boards: true, multi, railHeight: 200 }) };
      const panel = runInNewContext(`${renderer.slice(start, end)};mY`, context) as (
        p: Record<string, unknown>,
      ) => {
        props: { className: string; children: unknown[] };
      };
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
        boards: [{ id: 'skills', label: 'Skills' }],
        activeBoard: 'skills',
        onBoardSelect: () => {},
        zcSelIds: ['skill:alpha'],
        zcOnToggle: toggle,
      });
    };
    const option = (panel: { props: { children: unknown[] } }) => {
      const listbox = panel.props.children.find(
        (child) => (child as { props?: { role?: string } })?.props?.role === 'listbox',
      ) as { props: { children: { props: { children: unknown[] } } } };
      const inner = listbox.props.children;
      const row = inner.props.children[0] as {
        props: { children: { type: unknown; props: Record<string, unknown> } };
      };
      return row.props.children;
    };
    const on = render(true);
    expect(on.props.className).toContain('zc-picker-multi');
    expect(option(on).type).toBe(IenMock);
    expect(option(on).props.zcPicked).toBe(true);
    expect(option(on).props.zcOnToggle).toBe(toggle);
    const off = render(false);
    expect(off.props.className).not.toContain('zc-picker-multi');
    expect(option(off).props.zcPicked).toBe(true);
    expect(option(off).props.zcOnToggle).toBeUndefined();
  });

  it('packs non-skill boards into stacked compact columns', async () => {
    const build = await buildPicker();
    const renderer = build.files.get(RENDERER_JS)!;
    const start = renderer.indexOf('function mY(');
    const end = renderer.indexOf('function Wen(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const rows = Array.from({ length: 5 }, (_, index) => ({
      kind: 'option',
      sectionId: 'sessions',
      option: { id: `session:${index}` },
      flatOptionIndex: index,
    }));
    const IenMock = (props: unknown) => props;
    const context: Record<string, unknown> = {
      Q: {
        useRef: () => ({ current: null }),
        useState: () => [null, () => {}],
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
      },
      $: {
        jsx: (type: unknown, props: unknown, key?: string) => ({ type, props, key }),
        jsxs: (type: unknown, props: unknown, key?: string) => ({ type, props, key }),
      },
      $u: () => ({
        getTotalSize: () => 600,
        getVirtualItems: () => [
          { index: 0, key: 'col0', size: 300, start: 0 },
          { index: 1, key: 'col1', size: 300, start: 300 },
        ],
      }),
      _: () => 0,
      Nen: () => rows,
      x: {},
      Ien: IenMock,
    };
    context.globalThis = context;
    const render = (compact: number) => {
      context.__zcodePicker = { config: () => ({ cards: true, boards: true, multi: true, railHeight: 200 }) };
      const panel = runInNewContext(`${renderer.slice(start, end)};mY`, context) as (
        p: Record<string, unknown>,
      ) => { props: { className: string; children: unknown[] } };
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
        boards: [{ id: 'sessions', label: 'Sessions' }],
        activeBoard: 'sessions',
        onBoardSelect: () => {},
        zcSelIds: [],
        zcOnToggle: () => {},
        zcCompact: compact,
      });
    };
    const columns = (panel: { props: { children: unknown[] } }) => {
      const listbox = panel.props.children.find(
        (child) => (child as { props?: { role?: string } })?.props?.role === 'listbox',
      ) as { props: { children: { props: { children: Array<{ props: { children: unknown } }> } } } };
      return listbox.props.children.props.children.map((col) => col.props.children);
    };
    const packed = render(3);
    expect(packed.props.className).toContain('zc-picker-compact');
    const stacks = columns(packed) as Array<{
      type: unknown;
      props: { className: string; children: Array<{ props: { row: { flatOptionIndex: number } } }> };
    }>;
    expect(stacks).toHaveLength(2);
    expect(stacks[0]!.props.className).toBe('zc-picker-stack');
    expect(stacks[0]!.props.children.map((child) => child.props.row.flatOptionIndex)).toEqual([0, 1, 2]);
    expect(stacks[1]!.props.children.map((child) => child.props.row.flatOptionIndex)).toEqual([3, 4]);

    const plain = render(0);
    expect(plain.props.className).not.toContain('zc-picker-compact');
    const flat = columns(plain) as Array<{ type: unknown; props: Record<string, unknown> }>;
    expect(flat[0]!.type).toBe(IenMock);
    expect(flat[0]!.props.row).toMatchObject({ flatOptionIndex: 0 });
  });

  it('adds guarded card and board styles to the renderer stylesheet', async () => {
    const build = await buildPicker();
    const css = build.files.get(RENDERER_CSS)!;
    expect(css).toContain('/*zcode-patches:picker:begin*/');
    expect(css).toContain('html:not([data-zp-off~="picker"]) .zc-picker-cards');
    expect(css).toContain('html:not([data-zp-off~="picker"]) .zc-picker-boards-on');
    expect(css).toContain('var(--zc-picker-rail-h, 200px)');
    expect(css).toContain('var(--zc-picker-board-h, 28px)');
    expect(css).toContain('[data-zc-picked="true"]');
    expect(css).toContain('zc-picker-multi-count');
    expect(css).toContain('zc-picker-compact');
    expect(css).toContain('zc-picker-stack');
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
      'picker.multiSelect',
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
    multi: boolean;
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
      multi: true,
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
    expect(config()).toMatchObject({
      on: false,
      cards: false,
      boards: false,
      frequency: false,
      multi: false,
    });
  });

  it('honours each part switch and clamps numbers to the declared range', () => {
    const { config } = setup({
      'picker.horizontalCards': false,
      'picker.boardBar': false,
      'picker.frequency': false,
      'picker.multiSelect': false,
      'picker.cardWidth': 9999,
      'picker.railHeight': 'not a number',
      'picker.descriptionLines': 0,
      'picker.boardBarHeight': 999,
    });
    expect(config()).toMatchObject({
      cards: false,
      boards: false,
      frequency: false,
      multi: false,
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
