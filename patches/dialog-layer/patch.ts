import { fail } from '../../src/engine/errors.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import styles from './styles.css.js';

const ID = 'dialog-layer';

/**
 * The host assigns popovers z-60 and dialog overlays content z-50, so a
 * status-capsule popover stays above a modal opened from inside it (for
 * example Git graph). When a modal is present, demote the known status
 * popover portals under the overlay without touching overlays opened inside
 * the dialog itself.
 */
export const dialogLayer: PatchUnit = {
  id: ID,
  title: { zh: '弹窗浮层层级', en: 'Dialog and popover layering' },
  description: {
    zh: '模态对话框打开时，把底部状态胶囊的 Git 状态浮层压到遮罩之下，避免从状态浮层打开的 Git 图谱等弹窗被浮层盖住。',
    en: 'Keeps status-capsule git popovers behind the modal overlay so dialogs opened from them, such as the Git graph, are not covered.',
  },
  targets: [RENDERER_CSS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    if (!targets[RENDERER_CSS]) {
      return fail('target-missing', `${ID} needs the renderer stylesheet`);
    }
    ctx.appendCss(styles);
  },
};
