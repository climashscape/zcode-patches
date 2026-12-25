import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { envKernel } from './patch.js';

const MAIN_ENTRY = '/out/main/index.js';
const PRELOAD_ENTRY = '/out/preload/index.cjs';

real('env-kernel unit on the installed client', () => {
  it('builds and verifies with main and preload payloads', async () => {
    const build = await buildReal([envKernel]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'env-kernel']);
    const record = build.manifest.units.find((unit) => unit.id === 'env-kernel')!;
    expect(record.markers[MAIN_ENTRY]).toBe(2);
    expect(record.markers[PRELOAD_ENTRY]).toBe(2);
    const main = build.entries.get(MAIN_ENTRY)!;
    expect(main).toContain('zcode-patches:env-kernel:begin');
    expect(main).toContain('__zcodeEnvKernel');
    expect(build.entries.get(PRELOAD_ENTRY)).toContain('zcodeEnvKernel');
  }, 180_000);
});
