import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi, type RuntimeState } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import {
  buildFixture,
  clientFixture,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import offsetsPayload from './payload/offsets.js';
import { QUICK_ACTION_OFFSETS } from './offsets.js';
import { sidebarAppearance } from './patch.js';

const MARKER = 'zcode-patches:sidebar-appearance';
const GUARD = 'html:not([data-zp-off~="sidebar-appearance"])';

const WIDTH_GEOMETRY =
  'var J7n=800,Y7n=4,X7n=264,I7=264,Z7n=.5,Q7n=`zcode:workspace-shell:sidebar-width-px`;\n';

function fixture() {
  return withFile(clientFixture(), RENDERER_JS, `const a=1;\n${WIDTH_GEOMETRY}export{a};\n`);
}

const CATALOG: UnitCatalogEntry[] = [runtime, sidebarAppearance].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function state(units: Record<string, boolean>, values: Record<string, JsonValue>): RuntimeState {
  return computeState(units, values, CATALOG);
}

/** A runtime object as the renderer builds it, from switches and values the user may have stored. */
function install(units: Record<string, boolean>, values: Record<string, JsonValue>): RuntimeApi {
  return installRuntime('test', CATALOG, state(units, values));
}

/** A page for the payload to style; returns the custom properties currently on <html>. */
function page(): { variables(): Record<string, string> } {
  const window = new Window();
  vi.stubGlobal('document', window.document);
  const style = (): string => window.document.documentElement.getAttribute('style') ?? '';
  return {
    variables: () =>
      Object.fromEntries(
        style()
          .split(';')
          .map((declaration) => declaration.split(':').map((part) => part.trim()))
          .filter(([name]) => name?.startsWith('--zp-')),
      ),
  };
}

async function build(): Promise<Map<string, string>> {
  const result = await buildFixture(
    [runtime, sidebarAppearance],
    { only: ['sidebar-appearance'] },
    fixture(),
  );
  return result.files;
}

describe('sidebar-appearance build', () => {
  it('appends a guarded stylesheet and the offsets payload', async () => {
    const files = await build();
    const sheet = files.get(RENDERER_CSS)!;
    expect(sheet.split(`/*${MARKER}:begin*/`).length - 1).toBe(1);
    expect(sheet.split(`/*${MARKER}:end*/`).length - 1).toBe(1);
    // The block starts where the official stylesheet ends.
    expect(sheet.indexOf('.a{color:red}')).toBeLessThan(sheet.indexOf(`/*${MARKER}:begin*/`));
    expect(sheet).toMatch(
      new RegExp(
        `${escapeRegex(GUARD)}\\.platform-linux-desktop \\[data-testid="task-new-button"\\]\\s*\\{\\s*position: fixed !important;`,
      ),
    );
    expect(files.get(RENDERER_JS)).toContain(`/*${MARKER}:begin*/`);
    expect(sheet).toContain('[data-testid="env-apps-sidebar-open"]');
    expect(sheet).toContain('var(--zp-sidebar-env-apps-left, 260px)');
  });

  it('widens the default and minimum sidebar only while both units are enabled', async () => {
    const bundle = (await build()).get(RENDERER_JS)!;
    const flag = 'globalThis.__zcodePatches?.flags?.["sidebar-appearance"]!==false';
    const envBrowser =
      '(globalThis.__zcodePatches?.flags?.[`env-browser`]===true||window.zcodePatches?.flags?.[`env-browser`]===true)';
    expect(bundle).toContain('J7n=800,Y7n=4,');
    expect(bundle.split(`=(${flag}&&${envBrowser}?300:264)`).length - 1).toBe(2);
    expect(bundle).toContain('Q7n=`zcode:workspace-shell:sidebar-width-px`');
  });

  it('stops when the renderer stylesheet or bundle is missing', async () => {
    const files = clientFixture();
    await expect(
      buildFixture(
        [runtime, sidebarAppearance],
        {},
        files.filter((file) => file.path !== RENDERER_CSS),
      ),
    ).rejects.toMatchObject({ code: 'target-missing' });
    await expect(
      buildFixture(
        [runtime, sidebarAppearance],
        {},
        files.filter((file) => file.path !== RENDERER_JS),
      ),
    ).rejects.toMatchObject({ code: 'target-missing' });
  });

  it('stops on a stylesheet that does not close', async () => {
    const broken: typeof sidebarAppearance = {
      ...sidebarAppearance,
      apply: (ctx) => void ctx.appendCss('.platform-linux-desktop .x{color:red'),
    };
    await expect(buildFixture([runtime, broken], { only: ['sidebar-appearance'] })).rejects.toMatchObject({
      code: 'css-unbalanced',
    });
  });
});

describe('sidebar-appearance switch', () => {
  afterEach(() => {
    globalThis.__zcodePatches = undefined;
    vi.unstubAllGlobals();
  });

  it('guards every rule of the stylesheet with the unit switch', async () => {
    const block = (await build())
      .get(RENDERER_CSS)!
      .split(`/*${MARKER}:begin*/`)[1]!
      .split(`/*${MARKER}:end*/`)[0]!
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...block.matchAll(/(?:^|\})([^{}]*)\{/g)].map((match) =>
      match[1]!.split(',').map((part) => part.replace(/\s+/g, ' ').trim()),
    );
    expect(selectors.length).toBeGreaterThan(8);
    for (const rule of selectors) {
      for (const selector of rule) {
        const scoped =
          selector.startsWith(`${GUARD} `) || selector.startsWith(`${GUARD}.platform-linux-desktop`);
        expect(scoped, selector).toBe(true);
      }
    }
  });

  it('reads the offsets from the settings and drops them while the unit is off', () => {
    const dom = page();
    install({ 'sidebar-appearance': true }, {});
    offsetsPayload();
    expect(dom.variables()).toEqual({
      '--zp-sidebar-top': '12px',
      '--zp-sidebar-new-left': '120px',
      '--zp-sidebar-new-width': '64px',
      '--zp-sidebar-automations-left': '188px',
      '--zp-sidebar-plugins-left': '224px',
      '--zp-sidebar-env-apps-left': '260px',
    });
    globalThis.__zcodePatches?.apply(state({ 'sidebar-appearance': false }, {}));
    expect(dom.variables()).toEqual({});
    globalThis.__zcodePatches?.apply(
      state(
        { 'sidebar-appearance': true },
        { 'sidebar-appearance.top': 20, 'sidebar-appearance.pluginsLeft': 999 },
      ),
    );
    // Out-of-range values are clamped by the runtime, not by the payload.
    expect(dom.variables()).toMatchObject({
      '--zp-sidebar-top': '20px',
      '--zp-sidebar-plugins-left': '600px',
    });
  });

  it('falls back to the shipped offsets when no runtime object exists in the page', () => {
    const dom = page();
    offsetsPayload();
    expect(Object.keys(dom.variables())).toHaveLength(6);
    expect(dom.variables()['--zp-sidebar-new-left']).toBe('120px');
  });

  it('declares one setting per offset, with the shipped value as default', async () => {
    expect(sidebarAppearance.settings?.map((setting) => [setting.key, setting.default])).toEqual([
      ['sidebar-appearance.top', 12],
      ['sidebar-appearance.newLeft', 120],
      ['sidebar-appearance.newWidth', 64],
      ['sidebar-appearance.automationsLeft', 188],
      ['sidebar-appearance.pluginsLeft', 224],
      ['sidebar-appearance.envAppsLeft', 260],
    ]);
    // The stylesheet reads the same fallbacks, so a page without the payload keeps the shipped layout.
    const sheet = (await build()).get(RENDERER_CSS)!;
    for (const { variable, fallback } of QUICK_ACTION_OFFSETS) {
      expect(sheet).toContain(`var(${variable}, ${fallback}px)`);
    }
    // The optical shift only targets the quick-action buttons; a bare icon selector would move every other sidebar icon.
    expect(sheet).not.toContain('.bg-sidebar button svg:not([class*="size-"])');
  });
});

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
