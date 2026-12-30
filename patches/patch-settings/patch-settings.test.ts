// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PatchBridge, RuntimeState, SettingsView } from '../../src/payload-kit/bridge.js';
import { installRuntime } from '../../src/payload-kit/flags.js';
import type { ModelCatalog } from '../../src/payload-kit/model-catalog.js';
import type { UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { RENDERER_CSS, RENDERER_JS, buildFixture, clientFixture } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { default as settingsPayload, startSection } from './payload/settings.js';
import { patchSettings } from './patch.js';

const CATALOG: UnitCatalogEntry[] = [
  {
    id: 'demo',
    title: { zh: '演示', en: 'Demo' },
    description: { zh: '演示单元', en: 'A demo unit' },
    defaultEnabled: true,
    experimental: true,
    settings: [
      {
        key: 'demo.where',
        kind: 'select',
        label: { zh: '位置', en: 'Place' },
        default: 'top',
        options: [
          { value: 'top', label: { zh: '上', en: 'Top' } },
          { value: 'bottom', label: { zh: '下', en: 'Bottom' } },
        ],
      },
      { key: 'demo.count', kind: 'number', label: { zh: '数量', en: 'Count' }, default: 3, min: 1, max: 9 },
      { key: 'demo.name', kind: 'text', label: { zh: '名称', en: 'Name' }, default: 'x' },
      { key: 'demo.token', kind: 'secret', label: { zh: '令牌', en: 'Token' } },
      {
        key: 'demo.provider',
        kind: 'select',
        optionsFrom: 'model-provider',
        label: { zh: '供应商', en: 'Provider' },
        default: '',
      },
      {
        key: 'demo.model',
        kind: 'select',
        optionsFrom: 'model',
        dependsOn: ['demo.provider'],
        label: { zh: '模型', en: 'Model' },
        default: '',
      },
      {
        key: 'demo.level',
        kind: 'select',
        optionsFrom: 'reasoning-level',
        dependsOn: ['demo.provider', 'demo.model'],
        emptyLabel: { zh: '无', en: 'None' },
        label: { zh: '档位', en: 'Level' },
        default: '',
      },
    ],
  },
];

const unitEntry = (id: string): UnitCatalogEntry => ({
  id,
  title: { zh: id, en: id },
  description: { zh: '', en: '' },
  defaultEnabled: true,
  experimental: false,
  settings: [],
});

const OFF = 'btn text-remote-foreground-muted hover:bg-surface-hover hover:text-foreground';
const ON = 'btn bg-surface-hover text-foreground';

/** The shape of the official settings page that the section hooks into. */
const PAGE = `
<div data-testid="settings-page" data-active-section="general">
  <aside><nav aria-label="Settings"><div class="space-y-4">
    <div role="group" aria-labelledby="settings-sidebar-group-a" class="space-y-1">
      <div id="settings-sidebar-group-a" class="px-2.5 pb-1">General</div>
      <button data-settings-section-nav="general" aria-current="page" class="${ON}">
        <span class="ico"><svg viewBox="0 0 24 24"><path d="M1 1"/></svg></span>
        <span><span class="truncate">General</span></span>
      </button>
      <button data-settings-section-nav="agent" class="${OFF}"><span><span class="truncate">Agent</span></span></button>
    </div>
  </div></nav></aside>
  <section data-settings-content-frame="true"><div data-settings-panel-frame="true"><div>
    <main class="scroll"><div class="frame mx-auto px-4">native content</div></main>
  </div></div></section>
</div>`;

const DEFAULTS: RuntimeState = {
  flags: { 'patch-settings': true, demo: true },
  values: { 'demo.where': 'top', 'demo.count': 3, 'demo.name': 'x' },
};

const viewOf = (
  catalog: UnitCatalogEntry[],
  state: RuntimeState,
  secretsSet: string[] = [],
  problems: string[] = [],
): SettingsView => ({
  version: '0.1.0',
  catalog,
  state,
  secretsSet,
  problems,
});

/** Let pending promises and mutation observers run their callbacks. */
const settle = async (rounds = 6): Promise<void> => {
  for (let round = 0; round < rounds; round += 1) await Promise.resolve();
};

interface Harness {
  updateSettings: ReturnType<typeof vi.fn<PatchBridge['updateSettings']>>;
  setSecret: ReturnType<typeof vi.fn<PatchBridge['setSecret']>>;
  clearSecret: ReturnType<typeof vi.fn<PatchBridge['clearSecret']>>;
  getModelCatalog: ReturnType<typeof vi.fn<PatchBridge['getModelCatalog']>>;
  change: (state: RuntimeState) => void;
}

function mount(
  lang = 'en',
  modelCatalog: ModelCatalog = { providers: [] },
  catalog: UnitCatalogEntry[] = CATALOG,
  initial: RuntimeState = DEFAULTS,
): Harness {
  document.body.innerHTML = PAGE;
  document.documentElement.lang = lang;
  let state = { ...initial };
  let secrets: string[] = [];
  const listeners: Array<(state: RuntimeState) => void> = [];
  const apply = (next: SettingsView): SettingsView => {
    state = next.state;
    secrets = next.secretsSet;
    for (const listener of [...listeners]) listener(next.state);
    return next;
  };
  const updateSettings = vi.fn((patch: Parameters<PatchBridge['updateSettings']>[0]) =>
    Promise.resolve(
      apply(
        viewOf(
          catalog,
          {
            flags: { ...state.flags, ...patch.units } as RuntimeState['flags'],
            values: { ...state.values, ...patch.values } as RuntimeState['values'],
          },
          secrets,
        ),
      ),
    ),
  );
  const setSecret = vi.fn((key: string) => Promise.resolve(apply(viewOf(catalog, { ...state }, [key]))));
  const clearSecret = vi.fn(() => Promise.resolve(apply(viewOf(catalog, { ...state }, []))));
  const getModelCatalog = vi.fn(() => Promise.resolve(modelCatalog));
  const bridge: PatchBridge = {
    stateSync: () => ({ ...viewOf(catalog, state, secrets), flags: state.flags, values: state.values }),
    getSettings: () => Promise.resolve(viewOf(catalog, state, secrets)),
    updateSettings,
    setSecret,
    clearSecret,
    getModelCatalog,
    onStateChanged: (listener) => {
      listeners.push(listener);
      return () => void listeners.splice(listeners.indexOf(listener), 1);
    },
    requestSuggestion: () => Promise.resolve({ accepted: false, reason: 'test' }),
    cancelSuggestion: () => Promise.resolve(false),
    onSuggestionResult: () => () => undefined,
  };
  (globalThis as { zcodePatches?: PatchBridge }).zcodePatches = bridge;
  installRuntime('0.1.0', catalog, state);
  // Same order as the real renderer: the runtime unit relays state changes before any section sees them.
  bridge.onStateChanged((next) => globalThis.__zcodePatches?.apply(next));
  stops.push(startSection(bridge, '4.2.0'));
  return {
    updateSettings,
    setSecret,
    clearSecret,
    getModelCatalog,
    change: (next) => void apply(viewOf(catalog, next, secrets)),
  };
}

/** Section followers started by a test; each one is stopped after it. */
const stops: Array<() => void> = [];

/** The smallest bridge the payload entry accepts; it is never called in the tests that use it. */
const fakeBridge = (): PatchBridge => ({
  stateSync: () => ({ ...viewOf(CATALOG, DEFAULTS), flags: DEFAULTS.flags, values: DEFAULTS.values }),
  getSettings: () => Promise.resolve(viewOf(CATALOG, DEFAULTS)),
  updateSettings: (patch) => Promise.reject(new Error(`unexpected write ${JSON.stringify(patch)}`)),
  setSecret: () => Promise.reject(new Error('unexpected write')),
  clearSecret: () => Promise.reject(new Error('unexpected write')),
  getModelCatalog: () => Promise.resolve({ providers: [] }),
  onStateChanged: () => () => undefined,
  requestSuggestion: () => Promise.resolve({ accepted: false, reason: 'test' }),
  cancelSuggestion: () => Promise.resolve(false),
  onSuggestionResult: () => () => undefined,
});

const page = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="settings-page"]')!;
const navButton = (): HTMLButtonElement => page().querySelector<HTMLButtonElement>('[data-zp-settings-nav]')!;
const native = (id: string): HTMLButtonElement =>
  page().querySelector<HTMLButtonElement>(`[data-settings-section-nav="${id}"]`)!;
