import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { gitSessionScope } from './patch.js';

real('git-session-scope unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([gitSessionScope]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'git-session-scope']);
    const record = build.manifest.units.find((unit) => unit.id === 'git-session-scope')!;
    expect(record.markers['/out/renderer/assets/styles-7PG7NJkP.js']).toBeGreaterThan(0);
    expect(record.markers['/out/renderer/assets/subagentsStore-BmnoGcsg.js']).toBeGreaterThan(0);
    const renderer = build.entries.get('/out/renderer/assets/styles-7PG7NJkP.js')!;
    expect(renderer).toContain('globalThis.__zcodePatchesGitScope');
    expect(renderer).toContain('onDraftSessionStarted');
    expect(renderer).toContain('observeFrame');
    expect(renderer).toContain('sessionSelectorNode');
    expect(renderer).toContain('fileTreeRoot');
    expect(renderer).toContain('__zpSideState');
    const services = build.entries.get('/out/renderer/assets/subagentsStore-BmnoGcsg.js')!;
    expect(services).toContain('wrapServices');
    const main = build.entries.get('/out/main/index.js')!;
    expect(main).toContain('zcode-patches:git-session-scope');
    expect(main).toContain('zp:git-scope:sync');
    const host = build.entries.get('/out/host/index.js')!;
    expect(host).toContain('__zcodePatchesGitScopeHost');
    expect(host).toContain('resolveSessionDirectories');
    const preload = build.entries.get('/out/preload/index.cjs')!;
    expect(preload).toContain('zcodePatchesGitScopeSync');
  }, 180_000);
});
