import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { MAIN } from '../../test/helpers/client.js';
import { iconFill } from './patch.js';

const ID = 'icon-fill';

real(`${ID} unit on the installed client`, () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([iconFill]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    // Five call-site markers plus the payload's begin/end pair.
    expect(build.manifest.units.find((unit) => unit.id === ID)?.markers).toEqual({ [MAIN]: 7 });
    expect(build.manifest.entries.map((entry) => entry.path).sort()).toEqual(
      [
        MAIN,
        '/out/host/index.js',
        '/out/preload/index.cjs',
        expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
      ].sort(),
    );
    const main = build.entries.get(MAIN)!;
    expect(main.split(`zcode-patches:${ID}`).length - 1).toBe(7);
    // Five inlined lookups plus the file name in the payload data.
    expect(main.match(/icon-fill-[0-9a-f]{12}\.png/g)).toHaveLength(6);
    expect(main).toContain(`/*zcode-patches:${ID}:begin*/`);
    expect(main).toContain(`/*zcode-patches:${ID}:end*/`);
    expect(main).not.toContain('icon_windows.png"):xt(process.resourcesPath');
  }, 120_000);
});
