import { describe, expect, it } from 'vitest';

import {
  buildFixture,
  CLIENT_VERSION,
  clientFixture,
  HOST,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { gitWorkbench } from './patch.js';

const ID = 'git-workbench';
const INTL_ENTRY = '/out/renderer/assets/IntlProvider-test.js';

const HOST_FIXTURE = [
  'let ln=1,or=1;',
  'function tn(){}',
  'function WRe(e){return e||50}',
  'function URe(e){return e||0}',
  'function zRe(e){return []}',
  'function OC(e){',
  '  let t={run:async()=>({exitCode:0,stdout:""})};',
  '  return {',
  '    async resolveRepository(S){return{isGitAvailable:true,isRepository:true,repoRoot:"/repo",workspaceInRepoPath:"."}},',
  '    async getCommitGraph(S,k,P){let I=await this.resolveRepository(S);if(!I.isGitAvailable||!I.isRepository)return{resolution:I,commits:[],hasMore:!1};let R=WRe(k),T=URe(P),E=await t.run({cwd:I.repoRoot,args:["log"],timeoutMs:ln,maxOutputBytes:or});if(E.exitCode!==0){let L=E.stderr.toLowerCase();if(L.includes("does not have any commits yet")||L.includes("your current branch")||L.includes("bad default revision")||L.includes("ambiguous argument \'head\'"))return{resolution:I,commits:[],hasMore:!1};tn("git log visible refs",E)}let D=zRe(E.stdout);return{resolution:I,commits:D.slice(0,R),hasMore:D.length>R}},async switchBranch(S,k){return null}',
  '  }',
  '}',
  'function OC2(){return 1}',
  'function PD(e){',
  '  let t=e?.repo??OC();',
  '  return {',
  '    async getCommitGraph(n){let r=await t.getCommitGraph(n.workspacePath,n.maxCount,n.skip);return{commits:r.commits,hasMore:r.hasMore}},',
  '    async switchBranch(n){return null}',
  '  }',
  '}',
].join('\n');

const RENDERER_FIXTURE = [
  'var Q={useState:()=>[new Set,()=>{}],useMemo:(f)=>f(),useCallback:(f)=>f,useRef:(v)=>({current:v}),useEffect:()=>{}},',
  '  $={jsx:()=>null,jsxs:()=>null},J=()=>({intl:{formatMessage:()=>({})}}),vp=()=>({}),ZL=()=>({}),HL=()=>({}),pp=()=>({}),',
  '  Nd=()=>({gitService:{}}),_Ve="git-pane",G0n=new Set,DR=()=>null,NR=()=>null,p_=1,h_=1,m_=1,g_=1,__=1,ov=1,av=1,sv=1,cv=1,X=1,mu=1,ll=1,',
  '  pS=1,OI=1,kI=1,AI=1,jI=1,MI=1,Z=()=>undefined,zc=1,pl=1,el=1,Pl=1,F0n=()=>null,k0n=()=>"x",zc=1,xl=1,uu=1,bl=1,',
  '  l={openReviewTab:()=>I(Vn)},I=(f)=>f,de=!1,Ne=()=>{},He=()=>{};',
  'function iDt(e,t={}){let n=t.rowHeight??XEt,r=t.laneGap??ZEt,i=t.lanePadding??QEt,a=t.topPadding??$Et,o=t.bottomPadding??eDt,{vertices:s,vertexByHash:c,branchLines:l}=YEt(e);return{rows:[],paths:[],width:0,height:0,rowHeight:n}}',
  'function $2n({change:e,contextMenuLabels:t,diffState:n,isDiffLoading:r,isExpanded:i,canRevealInFileManager:a,codePreviewSettings:o,resolvedTheme:s,onCopyAbsolutePath:c,onCopyRelativePath:l,onOpenChange:u,onRevealInFileManager:d,onRevealInFileTree:f}){let{intl:p}=J(),m=(0,Q.useMemo)(()=>F0n(n),[n]),h=(0,Q.useMemo)(()=>null,[e]);',
  '  return(0,$.jsxs)(`div`,{className:`w-full min-w-0`,children:[(0,$.jsxs)(OI,{children:[(0,$.jsx)(kI,{asChild:!0,children:(0,$.jsxs)(`button`,{type:`button`,"aria-expanded":i,className:Z(`sticky top-0 z-10 flex h-8 w-full items-center gap-3 bg-background px-3 text-left transition-colors hover:bg-surface-hover supports-[backdrop-filter]:backdrop-blur-sm`,i&&`bg-surface-hover`),onClick:()=>u(e,!i),children:[(0,$.jsx)(`div`,{className:`min-w-0 flex-1 overflow-hidden`,children:(0,$.jsx)(`div`,{className:`flex min-w-0 items-center gap-2 overflow-hidden`,children:(0,$.jsx)(pS,{path:e.workspaceRelativePath,options:{showFilePath:!0,className:`inline-flex min-w-0 max-w-full items-center gap-2`,fileNameClassName:`truncate text-ui-base text-foreground`,filePathClassName:`truncate text-ui-base text-foreground-subtlest`}})})}),(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center justify-end gap-3 pl-3`,children:[(0,$.jsxs)(`div`,{className:`shrink-0 whitespace-nowrap text-ui-base`,children:[(0,$.jsxs)(`span`,{className:`text-diff-added`,children:[`+`,e.added]}),(0,$.jsxs)(`span`,{className:`ml-2 text-diff-removed`,children:[`-`,e.removed]})]}),(0,$.jsx)(zc,{className:Z(`size-4 shrink-0 text-foreground-subtle transition-transform`,i&&`rotate-180`)})]})]})}),(0,$.jsxs)(AI,{className:`w-56`,children:[(0,$.jsxs)(jI,{disabled:!a,onSelect:()=>d(e),children:[(0,$.jsx)(pl,{className:`size-4`}),t.revealInFileManager]}),(0,$.jsxs)(jI,{onSelect:()=>c(e),children:[(0,$.jsx)(el,{className:`size-4`}),t.copyAbsolutePath]}),(0,$.jsxs)(jI,{onSelect:()=>l(e),children:[(0,$.jsx)(el,{className:`size-4`}),t.copyRelativePath]}),(0,$.jsx)(MI,{}),(0,$.jsxs)(jI,{disabled:!f,onSelect:()=>f?.(e),children:[(0,$.jsx)(Pl,{className:`size-4`}),t.revealInFileTree]})]})]}),i?(0,$.jsx)(`div`,{className:`w-full min-w-0 overflow-x-auto overflow-y-hidden bg-background`,children:r?null:n?.availability===`patch`&&m.kind===`patch`&&n.patch?(0,$.jsx)(`div`,{className:`w-full min-w-0`,children:(0,$.jsx)(g5,{patch:n.patch,diffClassName:`block`,fontSizePx:o.fontSizePx,lightTheme:o.lightTheme,darkTheme:o.darkTheme,themeType:s})}):n?.availability===`patch`&&n.afterContent!==null&&h?(0,$.jsx)(`div`,{className:`w-full min-w-0`,children:(0,$.jsx)(g5,{oldFile:h.oldFile,newFile:h.newFile,diffClassName:`block`,fontSizePx:o.fontSizePx,lightTheme:o.lightTheme,darkTheme:o.darkTheme,themeType:s})}):(0,$.jsx)(`div`,{className:`px-4 py-3 text-ui-base text-foreground-subtle`,children:p.formatMessage({id:k0n(n?.availability??`unavailable`)})})}):null]})}',
  'function xDt({workspacePath:e,gitSummary:t,dirtyFileCount:n,controller:r,mode:i,className:a,triggerClassName:o,renderTriggerLabel:s,restoreFocusToTrigger:c=!1,popoverClassName:l,branchListClassName:u,markAsWorkspaceHeaderBranch:d=!1,compactForRemoteControl:f=!1,popoverSide:p=`top`,avoidPopoverCollisions:m=!0,showFooterActions:h=!0}){',
  '  let{intl:_}=J(),v=(0,Q.useMemo)(()=>1,[]),y=(0,Q.useRef)(null),{gitGraphDialogOpen:b,setGitGraphDialogOpen:S,open:C,setOpen:w,onAction:g}=r;',
  '  return (0,$.jsx)(`div`,{children:(0,$.jsxs)(X,{type:`button`,variant:`ghost`,size:`lg`,className:`w-full`,onClick:()=>{w(!1),S(!0),g?.()},children:[(0,$.jsx)(xl,{className:`size-4 text-foreground-subtle`}),_.formatMessage({id:`gitGraph.menuAction`})]})})',
  '}',
  'function K0n({reviewSource:e,workspacePath:t,gitState:n,isDesktop:r,selectedSourceId:i,fileChangeFindActiveIndex:a,fileChangeFindNavigationRequestId:o,fileChangeFindQuery:s,onFileChangeFindMatchCountChange:c,onSelectSource:l,onClose:u,onRefresh:d,onRevealFileInTree:f,workspaceIdentity:p,workspaceRemoteSessionId:m}){',
  '  let{gitService:h}=Nd(),{intl:g}=J(),_=vp(e=>e.theme),v=vp(e=>e.codePreviewSettings),y=ZL({workspacePath:t,workspaceIdentity:p,workspaceRemoteSessionId:m}),b=HL({canOpenLocalFileManager:!!r,isRemoteWorkspace:!!(m||p?.trim())||y.isRemoteWorkspace,remoteTarget:y.remoteTarget,workspaceIdentity:p}),x=pp(_),',
  '  [S,C]=(0,Q.useState)(G0n),[w,T]=(0,Q.useState)({}),E=(0,Q.useRef)(0),D=(0,Q.useRef)(new Set),O=(0,Q.useRef)(null),',
  '  k=(0,Q.useMemo)(()=>e?null:null,[e,t]),A=n.sourceOptions[0],j=n.sourceOptions.find(e=>e.id===i)??A,M=(j.id===`last-turn`?k:null)??n.datasets[j.id]??n.datasets.unstaged,N=(0,Q.useMemo)(()=>M.sections.flatMap(e=>e.changes),[M]),P=s.trim(),F=(0,Q.useMemo)(()=>({title:"t",description:"d"}),[g]);',
  '  (0,Q.useEffect)(()=>{E.current+=1},[n.revision,t]);',
  '  let I=(0,Q.useCallback)(()=>{},[w,h,t]);',
  '  return(0,$.jsxs)(`section`,{"data-testid":_Ve,"data-review-source":j.id===`last-turn`?`agent-turn`:`repository`,className:`flex h-full min-h-0 flex-col bg-background`,children:[n.summary.isRepository?(0,$.jsxs)(`div`,{"data-testid":`git-repository-actions`,className:`flex items-center justify-between gap-2 border-b border-border p-2`,children:[(0,$.jsx)(`div`,{"data-testid":`git-current-branch`,className:`min-w-0`,children:(0,$.jsx)(DR,{workspacePath:t,gitSummary:n.summary,onRefreshGit:d})}),(0,$.jsx)(NR,{workspacePath:t,workspaceIdentity:p,gitSummary:n.summary,onRefreshGit:d})]},JSON.stringify([p,m,t])):null,',
  '  (0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-3 p-3`,children:[(0,$.jsxs)(p_,{value:j.id,onValueChange:ee,children:[(0,$.jsx)(h_,{className:`max-w-full`,size:`lg`,children:(0,$.jsx)(m_,{})}),(0,$.jsx)(g_,{align:`start`,children:n.sourceOptions.map(e=>(0,$.jsx)(__,{value:e.id,disabled:e.disabled,children:g.formatMessage({id:U2n(e.id)})},e.id))})]}),(0,$.jsx)(`div`,{className:`flex items-center gap-2`,children:(0,$.jsxs)(X,{type:`button`,variant:`ghost`,size:`lg`,disabled:n.loading,onClick:d,children:[(0,$.jsx)(cu,{className:Z(`size-3.5`,n.loading&&`animate-spin`)}),g.formatMessage({id:`git.action.refresh`})]})})]}),',
  '  (0,$.jsx)(`div`,{className:`min-h-0 flex-1`,children:N.length>0?(0,$.jsx)(`div`,{children:N.map(t=>(0,$.jsx)($2n,{change:t,contextMenuLabels:oe,diffState:i,isDiffLoading:a,isExpanded:n,canRevealInFileManager:b.canRevealInFileManager({path:ne(t),deleted:t.kind===`deleted`}),codePreviewSettings:v,resolvedTheme:x,onCopyAbsolutePath:H,onCopyRelativePath:re,onOpenChange:te,onRevealInFileManager:ie,onRevealInFileTree:f?ae:void 0}))}):(0,$.jsxs)(`div`,{className:`flex h-full flex-col items-center justify-center px-6 text-center`,children:[(0,$.jsx)(ll,{className:`size-8 text-foreground-subtlest`}),(0,$.jsxs)(`div`,{className:`mt-3 flex items-center gap-1`,children:[(0,$.jsx)(`p`,{className:`text-ui-base font-medium text-foreground`,children:F.title}),`help`in F?F.help:null]}),(0,$.jsx)(`p`,{className:`mt-1 text-ui-base text-foreground-subtle`,children:F.description})]})})]})}',
  'var pick=(l)=>{let u=[{id:`add-review-tab`,sectionId:`panels`,titleId:`quickPick.command.addReviewTab`,icon:`diff`,keywords:[`add`,`review`,`diff`,`changes`,`添加审查`,`审查标签`,`变更`],run:l.openReviewTab},{id:`settings`,sectionId:`configure`}];return u};',
  'function o4n({source:e,...t}){let[n,r]=(0,Q.useState)(0),[i,a]=(0,Q.useState)(`branch`),o=Doe({workspacePath:e.workspacePath});return null}',
  'let Bn=(0,Q.useCallback)(()=>{de||He()},[He,de]),Vn=(0,Q.useCallback)(()=>{de||Ne()},[Ne,de]),Vv=1;',
].join('\n');

const INTL_FIXTURE = [
  'var g={"quickPick.command.addReviewTab":`添加审查标签`,"x":1},',
  '  en={"quickPick.command.addReviewTab":`Add review tab`,"x":1};',
].join('\n');

function fixtureFiles() {
  return withFile(
    withFile(
      withFile(withFile(clientFixture(), HOST, `${HOST_FIXTURE}\n`), RENDERER_JS, `${RENDERER_FIXTURE}\n`),
      RENDERER_CSS,
      '.a{color:red}\n',
    ),
    INTL_ENTRY,
    `${INTL_FIXTURE}\n`,
  );
}

describe(`${ID} unit build`, () => {
  it('patches host, renderer, stylesheet and intl label against the 4.2.4 shapes', async () => {
    const files = fixtureFiles();
    const versioned = withFile(files, '/package.json', '{"name":"client","version":"4.2.4"}');
    const { manifest, files: out } = await buildFixture([runtime, gitWorkbench], { only: [ID] }, versioned);
    expect(manifest.clientVersion).toBe('4.2.4');
    expect(manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    expect(CLIENT_VERSION).toBe('4.2.4');

    const host = out.get(HOST)!;
    expect(host).toContain('async getGitWorkbenchCapabilities()');
    expect(host).toContain('async getCommitDetails(S,k)');
    expect(host).toContain('async getCommitFileDiff(S,k,P)');
    expect(host).toContain('--fixed-strings');
    expect(host).toContain('globalThis.__zcodePatches?.flags?.["git-workbench"]===true');

    const js = out.get(RENDERER_JS)!;
    expect(js).toContain('__zpGW=globalThis.__zcodePatchesGitWorkbench?.usePane(');
    expect(js).toContain('"data-zp-git-mode":__zpGW?.mode??"changes"');
    expect(js).toContain('__zpGW?.renderModeBar?.({sourceId:M.id,changes:N,loading:n.loading})');
    expect(js).toContain(
      '__zpGW?.renderSourceBar?.({sourceId:j.id,options:n.sourceOptions.map(e=>({id:e.id,label:g.formatMessage({id:U2n(e.id)}),disabled:e.disabled})),onSelect:ee})',
    );
    expect(js).toContain('??(0,$.jsxs)(p_,{value:j.id,onValueChange:ee');
    expect(js).toContain(
      '[i,a]=(0,Q.useState)(globalThis.__zcodePatches?.flags?.["git-workbench"]===true?`unstaged`:`branch`),o=Doe(',
    );
    expect(js).toContain('__zpGW?.renderRowControls?.({change:e,sourceId:__zpSource})');
    expect(js).toContain('__zpGW?.renderRowMenu?.({change:e,sourceId:__zpSource})');
    expect(js).toContain('__zpGW?.renderHistory?.({');
    expect(js).toContain('requestOpenHistory?.(e)');
    expect(js).toContain('zp-open-git-history');
    expect(js).toContain('registerOpenGit?.(()=>{Vn()})');
    expect(js).not.toContain('registerOpenGit?.(()=>{de||He()})');

    const intl = out.get(INTL_ENTRY)!;
    expect(intl).toContain('"zp.gitWorkbench.history":`打开 Git 历史`');
    expect(intl).toContain('"zp.gitWorkbench.history":`Open Git history`');

    const css = out.get(RENDERER_CSS)!;
    expect(css).toContain('html[data-zp-on~="git-workbench"]');
    expect(css).toContain('data-zp-git-history');
    expect(css).toContain('data-zp-git-modebar');
    expect(css).toContain('.zp-gw-sources');
    expect(css).toContain('.zp-gw-source-active');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('fails on a duplicate anchor instead of guessing', async () => {
    const files = fixtureFiles();
    const duplicated = withFile(
      withFile(files, '/package.json', '{"name":"client","version":"4.2.4"}'),
      RENDERER_JS,
      `${RENDERER_FIXTURE}\n${RENDERER_FIXTURE}\n`,
    );
    await expect(buildFixture([runtime, gitWorkbench], { only: [ID] }, duplicated)).rejects.toMatchObject({
      code: 'anchor-count',
    });
  });
});
