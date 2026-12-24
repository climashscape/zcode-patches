import { expect, it } from 'vitest';

import { CLI_ENTRY } from '../../src/engine/unit.js';
import { buildReal, real } from '../../test/helpers/real.js';
import { linuxCua } from './patch.js';

const ID = 'linux-cua';

real(`${ID} unit on the installed client`, () => {
  it('builds every anchor and passes archive and CLI verification', async () => {
    const build = await buildReal([linuxCua]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    expect(build.manifest.cli?.units.map((unit) => unit.id)).toEqual([ID]);

    const rendererPath = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry.path),
    )?.path;
    expect(rendererPath).toBeDefined();
    const renderer = build.entries.get(rendererPath!)!;
    expect(renderer).toContain(
      '{kind:`local-linux`,supported:globalThis.__zcodePatches?.flags?.["linux-cua"]===true}',
    );
    expect(renderer).toContain('h=m||');
    expect(renderer).toContain('/Linux/i.test(navigator.userAgent)');
    expect(renderer).toContain('zcode-patches:linux-cua');

    const main = build.entries.get('/out/main/index.js')!;
    expect(main).toContain('globalThis.__zcodePatches?.flags?.["linux-cua"]===true?{kind:"supported"}');
    expect(main).toContain('kind:"not-applicable"');

    const host = build.entries.get('/out/host/index.js')!;
    expect(host).toContain('grantOwner:"linux"');
    expect(host).toContain('accessibilityProbeOk:!0');
    expect(host).toContain('screenCaptureProbeOk:!0');

    const cli = build.entries.get(CLI_ENTRY)!;
    expect(cli).toContain('__zcodePatchesLinuxCua');
    expect(cli).toContain('nodeReplEnv');
    expect(cli).toContain('ZCODE_CUA_PERMISSION_BROKER_SOCKET');
    expect(cli).toContain('ZCODE_CUA_PLUGIN_AUTHORITY');
    expect(cli).toContain('ZCODE_CUA_NODE_REPL_HOST');
    expect(cli).toContain('ZCODE_PLUGIN_ID');
    expect(cli).toContain('nodeReplHostRoot');
    expect(cli).toContain('linux-clipboard-write-stdio');
    expect(cli).toContain('ax_native-');
    expect(cli).toContain('zcode-patches:linux-cua');

    const markers = build.manifest.units.find((unit) => unit.id === ID)?.markers ?? {};
    expect(markers[rendererPath!] ?? 0).toBeGreaterThanOrEqual(3);
    expect(markers['/out/main/index.js'] ?? 0).toBeGreaterThanOrEqual(1);
    expect(markers['/out/host/index.js'] ?? 0).toBeGreaterThanOrEqual(1);
    expect(markers[CLI_ENTRY] ?? 0).toBeGreaterThanOrEqual(2);
  }, 120_000);
});
