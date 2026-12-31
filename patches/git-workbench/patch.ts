import { fail } from '../../src/engine/errors.js';
import { locate, locateOne, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { HOST, RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import css from './styles.css.js';

const ID = 'git-workbench';
const INTL_ENTRY = /^\/out\/renderer\/assets\/IntlProvider-[\w-]+\.js$/;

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

function hostCommitMethods(runner: string, timeout: string, maxBytes: string): string {
  return (
    `,async getCommitDetails(S,k){let I=await this.resolveRepository(S);` +
    `if(!I.isGitAvailable||!I.isRepository)return{files:[],truncated:!1};` +
    `if(typeof k!=="string"||!/^[0-9a-f]{4,64}$/i.test(k))throw new Error("Invalid commit hash");` +
    `let P=await ${runner}.run({cwd:I.repoRoot,args:["rev-list","--parents","-n","1",k],timeoutMs:${timeout},maxOutputBytes:${maxBytes}});` +
    `if(P.exitCode!==0)throw new Error((P.stderr||"Unknown commit").trim()||"Unknown commit");` +
    `let parts=P.stdout.trim().split(/\\s+/),base=parts[1]||null,` +
    `scope=((I.workspaceInRepoPath||".")+"").replace(/\\\\/g,"/").replace(/^\\.?\\//,"").replace(/\\/+$/,""),` +
    `nameArgs=base?["diff-tree","--no-commit-id","--name-status","-r","-M","-z",base,k]:["diff-tree","--root","--no-commit-id","--name-status","-r","-M","-z",k],` +
    `statArgs=base?["diff-tree","--no-commit-id","--numstat","-r","-M","-z",base,k]:["diff-tree","--root","--no-commit-id","--numstat","-r","-M","-z",k],` +
    `both=await Promise.all([${runner}.run({cwd:I.repoRoot,args:nameArgs,timeoutMs:${timeout},maxOutputBytes:${maxBytes}}),${runner}.run({cwd:I.repoRoot,args:statArgs,timeoutMs:${timeout},maxOutputBytes:${maxBytes}})]),` +
    `nameRes=both[0],statRes=both[1];` +
    `if(nameRes.exitCode!==0||statRes.exitCode!==0)throw new Error(((nameRes.stderr||statRes.stderr||"git diff-tree failed").trim())||"git diff-tree failed");` +
    `let files=new Map(),nt=nameRes.stdout.split("\\0"),ni=0;` +
    `while(ni<nt.length){let status=nt[ni++];if(!status)continue;let code=status.charAt(0),oldPath=null,path=null;` +
    `if(code==="R"||code==="C"){oldPath=nt[ni++]||"";path=nt[ni++]||"";}else{path=nt[ni++]||"";}` +
    `if(!path)continue;` +
    `files.set(path,{path,workspaceRelativePath:path,kind:code==="A"?"added":code==="D"?"deleted":code==="R"?"renamed":"modified",added:0,removed:0,oldPath});}` +
    `let st=statRes.stdout.split("\\0"),si=0;` +
    `while(si<st.length){let rec=st[si++];if(!rec)continue;let cols=rec.split("\\t");if(cols.length<3)continue;` +
    `let added=cols[0]==="-"?0:parseInt(cols[0],10)||0,removed=cols[1]==="-"?0:parseInt(cols[1],10)||0,path=cols[2];` +
    `if(path===""){si++;path=st[si++]||"";}` +
    `let file=files.get(path);if(file){file.added=added;file.removed=removed;}else if(path){files.set(path,{path,workspaceRelativePath:path,kind:added>0?"added":"modified",added,removed,oldPath:null});}}` +
    `let out=[];for(let file of files.values()){` +
    `if(scope&&scope!=="."&&file.path!==scope&&!file.path.startsWith(scope+"/"))continue;` +
    `if(scope&&scope!=="."&&file.path.indexOf(scope+"/")===0)file.workspaceRelativePath=file.path.slice(scope.length+1);` +
    `out.push(file);}` +
    `out.sort((a,b)=>a.workspaceRelativePath.localeCompare(b.workspaceRelativePath));` +
    `return{files:out,truncated:!!(nameRes.outputTruncated||statRes.outputTruncated)}},` +
    `async getCommitFileDiff(S,k,P){let I=await this.resolveRepository(S);` +
    `if(!I.isGitAvailable||!I.isRepository)return{path:P,availability:"unavailable",patch:null,beforeContent:null,afterContent:null,summary:"Workspace is not inside a Git repository."};` +
    `if(typeof k!=="string"||!/^[0-9a-f]{4,64}$/i.test(k))throw new Error("Invalid commit hash");` +
    `if(typeof P!=="string"||!P||P.indexOf("\\0")>=0)throw new Error("Invalid file path");` +
    `let parentRun=await ${runner}.run({cwd:I.repoRoot,args:["rev-parse","--verify","--quiet",k+"^1"],timeoutMs:${timeout},maxOutputBytes:${maxBytes}}),` +
    `parent=parentRun.exitCode===0?parentRun.stdout.trim():"",spec=":(top,literal)"+P,` +
    `diff=parent?await ${runner}.run({cwd:I.repoRoot,args:["diff","--no-color","--binary","--find-renames",parent,k,"--",spec],timeoutMs:${timeout},maxOutputBytes:${maxBytes}}):await ${runner}.run({cwd:I.repoRoot,args:["diff-tree","-p","--root","--no-commit-id","-M","--no-color","--binary",k,"--",spec],timeoutMs:${timeout},maxOutputBytes:${maxBytes}});` +
    `if(diff.timedOut)return{path:P,availability:"unavailable",patch:null,beforeContent:null,afterContent:null,summary:"Git diff timed out."};` +
    `if(diff.exitCode!==0&&diff.exitCode!==1)return{path:P,availability:"unavailable",patch:null,beforeContent:null,afterContent:null,summary:(diff.stderr||"git diff failed").trim()||"git diff failed"};` +
    `if(diff.outputTruncated)return{path:P,availability:"truncated",patch:null,beforeContent:null,afterContent:null,summary:"Diff output exceeded the size limit."};` +
    `let patch=diff.stdout;if(!patch)return{path:P,availability:"unavailable",patch:null,beforeContent:null,afterContent:null,summary:"No changes for this file in the commit."};` +
    `if(/Binary files |GIT binary patch/.test(patch))return{path:P,availability:"binary",patch:null,beforeContent:null,afterContent:null,summary:"Binary diff is not previewable."};` +
    `return{path:P,availability:"patch",patch,beforeContent:null,afterContent:null,summary:null}}`
  );
}

function patchHost(ctx: PatchContext, host: string): void {
  const text = ctx.text(host);
  const flag = ctx.flag();

  const service = locateOne(
    text,
    /async getCommitGraph\((?<param>[\w$]+)\)\{let (?<snap>[\w$]+)=await (?<repo>[\w$]+)\.getCommitGraph\(\k<param>\.workspacePath,\k<param>\.maxCount,\k<param>\.skip\);return\{commits:\k<snap>\.commits,hasMore:\k<snap>\.hasMore\}\}/,
    `${ID} service getCommitGraph`,
  );
  const param = service.groups.param!;
  const snap = service.groups.snap!;
  const repo = service.groups.repo!;
  const serviceReplacement =
    `async getCommitGraph(${param}){let ${snap}=await ${repo}.getCommitGraph(${param}.workspacePath,${param}.maxCount,${param}.skip,${param}.query,${param}.ref);return{commits:${snap}.commits,hasMore:${snap}.hasMore}},` +
    `async getGitWorkbenchCapabilities(){return ${flag}?{commitDetails:!0,commitDiff:!0,commitGraphFilter:!0}:{commitDetails:!1,commitDiff:!1,commitGraphFilter:!1}},` +
    `async getCommitDetails(${param}){if(!(${flag}))throw new Error("git-workbench-disabled");return await ${repo}.getCommitDetails(${param}.workspacePath,${param}.hash)},` +
    `async getCommitFileDiff(${param}){if(!(${flag}))throw new Error("git-workbench-disabled");return await ${repo}.getCommitFileDiff(${param}.workspacePath,${param}.hash,${param}.path)}`;
  ctx.replace(host, service, serviceReplacement, `${ID} service methods`);

  const repoPrefix = locateOne(
    text,
    /async getCommitGraph\((?<s>[\w$]+),(?<k>[\w$]+),(?<p>[\w$]+)\)\{let (?<res>[\w$]+)=await (?<resolveCall>(?:this\.resolveRepository\(\k<s>\)|[\w$]+\(this,\k<s>\)));if\(!\k<res>\.isGitAvailable\|\|!\k<res>\.isRepository\)return\{resolution:\k<res>,commits:\[\],hasMore:!1\};let (?<max>[\w$]+)=(?<normMax>[\w$]+)\(\k<k>\),(?<skip>[\w$]+)=(?<normSkip>[\w$]+)\(\k<p>\),(?<out>[\w$]+)=await (?<run>[\w$]+)\.run\(\{cwd:\k<res>\.repoRoot,args:\[[\s\S]*?\],timeoutMs:(?<timeout>[\w$]+),maxOutputBytes:(?<maxBytes>[\w$]+)\}\);/,
    `${ID} repo getCommitGraph prefix`,
  );
  const groups = repoPrefix.groups;
  const s = groups.s!;
  const k = groups.k!;
  const p = groups.p!;
  const res = groups.res!;
  const max = groups.max!;
  const normMax = groups.normMax!;
  const skip = groups.skip!;
  const normSkip = groups.normSkip!;
  const out = groups.out!;
  const run = groups.run!;
  const timeout = groups.timeout!;
  const maxBytes = groups.maxBytes!;
  const prefixReplacement =
    `async getCommitGraph(${s},${k},${p},__zpQ,__zpU){let ${res}=await ${groups.resolveCall};` +
    `if(!${res}.isGitAvailable||!${res}.isRepository)return{resolution:${res},commits:[],hasMore:!1};` +
    `let ${max}=${normMax}(${k}),${skip}=${normSkip}(${p}),` +
    `__zpQuery=typeof __zpQ==="string"?__zpQ.trim():"",__zpRef=typeof __zpU==="string"?__zpU.trim():"";` +
    `if(__zpRef.startsWith("-"))return{resolution:${res},commits:[],hasMore:!1};` +
    `if(__zpRef){let __zpVerify=await ${run}.run({cwd:${res}.repoRoot,args:["rev-parse","--verify","--quiet",__zpRef+"^{commit}"],timeoutMs:${timeout},maxOutputBytes:${maxBytes}});` +
    `if(__zpVerify.exitCode!==0||!__zpVerify.stdout.trim())return{resolution:${res},commits:[],hasMore:!1}}` +
    `let __zpArgs=!__zpQuery&&!__zpRef?["log","HEAD","--branches","--tags","--remotes","--date-order","--topo-order","--skip="+${skip},"--max-count="+(${max}+1),"--format=%H%x00%P%x00%an%x00%at%x00%s%x00%D%x1e"]:` +
    `["log",__zpRef||"HEAD",...(__zpRef?[]:["--branches","--tags","--remotes"]),"--date-order","--topo-order",` +
    `...(__zpQuery?["--fixed-strings","--regexp-ignore-case","--grep="+__zpQuery]:[]),"--skip="+${skip},"--max-count="+(${max}+1),"--format=%H%x00%P%x00%an%x00%at%x00%s%x00%D%x1e"],` +
    `${out}=await ${run}.run({cwd:${res}.repoRoot,args:__zpArgs,timeoutMs:${timeout},maxOutputBytes:${maxBytes}});`;
  ctx.replace(host, repoPrefix, prefixReplacement, `${ID} repo getCommitGraph filter`);

  const branchMarker = locateOne(
    text,
    /},async switchBranch\([\w$]+,[\w$]+\)\{/,
    `${ID} repo switchBranch boundary`,
  );
  const methods = hostCommitMethods(run, timeout, maxBytes);
  ctx.insertAfter(
    host,
    { ...branchMarker, start: branchMarker.start + 1, end: branchMarker.start + 1, text: '', groups: {} },
    methods,
    `${ID} repo commit methods`,
  );
}

function patchRenderer(ctx: PatchContext, renderer: string): void {
  const text = ctx.text(renderer);
  const react = capture(
    text,
    /N=\(0,(?<react>[\w$]+)\.useMemo\)\(\(\)=>M\.sections\.flatMap\(e=>e\.changes\),\[M\]\),P=s\.trim\(\),/,
    `${ID} React namespace`,
    'react',
  );
  const layout = capture(
    text,
    /function (?<layout>[\w$]+)\(e,t=\{\}\)\{let n=t\.rowHeight\?\?[\w$]+,r=t\.laneGap\?\?[\w$]+,i=t\.lanePadding\?\?[\w$]+,a=t\.topPadding\?\?[\w$]+,o=t\.bottomPadding\?\?[\w$]+,\{vertices:s,vertexByHash:c,branchLines:l\}=[\w$]+\(e\)/,
    `${ID} graph layout function`,
    'layout',
  );
  const menuParts = locateOne(
    text,
    /\(0,\$\.jsx\)\((?<sep>[\w$]+),\{\}\),\(0,\$\.jsxs\)\((?<item>[\w$]+),\{disabled:!f,onSelect:\(\)=>f\?\.\(e\),children:\[\(0,\$\.jsx\)\((?<icon>[\w$]+),\{className:`size-4`\}\),t\.revealInFileTree\]\}\)/,
    `${ID} context menu components`,
  );
  const contextMenuItem = menuParts.groups.item!;
  const diffViewer = capture(
    text,
    /\(0,\$\.jsx\)\((?<diff>[\w$]+),\{patch:n\.patch,diffClassName:`block`,fontSizePx:o\.fontSizePx,(?:wrapLongLines:[\w$.]+,)?lightTheme:o\.lightTheme,darkTheme:o\.darkTheme,themeType:s\}\)/,
    `${ID} DiffViewer component`,
    'diff',
  );

  const hookAnchor = locateOne(
    text,
    /N=\(0,[\w$]+\.useMemo\)\(\(\)=>M\.sections\.flatMap\(e=>e\.changes\),\[M\]\),P=s\.trim\(\),/,
    `${ID} GitPane hook insertion`,
  );
  const hookNext = hookAnchor.text.replace(
    '[M]),P=s.trim(),',
    '[M]),__zpGW=globalThis.__zcodePatchesGitWorkbench?.usePane({workspacePath:t,workspaceIdentity:p,workspaceRemoteSessionId:m,gitService:h,gitState:n,onRefresh:d,sourceId:j.id,changes:N}),P=s.trim(),',
  );
  if (hookNext === hookAnchor.text) fail('anchor-mismatch', `${ID}: GitPane hook anchor did not change`);
  ctx.replace(renderer, hookAnchor, hookNext, `${ID} GitPane hook`);

  replaceLiteral(
    ctx,
    renderer,
    '{"data-testid":_Ve,"data-review-source":',
    '{"data-testid":_Ve,"data-zp-git-mode":__zpGW?.mode??"changes","data-review-source":',
    `${ID} GitPane mode attribute`,
  );

  replaceLiteral(
    ctx,
    renderer,
    '},JSON.stringify([p,m,t])):null,',
    '},JSON.stringify([p,m,t])):null,__zpGW?.renderModeBar?.({sourceId:M.id,changes:N,loading:n.loading})??null,',
    `${ID} GitPane mode bar`,
  );

  const sourceSelectOld =
    '(0,$.jsxs)(p_,{value:j.id,onValueChange:ee,children:[(0,$.jsx)(h_,{className:`max-w-full`,size:`lg`,children:(0,$.jsx)(m_,{})}),(0,$.jsx)(g_,{align:`start`,children:n.sourceOptions.map(e=>(0,$.jsx)(__,{value:e.id,disabled:e.disabled,children:g.formatMessage({id:U2n(e.id)})},e.id))})]})';
  const sourceBar = `(__zpGW?.renderSourceBar?.({sourceId:j.id,options:n.sourceOptions.map(e=>({id:e.id,label:g.formatMessage({id:U2n(e.id)}),disabled:e.disabled})),onSelect:ee})??${sourceSelectOld})`;
  replaceLiteral(ctx, renderer, sourceSelectOld, sourceBar, `${ID} source bar`);

  replaceLiteral(
    ctx,
    renderer,
    '[i,a]=(0,Q.useState)(`branch`),o=Doe(',
    `[i,a]=(0,Q.useState)(${ctx.flag()}?\`unstaged\`:\`branch\`),o=Doe(`,
    `${ID} side pane default source`,
  );

  const cardPropsOld =
    '(0,$.jsx)($2n,{change:t,contextMenuLabels:oe,diffState:i,isDiffLoading:a,isExpanded:n,canRevealInFileManager:b.canRevealInFileManager({path:ne(t),deleted:t.kind===`deleted`}),codePreviewSettings:v,resolvedTheme:x,onCopyAbsolutePath:H,onCopyRelativePath:re,onOpenChange:te,onRevealInFileManager:ie,onRevealInFileTree:f?ae:void 0})';
  const cardPropsNew =
    '(0,$.jsx)($2n,{change:t,contextMenuLabels:oe,diffState:i,isDiffLoading:a,isExpanded:n,canRevealInFileManager:b.canRevealInFileManager({path:ne(t),deleted:t.kind===`deleted`}),codePreviewSettings:v,resolvedTheme:x,onCopyAbsolutePath:H,onCopyRelativePath:re,onOpenChange:te,onRevealInFileManager:ie,onRevealInFileTree:f?ae:void 0,zpGW:__zpGW,zpSource:M.id})';
  replaceLiteral(ctx, renderer, cardPropsOld, cardPropsNew, `${ID} GitPaneChangeCard props`);

  replaceLiteral(
    ctx,
    renderer,
    'onRevealInFileTree:f}){let{intl:p}=J()',
    'onRevealInFileTree:f,zpGW:__zpGW,zpSource:__zpSource}){let{intl:p}=J()',
    `${ID} GitPaneChangeCard signature`,
  );

  replaceLiteral(
    ctx,
    renderer,
    'className:`flex shrink-0 items-center justify-end gap-3 pl-3`,children:[',
    'className:`flex shrink-0 items-center justify-end gap-3 pl-3`,children:[__zpGW?.renderRowControls?.({change:e,sourceId:__zpSource})??null,',
    `${ID} GitPaneChangeCard row controls`,
  );

  const menuOld = 't.revealInFileTree]})]})]}),i?';
  const menuCut = menuOld.indexOf(']})') + 3;
  const menuNew =
    menuOld.slice(0, menuCut) +
    ',__zpGW?.renderRowMenu?.({change:e,sourceId:__zpSource})??null' +
    menuOld.slice(menuCut);
  replaceLiteral(ctx, renderer, menuOld, menuNew, `${ID} GitPaneChangeCard row menu`);

  replaceLiteral(
    ctx,
    renderer,
    ',children:F.description})]})})]})}',
    ',children:F.description})]})}),__zpGW?.renderHistory?.({gitService:h,gitState:n,workspacePath:t,onRefresh:d,codePreviewSettings:v,resolvedTheme:x})??null,__zpGW?.renderOverlay?.()??null]})}',
    `${ID} GitPane history and overlay`,
  );

  replaceLiteral(
    ctx,
    renderer,
    'onClick:()=>{w(!1),S(!0),g?.()}',
    'onClick:()=>{w(!1);let __zpHandled=!!globalThis.__zcodePatchesGitWorkbench?.requestOpenHistory?.(e);__zpHandled||(S(!0),g?.())}',
    `${ID} branch menu graph opens history`,
  );

  const quickPickOld =
    '{id:`add-review-tab`,sectionId:`panels`,titleId:`quickPick.command.addReviewTab`,icon:`diff`,keywords:[`add`,`review`,`diff`,`changes`,`添加审查`,`审查标签`,`变更`],run:l.openReviewTab},';
  const quickPickNew =
    quickPickOld +
    '...((globalThis.__zcodePatches?.flags?.["git-workbench"]===true)?[{id:`zp-open-git-history`,sectionId:`panels`,titleId:`zp.gitWorkbench.history`,icon:`diff`,keywords:[`git`,`history`,`graph`,`commit`,`commits`,`Git 历史`,`历史`,`图谱`,`提交`],run:()=>{globalThis.__zcodePatchesGitWorkbench?.openHistoryRequested?.();l.openReviewTab()}}]:[]),';
  replaceLiteral(ctx, renderer, quickPickOld, quickPickNew, `${ID} quick pick command`);

  const openReview = locateOne(
    text,
    /openReviewTab:\(\)=>[\w$]+\((?<openReview>[\w$]+)\)/,
    `${ID} open review tab command`,
  );
  const openReviewFn = openReview.groups.openReview!;
  const reviewCallback = locateOne(
    text,
    new RegExp(
      String.raw`${escapeRegExp(openReviewFn)}=\(0,[\w$]+\.useCallback\)\(\(\)=>\{de\|\|[\w$]+\(\)\},\[[\w$]+,de\]\),`,
    ),
    `${ID} open review tab callback`,
  );
  ctx.replace(
    renderer,
    reviewCallback,
    `${reviewCallback.text}__zpGWReg=globalThis.__zcodePatchesGitWorkbench?.registerOpenGit?.(()=>{${openReviewFn}()}),`,
    `${ID} register open Git handler`,
  );

  ctx.appendPayload(renderer, 'index', {
    host: {
      React: react,
      layoutGitGraph: layout,
      DiffViewer: diffViewer,
      ContextMenuItem: contextMenuItem,
    },
  });
  ctx.appendCss(css);
}

function patchIntl(ctx: PatchContext): void {
  let entry: string;
  try {
    entry = ctx.findEntry(INTL_ENTRY);
  } catch {
    fail('target-missing', `${ID} needs the IntlProvider bundle for its quick-pick label`);
    return;
  }
  const labels = locate(
    ctx.text(entry),
    /"quickPick\.command\.addReviewTab":`[^`]*`,/,
    `${ID} quick pick label`,
    'one-or-more',
  );
  for (const located of labels) {
    const zh = located.text.includes('添加审查标签');
    const text = zh ? '打开 Git 历史' : 'Open Git history';
    ctx.replace(
      entry,
      located,
      `${located.text}"zp.gitWorkbench.history":\`${text}\`,`,
      zh ? `${ID} zh quick pick label` : `${ID} quick pick label`,
    );
  }
}

export const gitWorkbench: PatchUnit = {
  id: ID,
  title: { zh: 'Git 更改与历史', en: 'Git changes and history' },
  description: {
    zh: '把审查侧栏扩展为「更改 | 历史」双模式：来源改为按钮行（未暂存｜已暂存｜上一轮更改｜全部分支更改，默认未暂存）、逐文件暂存/取消暂存/丢弃、提交详情与文件 diff、历史搜索筛选、从提交创建分支，并让分支菜单与 Quick Pick 直达历史。',
    en: 'Extends the Review side pane with Changes and History modes: source buttons (Unstaged, Staged, Last turn, All branch changes; Unstaged by default), per-file stage/unstage/discard, commit details with file diffs, history search and branch filtering, create-branch-from-commit, and direct History entry from the branch menu and Quick Pick.',
  },
  targets: [HOST, RENDERER_JS, RENDERER_CSS],
  optionalEntries: [INTL_ENTRY],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.4'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const host = targets[HOST];
    const renderer = targets[RENDERER_JS];
    if (!host) return fail('target-missing', `${ID} needs the host bundle`);
    if (!renderer || !targets[RENDERER_CSS]) {
      return fail('target-missing', `${ID} needs the renderer bundle and stylesheet`);
    }
    patchHost(ctx, host);
    patchRenderer(ctx, renderer);
    patchIntl(ctx);
  },
};
