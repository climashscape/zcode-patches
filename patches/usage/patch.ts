import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { MAIN, RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import { USAGE_SETTINGS } from './settings.js';
import styles from './styles.css.js';

/**
 * The main bundle builds its own `require` with `createRequire(import.meta.url)`.
 * Three createRequire imports exist in the bundle; this one sits in the chunk
 * that carries the main entry next to the path helpers, and is the one the
 * runtime unit also uses. Anchoring the pair of imports keeps the match unique.
 */
const CREATE_REQUIRE =
  /import\{createRequire as (?<createRequire>[\w$]+)\}from"node:module";import\{dirname as [\w$]+,join as [\w$]+\}from"node:path"/;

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
 * Channel usage panel. Four adapters run in the main process: Start Plan,
 * OpenCode Go, the local VibeCafe summary and CommandCode. Credentials are
 * settings of kind `secret`, entered by the user on the settings page and read
 * only through `globalThis.__zcodePatches.secret(key)`; this unit contains no
 * credential decryption and reads no browser cookie database. The renderer
 * receives ready-made numbers and never performs network requests.
 */
export const usage: PatchUnit = {
  id: 'usage',
  title: { zh: '渠道用量面板', en: 'Channel usage panel' },
  description: {
    zh: '在输入栏上方（或右下角）显示 Start Plan、OpenCode Go、本机用量与 CommandCode 的用量和配额。Start Plan 与本机用量自动读取本机凭据，OpenCode Go 与 CommandCode 在「设置 → 补丁 → 用量」中填写；凭据只保存在本机并由主进程读取。',
    en: 'Shows usage and quotas for Start Plan, OpenCode Go, local usage and CommandCode above the composer (or in the bottom-right corner). Start Plan and local usage read local credentials by themselves; OpenCode Go and CommandCode are entered under Settings → Patches → Usage, stored locally and read only by the main process.',
  },
  targets: [MAIN, RENDERER_JS, RENDERER_CSS],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: USAGE_SETTINGS,
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const renderer = targets[RENDERER_JS];
    if (!main) return fail('target-missing', 'usage needs the main bundle');
    if (!renderer) return fail('target-missing', 'usage needs the renderer bundle');
    const anchor = exactlyOne(ctx.text(main), CREATE_REQUIRE, 'usage createRequire import');
    const createRequire = anchor.groups.createRequire!;
    ctx.appendPayload(main, 'main', {
      host: { require: `${createRequire}(import.meta.url)` },
      data: { clientVersion: ctx.inputs.clientVersion },
    });
    ctx.appendPayload(renderer, 'renderer', { data: {} });
    ctx.appendCss(styles);
  },
};
