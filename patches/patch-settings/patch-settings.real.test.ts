import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { patchSettings } from './patch.js';

real('patch-settings unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([patchSettings]);
    // The build pulls in `runtime` because the section needs the bridge.
    expect(build.manifest.units.map((unit) => unit.id)).toContain('patch-settings');
    const paths = build.manifest.entries.map((entry) => entry.path);
    expect(paths.some((path) => /^\/out\/renderer\/assets\/styles-[\w-]+\.css$/.test(path))).toBe(true);
    expect(paths.some((path) => /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(path))).toBe(true);
  }, 120_000);
});
