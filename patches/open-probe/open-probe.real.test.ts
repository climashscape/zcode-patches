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
    expect(text).toMatch(
      new RegExp(
        `${escapeRegex(guard)}\\?\\.refresh\\?\\.\\((?<client>\\w+)\\.client,\\(\\)=>\\k<client>\\.client\\.request\\((?<registry>\\w+\\.providerRefreshRegistry),\\{reason:\\k<client>\\.reason\\},(?<id>\\w+)\\)\\)\\)!==!0&&await \\k<client>\\.client\\.request\\(\\k<registry>,\\{reason:\\k<client>\\.reason\\},\\k<id>\\)`,
      ),
    );
    expect(text).toMatch(
      new RegExp(
        `\\(await ${escapeRegex(guard)}\\?\\.defer\\?\\.\\((?<workspace>\\w+)\\)\\)!==!0&&await \\w+\\(\\{client:\\w+,reason:"conversation_subscribe",workspace:\\k<workspace>,refreshRegistry:!0\\}\\);`,
      ),
    );
    expect(text).toMatch(
      new RegExp(
        `,cliRequestMs:\\w+\\};${escapeRegex(guard)}\\?\\.after\\?\\.\\(\\{sessionId:(?<session>\\w+)\\.sessionId,workspacePath:\\k<session>\\.workspacePath,\\.\\.\\.\\w+\\},\\k<session>,`,
      ),
    );
    expect(text).toContain('/*zcode-patches:open-probe:begin*/');
  }, 120_000);
});

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
