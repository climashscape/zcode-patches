import { fail } from '../../src/engine/errors.js';
import { type Located, locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import styles from './styles.css.js';

const ID = 'file-nav-collapsed';

/** The two local states of the file manager: navigation open, and the narrow-screen overlay. */
const NAV_STATE =
  /\[(?<state>[\w$]+),(?<setState>[\w$]+)\]=\(0,(?<react>[\w$]+)\.useState\)\((?<hasFiles>[\w$]+)\?null:!0\),\[(?<mobile>[\w$]+),(?<setMobile>[\w$]+)\]=\(0,\k<react>\.useState\)\((?<narrow>[\w$]+)\?!\k<hasFiles>:null\)/;

/** `shown = wide || overlay ? mobile ?? state ?? saved ?? (!narrow || !hasFiles) : state ?? saved ?? true` */
const NAV_FALLBACK =
  /(?<shown>[\w$]+)=(?<wide>[\w$]+)\|\|(?<overlay>[\w$]+)\?(?<mobile>[\w$]+)\?\?(?<state>[\w$]+)\?\?(?<saved>[\w$]+)\?\?\(!(?<narrow>[\w$]+)\|\|!(?<hasFiles>[\w$]+)\):(?<rest>[\w$]+)\?\?(?<savedRest>[\w$]+)\?\?!0/;

/** `showNavigation = canNavigate && shown` */
const showNavigation = (shown: string): RegExp => new RegExp(`(?<derived>[\\w$]+)=[\\w$]+&&${shown},`);

const NAV_GROUP = /layoutId:`file-manager-layout`,panelIds:[\w$]+/;
const PANE_ROOT = /"data-file-manager-pane":!0/;
const NAV_ATTRIBUTE = 'data-zp-file-nav';

/**
 * The file manager's directory tree opens whenever a file can be navigated.
 * This unit starts it collapsed on every mount; the toolbar button still
 * opens it for the current mount. The stored "open per workspace" preference
 * and the restored panel layout take no part in the first frame.
 */
export const fileNavCollapsed: PatchUnit = {
  id: ID,
  title: { zh: '文件导航默认收起', en: 'Collapse file navigation' },
  description: {
    zh: '打开文件时，文件管理器左侧的目录树默认收起，预览区占满宽度；点工具栏按钮可临时展开。',
    en: 'When a file opens, the directory tree on the left of the file manager starts collapsed and the preview takes the full width; the toolbar button expands it for the time being.',
  },
  targets: [RENDERER_JS, RENDERER_CSS],
  defaultEnabled: true,
  compat: ['4.2.0', '4.2.1'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const entry = targets[RENDERER_JS];
    if (!entry || !targets[RENDERER_CSS]) return fail('target-missing', `${ID} needs the renderer bundles`);
    const text = ctx.text(entry);
    const state = locateExactlyOne(text, NAV_STATE, 'file navigation state');
    const fallback = locateExactlyOne(text, NAV_FALLBACK, 'file navigation fallback');
    const group = locateExactlyOne(text, NAV_GROUP, 'file manager panel group');
    const pane = locateExactlyOne(text, PANE_ROOT, 'file manager pane root');
    const s = state.groups;
    const f = fallback.groups;
    // Every variable the fallback reads must be the one the state declarations bind.
    const reads = {
      state: f.rest === f.state && f.state === s.state,
      mobile: f.mobile === s.mobile,
      narrow: f.narrow === s.narrow,
      hasFiles: f.hasFiles === s.hasFiles,
      saved: f.savedRest === f.saved,
    };
    const broken = Object.entries(reads)
      .filter(([, same]) => !same)
      .map(([name]) => name);
    if (broken.length > 0) {
      return fail(
        'anchor-shape',
        `the fallback expression does not read the navigation state (${broken.join(', ')})`,
        {
          state: s,
          fallback: f,
        },
      );
    }
    const show = locateExactlyOne(text, showNavigation(f.shown!), 'showNavigation variable');
    const { derived } = show.groups;
    const flag = ctx.flag();
    // With the unit on this is `false`; the official fallback is `true`.
    const closed = `(${flag}?!1:!0)`;
    ctx.replace(
      entry,
      state,
      `[${s.state},${s.setState}]=(0,${s.react}.useState)(${flag}?!1:${s.hasFiles}?null:!0),` +
        `[${s.mobile},${s.setMobile}]=(0,${s.react}.useState)(${s.narrow}?!${s.hasFiles}:null)`,
      'file navigation state',
    );
    ctx.replace(
      entry,
      fallback,
      `${f.shown}=${f.wide}||${f.overlay}?${f.mobile}??${f.state}??${f.saved}??(${flag}?!1:!${f.narrow}||!${f.hasFiles}):` +
        `${f.rest}??${f.savedRest}??${closed}`,
      'file navigation fallback',
    );
    // `void 0` is the library's own "no default layout", so the unit-off branch is the official one.
    ctx.insertAfter(
      entry,
      group,
      `,defaultLayout:${flag}?{"directory":0,"preview":100}:void 0`,
      'file manager panel group layout',
    );
    ctx.replace(
      entry,
      pane,
      `${pane.text},"${NAV_ATTRIBUTE}":${flag}?(${derived}?\`open\`:\`closed\`):null`,
      'file manager pane root',
    );
    ctx.appendCss(styles);
  },
};

/** Exactly one match: none is `anchor-missing`, several are `anchor-count`. */
function locateExactlyOne(text: string, pattern: RegExp, label: string): Located {
  const found = locate(text, pattern, label, 'one-or-more');
  if (found.length !== 1) {
    return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected 1`, {
      label,
      count: found.length,
      expected: 1,
    });
  }
  return found[0]!;
}
