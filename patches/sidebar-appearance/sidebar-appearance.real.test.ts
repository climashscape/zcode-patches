import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { sidebarAppearance } from './patch.js';

real('sidebar-appearance on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([sidebarAppearance]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'sidebar-appearance']);
    const own = build.manifest.units[1]!.markers;
    const keys = Object.keys(own);
    expect(keys).toHaveLength(2);
    expect(keys).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.css$/),
        expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
      ]),
    );
    const sheetPath = Object.keys(own).find((path) => path.endsWith('.css'))!;
    expect(own[sheetPath]).toBe(2);
    expect(own[Object.keys(own).find((path) => path.endsWith('.js'))!]).toBe(3);
    const sheet = build.entries.get(sheetPath)!;
    // Every selector this unit tests against still exists in the 4.2.0 renderer.
    const bundle = build.entries.get(Object.keys(own).find((path) => path.endsWith('.js'))!)!;
    for (const testId of [
      'task-new-button',
      'automations-open',
      'plugin-store-sidebar-open',
      'sidebar-primary-navigation',
      'sidebar-task-list-region',
    ]) {
      expect(bundle, testId).toContain(testId);
    }
    // html-qualified selectors join the guard on the same element (no descendant
    // space); compare whitespace-insensitively to assert that compound form.
    const compactSheet = sheet.replace(/\s+/g, '');
    expect(compactSheet).toContain(
      'html:not([data-zp-off~="sidebar-appearance"]).platform-linux-desktop[data-testid="task-new-button"]',
    );
    expect(compactSheet).toContain('[data-testid="env-apps-sidebar-open"]');
    const flag = 'globalThis.__zcodePatches?.flags?.["sidebar-appearance"]!==false';
    const envBrowser =
      '(globalThis.__zcodePatches?.flags?.[`env-browser`]===true||window.zcodePatches?.flags?.[`env-browser`]===true)';
    expect(bundle.split(`=(${flag}&&${envBrowser}?300:264)`).length - 1).toBe(2);
  }, 120_000);
});
