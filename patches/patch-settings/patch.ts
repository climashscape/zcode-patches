import { RENDERER_JS, type PatchUnit } from '../../src/engine/unit.js';
import { fail } from '../../src/engine/errors.js';
import { resolveTargets } from '../../src/engine/session.js';
import styles from './styles.css.js';

/**
 * Adds a "Patches" group to the official settings page. Every switch and
 * option of every unit built into this client lives there; nothing else adds
 * configuration elsewhere. The section is purely additive: it appends siblings
 * to the host's sidebar and content and never edits the host's React tree.
 */
export const patchSettings: PatchUnit = {
  id: 'patch-settings',
  title: { zh: '补丁设置', en: 'Patch settings' },
  description: {
    zh: '在设置页加入「补丁」分区：逐个开关补丁、调整选项、填写凭据，改动即时生效。',
    en: 'Adds a Patches section to the settings page: switch each patch on or off, adjust its options and enter credentials. Changes apply immediately.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: true,
  compat: ['4.2.0', '4.2.1'],
  requires: ['runtime'],
  apply(ctx) {
    const renderer = resolveTargets(ctx.archive);
    const entry = renderer[RENDERER_JS];
    if (!entry) return fail('target-missing', `${this.id} needs the renderer bundle`);
    ctx.appendCss(styles);
    ctx.appendPayload(entry, 'settings', { data: { clientVersion: ctx.inputs.clientVersion } });
  },
};
