import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { dialogLayer } from './patch.js';

const ID = 'dialog-layer';

real(`${ID} unit on the installed client`, () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([dialogLayer]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const own = build.manifest.units.find((unit) => unit.id === ID)!.markers;
    const cssEntry = Object.keys(own).find((entry) => entry.endsWith('.css'));
    expect(cssEntry).toMatch(/^\/out\/renderer\/assets\/styles-[\w-]+\.css$/);
    const stylesheet = build.entries.get(cssEntry!)!.replace(/\s+/g, '');
    expect(stylesheet.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    expect(stylesheet).toContain('*:has(>[data-status-capsule-content])');
    expect(stylesheet).toContain('*:has(>[data-testid="status-git-repository-menu"])');
    expect(stylesheet).toContain('[data-status-capsule-content]');
    expect(stylesheet).toContain('[data-testid="status-git-repository-menu"]');
    expect(stylesheet).toContain('z-index:40!important');
  }, 120_000);
});
