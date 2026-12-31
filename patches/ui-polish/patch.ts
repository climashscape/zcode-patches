import { fail } from '../../src/engine/errors.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'ui-polish';

function replaceLiteral(
  ctx: PatchContext,
  entry: string,
  text: string,
  old: string,
  next: string,
  label: string,
): void {
  const first = text.indexOf(old);
  if (first < 0) return fail('anchor-missing', `anchor ${label} matched 0 times`, { label });
  if (text.indexOf(old, first + old.length) >= 0) {
    return fail('anchor-count', `anchor ${label} matched more than once`, { label });
  }
  ctx.replace(entry, { start: first, end: first + old.length, text: old, groups: {} }, next, label);
}

/** Tailwind's 9rem cap kept the composer todo preview to about four rows. */
const TODO_LIST_CLASS = 'className:`max-h-36 overflow-y-auto overscroll-contain`';

/** Official plugin hooks have no recorded marketplace scope; the badge renders "Scope unknown". */
const PLUGIN_HOOK_SCOPE = 'pluginScope:n?r.get(e.id):void 0';

/**
 * Small 4.2.4 UI fixes: the composer status capsule's todo list preview gets a
 * readable height (up to min(60dvh, 32rem)) instead of the 9rem default, and a
 * plugin hook without a recorded scope falls back to the user scope instead of
 * showing the "Scope unknown" badge.
 */
export const uiPolish: PatchUnit = {
  id: ID,
  title: { zh: '界面细节调整', en: 'UI polish' },
  description: {
    zh: '抬高输入栏下方状态胶囊的待办清单预览高度（默认 9rem 只露约四行，改为最高 min(60dvh,32rem)）；插件 Hook 未记录作用域时回退到用户作用域，不再显示「作用域未知」。',
    en: 'Raises the todo list preview inside the composer status capsule from the default 9rem (about four rows) to at most min(60dvh, 32rem), and falls back to the user scope for plugin hooks without a recorded scope instead of showing the “Scope unknown” badge.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.4'],
  apply(ctx: PatchContext): void {
    const entry = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!entry) return fail('target-missing', `${ID} needs the renderer bundle`);
    const text = ctx.text(entry);
    replaceLiteral(
      ctx,
      entry,
      text,
      TODO_LIST_CLASS,
      `${TODO_LIST_CLASS},style:(${ctx.flag()})?{maxHeight:"min(60dvh,32rem)"}:void 0`,
      'todo list preview height',
    );
    replaceLiteral(
      ctx,
      entry,
      text,
      PLUGIN_HOOK_SCOPE,
      `pluginScope:(n?r.get(e.id):void 0)??((${ctx.flag()})?"user":void 0)`,
      'plugin hook scope fallback',
    );
  },
};
