import { fail } from '../../src/engine/errors.js';
import { locateOne } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import css from './styles.css.js';
import { SIDEBAR_SETTINGS } from './settings.js';

const ID = 'sidebar-appearance';

/** Wider than the stock 264px so the fourth quick action clears the sidebar edge. */
const SIDEBAR_WIDTH = 300;

/** The fourth action only exists while the ZCode Browser unit is on. */
const ENV_BROWSER_ENABLED =
  '(globalThis.__zcodePatches?.flags?.[`env-browser`]===true||window.zcodePatches?.flags?.[`env-browser`]===true)';

/** Stock shell geometry: 800 breakpoint, 264 default and minimum, width storage key. */
const SIDEBAR_WIDTH_ANCHOR =
  /(?<breakpoint>[\w$]+)=800,(?<drag>[\w$]+)=4,(?<defaultWidth>[\w$]+)=264,(?<minWidth>[\w$]+)=264,(?<maxRatio>[\w$]+)=\.5,(?<storage>[\w$]+)=`zcode:workspace-shell:sidebar-width-px`/;

/**
 * Linux sidebar layout: the quick actions fold into the logo row, the divider
 * above the task list goes, the gap they left behind collapses, and the stock
 * sidebar width grows enough for the fourth (launchpad) action.
 * The stylesheet is guarded by the unit switch; a small payload feeds the
 * quick-action offsets from the settings in as CSS custom properties.
 */
export const sidebarAppearance: PatchUnit = {
  id: ID,
  title: { zh: '侧栏外观', en: 'Sidebar appearance' },
  description: {
    zh: '把新建任务、自动化、插件市场与启动台按钮收进侧栏顶部的 logo 行，去掉任务列表上方的分隔线与空带，并在 ZCode Browser 启用时略调宽默认与非折叠最小侧栏宽度。',
    en: 'Folds the new task, automations, plugin store and launchpad buttons into the logo row at the top of the sidebar, removes the divider and the empty band above the task list, and widens the default and minimum expanded sidebar while ZCode Browser is enabled.',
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
    const geometry = locateOne(
      ctx.text(targets[RENDERER_JS]),
      SIDEBAR_WIDTH_ANCHOR,
      `${ID} sidebar width geometry`,
    );
    const { breakpoint, drag, defaultWidth, minWidth, maxRatio, storage } = geometry.groups;
    if (!breakpoint || !drag || !defaultWidth || !minWidth || !maxRatio || !storage) {
      return fail('anchor-shape', `${ID}: sidebar width anchor did not capture names`);
    }
    const width = `(${ctx.flag()}&&${ENV_BROWSER_ENABLED}?${SIDEBAR_WIDTH}:264)`;
    ctx.replace(
      targets[RENDERER_JS],
      geometry,
      `${breakpoint}=800,${drag}=4,${defaultWidth}=${width},${minWidth}=${width},` +
        `${maxRatio}=.5,${storage}=\`zcode:workspace-shell:sidebar-width-px\``,
      'env apps sidebar width',
    );
    ctx.appendCss(css);
    ctx.appendPayload(targets[RENDERER_JS], 'offsets');
  },
};
