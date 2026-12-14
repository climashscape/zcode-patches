import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { pinnedFirst } from './patch.js';

const ID = 'pinned-first';
const FLAG = 'globalThis.__zcodePatches?.flags?.["pinned-first"]!==false';

/** The original task list call, which the rewrite keeps as its "unit off" branch. */
const SURVIVING_CALL =
  /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<rows>[\w$]+),\{kind:(?<kind>[\w$]+),tasks:(?<select>[\w$]+)\(\k<kind>===`unread`\?(?<unread>[\w$]+):(?<tasks>[\w$]+),\{kind:\k<kind>\}\),onSelect:(?<onSelect>[\w$]+),refresh:(?<refresh>[\w$]+)\},\k<kind>\)/;

real(`${ID} unit on the installed client`, () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([pinnedFirst]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual([ID]);
    expect(build.manifest.entries.map((entry) => entry.path)).toEqual([
      expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
    ]);
    const renderer = build.entries.get(
      build.manifest.entries.find((entry) => /\/renderer\/.*\.js$/.test(entry.path))!.path,
    )!;
    // One rewrite, one marker; the original call survives as the "unit off" branch.
    expect(renderer.split(`zcode-patches:${ID}`).length - 1).toBe(1);
    // The surviving call is the one the rewrite falls back to, wrapped in parentheses (`:((0,$.jsx)(…))`).
    const call = SURVIVING_CALL.exec(renderer);
    expect(call).not.toBeNull();
    expect(renderer.slice(call!.index - 2, call!.index)).toBe(':(');
    const names = call!.groups!;
    // The fragment is a property of the same JSX module (`$.Fragment`), so it needs no separate name.
    expect(renderer).toContain(`(0,${names.jsx}.jsxs)(${names.jsx}.Fragment,{children:[`);
    expect(renderer).toContain(
      `${names.kind}===\`timeline\`&&${FLAG}?(0,${names.jsx}.jsxs)(${names.jsx}.Fragment,{children:[` +
        `(0,${names.jsx}.jsx)(${names.rows},{key:\`pinned\`,kind:\`pinned\`,tasks:${names.select}(${names.tasks},{kind:\`pinned\`}),` +
        `onSelect:${names.onSelect},refresh:${names.refresh}}),` +
        `(0,${names.jsx}.jsx)(${names.rows},{key:\`timeline\`,kind:\`timeline\`,tasks:${names.select}(${names.tasks},{kind:\`timeline\`})` +
        `.filter(zpTask=>!zpTask.pinned),onSelect:${names.onSelect},refresh:${names.refresh}})]}):(`,
    );
  }, 120_000);
});
