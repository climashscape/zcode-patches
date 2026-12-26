import { fail } from '../../src/engine/errors.js';
import { locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { HOST, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import { SESSION_CURATOR_SETTINGS } from './settings.js';

/**
 * The host constructs a GitCommitMessageGenerator wrapping the shared text
 * generator. Capture that instance so the curator payload can call the model
 * bound in its settings without building a second provider client. Exact 4.2.1 shape.
 */
const GENERATOR_SERVICE =
  /(?<svc>[\w$]+)=new [\w$]+\(\{currentModelProvider:\{async readCurrentModel\(\)\{return\(await [\w$]+\.modelSelection\.getView\(\)\)\.preferredSelection\?\?null\}\},textGenerator:\{async generateText\([\w$]+\)\{return await [\w$]+\.generateWorkspaceText\(\{workspacePath:[\w$]+\.workspacePath,\.\.\.[\w$]+\.workspaceIdentity\?\{workspaceIdentity:[\w$]+\.workspaceIdentity\}:\{\},selection:[\w$]+\.selection,prompt:[\w$]+\.prompt,querySource:[\w$]+\.querySource\}\)\}\},logger:[\w$]+\("git-commit-message"\)\}\)/;

/**
 * In-process session curator: watches the task index and CLI session database,
 * asks the model bound in its settings to title and group idle sessions, then
 * writes both databases and asks db-watch to refresh the sidebar.
 */
export const sessionCurator: PatchUnit = {
  id: 'session-curator',
  title: { zh: '会话命名与分组', en: 'Session titles and groups' },
  description: {
    zh: '在应用内监听会话数据库，为闲置会话生成中文标题并归入已有分组：优先用设置里绑定的模型，未绑定时取该会话任务记录的模型与思考档位（provider/model + thoughtLevel），都没有时不调用模型，也不退回工作区默认模型。',
    en: 'Watches the session databases in-process, titles idle sessions and assigns existing groups: prefers the model bound in settings, otherwise uses the model and thought level stored on the pending session task (provider/model + thoughtLevel), and calls nothing rather than the workspace default when neither exists.',
  },
  targets: [HOST],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  settings: SESSION_CURATOR_SETTINGS,
  apply(ctx: PatchContext): void {
    const host = resolveTargets(ctx.archive)[HOST];
    if (!host) return fail('target-missing', 'session-curator needs the host bundle');
    const text = ctx.text(host);
    const generator = locate(text, GENERATOR_SERVICE, 'host text generator service', 1)[0]!;
    const svc = generator.groups.svc!;
    // The anchor sits in a comma-separated declaration, so wrap the initializer
    // instead of inserting a statement between declarators.
    const expression = generator.text.slice(generator.text.indexOf('=') + 1);
    ctx.replace(
      host,
      generator,
      `${svc}=((__zp)=>{try{globalThis.__zcodePatchesSessionCuratorGen={service:__zp}}catch(error){}return __zp})(${expression})`,
      'publish host text generator service',
    );
    ctx.appendPayload(host, 'curator');
  },
};
