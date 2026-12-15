import { fail } from '../../src/engine/errors.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import css from './styles.css.js';
import { SIDEBAR_SETTINGS } from './settings.js';

/**
 * Linux sidebar layout: the three quick actions fold into the logo row, the
 * divider above the task list goes, and the gap they left behind collapses.
 * The stylesheet is guarded by the unit switch; a small payload feeds the
 * quick-action offsets from the settings in as CSS custom properties.
 */
export const sidebarAppearance: PatchUnit = {
  id: 'sidebar-appearance',
  title: { zh: '侧栏外观', en: 'Sidebar appearance' },
  description: {
    zh: '把新建任务、自动化、插件市场三个按钮收进侧栏顶部的 logo 行，去掉任务列表上方的分隔线与空带，并让新建任务只显示居中的图标。',
    en: 'Folds the new task, automations and plugin store buttons into the logo row at the top of the sidebar, removes the divider and the empty band above the task list, and shows the new task button as a centered icon.',
  },
  targets: [RENDERER_CSS, RENDERER_JS],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: SIDEBAR_SETTINGS,
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    if (!targets[RENDERER_CSS] || !targets[RENDERER_JS]) {
      return fail('target-missing', 'sidebar-appearance needs the renderer stylesheet and bundle');
    }
    ctx.appendCss(css);
    ctx.appendPayload(targets[RENDERER_JS], 'offsets');
  },
};
