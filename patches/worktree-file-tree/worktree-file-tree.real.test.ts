import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { worktreeFileTree } from './patch.js';

const ID = 'worktree-file-tree';

real(`${ID} unit on the installed client`, () => {
  it('builds the renderer anchor and passes every verification check', async () => {
    const build = await buildReal([worktreeFileTree]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const entryPath = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry.path),
    )?.path;
    expect(entryPath).toBeDefined();
    expect(build.manifest.units.find((unit) => unit.id === ID)!.markers[entryPath!]).toBe(1);
    const renderer = build.entries.get(entryPath!)!;
    expect(renderer).toContain('globalThis.__zcodePatches?.flags?.["worktree-file-tree"]===true');
    expect(renderer).toContain('globalThis.__zcodePatchesGitScope?.applyFileTreeRoot?.(a.target,l,p)');
    expect(renderer).toMatch(
      /workspacePath:\(globalThis\.__zcodePatches\?\.flags\?\.\["worktree-file-tree"\]===true&&[\w$]+&&[\w$]+!==[\w$]+\?[\w$]+:void 0\)\?\?globalThis\.__zcodePatchesGitScope\?\.fileTreeRoot\?\.\([\w$]+,[\w$]+\)\?\?\(globalThis\.__zcodePatches\?\.flags\?\.\["worktree-file-tree"\]===true\?[\w$]+:void 0\)\?\?[\w$]+\.source\.workspacePath\?\?[\w$]+,/,
    );
  }, 120_000);
});
