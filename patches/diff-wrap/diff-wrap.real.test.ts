import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { diffWrap } from './patch.js';

const ID = 'diff-wrap';
const FLAG = 'globalThis.__zcodePatches?.flags?.["diff-wrap"]!==false';

real(`${ID} unit on the installed client`, () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([diffWrap]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual([ID]);
    expect(build.manifest.entries.map((entry) => entry.path)).toEqual([
      expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
    ]);
    const renderer = build.entries.get(
      build.manifest.entries.find((entry) => /\/renderer\/.*\.js$/.test(entry.path))!.path,
    )!;
    // Two rewrites, each carrying one marker.
    expect(renderer.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    expect(renderer).toMatch(
      new RegExp(
        `function (?<viewer>[\\w$]+)\\((?<props>[\\w$]+)\\)\\{let zpWrap=([\\w$]+)\\(\\k<props>=>\\k<props>\\.codePreviewSettings\\.wrapLongLines\\)&&${escape(FLAG)},[\\w$]+=[\\w$]+\\(\\k<props>\\),\\{options:[\\w$]+,disableWorkerPool:[\\w$]+=!1,`,
      ),
    );
    expect(renderer).toContain('overflow:zpWrap?`wrap`:`scroll`');
    expect(renderer).not.toContain('overflow:`scroll`');
  }, 120_000);
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
