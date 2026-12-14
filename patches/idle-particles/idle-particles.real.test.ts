import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { idleParticles } from './patch.js';

real('idle-particles on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([idleParticles]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'idle-particles']);
    const own = build.manifest.units[1]!.markers;
    const renderer = Object.keys(own)[0]!;
    expect(renderer).toMatch(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/);
    expect(own[renderer]).toBe(1);
    const text = build.entries.get(renderer)!;
    expect(text).toMatch(
      /if\(\w+=window\.requestAnimationFrame\(\w+\),\(globalThis\.__zcodePatches\?\.flags\?\.\["idle-particles"\]!==false\)&&document\.visibilityState!==`visible`\)return;if\(\w+-\w+<\w+\)return;\/\*zcode-patches:idle-particles\*\//,
    );
  }, 120_000);
});
