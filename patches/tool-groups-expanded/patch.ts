import { fail } from '../../src/engine/errors.js';
import { type Located, locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import styles from './styles.css.js';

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

const ID = 'tool-groups-expanded';
const KEEP_OPEN = `${ID}.keep-open`;

/**
 * Head of the consecutive tool summary group. The destructured props pin the
 * match to that component; only the `useState(!1)` initialiser is rewritten.
 */
const SUMMARY_GROUP_HEAD =
  /function [\w$]+\(\{summary:[\w$]+,children:[\w$]+,contentKey:[\w$]+,refreshVersion:[\w$]+,statistics:[\w$]+,statisticsIcon:[\w$]+,collapsedStatistics:[\w$]+,lastRowId:[\w$]+,hasActiveItem:[\w$]+\}\)\{let\[(?<open>[\w$]+),(?<setOpen>[\w$]+)\]=\(0,(?<react>[\w$]+)\.useState\)\(!1\)/;

const STATE_NAME = 'zpOpenState';

/**
 * Tool summary groups ("N tool calls") start collapsed with no setting to
 * change that. This unit starts them expanded; the optional `keep-open`
 * setting restores the older behaviour where a group could not be collapsed.
 */
export const toolGroupsExpanded: PatchUnit = {
  id: ID,
  title: { zh: '工具调用摘要默认展开', en: 'Expand tool summary groups' },
  description: {
    zh: '连续的工具调用默认展开显示，不再折叠成一行摘要；摘要组内不再单独滚动。',
    en: 'Consecutive tool calls are shown expanded instead of collapsing into a one-line summary; a group no longer scrolls on its own.',
  },
  targets: [RENDERER_JS, RENDERER_CSS],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: [
    {
      key: KEEP_OPEN,
      kind: 'toggle',
      label: { zh: '保持展开', en: 'Keep groups open' },
      description: {
        zh: '开启后摘要组始终展开，点击标题也不再收起。',
        en: 'Groups stay expanded and clicking the header no longer collapses them.',
      },
      default: false,
    },
  ],
  apply(ctx: PatchContext): void {
    const entry = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!entry) return fail('target-missing', `${ID} needs the renderer bundle`);
    const text = ctx.text(entry);
    if (ctx.symbols(entry).hasWord(STATE_NAME)) {
      return fail('symbol-taken', `${entry} already declares ${STATE_NAME}`);
    }
    const head = locateExactlyOne(text, SUMMARY_GROUP_HEAD, 'summary group state');
    const { open, setOpen, react } = head.groups;
    // Only the `let[open,setOpen]=useState(!1)` part is replaced; the signature stays.
    const stateAt = head.start + head.text.indexOf('let[');
    const state = { ...head, start: stateAt, text: head.text.slice(stateAt - head.start) };
    const keepOpen = `globalThis.__zcodePatches?.values?.[${JSON.stringify(KEEP_OPEN)}]===true`;
    ctx.replace(
      entry,
      state,
      `let[${STATE_NAME},${setOpen}]=(0,${react}.useState)(${ctx.flag()}?!0:!1),` +
        `${open}=(${ctx.flag()}&&${keepOpen})?!0:${STATE_NAME}`,
      'summary group state',
    );
    ctx.appendCss(styles);
  },
};
