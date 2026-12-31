import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { browserFloat } from './patch.js';

real('browser-float unit on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([browserFloat]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'browser-float']);
    const record = build.manifest.units.find((unit) => unit.id === 'browser-float')!;
    const paths = Object.keys(record.markers);
    const rendererPath = paths.find((path) => path.endsWith('.js'))!;
    const cssPath = paths.find((path) => path.endsWith('.css'))!;
    expect(rendererPath).toMatch(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/);
    expect(cssPath).toMatch(/^\/out\/renderer\/assets\/styles-[\w-]+\.css$/);
    const renderer = build.entries.get(rendererPath)!;
    expect(renderer).toContain('__zpBrowserFloat');
    expect(renderer).toContain('__zpBFTabs');
    expect(renderer).toContain('__zpBFActive');
    expect(renderer).toContain('__zpChatView');
    expect(renderer).toContain('zp:change');
    const css = build.entries.get(cssPath)!;
    expect(css).toContain('html[data-zp-on~="browser-float"] .zp-bf');
  }, 120_000);
});
