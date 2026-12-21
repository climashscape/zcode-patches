import { fail } from '../../src/engine/errors.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchUnit } from '../../src/engine/unit.js';

import { CUSTOM_CSS_SETTINGS } from './settings.js';

/**
 * An escape hatch for small tweaks that do not deserve their own unit: the
 * settings page carries a CSS text box and this unit keeps a `<style>` in the
 * renderer in sync with it. Off by default; nothing is injected until both the
 * switch and the text exist.
 */
export const customCss: PatchUnit = {
  id: 'custom-css',
  title: { zh: '自定义样式', en: 'Custom CSS' },
  description: {
    zh: '在设置里写一段 CSS，实时注入到界面；留空或关闭即不生效。',
    en: 'Write a small stylesheet in the settings page and see it applied live; empty text or the unit switch off means nothing is injected.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: false,
  experimental: true,
  compat: ['4.2.0', '4.2.1'],
  requires: ['runtime'],
  settings: CUSTOM_CSS_SETTINGS,
  apply(ctx) {
    const entry = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!entry) return fail('target-missing', 'custom-css needs the renderer bundle');
    ctx.appendPayload(entry, 'style', { data: {} });
  },
};
