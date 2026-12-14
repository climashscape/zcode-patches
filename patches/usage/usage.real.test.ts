import { expect, it } from 'vitest';

import { MAIN } from '../../test/helpers/client.js';
import { buildReal, real } from '../../test/helpers/real.js';
import { usage } from './patch.js';

real('usage unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([usage]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'usage']);
    const paths = build.manifest.entries.map((entry) => entry.path);
    const rendererJs = paths.find((path) => /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(path))!;
    const rendererCss = paths.find((path) => /^\/out\/renderer\/assets\/styles-[\w-]+\.css$/.test(path))!;
    expect(build.manifest.units.find((unit) => unit.id === 'usage')!.markers).toEqual({
      [MAIN]: 2,
      [rendererJs]: 2,
      [rendererCss]: 2,
    });

    const main = build.entries.get(MAIN)!;
    expect(main).toContain('/*zcode-patches:usage:begin*/');
    expect(main).toMatch(/[A-Za-z_$][\w$]*\(import\.meta\.url\)/);
    const renderer = build.entries.get(rendererJs)!;
    expect(renderer).toContain('__zpUsagePush');
    const css = build.entries.get(rendererCss)!;
    expect(css).toContain('html:not([data-zp-off~="usage"]) #zp-usage-panel');
  }, 120_000);
});
