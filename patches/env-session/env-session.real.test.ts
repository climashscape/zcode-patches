import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { envKernel } from '../env-kernel/patch.js';
import { envSession } from './patch.js';

real('env-session unit on the installed client CLI bundle', () => {
  it('builds and verifies the CLI channel artifact', async () => {
    const build = await buildReal([envKernel, envSession]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'env-kernel', 'env-session']);
    const cliManifest = build.manifest.cli;
    expect(cliManifest?.path).toBe(CLI_ENTRY);
    if (!cliManifest) throw new Error('CLI manifest missing');
    const record = cliManifest.units.find((unit) => unit.id === 'env-session')!;
    expect(record.markers[CLI_ENTRY]).toBeGreaterThan(0);
    const cli = build.entries.get(CLI_ENTRY)!;
    expect(cli).toContain('__zcodeEnvSession');
    expect(cli).toContain('env_kernel');
  }, 180_000);
});
