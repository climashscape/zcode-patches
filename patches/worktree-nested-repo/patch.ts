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
    zh: '让新建 worktree 任务、fork 到 worktree 与 worktree 分支候选列表支持渲染层传入的嵌套仓库 repoRoot，并支持指定已有 worktree 直接在其上开会话，以及 fork 时可选是否带入未提交改动；缺省仍按项目主根与原有行为处理。',
    en: 'Teaches worktree creation, fork-to-worktree and start-ref listing to consume a nested repoRoot from the renderer, lets a new task start inside an existing managed worktree, and makes carrying uncommitted changes on fork optional, while preserving the primary-root fallback.',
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
      'let Le=(await g(B.projectId)).roots.find(ae=>ae.isPrimary)?.rootPath;if(!Le||!Xr(Le,B.workspacePath))throw new Error("worktree.not-primary-root");let __zpSource=globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof B.repoRoot==="string"&&B.repoRoot.trim()?B.repoRoot.trim():B.workspacePath;if(__zpSource!==B.workspacePath){let __zpBase=Le.replace(/\\/+$/,""),__zpRepo=__zpSource.replace(/\\/+$/,"");if(__zpRepo!==__zpBase&&!__zpRepo.startsWith(__zpBase+"/"))throw new Error("worktree.not-primary-root")}let __zpExisting=globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof B.worktreeRoot==="string"&&B.worktreeRoot.trim()?B.worktreeRoot.trim():null;if(__zpExisting){let __zpWt=await e.git.resolveManagedWorktree(__zpExisting);if(!__zpWt)throw new Error("worktree.not-managed");let __zpRoots=(await g(B.projectId)).roots.map(ae=>ae.rootPath);if(!__zpRoots.some(ae=>Xr(ae,__zpWt.sourceRoot)||Bu(ae,__zpWt.sourceRoot)||Bu(__zpWt.sourceRoot,ae)))throw new Error("worktree.not-primary-root");if(!await j(B))return{ok:!1,error:Or("unsupported-agent")};let __zpRefs=await e.git.listStartRefs({sourcePath:__zpWt.worktreeRoot}),__zpHead=__zpRefs&&__zpRefs.head&&typeof __zpRefs.head.sha==="string"?__zpRefs.head.sha:"";if(!__zpHead)throw new Error("worktree.not-managed");let __zpCwd=__zpWt.worktreeRoot;if(Bu(__zpWt.sourceRoot,B.workspacePath)){let __zpRel=oI(__zpWt.sourceRoot,B.workspacePath);if(__zpRel&&!__zpRel.startsWith(".."))__zpCwd=gM(__zpWt.worktreeRoot,__zpRel)}return V({record:{id:Qd(),kind:"new-task",projectId:B.projectId,workspacePath:B.workspacePath,...qM(B),phase:"creating",ref:null,worktreePath:__zpWt.worktreeRoot,output:"",error:null,promptText:typeof se.firstInput.text=="string"?se.firstInput.text:"",parentSessionId:null,createdAt:t()},envelope:X,sourcePath:__zpWt.sourceRoot,created:{worktree:{path:__zpWt.worktreeRoot,head:__zpHead,sourceRoot:__zpWt.sourceRoot},cwd:__zpCwd},sessionId:gke(X)??`${xI}${Qd()}`,sentCommand:null,commandId:X.commandId,localMode:!1,running:!1})}return await j(B)?V({record:{id:Qd(),kind:"new-task"',
      'worktree startNewTask source repo',
    );

    replaceOnce(
      ctx,
      host,
      '...B.record.kind==="fork"?{carryChanges:!0}:{}',
      '...B.record.kind==="fork"&&B.record.carryChanges!==!1?{carryChanges:!0}:{}',
      'worktree fork carryChanges gate',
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
      'parentSessionId:X.sessionId,createdAt:t()},envelope:X,',
      'parentSessionId:X.sessionId,createdAt:t(),carryChanges:B.carryChanges!==!1},envelope:X,',
      'worktree fork carryChanges record',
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
