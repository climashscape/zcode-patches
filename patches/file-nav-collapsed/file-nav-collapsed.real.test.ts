import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { fileNavCollapsed } from './patch.js';

const ID = 'file-nav-collapsed';
const FLAG = 'globalThis.__zcodePatches?.flags?.["file-nav-collapsed"]!==false';
const CLOSED = '[data-file-manager-pane][data-zp-file-nav="closed"]';
const GUARD = `html:not([data-zp-off~="${ID}"])`;

real(`${ID} unit on the installed client`, () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([fileNavCollapsed]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual([ID]);
    expect(build.manifest.entries.map((entry) => entry.path)).toEqual([
      expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
      expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.css$/),
    ]);
    const renderer = build.entries.get(
      build.manifest.entries.find((entry) => /\/renderer\/.*\.js$/.test(entry.path))!.path,
    )!;
    // The engine keeps the source's whitespace inside each rule, so compare without it.
    const stylesheet = build.entries
      .get(build.manifest.entries.find((entry) => entry.path.endsWith('.css'))!.path)!
      .replace(/\s+/g, '');
    // Four rewrites in the bundle; begin and end marker in the stylesheet.
    expect(renderer.split(`zcode-patches:${ID}`).length - 1).toBe(4);
    expect(stylesheet.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    const state = renderer.match(
      new RegExp(
        `\\[(?<state>[\\w$]+),(?<setState>[\\w$]+)\\]=\\(0,(?<react>[\\w$]+)\\.useState\\)\\(${escape(FLAG)}\\?\\((?<saved>[\\w$]+)!==void 0\\?null:!1\\):\\((?<hasFiles>[\\w$]+)\\?null:!0\\)\\),\\[(?<mobile>[\\w$]+),(?<setMobile>[\\w$]+)\\]=\\(0,\\k<react>\\.useState\\)\\((?<narrow>[\\w$]+)\\?!\\k<hasFiles>:null\\)`,
      ),
    )!.groups!;
    const fallback = renderer.match(
      new RegExp(
        `(?<shown>[\\w$]+)=(?<wide>[\\w$]+)\\|\\|(?<overlay>[\\w$]+)\\?(?<mobile>[\\w$]+)\\?\\?(?<state>[\\w$]+)\\?\\?(?<saved>[\\w$]+)\\?\\?\\(${escape(FLAG)}\\?!1:!(?<narrow>[\\w$]+)\\|\\|!(?<hasFiles>[\\w$]+)\\):\\k<state>\\?\\?\\k<saved>\\?\\?\\(${escape(FLAG)}\\?!1:!0\\)`,
      ),
    )!.groups!;
    expect(fallback).toMatchObject({
      state: state.state,
      mobile: state.mobile,
      narrow: state.narrow,
      hasFiles: state.hasFiles,
    });
    const show = renderer.match(new RegExp(`(?<derived>[\\w$]+)=[\\w$]+&&${fallback.shown},`))!.groups!;
    const panelIds = renderer.match(/layoutId:`file-manager-layout`,panelIds:([\w$]+)/)![1]!;
    expect(state.saved).toBe(fallback.saved);
    expect(renderer).toContain(
      `layoutId:\`file-manager-layout\`,panelIds:${panelIds},defaultLayout:${FLAG}&&${fallback.saved}===void 0?{"directory":0,"preview":100}:void 0`,
    );
    expect(renderer).toContain(
      `"data-file-manager-pane":!0,"data-zp-file-nav":${FLAG}?(${show.derived}?\`open\`:\`closed\`)`,
    );
    expect(renderer).toContain('"aria-expanded":' + show.derived);
    for (const rule of [
      '[data-panel][id="directory"]{visibility:hidden!important;flex-basis:0!important;flex-grow:0!important;width:0!important;min-width:0!important;max-width:0!important;overflow:hidden!important;border:0!important;}',
      '[data-panel][id="preview"]{flex-basis:100%!important;flex-grow:1!important;}',
      '[role="separator"]{display:none!important;}',
    ]) {
      expect(stylesheet).toContain(`${GUARD}${CLOSED}${rule}`);
    }
  }, 120_000);
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
