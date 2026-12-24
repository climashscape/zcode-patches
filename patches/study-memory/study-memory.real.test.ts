import { expect, it } from 'vitest';

import { CLI_ENTRY } from '../../src/engine/unit.js';
import { buildReal, real } from '../../test/helpers/real.js';
import { studyMemory } from './patch.js';

const ID = 'study-memory';

real(`${ID} unit on the installed client`, () => {
  it('builds every anchor and passes archive and CLI verification', async () => {
    const build = await buildReal([studyMemory]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    expect(build.manifest.cli?.units.map((unit) => unit.id)).toEqual([ID]);

    const rendererPath = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry.path),
    )?.path;
    expect(rendererPath).toBeDefined();
    const renderer = build.entries.get(rendererPath!)!;
    expect(renderer).toContain('"data-zp-study-path":');
    expect(renderer).toContain('"data-zp-study-memory":`true`');
    expect(renderer).toContain('zcode-patches:study-memory');
    const cssPath = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.css$/.test(entry.path),
    )?.path;
    expect(cssPath).toBeDefined();
    const css = build.entries.get(cssPath!) ?? '';
    expect(css).toContain('data-zp-study-memory');

    const main = build.entries.get('/out/main/index.js')!;
    expect(main).toContain('zp:study:recall');
    expect(main).toContain('study-memory');
    const preload = build.entries.get('/out/preload/index.cjs')!;
    expect(preload).toContain('zcodeStudy');
    const cli = build.entries.get(CLI_ENTRY)!;
    expect(cli).toContain('globalThis.__zcodePatchesStudy?.prompt?.');
    expect(cli).toContain('globalThis.__zcodePatchesStudy?.postTool?.');
    expect(cli).toContain('globalThis.__zcodePatchesStudy?.stop?.');
    expect(cli).toContain('zcode-patches:study-memory');
  }, 120_000);
});
