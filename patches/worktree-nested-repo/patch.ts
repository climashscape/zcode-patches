import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { HOST, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'worktree-nested-repo';

function replaceOnce(ctx: PatchContext, entry: string, old: string, next: string, label: string): void {
  const located = locate(ctx.text(entry), new RegExp(escapeRegExp(old)), label, 1)[0] as Located;
  ctx.replace(entry, located, next, label);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Repo Home keeps nested repositories inside one non-repository workspace.
 * `startNewTask`, `forkToWorktree` and `listStartRefs` therefore need a
 * renderer-supplied `repoRoot` to use as the worktree source, while calls
 * without it keep the 4.2.1 behaviour unchanged.
 */
export const worktreeNestedRepo: PatchUnit = {
  id: ID,
  title: { zh: '嵌套仓库 worktree 源', en: 'Nested-repo worktree source' },
  description: {
    zh: '让新建 worktree 任务、fork 到 worktree 与 worktree 分支候选列表支持渲染层传入的嵌套仓库 repoRoot；缺省仍按项目主根处理。',
    en: 'Teaches worktree creation, fork-to-worktree and start-ref listing to consume a nested repoRoot from the renderer while preserving the primary-root fallback.',
  },
  targets: [HOST],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  apply(ctx: PatchContext): void {
    const host = resolveTargets(ctx.archive)[HOST];
    if (!host) return fail('target-missing', `${ID} needs the host bundle`);
    const text = ctx.text(host);

    replaceOnce(
      ctx,
      host,
      'let Le=(await g(B.projectId)).roots.find(ae=>ae.isPrimary)?.rootPath;if(!Le||!Xr(Le,B.workspacePath))throw new Error("worktree.not-primary-root");return await j(B)?V({record:{id:Qd(),kind:"new-task"',
      'let Le=(await g(B.projectId)).roots.find(ae=>ae.isPrimary)?.rootPath;if(!Le||!Xr(Le,B.workspacePath))throw new Error("worktree.not-primary-root");let __zpSource=globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof B.repoRoot==="string"&&B.repoRoot.trim()?B.repoRoot.trim():B.workspacePath;if(__zpSource!==B.workspacePath){let __zpBase=Le.replace(/\\/+$/,""),__zpRepo=__zpSource.replace(/\\/+$/,"");if(__zpRepo!==__zpBase&&!__zpRepo.startsWith(__zpBase+"/"))throw new Error("worktree.not-primary-root")}return await j(B)?V({record:{id:Qd(),kind:"new-task"',
      'worktree startNewTask source repo',
    );

    replaceOnce(
      ctx,
      host,
      'sourcePath:B.workspacePath,created:null',
      'sourcePath:__zpSource,created:null',
      'worktree startNewTask sourcePath',
    );

    replaceOnce(
      ctx,
      host,
      'let se=(await e.repository()).resolveSessionDirectories({workspacePath:B.workspacePath,...qM(B),taskId:X.sessionId});if(!se.projectId)throw new Error("worktree.requires-project");return V({record:{id:Qd(),kind:"fork"',
      'let se=(await e.repository()).resolveSessionDirectories({workspacePath:B.workspacePath,...qM(B),taskId:X.sessionId});if(!se.projectId)throw new Error("worktree.requires-project");let __zpSource=se.cwd??se.workspacePath;if(globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof B.repoRoot==="string"&&B.repoRoot.trim()){let __zpRepo=B.repoRoot.trim().replace(/\\/+$/,""),__zpBase=(B.workspacePath??"").replace(/\\/+$/,"");if(__zpRepo===__zpBase||__zpRepo.startsWith(__zpBase+"/"))__zpSource=__zpRepo}return V({record:{id:Qd(),kind:"fork"',
      'worktree fork source repo',
    );

    replaceOnce(
      ctx,
      host,
      'sourcePath:se.cwd??se.workspacePath,created:null',
      'sourcePath:__zpSource,created:null',
      'worktree fork sourcePath',
    );

    replaceOnce(
      ctx,
      host,
      'async listStartRefs(B){let se=(await g(B.projectId)).roots.find(Ce=>Ce.isPrimary)?.rootPath;return se?await e.git.listStartRefs({sourcePath:se}):null}',
      'async listStartRefs(B){let se=(await g(B.projectId)).roots.find(Ce=>Ce.isPrimary)?.rootPath,__zpRoot=globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof B.repoRoot==="string"&&B.repoRoot.trim()?B.repoRoot.trim():null;if(se&&__zpRoot){let __zpRepo=__zpRoot.replace(/\\/+$/,""),__zpBase=se.replace(/\\/+$/,"");if(__zpRepo!==__zpBase&&!__zpRepo.startsWith(__zpBase+"/"))__zpRoot=null}let __zpSource=__zpRoot??se;return __zpSource?await e.git.listStartRefs({sourcePath:__zpSource}):null}',
      'worktree listStartRefs repo',
    );

    void text;
  },
};
