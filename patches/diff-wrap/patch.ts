import { fail } from '../../src/engine/errors.js';
import { type Located, locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'diff-wrap';

/** Every place a component selects `codePreviewSettings` from the store; all must use the same hook. */
const STORE_HOOK = /([\w$]+)\(e=>e\.codePreviewSettings\)/;

/** Head of the full diff viewer; `disableWorkerPool` pins it to that component. */
const DIFF_VIEWER_HEAD =
  /function (?<viewer>[\w$]+)\((?<props>[\w$]+)\)\{let (?<judge>[\w$]+)=(?<judgeFn>[\w$]+)\(\k<props>\),\{options:(?<options>[\w$]+),disableWorkerPool:(?<pool>[\w$]+)=!1,/;

const OVERFLOW = /lineDiffType:`word-alt`,overflow:`scroll`/;

const WRAP_NAME = 'zpWrap';

/**
 * The "wrap long lines" code preview setting only reaches the lightweight
 * diff. The full diff viewer (@pierre/diffs, drawn in a shadow root that no
 * stylesheet from the page can reach) hard-codes horizontal scrolling, so the
 * viewer reads the same setting and picks `wrap` or `scroll` per mount.
 */
export const diffWrap: PatchUnit = {
  id: ID,
  title: { zh: '完整 diff 长行自动换行', en: 'Wrap long lines in the full diff' },
  description: {
    zh: '让完整 diff 视图跟随设置里的「长行自动换行」：开启后长行换行显示，不再只能横向滚动。',
    en: 'Makes the full diff view follow the "wrap long lines" code preview setting: long lines wrap instead of only scrolling sideways.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: true,
  compat: ['4.2.0', '4.2.1'],
  apply(ctx: PatchContext): void {
    const entry = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!entry) return fail('target-missing', `${ID} needs the renderer bundle`);
    const text = ctx.text(entry);
    if (ctx.symbols(entry).hasWord(WRAP_NAME)) {
      return fail('symbol-taken', `${entry} already declares ${WRAP_NAME}`);
    }
    const hook = oneName(
      [...text.matchAll(new RegExp(STORE_HOOK.source, 'g'))],
      'code preview settings hook',
    );
    const head = locateExactlyOne(text, DIFF_VIEWER_HEAD, 'diff viewer head');
    const overflow = locateExactlyOne(text, OVERFLOW, 'diff viewer overflow option');
    // The literal must belong to the matched viewer: nothing may start another function between them.
    const nextFunction = text.indexOf('function ', head.end);
    if (overflow.start < head.end || (nextFunction >= 0 && nextFunction < overflow.start)) {
      return fail('anchor-shape', `${ID}: the overflow option is not inside ${head.groups.viewer}`, {
        head: head.text,
      });
    }
    const { viewer, props, judge, judgeFn, options, pool } = head.groups;
    ctx.replace(
      entry,
      head,
      `function ${viewer}(${props}){let ${WRAP_NAME}=${hook}(${props}=>${props}.codePreviewSettings.wrapLongLines)&&${ctx.flag()},` +
        `${judge}=${judgeFn}(${props}),{options:${options},disableWorkerPool:${pool}=!1,`,
      'diff viewer head',
    );
    ctx.replace(
      entry,
      overflow,
      `lineDiffType:\`word-alt\`,overflow:${WRAP_NAME}?\`wrap\`:\`scroll\``,
      'diff viewer overflow option',
    );
  },
};

function oneName(matches: RegExpMatchArray[], label: string): string {
  const names = new Set(matches.map((match) => match[1]));
  const [only] = names;
  if (only === undefined) {
    return fail('anchor-missing', `${label}: no selector of codePreviewSettings in the host file`);
  }
  if (names.size !== 1) {
    return fail(
      'symbol-ambiguous',
      `${label} resolves to ${names.size} distinct hooks (${[...names].join(', ')})`,
    );
  }
  return only;
}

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
