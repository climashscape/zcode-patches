import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { runtime } from './patch.js';

real('runtime unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([runtime]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime']);
    expect(build.manifest.entries.map((entry) => entry.path).sort()).toEqual([
      '/out/host/index.js',
      '/out/main/index.js',
      '/out/preload/index.cjs',
      expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
    ]);
  }, 120_000);
});
