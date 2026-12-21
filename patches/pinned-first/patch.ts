import { fail } from '../../src/engine/errors.js';
import { type Located, locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'pinned-first';

/**
 * The sidebar's single task list call. `kind` decides the view: `unread` reads
 * the unread tasks, every other view reads all of them.
 */
const TASK_LIST =
  /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<rows>[\w$]+),\{kind:(?<kind>[\w$]+),tasks:(?<select>[\w$]+)\((?<view>[\w$]+)===`unread`\?(?<unread>[\w$]+):(?<tasks>[\w$]+),\{kind:\k<view>\}\),onSelect:(?<onSelect>[\w$]+),refresh:(?<refresh>[\w$]+)\},\k<view>\)/;

/** A fragment built through a JSX module; the member name `Fragment` is a property, so it is not minified. */
const FRAGMENT = /\(0,([\w$]+)\.jsxs\)\(([\w$]+)\.Fragment,\{children:\[/;

const TASK_NAME = 'zpTask';

/**
 * In the "recently updated" view pinned sessions are mixed into the timeline,
 * so pinning changes nothing there. The timeline is split into a pinned
 * section followed by the rest, the way the project and grouped views already
 * do it. The "unread" view is left alone.
 */
export const pinnedFirst: PatchUnit = {
  id: ID,
  title: { zh: '置顶会话排在最前', en: 'Pinned sessions first' },
  description: {
    zh: '侧栏「最近更新」视图里，置顶的会话单独成区排在列表最前，其余会话按更新时间跟在后面。',
    en: 'In the sidebar\'s "recently updated" view, pinned sessions get their own section at the top; the rest follow by update time.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: true,
  compat: ['4.2.0', '4.2.1'],
  apply(ctx: PatchContext): void {
    const entry = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!entry) return fail('target-missing', `${ID} needs the renderer bundle`);
    const text = ctx.text(entry);
    const symbols = ctx.symbols(entry);
    if (!symbols.hasWord('pinned')) {
      return fail('anchor-missing', `${entry} never reads a task's pinned flag`);
    }
    if (symbols.hasWord(TASK_NAME)) {
      return fail('symbol-taken', `${entry} already declares ${TASK_NAME}`);
    }
    const list = locateExactlyOne(text, TASK_LIST, 'sidebar task list');
    const { jsx, rows, kind, select, tasks, onSelect, refresh } = list.groups;
    // The bundle carries more than one React copy; borrow the fragment of the copy that renders the list.
    const fragments = [...text.matchAll(new RegExp(FRAGMENT.source, 'g'))].filter(
      (match) => match[1] === jsx && match[2] === jsx,
    );
    if (fragments.length === 0) {
      return fail(
        'anchor-missing',
        `no React fragment is built through ${jsx}.jsxs(${jsx}.Fragment) in ${entry}`,
      );
    }
    const pinned = `${select}(${tasks},{kind:\`pinned\`})`;
    ctx.replace(
      entry,
      list,
      `${kind}===\`timeline\`&&${ctx.flag()}?(0,${jsx}.jsxs)(${jsx}.Fragment,{children:[` +
        `(0,${jsx}.jsx)(${rows},{key:\`pinned\`,kind:\`pinned\`,tasks:${pinned},onSelect:${onSelect},refresh:${refresh}}),` +
        `(0,${jsx}.jsx)(${rows},{key:\`timeline\`,kind:\`timeline\`,tasks:${select}(${tasks},{kind:\`timeline\`})` +
        `.filter(${TASK_NAME}=>!${TASK_NAME}.pinned),onSelect:${onSelect},refresh:${refresh}})]}):(${list.text})`,
      'sidebar task list',
    );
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
