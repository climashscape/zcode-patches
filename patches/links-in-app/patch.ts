import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

/** Exactly one match: none is a missing anchor, several means the bundle's shape changed. */
function exactlyOne(text: string, pattern: RegExp, label: string): Located {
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

/**
 * `resolveMessageLinkOpenTarget`: the left-click default goes through a
 * local/private-host heuristic, so public links leave for the system browser.
 * The anchor captures the function, its parameter and the heuristic helper.
 */
const LINK_TARGET =
  /function (?<fn>[\w$]+)\((?<input>[\w$]+)\)\{return \k<input>\.forceExternal\?`external-browser`:\k<input>\.forceInApp\|\|(?<isLocal>[\w$]+)\(\k<input>\.href\)\?`app-browser`:`external-browser`\}/;

/**
 * Markdown links in chat open in the built-in browser by default. Ctrl/Cmd
 * click and the context-menu item keep forcing the system browser.
 */
export const linksInApp: PatchUnit = {
  id: 'links-in-app',
  title: { zh: '链接在应用内打开', en: 'Open links in the app' },
  description: {
    zh: '聊天正文里的链接单击时在内置浏览器打开，不再跳到系统浏览器。Ctrl/Cmd+单击与右键的「在浏览器中打开」仍然走系统浏览器。',
    en: 'A plain click on a link in the chat opens it in the built-in browser instead of the system browser. Ctrl/Cmd+click and the context-menu "open in browser" still use the system browser.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  apply(ctx: PatchContext): void {
    const renderer = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!renderer) return fail('target-missing', 'links-in-app needs the renderer bundle');
    const target = exactlyOne(ctx.text(renderer), LINK_TARGET, 'message link open target');
    const { fn, input, isLocal } = target.groups;
    ctx.replace(
      renderer,
      target,
      `function ${fn}(${input}){return ${input}.forceExternal?\`external-browser\`:(${ctx.flag()}&&/^https?:/i.test(${input}.href))?\`app-browser\`:${input}.forceInApp||${isLocal}(${input}.href)?\`app-browser\`:\`external-browser\`}`,
      'message link open target',
    );
  },
};
