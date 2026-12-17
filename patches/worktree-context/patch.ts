import { locate, type Located } from '../../src/engine/locate.js';
import { CLI, CLI_ENTRY, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'worktree-context';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceOnce(ctx: PatchContext, old: string, next: string, label: string): void {
  const located = locate(ctx.text(CLI_ENTRY), new RegExp(escapeRegExp(old)), label, 1)[0] as Located;
  ctx.replace(CLI_ENTRY, located, next, label);
}

/**
 * The desktop CLI bundle is patched through the CLI channel beside app.asar.
 * Worktree sessions get their instructions from the global file and the home
 * workspace root instead of the selected repository's own copy, plus a short
 * reminder in the internal environment section. Normal sessions are untouched.
 */
export const worktreeContext: PatchUnit = {
  id: ID,
  title: { zh: 'Worktree 会话上下文', en: 'Worktree session context' },
  description: {
    zh: 'CLI 补丁：worktree 会话只注入全局与 home 顶层 AGENTS.md，并在内部环境上下文追加只改当前 worktree 副本的提醒；让嵌套仓库 worktree 被识别为主工作区血统；普通会话保持原行为。',
    en: 'CLI patch: worktree sessions load only the global and home AGENTS.md files and append a worktree-only reminder to the internal environment context; nested-repo worktrees are accepted as lineage of the home workspace; normal sessions stay unchanged.',
  },
  targets: [CLI],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  apply(ctx: PatchContext): void {
    replaceOnce(
      ctx,
      'userInstructions:{..._,workingDirectory:_.workingDirectory??p}',
      'userInstructions:globalThis.__zcodePatchesCli?.userInstructions?.(p,o.additionalDirectories,_)??{..._,workingDirectory:_.workingDirectory??p}',
      'CLI instruction root for worktree sessions',
    );
    replaceOnce(
      ctx,
      'function l3o(e,t=[]){let n=u3o(o$e(e,t));return{',
      'function l3o(e,t=[]){let n=u3o(o$e(e,t));{let __zp=globalThis.__zcodePatchesCli?.worktreeReminder?.(e.cwd,t);if(__zp)n+="\\n"+__zp}return{',
      'CLI environment reminder for worktree sessions',
    );
    replaceOnce(
      ctx,
      'if(o){let b=t?.shell===MU&&e.shell!==MU;return{content:u3o(e,b?t.shell:void 0),environment:{full:o,snapshot:e}}}',
      'if(o){let b=t?.shell===MU&&e.shell!==MU,__zpc=u3o(e,b?t.shell:void 0),__zpr=globalThis.__zcodePatchesCli?.worktreeReminder?.(e.cwd,e.additionalWorkingDirectories);if(__zpr)__zpc+="\\n"+__zpr;return{content:__zpc,environment:{full:o,snapshot:e}}}',
      'CLI environment announcement reminder for worktree sessions',
    );
    replaceOnce(
      ctx,
      'let c=await Dwt({workspacePath:t,dataBaseDir:a},UPo);return c===t?"other":await YUe(c)===i?"worktree":"other"}',
      'let c=await Dwt({workspacePath:t,dataBaseDir:a},UPo);if(c===t)return"other";let __c=await YUe(c),__w=__c?(0,XUe.relative)(i,__c):"";return __c===i||__w&&!__w.startsWith("..")&&!(0,XUe.isAbsolute)(__w)?"worktree":"other"}',
      'CLI lineage recognizes nested-repo worktrees in the home workspace',
    );
    // The CLI bootstraps its runtime synchronously, so the payload must be in place before main runs.
    ctx.prependPayload(CLI_ENTRY, 'context', { host: { fs: 'require("node:fs")' } });
  },
};
