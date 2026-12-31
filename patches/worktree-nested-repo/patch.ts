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
  compat: ['4.2.4'],
  apply(ctx: PatchContext): void {
    const host = resolveTargets(ctx.archive)[HOST];
    if (!host) return fail('target-missing', `${ID} needs the host bundle`);
    const text = ctx.text(host);

    replaceOnce(
      ctx,
      host,
      'let Ne=(await g(F.projectId)).roots.find(ae=>ae.isPrimary)?.rootPath;if(!Ne||!Qr(Ne,F.workspacePath))throw new Error("worktree.not-primary-root");return await W(F)?K({record:{id:nl(),kind:"new-task"',
      'let Ne=(await g(F.projectId)).roots.find(ae=>ae.isPrimary)?.rootPath;if(!Ne||!Qr(Ne,F.workspacePath))throw new Error("worktree.not-primary-root");let __zpSource=globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof F.repoRoot==="string"&&F.repoRoot.trim()?F.repoRoot.trim():F.workspacePath;if(__zpSource!==F.workspacePath){let __zpBase=Ne.replace(/\\/+$/,""),__zpRepo=__zpSource.replace(/\\/+$/,"");if(__zpRepo!==__zpBase&&!__zpRepo.startsWith(__zpBase+"/"))throw new Error("worktree.not-primary-root")}let __zpExisting=globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof F.worktreeRoot==="string"&&F.worktreeRoot.trim()?F.worktreeRoot.trim():null;if(__zpExisting){let __zpWt=await e.git.resolveManagedWorktree(__zpExisting);if(!__zpWt)throw new Error("worktree.not-managed");let __zpRoots=(await g(F.projectId)).roots.map(ae=>ae.rootPath);if(!__zpRoots.some(ae=>Qr(ae,__zpWt.sourceRoot)||Uu(ae,__zpWt.sourceRoot)||Uu(__zpWt.sourceRoot,ae)))throw new Error("worktree.not-primary-root");if(!await W(F))return{ok:!1,error:Mr("unsupported-agent")};let __zpRefs=await e.git.listStartRefs({sourcePath:__zpWt.worktreeRoot}),__zpHead=__zpRefs&&__zpRefs.head&&typeof __zpRefs.head.sha==="string"?__zpRefs.head.sha:"";if(!__zpHead)throw new Error("worktree.not-managed");let __zpCwd=__zpWt.worktreeRoot;if(Uu(__zpWt.sourceRoot,F.workspacePath)){let __zpRel=cI(__zpWt.sourceRoot,F.workspacePath);if(__zpRel&&!__zpRel.startsWith(".."))__zpCwd=SM(__zpWt.worktreeRoot,__zpRel)}return K({record:{id:nl(),kind:"new-task",projectId:F.projectId,workspacePath:F.workspacePath,...YM(F),phase:"creating",ref:null,worktreePath:__zpWt.worktreeRoot,output:"",error:null,promptText:typeof ie.firstInput.text=="string"?ie.firstInput.text:"",parentSessionId:null,createdAt:t()},envelope:ee,sourcePath:__zpWt.sourceRoot,created:{worktree:{path:__zpWt.worktreeRoot,head:__zpHead,sourceRoot:__zpWt.sourceRoot},cwd:__zpCwd},sessionId:Eke(ee)??`${NI}${nl()}`,sentCommand:null,commandId:ee.commandId,localMode:!1,running:!1})}return await W(F)?K({record:{id:nl(),kind:"new-task"',
      'worktree startNewTask source repo',
    );

    replaceOnce(
      ctx,
      host,
      '...F.record.kind==="fork"?{carryChanges:!0}:{}',
      '...F.record.kind==="fork"&&F.record.carryChanges!==!1?{carryChanges:!0}:{}',
      'worktree fork carryChanges gate',
    );

    replaceOnce(
      ctx,
      host,
      'sourcePath:F.workspacePath,created:null',
      'sourcePath:__zpSource,created:null',
      'worktree startNewTask sourcePath',
    );

    replaceOnce(
      ctx,
      host,
      'let ie=(await e.repository()).resolveSessionDirectories({workspacePath:F.workspacePath,...YM(F),taskId:ee.sessionId});if(!ie.projectId)throw new Error("worktree.requires-project");return K({record:{id:nl(),kind:"fork"',
      'let ie=(await e.repository()).resolveSessionDirectories({workspacePath:F.workspacePath,...YM(F),taskId:ee.sessionId});if(!ie.projectId)throw new Error("worktree.requires-project");let __zpSource=ie.cwd??ie.workspacePath;if(globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof F.repoRoot==="string"&&F.repoRoot.trim()){let __zpRepo=F.repoRoot.trim().replace(/\\/+$/,""),__zpBase=(F.workspacePath??"").replace(/\\/+$/,"");if(__zpRepo===__zpBase||__zpRepo.startsWith(__zpBase+"/"))__zpSource=__zpRepo}return K({record:{id:nl(),kind:"fork"',
      'worktree fork source repo',
    );

    replaceOnce(
      ctx,
      host,
      'sourcePath:ie.cwd??ie.workspacePath,created:null',
      'sourcePath:__zpSource,created:null',
      'worktree fork sourcePath',
    );

    replaceOnce(
      ctx,
      host,
      'parentSessionId:ee.sessionId,createdAt:t()},envelope:ee,',
      'parentSessionId:ee.sessionId,createdAt:t(),carryChanges:F.carryChanges!==!1},envelope:ee,',
      'worktree fork carryChanges record',
    );

    replaceOnce(
      ctx,
      host,
      'async listStartRefs(F){let ie=(await g(F.projectId)).roots.find(Pe=>Pe.isPrimary)?.rootPath;return ie?await e.git.listStartRefs({sourcePath:ie}):null}',
      'async listStartRefs(F){let ie=(await g(F.projectId)).roots.find(Pe=>Pe.isPrimary)?.rootPath,__zpRoot=globalThis.__zcodePatches?.flags?.["worktree-nested-repo"]===true&&typeof F.repoRoot==="string"&&F.repoRoot.trim()?F.repoRoot.trim():null;if(ie&&__zpRoot){let __zpRepo=__zpRoot.replace(/\\/+$/,""),__zpBase=ie.replace(/\\/+$/,"");if(__zpRepo!==__zpBase&&!__zpRepo.startsWith(__zpBase+"/"))__zpRoot=null}let __zpSource=__zpRoot??ie;return __zpSource?await e.git.listStartRefs({sourcePath:__zpSource}):null}',
      'worktree listStartRefs repo',
    );

    void text;
  },
};
