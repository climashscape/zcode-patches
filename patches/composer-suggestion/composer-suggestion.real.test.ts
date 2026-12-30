import { expect, it } from 'vitest';

import { MAIN } from '../../test/helpers/client.js';
import { buildReal, real } from '../../test/helpers/real.js';
import { composerSuggestion } from './patch.js';

real('composer-suggestion unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([composerSuggestion]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'composer-suggestion']);
    const paths = build.manifest.entries.map((entry) => entry.path);
    const rendererJs = paths.find((path) => /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(path))!;
    const rendererCss = paths.find((path) => /^\/out\/renderer\/assets\/styles-[\w-]+\.css$/.test(path))!;
    expect(build.manifest.units.find((unit) => unit.id === 'composer-suggestion')!.markers).toEqual({
      [MAIN]: 2,
      [rendererJs]: 5,
      [rendererCss]: 2,
    });

    const main = build.entries.get(MAIN)!;
    expect(main).toContain('/*zcode-patches:composer-suggestion:begin*/');
    expect(main).toContain('zp:suggestion-request');
    const renderer = build.entries.get(rendererJs)!;
    expect(renderer).toContain('__zpSuggestion');
    expect(renderer).toContain('usePlaceholder');
    expect(renderer).toContain('LexicalPlugin');
    expect(renderer).toContain('placeholderProps');
    const css = build.entries.get(rendererCss)!;
    expect(css).toContain('html:not([data-zp-off~="composer-suggestion"]) [data-zp-suggestion]');
    expect(css).toContain('text-overflow: ellipsis');
  }, 120_000);
});
