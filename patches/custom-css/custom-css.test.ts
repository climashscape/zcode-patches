// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';

import { installRuntime } from '../../src/payload-kit/flags.js';
import type { UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { RENDERER_JS, buildFixture } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import payload from './payload/style.js';
import { customCss } from './patch.js';

const CATALOG: UnitCatalogEntry[] = [runtime, customCss].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

const style = (): HTMLStyleElement | null =>
  document.getElementById('zp-custom-css') as HTMLStyleElement | null;

const boot = (text: string, enabled: boolean): void => {
  installRuntime('test', CATALOG, {
    flags: { runtime: true, 'custom-css': enabled },
    values: { 'custom-css.text': text },
  });
  payload();
};

afterEach(() => {
  style()?.remove();
  globalThis.__zcodePatches = undefined;
});

describe('custom-css build', () => {
  it('appends its payload to the renderer', async () => {
    const build = await buildFixture([runtime, customCss], { only: ['custom-css'] });
    const own = build.result.entries.filter((entry) => entry.units.includes('custom-css'));
    expect(own.map((entry) => entry.entry)).toEqual([RENDERER_JS]);
    expect(build.files.get(RENDERER_JS)).toContain('/*zcode-patches:custom-css:begin*/');
    expect(build.files.get(RENDERER_JS)).toContain('zp-custom-css');
  });
});

describe('custom-css payload', () => {
  it('injects the text when the unit is on and removes it when off', () => {
    boot('.a{color:red}', true);
    expect(style()?.textContent).toBe('.a{color:red}');
    boot('.b{color:blue}', false);
    expect(style()).toBeNull();
  });

  it('does nothing without text', () => {
    boot('   ', true);
    expect(style()).toBeNull();
  });

  it('follows later changes from the settings page', () => {
    boot('.a{color:red}', true);
    globalThis.__zcodePatches?.apply({
      flags: { runtime: true, 'custom-css': true },
      values: { 'custom-css.text': '.c{margin:0}' },
    });
    expect(style()?.textContent).toBe('.c{margin:0}');
    globalThis.__zcodePatches?.apply({
      flags: { runtime: true, 'custom-css': false },
      values: { 'custom-css.text': '.c{margin:0}' },
    });
    expect(style()).toBeNull();
  });
});
