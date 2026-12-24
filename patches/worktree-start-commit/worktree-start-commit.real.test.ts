import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { worktreeStartCommit } from './patch.js';

const ID = 'worktree-start-commit';

real(`${ID} unit on the installed client`, () => {
  it('builds the host and renderer anchors and passes every verification check', async () => {
    const build = await buildReal([worktreeStartCommit]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const entryPath = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry.path),
    )?.path;
    expect(entryPath).toBeDefined();
    const record = build.manifest.units.find((unit) => unit.id === ID)!;
    expect(record.markers['/out/host/index.js']).toBe(2);
    expect(record.markers[entryPath!]).toBe(3);
    const host = build.entries.get('/out/host/index.js')!;
    expect(host).toContain('commits:__zpCommits}}');
    expect(host).toContain('"log","HEAD","--branches","--tags","--remotes"');
    const renderer = build.entries.get(entryPath!)!;
    expect(renderer).toContain('locale:__zpLocale');
    expect(renderer).toContain('commits.slice(0,30).map(__zpC=>');
  }, 180_000);
});
