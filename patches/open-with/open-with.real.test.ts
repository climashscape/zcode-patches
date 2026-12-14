import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { openWith } from './patch.js';

real('open-with unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([openWith]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'open-with']);
    expect(build.manifest.units[1]!.markers).toEqual({ '/out/main/index.js': 8 });
    const main = build.entries.get('/out/main/index.js')!;
    expect(main).toContain('globalThis.__zcodePatchesOpenWith?.apps?.()??');
    expect(main).toContain('globalThis.__zcodePatchesOpenWith?.matching?.(');
    expect(main).toContain('globalThis.__zcodePatchesOpenWith?.baseApps?.()');
    expect(main).toContain('/*zcode-patches:open-with:begin*/');
  }, 120_000);
});
