import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { toolGroupsExpanded } from './patch.js';

const ID = 'tool-groups-expanded';
const FLAG = 'globalThis.__zcodePatches?.flags?.["tool-groups-expanded"]!==false';
const KEEP = 'globalThis.__zcodePatches?.values?.["tool-groups-expanded.keep-open"]===true';

/** The component signature plus the rewritten state; everything after it is untouched. */
const REWRITTEN =
  `function [\\w$]+\\(\\{summary:[\\w$]+,children:[\\w$]+,contentKey:[\\w$]+,refreshVersion:[\\w$]+,` +
  `statistics:[\\w$]+,statisticsIcon:[\\w$]+,collapsedStatistics:[\\w$]+,lastRowId:[\\w$]+,hasActiveItem:[\\w$]+\\}\\)` +
  `\\{let\\[zpOpenState,([\\w$]+)\\]=\\(0,([\\w$]+)\\.useState\\)\\(${escape(FLAG)}\\?!0:!1\\),` +
  `([\\w$]+)=\\(${escape(FLAG)}&&${escape(KEEP)}\\)\\?!0:zpOpenState` +
  `(?:/\\*zcode-patches:[\\w-]+\\*/)?,([\\w$]+)=\\(0,`;

real(`${ID} unit on the installed client`, () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([toolGroupsExpanded]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    expect(build.manifest.entries.map((entry) => entry.path)).toEqual([
      expect.stringMatching(/^\/out\/main\/index\.js$/),
      expect.stringMatching(/^\/out\/host\/index\.js$/),
      expect.stringMatching(/^\/out\/preload\/index\.cjs$/),
      expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
      expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.css$/),
    ]);
    const renderer = build.entries.get(
      build.manifest.entries.find((entry) => /\/renderer\/.*\.js$/.test(entry.path))!.path,
    )!;
    const stylesheet = build.entries.get(
      build.manifest.entries.find((entry) => entry.path.endsWith('.css'))!.path,
    )!;
    // One rewritten initialiser in the bundle; begin and end marker in the stylesheet.
    expect(renderer.split(`zcode-patches:${ID}`).length - 1).toBe(1);
    expect(stylesheet.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    const match = new RegExp(REWRITTEN).exec(renderer);
    expect(match).not.toBeNull();
    const [matched, setOpen, react, open, contentId] = match!;
    // The rewritten declaration runs straight into the official `useId` call, which the bundle spells `(0,Q.useId)()`.
    expect(renderer.slice(match!.index + matched.length)).toMatch(
      new RegExp(`^${escape(react!)}\\.useId\\)\\(\\)`),
    );
    // The component keeps using the same state pair and the same id.
    expect(renderer).toContain(`{open:${open},onOpenChange:${setOpen},`);
    expect(renderer).toContain(`"aria-controls":${contentId}`);
    expect(renderer).toContain('"data-consecutive-summary-group":!0');
    // The engine keeps the source's whitespace inside each rule, so compare without it.
    expect(stylesheet.replace(/\s+/g, '')).toContain(
      `html:not([data-zp-off~="${ID}"])[data-consecutive-summary-group][data-summary-group-scroll]{max-height:none!important;overflow:visible!important;}`,
    );
  }, 120_000);
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
