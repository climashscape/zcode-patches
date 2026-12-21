import { describe, expect, it } from 'vitest';

import {
  buildFixture,
  CLIENT_VERSION,
  clientFixture,
  RENDERER_CSS,
  RENDERER_JS,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { dialogLayer } from './patch.js';

const ID = 'dialog-layer';
const GUARD = `html[data-zp-on~="${ID}"]`;

describe(`${ID} unit build`, () => {
  it('appends the guarded stylesheet and leaves the bundle untouched', async () => {
    const { manifest, files } = await buildFixture([runtime, dialogLayer], { only: [ID] }, clientFixture());
    expect(manifest.clientVersion).toBe(CLIENT_VERSION);
    expect(manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const css = files.get(RENDERER_CSS)!.replace(/\s+/g, '');
    expect(css.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    expect(css).toContain(`/*zcode-patches:${ID}:begin*/`);
    expect(css).toContain(`/*zcode-patches:${ID}:end*/`);
    expect(css).toContain(
      `${GUARD}body:has([data-slot="dialog-content"],[data-slot="alert-dialog-content"])*:has(>[data-status-capsule-content]),` +
        `${GUARD}body:has([data-slot="dialog-content"],[data-slot="alert-dialog-content"])*:has(>[data-testid="status-git-repository-menu"]),` +
        `${GUARD}body:has([data-slot="dialog-content"],[data-slot="alert-dialog-content"])[data-status-capsule-content],` +
        `${GUARD}body:has([data-slot="dialog-content"],[data-slot="alert-dialog-content"])[data-testid="status-git-repository-menu"]` +
        `{z-index:40!important;}`,
    );
    expect(files.get(RENDERER_JS)).not.toContain(`zcode-patches:${ID}`);
  });

  it('stops with target-missing when the stylesheet is absent', async () => {
    const files = clientFixture().filter((file) => file.path !== RENDERER_CSS);
    await expect(buildFixture([runtime, dialogLayer], { only: [ID] }, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });
});
