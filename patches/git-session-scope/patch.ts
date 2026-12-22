import { fail } from '../../src/engine/errors.js';
import { locate, locateOne, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import css from './styles.css.js';

const ID = 'git-session-scope';
const SUBAGENTS_ENTRY = /^\/out\/renderer\/assets\/subagentsStore-[\w-]+\.js$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceLiteral(ctx: PatchContext, entry: string, old: string, next: string, label: string): void {
  const located = locate(ctx.text(entry), new RegExp(escapeRegExp(old)), label, 1)[0] as Located;
  ctx.replace(entry, located, next, label);
}

function capture(text: string, pattern: RegExp, label: string, group: string): string {
  const located = locateOne(text, pattern, label);
  return located.groups[group]!;
}

/**
 * Per-session repository binding for the Repo Home container workspace:
 * discovery of nested repositories, draft/session pickers, gitService path
 * remapping (container -> bound repo) and focus derivation from native tool
 * operations (file writes first, reads/search/shell only as auxiliary hints).
 */
export const gitSessionScope: PatchUnit = {
  id: ID,
  title: { zh: '会话级仓库绑定', en: 'Session-bound repository scope' },
  description: {
    zh: '在非仓库容器工作区中按会话绑定当前 Git 仓库：嵌套仓库发现、草稿选仓、会话内自动跟随与手动锁定、git 请求路径适配、分支/摘要/worktree 入口恢复。',
    en: 'Binds the current Git repository per session inside a non-repository container workspace: nested-repo discovery, draft picker, auto-follow and manual lock, git request remapping and recovered branch/summary/worktree surfaces.',
  },
  targets: [RENDERER_JS, RENDERER_CSS],
  optionalEntries: [SUBAGENTS_ENTRY],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const entry = targets[RENDERER_JS];
    if (!entry || !targets[RENDERER_CSS]) {
      return fail('target-missing', `${ID} needs the renderer bundle and stylesheet`);
    }
    const text = ctx.text(entry);
    const react = capture(
      text,
      /\[u,d\]=\(0,(?<react>[\w$]+)\.useState\)\(\(\)=>of\(t,\{workspaceKey:l\}\)\)/,
      'renderer react namespace',
      'react',
    );
    const store = capture(
      text,
      /mi=(?<store>[\w$]+)\(e=>e\.getWorkspaceState\(I,R\)\.draftProjectId\?\?null\)/,
      'renderer session store',
      'store',
    );

    // 0. Side pane: re-render file-manager roots when the session repository binding changes.
    const sidePane = locateOne(text, /mobileStacked:[\w$]+=!1\}\)\{/, 'side pane component body');
    const sidePaneHook =
      `let __zpSideState=(0,${react}.useState)(0);` +
      `(0,${react}.useEffect)(()=>globalThis.__zcodePatchesGitScope?.subscribe?.(` +
      `()=>__zpSideState[1]((value)=>value+1))??void 0,[]);`;
    ctx.replace(entry, sidePane, `${sidePane.text}${sidePaneHook}`, 'side pane scope subscription');

    // 1. useGitRepository: re-run refresh whenever the session binding or discovery changes.
    replaceLiteral(
      ctx,
      entry,
      `p=(0,${react}.useRef)(null);return(0,${react}.useEffect)(()=>{let e={workspacePath:t`,
      `p=(0,${react}.useRef)(null);let __zpRevState=(0,${react}.useState)(0),__zpRev=__zpRevState[0],__zpRevSet=__zpRevState[1],__zpPrev=(0,${react}.useRef)(-1);(0,${react}.useEffect)(()=>globalThis.__zcodePatchesGitScope?.subscribe?.(()=>__zpRevSet((value)=>value+1))??void 0,[]);return(0,${react}.useEffect)(()=>{let e={workspacePath:t`,
      'useGitRepository scope subscription',
    );
    replaceLiteral(
      ctx,
      entry,
      'let i=qae(p.current,e);if(p.current=e,!i)return;',
      'let i=qae(p.current,e)||__zpPrev.current!==__zpRev;__zpPrev.current=__zpRev;if(p.current=e,!i)return;',
      'useGitRepository revision refresh',
    );
    replaceLiteral(
      ctx,
      entry,
      `}),()=>{a=!0}},[s,n,r,o,l,t,c]),(0,${react}.useMemo)(()=>{let e=u.workspaceKey===l?u:of(t,{workspaceKey:l})`,
      `}),()=>{a=!0}},[s,n,r,o,l,t,c,__zpRev]),(0,${react}.useMemo)(()=>{let e=u.workspaceKey===l?u:of(t,{workspaceKey:l})`,
      'useGitRepository effect dependencies',
    );

    // 2. File tree: refresh Git M/U status when the binding changes.
    replaceLiteral(
      ctx,
      entry,
      `P=(0,${react}.useRef)(!1);(0,${react}.useEffect)(()=>{m.current=S},[S])`,
      `P=(0,${react}.useRef)(!1);let __zpScopeState=(0,${react}.useState)(0),__zpScopeRev=__zpScopeState[0],__zpScopeSet=__zpScopeState[1];(0,${react}.useEffect)(()=>globalThis.__zcodePatchesGitScope?.subscribe?.(()=>__zpScopeSet((value)=>value+1))??void 0,[]);(0,${react}.useEffect)(()=>{m.current=S},[S])`,
      'file tree scope subscription',
    );
    replaceLiteral(
      ctx,
      entry,
      `},[R,B,V,t,e]);let ae=HYn({workspacePath:e`,
      `},[R,B,V,t,e]);(0,${react}.useEffect)(()=>{if(__zpScopeRev>0)V({workspaceGeneration:s.current})},[__zpScopeRev]);let ae=HYn({workspacePath:e`,
      'file tree git status refresh on scope change',
    );

    // 3. Observe native conversation frames (snapshot and deltas) for agent file operations.
    replaceLiteral(
      ctx,
      entry,
      'this.offFrame=this.transport.onFrame((e,t)=>{this.entries.get(e.topic)?.store.handleFrame(e,t)})',
      'this.offFrame=this.transport.onFrame((e,t)=>{this.entries.get(e.topic)?.store.handleFrame(e,t);try{globalThis.__zcodePatchesGitScope?.observeFrame?.(e,t)}catch(error){}})',
      'conversation frame observer',
    );

    // 4. Draft composer header: repository selector, repoRoot for the worktree start-ref selector.
    replaceLiteral(
      ctx,
      entry,
      'children:rn&&!sn?(0,$.jsx)(ezn,{onOpen:f,onSelectPlugin:fi,workspacePath:I,workspaceIdentity:R,remoteSessionId:L??void 0}):',
      'children:[globalThis.__zcodePatchesGitScope?.draftSelectorNode?.({workspacePath:I,workspaceIdentity:R})??null,rn&&!sn?(0,$.jsx)(ezn,{onOpen:f,onSelectPlugin:fi,workspacePath:I,workspaceIdentity:R,remoteSessionId:L??void 0}):',
      'draft composer repository selector',
    );
    replaceLiteral(
      ctx,
      entry,
      'branchListClassName:`max-h-48`,avoidPopoverCollisions:!1}):null',
      'branchListClassName:`max-h-48`,avoidPopoverCollisions:!1}):null]',
      'draft composer selector list close',
    );
    replaceLiteral(
      ctx,
      entry,
      '(0,$.jsx)(OCt,{projectId:mi,workspaceIdentity:R,selectedRef:_i.ref,currentBranchLabel:iR(',
      '(0,$.jsx)(OCt,{projectId:mi,workspaceIdentity:R,selectedRef:_i.ref,repoRoot:globalThis.__zcodePatchesGitScope?.draftRepoFor?.(I,R)??void 0,currentBranchLabel:iR(',
      'draft worktree start-ref repoRoot prop',
    );
    replaceLiteral(
      ctx,
      entry,
      'function OCt({projectId:e,workspaceIdentity:t,selectedRef:n,currentBranchLabel:r,onSelect:i,className:a})',
      'function OCt({projectId:e,workspaceIdentity:t,selectedRef:n,currentBranchLabel:r,onSelect:i,className:a,repoRoot:__zpRepoRoot})',
      'worktree start-ref selector repoRoot argument',
    );
    replaceLiteral(
      ctx,
      entry,
      's.listStartRefs({projectId:e,...f?{workspaceIdentity:f}:{}})',
      's.listStartRefs({projectId:e,...f?{workspaceIdentity:f}:{},...__zpRepoRoot?{repoRoot:__zpRepoRoot}:{}})',
      'worktree start-ref listStartRefs repoRoot',
    );
    replaceLiteral(
      ctx,
      entry,
      '},[f,s,c,e]);let p=u?.head??null',
      '},[f,s,c,e,__zpRepoRoot]);let p=u?.head??null',
      'worktree start-ref effect dependency',
    );

    // 5. Workspace header (task view): session repository selector.
    replaceLiteral(
      ctx,
      entry,
      'title:c,children:(0,$.jsx)(`span`,{className:`min-w-0 truncate`,children:c})}),',
      'title:c,children:(0,$.jsx)(`span`,{className:`min-w-0 truncate`,children:c})}),globalThis.__zcodePatchesGitScope?.sessionSelectorNode?.({workspacePath:n,workspaceIdentity:i,activeTaskId:u,variant:e,worktreeRoot:typeof m?.worktreeRoot==="string"?m.worktreeRoot:void 0})??null,',
      'task header repository selector',
    );

    // 6. Draft send path: worktree guard/repoRoot, initial binding on normal draft send, fork repoRoot.
    replaceLiteral(
      ctx,
      entry,
      'if(v){let t=De.managedWorktreeService,n=is.getState().getWorkspaceState(l,u).draftProjectId;if(!t||!n)return`blocked`;',
      'if(v){let t=De.managedWorktreeService,n=is.getState().getWorkspaceState(l,u).draftProjectId,__zpDraftRepo=globalThis.__zcodePatchesGitScope?.draftRepoFor?.(l,u)??null,__zpRequireRepo=globalThis.__zcodePatches?.flags?.["git-session-scope"]===true;if(!t||!n||__zpRequireRepo&&!__zpDraftRepo)return`blocked`;',
      'worktree draft requires selected repo',
    );
    replaceLiteral(
      ctx,
      entry,
      'i=await t.startNewTask({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},projectId:n,ref:v.ref,envelope:r});',
      'i=await t.startNewTask({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},projectId:n,ref:v.ref,repoRoot:__zpDraftRepo,envelope:r});',
      'worktree startNewTask repoRoot',
    );
    replaceLiteral(
      ctx,
      entry,
      'let S=t??x.sessionId;',
      'let S=t??x.sessionId;if(t===null)try{globalThis.__zcodePatchesGitScope?.onDraftSessionStarted?.(l,u,S)}catch(error){}',
      'draft send initial session binding',
    );
    replaceLiteral(
      ctx,
      entry,
      'r.forkToWorktree({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},envelope:i})',
      'r.forkToWorktree({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},repoRoot:globalThis.__zcodePatchesGitScope?.repoForSession?.(l,u,t)??void 0,envelope:i})',
      'forkToWorktree repoRoot',
    );

    // 7. Base services registration: wrap gitService so container workspace requests resolve to the session repo.
    const subagents = ctx.findEntry(SUBAGENTS_ENTRY);
    replaceLiteral(
      ctx,
      subagents,
      'registerBaseServices:t=>e({baseServices:t})',
      'registerBaseServices:t=>e({baseServices:globalThis.__zcodePatchesGitScope?.wrapServices?.(t)??t})',
      'base services gitService adapter',
    );

    ctx.appendPayload(entry, 'index', { host: { React: react, store } });
    ctx.appendCss(css);
  },
};
