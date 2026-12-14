import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { longshot } from './patch.js';

real('longshot unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([longshot]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'longshot']);
    const markers = build.manifest.units[1]!.markers;
    const entries = Object.keys(markers).sort();
    expect(entries).toEqual(
      expect.arrayContaining([
        '/out/main/index.js',
        '/out/preload/index.cjs',
        expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.css$/),
        expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
      ]),
    );
    for (const count of Object.values(markers)) expect(count).toBe(2);
    const renderer = entries.find((entry) => entry.endsWith('.js') && entry.includes('/renderer/'))!;
    const text = build.entries.get(renderer)!;
    expect(text).toContain('/*zcode-patches:longshot:begin*/');
    expect(text).toContain('zcodeLongshot');
    expect(text).toContain('zp-longshot-bar');
    const main = build.entries.get('/out/main/index.js')!;
    expect(main).toContain('zp:longshot-capture');
  }, 180_000);
});
