import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { envKernel } from '../env-kernel/patch.js';
import { envBrowser } from './patch.js';

const MAIN_ENTRY = '/out/main/index.js';
const PRELOAD_ENTRY = '/out/preload/index.cjs';

real('env-browser unit on the installed client', () => {
  it('builds and verifies with the environment kernel dependency', async () => {
    const build = await buildReal([envKernel, envBrowser]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'env-kernel', 'env-browser']);
    const rendererEntry = build.manifest.entries
      .map((entry) => entry.path)
      .find((path) => /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(path))!;
    const record = build.manifest.units.find((unit) => unit.id === 'env-browser')!;
    expect(record.markers[MAIN_ENTRY]).toBeGreaterThanOrEqual(2);
    expect(record.markers[PRELOAD_ENTRY]).toBe(2);
    expect(record.markers[rendererEntry]).toBe(14);
    const main = build.entries.get(MAIN_ENTRY)!;
    expect(main).toContain('zcode-patches:env-browser:begin');
    expect(main).toContain('__zcodeEnvBrowser');
    expect(main).toContain('"launcher":true');
    expect(main).toContain('browserMainCode');
    const preload = build.entries.get(PRELOAD_ENTRY)!;
    expect(preload).toContain('zcodeEnvBrowserApp');
    expect(preload).toContain('reportSidePane');
    expect(preload).toContain('openSessionHere');
    const renderer = build.entries.get(rendererEntry)!;
    expect(renderer).toContain('__zcodeEnvBrowserRenderer?.reportSidePane?.(');
    expect(renderer).toContain('__zcodeEnvBrowserRenderer?.setSidePaneUrls?.(');
    expect(renderer).toContain('env-apps-sidebar-open');
    expect(renderer).toContain('env-apps-browser-row');
    expect(renderer).toContain('onOpenSessionRequest');
    expect(renderer).toContain('__zcodeEnvAppsShowChat');
    expect(renderer).toContain('启动台');
    expect(renderer).toContain('env-apps-launchpad');
    expect(renderer).toContain('ZCode Browser');
    expect(renderer).toContain('打开 ZCode Browser');
    expect(renderer).not.toContain('打开独立浏览器');
    expect(renderer).toContain('globalThis.__zcodePatches?.flags?.[`env-browser`]===true');
    expect(renderer).toContain('flags?.[`env-browser`]===true');
  }, 180_000);
});
