import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { CLI, CLI_ENTRY, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'steer-rewind-cut';

/**
 * The live row truncation in `ProductProjection.onRewindTriggered`: the turn
 * header row and the target row feed the removal boundary. Shape-only anchor:
 * minified names are captured rather than written down.
 */
const REWIND_CUT =
  /let (?<header>[\w$]+)=this\.turnHeaderRowIdByTurnId\.get\((?<row>[\w$]+)\.turnId\)\?\?(?<target>[\w$]+),(?<from>[\w$]+)=Math\.min\(\k<header>,\k<target>\)/;

/**
 * Fix the live rewind range for guide steer edits. `editUserQuery` on a steer
 * message keeps the earlier messages of its turn in the persisted branch
 * (`selectActiveConversationBranch` cuts at the steer message), while the live
 * projection removed rows from the turn header, hiding the whole turn's
 * earlier Q&A and tool work until a cold resume. Cut from the steer row itself
 * when the target is a guided userInput row; all other targets keep the whole
 * turn removal.
 */
export const steerRewindCut: PatchUnit = {
  id: ID,
  title: { zh: '引导消息编辑回退范围', en: 'Steer edit rewind range' },
  description: {
    zh: 'CLI 补丁：编辑同一轮内的引导（steer）用户消息时，实时对话投影只从被编辑消息所在行起截断，保留该轮更早的用户提问、问答与工具过程；普通消息编辑、重试与冷恢复行为不变。',
    en: 'CLI patch: when a guide steer user message inside a turn is edited, the live conversation projection cuts rows from the edited message row instead of the turn header, keeping the turn earlier prompts, answers and tool work visible; normal edits, retries and cold resume stay unchanged.',
  },
  targets: [CLI],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  apply(ctx: PatchContext): void {
    const text = ctx.text(CLI_ENTRY);
    const cut = locate(text, REWIND_CUT, 'rewind row cut', 1)[0] as Located;
    const { header, row, target, from } = cut.groups;
    if (!header || !row || !target || !from) {
      return fail('anchor-mismatch', `${ID}: rewind row cut is missing captured identifiers`);
    }
    ctx.replace(
      CLI_ENTRY,
      cut,
      `let ${header}=this.turnHeaderRowIdByTurnId.get(${row}.turnId)??${target},` +
        `${from}=globalThis.__zcodePatchesSteerRewindCut?.enabled?.()===!0&&${row}.kind==="userInput"&&${row}.guided===!0?${target}:Math.min(${header},${target})`,
      'rewind row cut',
    );
    // The CLI bundle is a Node script outside app.asar, so the gate is read
    // from the shared settings file before the projection code runs.
    ctx.prependPayload(CLI_ENTRY, 'gate', { host: { fs: 'require("node:fs")' } });
  },
};
