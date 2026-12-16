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
 * A workspace without a saved preference gets the file manager's directory
 * tree collapsed first; a workspace that saved open/closed keeps that choice
 * across mounts, workspace switches and restarts. The toolbar button still
 * toggles it per workspace.
 */
export const fileNavCollapsed: PatchUnit = {
  id: ID,
  title: { zh: '文件导航默认收起', en: 'Collapse file navigation' },
  description: {
    zh: '从未保存过偏好的工作区打开文件时，文件管理器左侧的目录树默认收起，预览区占满宽度；已保存的展开/收起状态保持。',
    en: 'Workspaces without a saved preference start with the file manager directory tree collapsed; saved open/closed preferences are preserved.',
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
    ctx.replace(
      entry,
      state,
      `[${s.state},${s.setState}]=(0,${s.react}.useState)(${flag}?(${f.saved}!==void 0?null:!1):(${s.hasFiles}?null:!0)),` +
        `[${s.mobile},${s.setMobile}]=(0,${s.react}.useState)(${s.narrow}?!${s.hasFiles}:null)`,
      'file navigation state',
    );
    ctx.replace(
      entry,
      fallback,
      `${f.shown}=${f.wide}||${f.overlay}?${f.mobile}??${f.state}??${f.saved}??(${flag}?!1:!${f.narrow}||!${f.hasFiles}):` +
        `${f.rest}??${f.savedRest}??(${flag}?!1:!0)`,
      'file navigation fallback',
    );
    // The forced zero-width layout is only the first-frame default when the
    // workspace has never saved a preference. A saved "open" value must be
    // allowed to restore its persisted directory width.
    ctx.insertAfter(
      entry,
      group,
      `,defaultLayout:${flag}&&${f.savedRest}===void 0?{"directory":0,"preview":100}:void 0`,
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
