import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { markdownObsidian } from './patch.js';

const ID = 'markdown-obsidian';

real(`${ID} unit on the installed client`, () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([markdownObsidian]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const entry = build.manifest.entries.find((item) =>
      /\/renderer\/assets\/styles-[\w-]+\.js$/.test(item.path),
    );
    expect(entry).toBeDefined();
    const renderer = build.entries.get(entry!.path)!;
    // Twelve call-site rewrites plus the payload's begin/end pair.
    expect(renderer.split(`zcode-patches:${ID}`).length - 1).toBe(14);
    expect(renderer).toContain('globalThis.__zcodePatchesMd');
    expect(renderer).toContain('onOpenCodeViewer:__zpMdDoc');
    expect(renderer).toContain('markdownBasePath:__zpMdBase');
    expect(renderer).toContain(`/*zcode-patches:${ID}:begin*/`);
    expect(renderer).toContain(`/*zcode-patches:${ID}:end*/`);
  }, 120_000);
});
