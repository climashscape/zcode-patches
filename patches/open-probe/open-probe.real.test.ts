import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { openProbe } from './patch.js';

real('open-probe on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([openProbe]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'open-probe']);
    expect(build.manifest.units[1]!.markers).toEqual({ '/out/host/index.js': 6 });
    const text = build.entries.get('/out/host/index.js')!;
    const guard = 'globalThis.__zcodePatches?.hooks?.["open-probe"]';
    expect(text).toMatch(
      new RegExp(
        `\\.then\\(async\\(\\)=>\\{let __zpReadAt=performance\\.now\\(\\),\\w+=await \\w+\\.read\\(\\),__zpReadMs=Math\\.round\\(performance\\.now\\(\\)-__zpReadAt\\);${escapeRegex(guard)}\\?\\.read\\?\\.\\(__zpReadMs,\\w+\\.reason\\);`,
      ),
    );
    expect(text).toContain(
      `${guard}?.refresh?.(y.client,()=>y.client.request(je.providerRefreshRegistry,{reason:y.reason},EK)))!==!0&&await y.client.request(je.providerRefreshRegistry,{reason:y.reason},EK)`,
    );
    expect(text).toContain(
      `(await ${guard}?.defer?.(y))!==!0&&await De({client:Ze,reason:"conversation_subscribe",workspace:y,refreshRegistry:!0});`,
    );
    expect(text).toMatch(
      new RegExp(
        `,cliRequestMs:\\w+\\};${escapeRegex(guard)}\\?\\.after\\?\\.\\(\\{sessionId:y\\.sessionId,workspacePath:y\\.workspacePath,\\.\\.\\.\\w+\\},y,`,
      ),
    );
    expect(text).toContain('/*zcode-patches:open-probe:begin*/');
  }, 120_000);
});

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
