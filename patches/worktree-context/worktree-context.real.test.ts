import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { worktreeContext } from './patch.js';

real('worktree-context unit on the installed client CLI bundle', () => {
  it('builds the CLI channel artifact and passes both archive and CLI verification', async () => {
    const build = await buildReal([worktreeContext]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'worktree-context']);
    const cliManifest = build.manifest.cli;
    expect(cliManifest?.path).toBe('glm/zcode.cjs');
    if (!cliManifest) throw new Error('CLI manifest missing');
    const record = cliManifest.units.find((unit) => unit.id === 'worktree-context')!;
    expect(record.markers['glm/zcode.cjs']).toBeGreaterThan(2);
    const cli = build.entries.get('glm/zcode.cjs')!;
    expect(cli).toContain('__zcodePatchesCli');
    expect(cli).toContain('worktreeReminder');
    expect(cli).toContain('userInstructions');
    expect(cli).toContain('Primary working directory');
    expect(cli).toContain('__zpr=globalThis.__zcodePatchesCli?.worktreeReminder');
    expect(cli).toContain('__w&&!__w.startsWith("..")');
    expect(cli.slice(0, 200)).toContain('zcode-patches:worktree-context:begin');
  }, 180_000);
});
