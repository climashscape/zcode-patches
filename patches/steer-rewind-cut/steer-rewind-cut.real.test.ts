import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { steerRewindCut } from './patch.js';

real('steer-rewind-cut unit on the installed client CLI bundle', () => {
  it('builds the CLI channel artifact and passes archive and CLI verification', async () => {
    const build = await buildReal([steerRewindCut]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'steer-rewind-cut']);
    const cliManifest = build.manifest.cli;
    expect(cliManifest?.path).toBe(CLI_ENTRY);
    if (!cliManifest) throw new Error('CLI manifest missing');
    const record = cliManifest.units.find((unit) => unit.id === 'steer-rewind-cut')!;
    expect(record.markers[CLI_ENTRY]).toBeGreaterThan(0);
    const cli = build.entries.get(CLI_ENTRY)!;
    expect(cli.slice(0, 400)).toContain('zcode-patches:steer-rewind-cut:begin');
    expect(cli).toContain('__zcodePatchesSteerRewindCut?.enabled?.()===!0');
    expect(cli).toContain('.kind==="userInput"&&c.guided===!0?a:Math.min(l,a)');
  }, 180_000);
});
