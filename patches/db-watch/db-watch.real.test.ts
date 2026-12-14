import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { dbWatch } from './patch.js';

real('db-watch unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([dbWatch]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'db-watch']);
    expect(build.manifest.units[1]!.markers).toEqual({ '/out/host/index.js': 4 });
    const host = build.entries.get('/out/host/index.js')!;
    expect(host).toContain('globalThis.__zcodePatchesDbWatchScope?.(');
    expect(host).toContain('/*zcode-patches:db-watch:begin*/');
    expect(host).not.toContain('__zcExtDbWatchScope');
  }, 120_000);
});
