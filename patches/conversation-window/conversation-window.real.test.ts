import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { conversationWindow } from './patch.js';

real('conversation-window unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([conversationWindow]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'conversation-window']);
    const markers = build.manifest.units[1]!.markers;
    const entries = Object.keys(markers).sort();
    expect(entries).toEqual(
      expect.arrayContaining([
        '/out/main/index.js',
        '/out/preload/index.cjs',
        expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/),
        expect.stringMatching(/^\/out\/renderer\/assets\/styles-[\w-]+\.css$/),
        expect.stringMatching(/^\/out\/renderer\/assets\/index-[\w-]+\.js$/),
      ]),
    );
    for (const count of Object.values(markers)) expect(count).toBeGreaterThanOrEqual(2);

    const main = build.entries.get('/out/main/index.js')!;
    expect(main).toContain('/*zcode-patches:conversation-window:begin*/');
    expect(main).toContain('__zcodeDetachMain');
    expect(main).toContain('zp:detach:open');
    expect(main).toContain('isLastBusinessWindow');
    expect(main).toContain('zcode:database-startup-state');

    const preload = build.entries.get('/out/preload/index.cjs')!;
    expect(preload).toContain('zcodeDetach');
    expect(preload).toContain('zp:detach:state');

    const rendererEntry = entries.find((entry) => /\/out\/renderer\/assets\/index-[\w-]+\.js$/.test(entry))!;
    const renderer = build.entries.get(rendererEntry)!;
    expect(renderer).toContain('zpdC=V===`conversation`');
    expect(renderer).toContain('initialTaskId:zpdT');

    const rendererChunk = entries.find((entry) => /\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry))!;
    const chunk = build.entries.get(rendererChunk)!;
    expect(chunk).toContain('__zcodeDetach');
    expect(chunk).toContain('data-zp-detach');
    expect(chunk).toContain('zp-detach-recall');
    expect(chunk).toContain('data-zp-conversation-window');

    const cssEntry = entries.find((entry) => /\/out\/renderer\/assets\/styles-[\w-]+\.css$/.test(entry))!;
    expect(build.entries.get(cssEntry)).toContain('data-zp-conversation-window');
  }, 180_000);
});
