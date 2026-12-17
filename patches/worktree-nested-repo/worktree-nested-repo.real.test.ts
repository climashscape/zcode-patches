import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { worktreeNestedRepo } from './patch.js';

real('worktree-nested-repo unit on the installed client', () => {
  it('builds the host anchors and passes every verification check', async () => {
    const build = await buildReal([worktreeNestedRepo]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'worktree-nested-repo']);
    const record = build.manifest.units.find((unit) => unit.id === 'worktree-nested-repo')!;
    expect(record.markers['/out/host/index.js']).toBe(5);
    const host = build.entries.get('/out/host/index.js')!;
    expect(host).toContain('typeof B.repoRoot==="string"');
    expect(host).toContain('sourcePath:__zpSource,created:null');
    expect(host).toContain('listStartRefs({sourcePath:__zpSource})');
  }, 180_000);
});