const field = (key: string): HTMLElement => page().querySelector<HTMLElement>(`[data-zp-setting="${key}"]`)!;
const feedback = (scope: string): string | null =>
  page().querySelector(`${scope} .zp-feedback`)?.textContent ?? null;
const click = (element: Element | null): void => {
  if (element) element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
};

describe('patch-settings build', () => {
  it('appends a guarded stylesheet and the payload to the renderer', async () => {
    const build = await buildFixture([runtime, patchSettings], { only: ['patch-settings'] });
    const css = build.files.get(RENDERER_CSS)!;
    const js = build.files.get(RENDERER_JS)!;
    expect(css).toContain('/*zcode-patches:patch-settings:begin*/');
    expect(css).toContain('html:not([data-zp-off~="patch-settings"]) .zp-panel{');
    expect(css).toContain('html:not([data-zp-off~="patch-settings"]) .zp-page{');
    expect(css).toContain('html:not([data-zp-off~="patch-settings"]) [data-zp-settings-panel]{');
    expect(css).toContain(
      'html:not([data-zp-off~="patch-settings"]) [data-zp-settings="open"] [data-zp-settings-panel]{',
    );
    expect(css).toContain(
      'html:not([data-zp-off~="patch-settings"]) [data-zp-settings="open"] [data-zp-native]{',
    );
    expect(css).toContain('var(--color-foreground)');
    expect(js).toContain('/*zcode-patches:patch-settings:begin*/');
    expect(js).toContain(`"clientVersion":"${build.manifest.clientVersion}"`);
    expect(build.manifest.units.find((unit) => unit.id === 'patch-settings')?.markers).toEqual({
      [RENDERER_CSS]: 2,
      [RENDERER_JS]: 2,
    });
  });

  it('leaves every other entry to the units that own it', async () => {
    const build = await buildFixture([runtime, patchSettings], { only: ['patch-settings'] }, clientFixture());
    const own = build.result.entries.filter((entry) => entry.units.includes('patch-settings'));
    expect(own.map((entry) => entry.entry).sort()).toEqual([RENDERER_CSS, RENDERER_JS].sort());
  });
});

