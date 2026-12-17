import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { sessionCurator } from './patch.js';

real('session-curator unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([sessionCurator]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'session-curator']);
    expect(build.manifest.units[1]!.markers).toEqual({ '/out/host/index.js': 3 });
    const host = build.entries.get('/out/host/index.js')!;
    expect(host).toContain('globalThis.__zcodePatchesSessionCuratorGen={service:__zp}');
    expect(host).toContain('/*zcode-patches:session-curator:begin*/');
  }, 120_000);
});
