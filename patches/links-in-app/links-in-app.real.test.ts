import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { linksInApp } from './patch.js';

real('links-in-app on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([linksInApp]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'links-in-app']);
    const own = build.manifest.units[1]!.markers;
    const renderer = Object.keys(own)[0]!;
    expect(renderer).toMatch(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/);
    expect(own[renderer]).toBe(1);
    const text = build.entries.get(renderer)!;
    expect(text.split('/*zcode-patches:links-in-app*/').length - 1).toBe(1);
    expect(text).toMatch(
      /function \w+\((\w+)\)\{return \1\.forceExternal\?`external-browser`:\(globalThis\.__zcodePatches\?\.flags\?\.\["links-in-app"\]!==false&&\/\^https\?:\/i\.test\(\1\.href\)\)\?`app-browser`:\1\.forceInApp\|\|\w+\(\1\.href\)\?`app-browser`:`external-browser`\}\/\*zcode-patches:links-in-app\*\//,
    );
  }, 120_000);
});