describe('patch-settings section', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const stop of stops.splice(0)) stop();
    globalThis.__zcodePatches = undefined;
    delete (globalThis as { zcodePatches?: PatchBridge }).zcodePatches;
    document.body.innerHTML = '';
  });

  it('adds a sidebar group styled like the host and keeps the host content showing', () => {
    mount();
    const button = navButton();
    const group = button.parentElement!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-labelledby')).toBe('zp-settings-group-label');
    expect(group.className).toBe('space-y-1');
    expect(group.firstElementChild?.className).toBe('px-2.5 pb-1');
    expect(button.className).toBe(OFF);
    expect(button.getAttribute('aria-label')).toBe('Other');
    expect(button.querySelector('svg path')?.getAttribute('d')).toBe('M12 8v8M8 12h8');
    const panel = page().querySelector<HTMLElement>('[data-zp-settings-panel]')!;
    expect(panel.textContent).toContain('zcode-patches 0.1.0 · ZCode 4.2.0');
    expect(panel.querySelector('.frame')?.className).toContain('mx-auto');
    expect(panel.textContent).not.toContain('native content');
    expect(page().hasAttribute('data-zp-settings')).toBe(false);
    expect(native('general').className).toBe(ON);
  });

  it('follows the interface language', () => {
    mount('zh-CN');
    expect(navButton().getAttribute('aria-label')).toBe('其他');
    expect(page().querySelector('.zp-head h2')?.textContent).toBe('其他');
    expect(page().querySelector('.zp-unit-title')?.textContent).toBe('演示实验');
  });

  it('splits units into semantic sidebar pages and switches pages without closing', () => {
    const catalog = [
      'db-watch',
      'sidebar-appearance',
      'conversation-window',
      'longshot',
      'git-workbench',
      'env-browser',
      'demo',
    ].map(unitEntry);
    const state: RuntimeState = {
      flags: Object.fromEntries([['patch-settings', true], ...catalog.map((unit) => [unit.id, true])]),
      values: {},
    };
    mount('en', { providers: [] }, catalog, state);
    const buttons = [...page().querySelectorAll<HTMLButtonElement>('[data-zp-settings-nav]')];
    expect(buttons.map((button) => button.textContent)).toEqual([
      'General',
      'Interface',
      'Conversation',
      'Content',
      'Workspaces',
      'Environment',
      'Other',
    ]);
    expect(buttons.map((button) => button.getAttribute('data-zp-settings-page'))).toEqual([
      'general',
      'interface',
      'conversation',
      'content',
      'workspaces',
      'environment',
      'other',
    ]);
    const pageOf = (id: string): HTMLElement =>
      page().querySelector<HTMLElement>(`[data-zp-settings-page-content="${id}"]`)!;
    const unitsOf = (id: string): Array<string | null> =>
      Array.from(pageOf(id).querySelectorAll('[data-zp-unit]'), (element) =>
        element.getAttribute('data-zp-unit'),
      );
    expect(unitsOf('general')).toEqual(['db-watch']);
    expect(unitsOf('interface')).toEqual(['sidebar-appearance']);
    expect(unitsOf('conversation')).toEqual(['conversation-window']);
    expect(unitsOf('content')).toEqual(['longshot']);
    expect(unitsOf('workspaces')).toEqual(['git-workbench']);
    expect(unitsOf('environment')).toEqual(['env-browser']);
    expect(unitsOf('other')).toEqual(['demo']);
    expect(pageOf('general').hidden).toBe(false);
    for (const id of ['interface', 'conversation', 'content', 'workspaces', 'environment', 'other']) {
      expect(pageOf(id).hidden).toBe(true);
    }

    click(buttons[1]!);
    expect(page().getAttribute('data-zp-settings')).toBe('open');
    expect(buttons[1]!.className).toBe(ON);
    expect(buttons[1]!.getAttribute('aria-current')).toBe('page');
    expect(buttons[0]!.className).toBe(OFF);
    expect(pageOf('general').hidden).toBe(true);
    expect(pageOf('interface').hidden).toBe(false);
    expect(page().querySelector('.zp-head h2')?.textContent).toBe('Interface');

    click(buttons[2]!);
    expect(page().getAttribute('data-zp-settings')).toBe('open');
    expect(buttons[2]!.className).toBe(ON);
    expect(buttons[1]!.className).toBe(OFF);
    expect(buttons[1]!.hasAttribute('aria-current')).toBe(false);
    expect(pageOf('interface').hidden).toBe(true);
    expect(pageOf('conversation').hidden).toBe(false);
    expect(page().querySelector('.zp-head h2')?.textContent).toBe('Conversation');

    click(native('agent'));
    expect(page().hasAttribute('data-zp-settings')).toBe(false);
    expect(buttons.every((button) => button.className === OFF)).toBe(true);
    expect(buttons.some((button) => button.hasAttribute('aria-current'))).toBe(false);
    expect(native('general').className).toBe(ON);
    expect(native('general').getAttribute('aria-current')).toBe('page');
  });

  it('opens on click, parks the active host button, and restores it when a host section is chosen', () => {
    mount();
    click(navButton());
    expect(page().getAttribute('data-zp-settings')).toBe('open');
    expect(navButton().className).toBe(ON);
    expect(navButton().getAttribute('aria-current')).toBe('page');
    expect(native('general').className).toBe(OFF);
    expect(native('general').hasAttribute('aria-current')).toBe(false);

    click(native('agent'));
    expect(page().hasAttribute('data-zp-settings')).toBe(false);
    expect(navButton().className).toBe(OFF);
    expect(native('general').className).toBe(ON);
    expect(native('general').getAttribute('aria-current')).toBe('page');
  });

  it('closes when the host switches section by itself', async () => {
    mount();
    click(navButton());
    native('general').className = OFF;
    native('general').removeAttribute('aria-current');
    native('agent').className = ON;
    native('agent').setAttribute('aria-current', 'page');
    page().setAttribute('data-active-section', 'agent');
    await settle();
    expect(page().hasAttribute('data-zp-settings')).toBe(false);
    expect(native('agent').className).toBe(ON);
    expect(native('general').className).toBe(OFF);
  });

  it('renders every unit with a switch and shows its settings only while it is on', async () => {
    const { updateSettings } = mount();
    click(navButton());
    const unit = page().querySelector<HTMLElement>('[data-zp-unit="demo"]')!;
    expect(unit.querySelector('h3')?.textContent).toBe('DemoExperimental');
    const fields = unit.querySelector<HTMLElement>('.zp-fields')!;
    expect(fields.hidden).toBe(false);
    expect(
      Array.from(fields.querySelectorAll('[data-zp-setting]'), (item) =>
        item.getAttribute('data-zp-setting'),
      ),
    ).toEqual([
      'demo.where',
      'demo.count',
      'demo.name',
      'demo.token',
      'demo.provider',
      'demo.model',
      'demo.level',
    ]);
    const control = unit.querySelector<HTMLButtonElement>('.zp-action [role="switch"]')!;
    expect(control.getAttribute('aria-checked')).toBe('true');
    click(control);
    expect(updateSettings).toHaveBeenLastCalledWith({ units: { demo: false } });
    await settle();
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(fields.hidden).toBe(true);
  });

  it('writes select, number, text and default values back', async () => {
    const { updateSettings } = mount();
    click(navButton());

    const select = field('demo.where').querySelector<HTMLSelectElement>('select')!;
    select.value = 'bottom';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(updateSettings).toHaveBeenLastCalledWith({ values: { 'demo.where': 'bottom' } });
    expect(feedback('[data-zp-setting="demo.where"]')).toBe('Saved');

    const count = field('demo.count').querySelector<HTMLInputElement>('input')!;
    count.value = '7';
    count.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(updateSettings).toHaveBeenLastCalledWith({ values: { 'demo.count': 7 } });

    const name = field('demo.name').querySelector<HTMLInputElement>('input')!;
    name.value = 'y';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(300);
    expect(updateSettings).not.toHaveBeenCalledWith({ values: { 'demo.name': 'y' } });
    await vi.advanceTimersByTimeAsync(400);
    await settle();
    expect(updateSettings).toHaveBeenLastCalledWith({ values: { 'demo.name': 'y' } });

    const reset = Array.from(field('demo.name').querySelectorAll('button'), (button) => button)[0]!;
    expect(reset.hidden).toBe(false);
    click(reset);
    await settle();
    expect(updateSettings).toHaveBeenLastCalledWith({ values: { 'demo.name': 'x' } });
    expect(reset.hidden).toBe(true);
  });

  it('fills dynamic model selects from the catalog and clears dependent choices', async () => {
    const { updateSettings } = mount('en', {
      providers: [
        {
          providerId: 'p1',
          providerName: 'Provider One',
          models: [
            { modelId: 'm1', reasoningLevels: ['low', 'high'] },
            { modelId: 'm2', reasoningLevels: [] },
          ],
        },
        { providerId: 'p2', models: [{ modelId: 'm3', reasoningLevels: ['max'] }] },
      ],
    });
    click(navButton());
    await settle();
    const provider = field('demo.provider').querySelector<HTMLSelectElement>('select')!;
    expect(Array.from(provider.options, (item) => [item.value, item.textContent])).toEqual([
      ['', 'Choose…'],
      ['p1', 'Provider One (p1)'],
      ['p2', 'p2'],
    ]);

    provider.value = 'p1';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(updateSettings).toHaveBeenLastCalledWith({
      values: { 'demo.provider': 'p1', 'demo.model': '', 'demo.level': '' },
    });

    const model = field('demo.model').querySelector<HTMLSelectElement>('select')!;
    expect(Array.from(model.options, (item) => item.value)).toEqual(['', 'm1', 'm2']);
    model.value = 'm1';
    model.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(updateSettings).toHaveBeenLastCalledWith({
      values: { 'demo.model': 'm1', 'demo.level': '' },
    });
    const level = field('demo.level').querySelector<HTMLSelectElement>('select')!;
    expect(Array.from(level.options, (item) => [item.value, item.textContent])).toEqual([
      ['', 'None'],
      ['low', 'low'],
      ['high', 'high'],
    ]);
  });

  it('treats a secret as write-only', async () => {
    const { setSecret, clearSecret } = mount();
    click(navButton());
    const token = field('demo.token');
    const input = token.querySelector<HTMLInputElement>('input')!;
    const [save, clear] = Array.from(token.querySelectorAll('button'), (button) => button);
    expect(input.type).toBe('password');
    expect(clear!.disabled).toBe(true);
    expect(token.querySelector('.zp-tag')?.textContent).toBe('Not set');

    input.value = 's3cret';
    click(save!);
    await settle();
    expect(setSecret).toHaveBeenCalledWith('demo.token', 's3cret');
    expect(input.value).toBe('');
    expect(token.textContent).not.toContain('s3cret');
    expect(token.querySelector('.zp-tag')?.textContent).toBe('Set');
    expect(clear!.disabled).toBe(false);

    click(clear!);
    await settle();
    expect(clearSecret).toHaveBeenCalledWith('demo.token');
    expect(token.querySelector('.zp-tag')?.textContent).toBe('Not set');
  });

  it('shows the reason when a write is refused', async () => {
    const { updateSettings } = mount();
    updateSettings.mockRejectedValueOnce(
      new Error("Error invoking remote method 'zp:update-settings': Error: unknown unit demo"),
    );
    click(navButton());
    click(page().querySelector('[data-zp-unit="demo"] .zp-action [role="switch"]'));
    await settle();
    expect(feedback('[data-zp-unit="demo"]')).toBe('unknown unit demo');
    expect(page().querySelector('[data-zp-unit="demo"] .zp-feedback')?.getAttribute('data-state')).toBe(
      'error',
    );
  });

  it('follows state pushed from elsewhere and lists file problems', () => {
    const { change } = mount();
    click(navButton());
    expect(field('demo.count').querySelector<HTMLInputElement>('input')!.value).toBe('3');
    change({ flags: DEFAULTS.flags, values: { ...DEFAULTS.values, 'demo.count': 5 } });
    expect(field('demo.count').querySelector<HTMLInputElement>('input')!.value).toBe('5');
    expect(page().querySelector<HTMLElement>('.zp-problems')!.hidden).toBe(true);
  });

  it('removes itself when the unit is switched off', async () => {
    const { change } = mount();
    click(navButton());
    change({ ...DEFAULTS, flags: { ...DEFAULTS.flags, 'patch-settings': false } });
    await settle();
    expect(page().querySelector('[data-zp-settings-nav]')).toBeNull();
    expect(page().querySelector('[data-zp-settings-panel]')).toBeNull();
    expect(page().querySelector('main')?.hasAttribute('data-zp-native')).toBe(false);
    expect(page().hasAttribute('data-zp-settings')).toBe(false);
    expect(native('general').className).toBe(ON);
  });

  it('starts from the payload entry when the bridge and the runtime are present', () => {
    document.body.innerHTML = PAGE;
    installRuntime('0.1.0', CATALOG, DEFAULTS);
    (globalThis as { zcodePatches?: PatchBridge }).zcodePatches = fakeBridge();
    // `appendPayload` always calls `(host, data)`, even when a unit declares no host names.
    settingsPayload(undefined, { clientVersion: '4.2.0' });
    expect(page().querySelector('[data-zp-settings-nav]')).not.toBeNull();
    // The entry follows the page for the rest of the session, so the test only checks that it started.
    settingsPayload(undefined, { clientVersion: '4.2.0' });
    expect(page().querySelector('[data-zp-settings-panel]')).not.toBeNull();
  });

  it('leaves the page alone without the settings bridge', () => {
    document.body.innerHTML = PAGE;
    settingsPayload(undefined, { clientVersion: '4.2.0' });
    expect(page().querySelector('[data-zp-settings-nav]')).toBeNull();
  });
});
