import { fail } from '../../src/engine/errors.js';
import { locate, locateOne, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import {
  HOST,
  MAIN,
  PRELOAD,
  RENDERER_CSS,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
} from '../../src/engine/unit.js';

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
  targets: [MAIN, PRELOAD, HOST, RENDERER_JS, RENDERER_CSS],
  optionalEntries: [SUBAGENTS_ENTRY],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.4'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const entry = targets[RENDERER_JS];
    const main = targets[MAIN];
    const preload = targets[PRELOAD];
    const host = targets[HOST];
    if (!entry || !targets[RENDERER_CSS] || !main || !preload || !host) {
      return fail(
        'target-missing',
        `${ID} needs the renderer bundle, stylesheet, main, preload and host bundles`,
      );
    }
    const text = ctx.text(entry);
    const react = capture(
      text,
      /\[u,d\]=\(0,(?<react>[\w$]+)\.useState\)\(\(\)=>[\w$]+\(t,\{workspaceKey:l\}\)\)/,
      'renderer react namespace',
      'react',
    );
    const store = capture(
      text,
      /(?<store>[\w$]+)\(e=>e\.getWorkspaceState\(I,R\)\.draftProjectId\?\?null\)/,
      'renderer session store',
      'store',
    );
    const services = capture(
      text,
      /s=(?<services>[\w$]+)\(\)\?\.managedWorktreeService,/,
      'worktree services accessor',
      'services',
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
      'let i=Eoe(p.current,e);if(p.current=e,!i)return;',
      'let i=Eoe(p.current,e)||__zpPrev.current!==__zpRev;__zpPrev.current=__zpRev;if(p.current=e,!i)return;',
      'useGitRepository revision refresh',
    );
    replaceLiteral(
      ctx,
      entry,
      `}),()=>{a=!0}},[s,n,r,o,l,t,c]),(0,${react}.useMemo)(()=>{let e=u.workspaceKey===l?u:Ld(t,{workspaceKey:l})`,
      `}),()=>{a=!0}},[s,n,r,o,l,t,c,__zpRev]),(0,${react}.useMemo)(()=>{let e=u.workspaceKey===l?u:Ld(t,{workspaceKey:l})`,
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
      `},[R,B,V,t,e]);let ae=rZn({workspacePath:e`,
      `},[R,B,V,t,e]);(0,${react}.useEffect)(()=>{if(__zpScopeRev>0)V({workspaceGeneration:s.current})},[__zpScopeRev]);let ae=rZn({workspacePath:e`,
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
      'children:rn&&!cn?(0,$.jsx)(LBn,{onOpen:f,onSelectPlugin:di,workspacePath:I,workspaceIdentity:R,remoteSessionId:L??void 0}):',
      'children:[globalThis.__zcodePatchesGitScope?.draftSelectorNode?.({workspacePath:I,workspaceIdentity:R})??null,rn&&!cn?(0,$.jsx)(LBn,{onOpen:f,onSelectPlugin:di,workspacePath:I,workspaceIdentity:R,remoteSessionId:L??void 0}):',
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
      '(0,$.jsx)(nTt,{projectId:pi,workspaceIdentity:R,selectedRef:gi.ref,currentBranchLabel:$I(',
      '(0,$.jsx)(nTt,{projectId:pi,workspaceIdentity:R,selectedRef:gi.ref,repoRoot:globalThis.__zcodePatchesGitScope?.draftRepoFor?.(I,R)??void 0,selectedWorktree:gi.worktreeRoot,onSelectExisting:vi.onSelectExisting,workspacePath:I,currentBranchLabel:$I(',
      'draft worktree start-ref repoRoot prop',
    );
    replaceLiteral(
      ctx,
      entry,
      'function nTt({projectId:e,workspaceIdentity:t,selectedRef:n,currentBranchLabel:r,onSelect:i,className:a})',
      'function nTt({projectId:e,workspaceIdentity:t,selectedRef:n,currentBranchLabel:r,onSelect:i,className:a,repoRoot:__zpRepoRoot,selectedWorktree:__zpSelectedWt,onSelectExisting:__zpOnSelectExisting,workspacePath:__zpWorkspacePath})',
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
    replaceLiteral(
      ctx,
      entry,
      'f=t?.trim()||void 0;(0,Q.useEffect)(()=>{if(!c||!s)return;let t=!1;return ',
      `f=t?.trim()||void 0,__zpZhLoc=typeof navigator!=="undefined"&&/^zh/i.test(navigator.language||""),[__zpExistingWts,__zpSetExistingWts]=(0,Q.useState)([]),__zpInventory=${services}()?.managedWorktreeInventoryService;` +
        '(0,Q.useEffect)(()=>{if(!c||!__zpInventory||typeof __zpInventory.listWorktrees!=="function")return;let __zpAlive=!0;Promise.resolve(__zpInventory.listWorktrees()).then((__zpList)=>{if(!__zpAlive)return;let __zpBasePath=typeof __zpWorkspacePath==="string"?__zpWorkspacePath.replace(/\\/+$/,""):"";__zpSetExistingWts((Array.isArray(__zpList)?__zpList:[]).filter((__zpW)=>__zpW&&__zpW.state==="ok"&&!__zpW.creating&&!(__zpW.removal&&__zpW.removal.status==="removing")&&(__zpW.project&&__zpW.project.id===e||__zpW.sourceRoot&&(String(__zpW.sourceRoot)===String(__zpWorkspacePath||"")||String(__zpW.sourceRoot)===String(__zpRepoRoot||"")||__zpBasePath&&String(__zpW.sourceRoot).startsWith(__zpBasePath+"/")))).map((__zpW)=>({path:__zpW.path,label:(__zpW.branchName||(__zpW.head?String(__zpW.head).slice(0,7):"detached"))+(__zpW.commitSubject?" "+__zpW.commitSubject:"")+" · "+(__zpW.name||String(__zpW.path).split(/[\\\\/]+/).filter(Boolean).at(-1)||"")})).slice(0,30))},(__zpError)=>{q.warn(`[worktree] 读取已有 worktree 失败`,{error:__zpError});__zpAlive&&__zpSetExistingWts([])});return()=>{__zpAlive=!1}},[c,e,__zpInventory,__zpWorkspacePath,__zpRepoRoot]);' +
        '(0,Q.useEffect)(()=>{if(!c||!s)return;let t=!1;return ',
      'worktree existing list effect',
    );
    replaceLiteral(
      ctx,
      entry,
      '(0,$.jsx)(rS,{className:`text-ui-sm text-foreground-subtle`,children:o.formatMessage({id:`git.managedWorktree.ref.title`})}),',
      '...(__zpExistingWts.length?[(0,$.jsx)(rS,{className:`text-ui-sm text-foreground-subtle`,children:__zpZhLoc?`继续已有 worktree`:`Existing worktrees`}),...__zpExistingWts.map((__zpW)=>(0,$.jsx)(rTt,{label:__zpW.label,mono:!0,selected:__zpSelectedWt===__zpW.path,onSelect:()=>__zpOnSelectExisting(__zpW.path)},__zpW.path)),(0,$.jsx)(iTt,{})]:[]),(0,$.jsx)(rS,{className:`text-ui-sm text-foreground-subtle`,children:o.formatMessage({id:`git.managedWorktree.ref.title`})}),',
      'worktree existing list section',
    );
    replaceLiteral(
      ctx,
      entry,
      '(0,$.jsx)(rTt,{label:o.formatMessage({id:`git.managedWorktree.ref.currentHead`},{ref:m}),selected:n===null,onSelect:()=>i(null)})',
      '(0,$.jsx)(rTt,{label:o.formatMessage({id:`git.managedWorktree.ref.currentHead`},{ref:m}),selected:n===null&&!__zpSelectedWt,onSelect:()=>i(null)})',
      'worktree current head selection guard',
    );
    replaceLiteral(
      ctx,
      entry,
      '(0,$.jsx)(`span`,{className:`min-w-0 max-w-25 truncate text-left`,children:h})',
      '(0,$.jsx)(`span`,{className:`min-w-0 max-w-25 truncate text-left`,children:__zpSelectedWt?String(__zpSelectedWt).split(/[\\\\/]+/).filter(Boolean).at(-1)||__zpSelectedWt:h})',
      'worktree existing trigger label',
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
      'if(y){let t=De.managedWorktreeService,n=Yo.getState().getWorkspaceState(l,u).draftProjectId;if(!t||!n)return`blocked`;',
      'if(y){let t=De.managedWorktreeService,n=Yo.getState().getWorkspaceState(l,u).draftProjectId,__zpDraftRepo=globalThis.__zcodePatchesGitScope?.draftRepoFor?.(l,u)??null,__zpRequireRepo=globalThis.__zcodePatches?.flags?.["git-session-scope"]===true;if(!t||!n||__zpRequireRepo&&!__zpDraftRepo)return`blocked`;',
      'worktree draft requires selected repo',
    );
    replaceLiteral(
      ctx,
      entry,
      'i=await t.startNewTask({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},projectId:n,ref:y.ref,envelope:r});',
      'i=await t.startNewTask({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},projectId:n,ref:y.ref,worktreeRoot:y.worktreeRoot,repoRoot:__zpDraftRepo,envelope:r});',
      'worktree startNewTask repoRoot',
    );
    replaceLiteral(
      ctx,
      entry,
      'let C=t??S.sessionId;',
      'let C=t??S.sessionId;if(t===null)try{globalThis.__zcodePatchesGitScope?.onDraftSessionStarted?.(l,u,C)}catch(error){}',
      'draft send initial session binding',
    );
    replaceLiteral(
      ctx,
      entry,
      'qa=(0,Q.useCallback)(e=>{let n=ln.current,r=De.managedWorktreeService;',
      'qa=(0,Q.useCallback)((e,__zpCarry)=>{let n=ln.current,r=De.managedWorktreeService;',
      'forkToWorktree carry argument',
    );
    replaceLiteral(
      ctx,
      entry,
      'r.forkToWorktree({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},envelope:i})',
      'r.forkToWorktree({workspacePath:l,...u?.trim()?{workspaceIdentity:u}:{},repoRoot:globalThis.__zcodePatchesGitScope?.repoForSession?.(l,u,t)??void 0,carryChanges:__zpCarry===!0,envelope:i})',
      'forkToWorktree repoRoot',
    );
    replaceLiteral(
      ctx,
      entry,
      'function wer(e,t,n){return{onSelect:r=>e(t,{ref:r},n),onCheckedChange:r=>e(t,r?{ref:null}:null,n)}}',
      'function wer(e,t,n){return{onSelect:r=>e(t,{ref:r},n),onSelectExisting:r=>e(t,{ref:null,worktreeRoot:r},n),onCheckedChange:r=>e(t,r?{ref:null}:null,n)}}',
      'worktree draft existing selection setter',
    );
    replaceLiteral(
      ctx,
      entry,
      'k=(0,Q.useCallback)(()=>{t&&O&&O({rowId:e,entityId:t})},[t,O,e]);',
      'k=(0,Q.useCallback)((...__zpArgs)=>{t&&O&&O({rowId:e,entityId:t},...__zpArgs)},[t,O,e]);',
      'fork menu carry forwarding',
    );
    const forkMenu = locateOne(
      text,
      /function USt\(\{rowId:e,label:t,tooltip:n,worktreeAvailable:r,inWorktree:i,onForkHere:a,onForkToWorktree:o\}\)\{[\s\S]*?\}(?=var jF=)/,
      'fork worktree menu component',
    );
    ctx.replace(
      entry,
      forkMenu,
      'function USt({rowId:e,label:t,tooltip:n,worktreeAvailable:r,inWorktree:i,onForkHere:a,onForkToWorktree:o}){let{intl:s,locale:__zpForkLocale}=J(),[__zpForkCarry,__zpSetForkCarry]=(0,Q.useState)(!1),__zpForkZh=String(__zpForkLocale||"").toLowerCase().startsWith("zh"),c=(0,$.jsx)(Zx,{asChild:!0,children:(0,$.jsxs)(X,{size:`icon-sm`,type:`button`,variant:`ghost`,"aria-label":t,"data-testid":IS(NGe,String(e)),children:[(0,$.jsx)(bu,{className:`size-3.5`}),(0,$.jsx)(`span`,{className:`sr-only`,children:t})]})});return(0,$.jsxs)(Xx,{children:[n?(0,$.jsx)(ex,{title:n,side:`bottom`,children:c}):c,(0,$.jsxs)(Qx,{align:`start`,className:`w-60`,children:[(0,$.jsxs)($x,{"data-testid":IS(PGe,String(e)),onSelect:a,children:[(0,$.jsx)(bu,{className:`size-4`}),(0,$.jsx)(`span`,{className:`min-w-0`,children:s.formatMessage({id:i?`chat.message.fork.hereWorktree`:`chat.message.fork.here`})})]}),(0,$.jsxs)($x,{"data-testid":IS(FGe,String(e)),disabled:!r,onSelect:()=>o(__zpForkCarry===!0),title:r?void 0:s.formatMessage({id:`chat.message.fork.worktreeUnsupported`}),children:[(0,$.jsx)(el,{className:`size-4`}),(0,$.jsxs)(`span`,{className:`flex min-w-0 flex-col`,children:[(0,$.jsx)(`span`,{children:s.formatMessage({id:`chat.message.fork.toWorktree`})}),(0,$.jsx)(`span`,{className:`text-ui-sm text-foreground-subtle`,children:s.formatMessage({id:r?`chat.message.fork.toWorktreeHint`:`chat.message.fork.worktreeUnsupported`})})]})]}),(0,$.jsxs)(`label`,{"data-testid":IS(FGe,String(e))+`-carry`,"data-zp-fork-carry":__zpForkCarry?`1`:`0`,className:Z(`flex min-h-7 cursor-pointer select-none items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-ui-sm text-foreground-subtle`,r?__zpForkCarry&&`text-foreground`:`cursor-not-allowed opacity-50`),onClick:(__zpEvent)=>__zpEvent.stopPropagation(),children:[(0,$.jsx)(eN,{checked:__zpForkCarry,disabled:!r,"aria-label":__zpForkZh?`带上未提交的改动`:`Include uncommitted changes`,onCheckedChange:(__zpChecked)=>__zpSetForkCarry(__zpChecked===!0)}),(0,$.jsx)(`span`,{className:`min-w-0 flex-1`,children:__zpForkZh?`带上未提交的改动`:`Include uncommitted changes`})]})]})]})}',
      'fork worktree menu carry option',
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

    // 8. Remote/mobile sessions: host-visible session repo binding and directory merge.
    replaceLiteral(
      ctx,
      host,
      'async resolveSessionDirectories(s,a){let c=await t(a);return c?c.resolveSessionDirectories(s):(await e.repository()).resolveSessionDirectories(s)},async prepareSession(s){',
      'async resolveSessionDirectories(s,a){let c=await t(a),__zp=await(c?c.resolveSessionDirectories(s):(await e.repository()).resolveSessionDirectories(s));if(!c)try{let __zr=await globalThis.__zcodePatchesGitScopeHost?.repoFor?.(s.taskId,s.workspacePath);if(typeof __zr==="string"&&__zr!==__zp.workspacePath&&!(__zp.additionalDirectories??[]).includes(__zr))return{...__zp,additionalDirectories:[...(__zp.additionalDirectories??[]),__zr]}}catch(error){}return __zp},async prepareSession(s){',
      'host session directories merge',
    );

    // 9. Session git contexts: a worktree task's git context is its cwd checkout, not the
    // container workspace's additional directories that belong to the project.
    const directoryList = locateOne(
      text,
      /(?<paths>[\w$]+)=\[\.\.\.new Set\(\[(?<resolved>[\w$]+)\.cwd\?\?\k<resolved>\.workspacePath,\.\.\.\k<resolved>\.additionalDirectories\]\)\]/,
      'session git directory list',
    );
    const dirPaths = directoryList.groups.paths!;
    const dirResolved = directoryList.groups.resolved!;
    ctx.replace(
      entry,
      directoryList,
      `${dirPaths}=[...new Set([${dirResolved}.cwd??${dirResolved}.workspacePath,...(${dirResolved}.cwd?[]:${dirResolved}.additionalDirectories)])]`,
      'worktree session git directory list',
    );

    if (/\b(?:const|let|var|function)\s+require\b/.test(ctx.text(preload))) {
      return fail('symbol-ambiguous', `${ID}: the preload bundle shadows require`);
    }
    ctx.appendPayload(preload, 'preload', { host: { electron: 'require("electron")' } });
    const createRequire = ctx.symbols(main).importedLocals('createRequire')[0];
    if (!createRequire) {
      return fail('symbol-missing', `${ID}: the main bundle does not import createRequire`);
    }
    ctx.appendPayload(main, 'main', { host: { require: `${createRequire}(import.meta.url)` } });
    ctx.appendPayload(host, 'host');

    ctx.appendPayload(entry, 'index', { host: { React: react, store } });
    ctx.appendCss(css);
  },
};
