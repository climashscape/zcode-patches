import { fail } from '../../src/engine/errors.js';
import { locateOne, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import css from './styles.css.js';
import { FILE_NAV_WORKBENCH_SETTINGS } from './settings.js';

const ID = 'file-nav-workbench';

function locateLiteral(text: string, literal: string, label: string): Located {
  const first = text.indexOf(literal);
  if (first < 0) {
    return fail('anchor-missing', `anchor ${label} matched 0 times`, { label });
  }
  if (text.indexOf(literal, first + literal.length) >= 0) {
    return fail('anchor-count', `anchor ${label} matched more than once`, { label });
  }
  return { start: first, end: first + literal.length, text: literal, groups: {} };
}

function capture(text: string, pattern: RegExp, label: string, group: string): string {
  const located = locateOne(text, pattern, label);
  return located.groups[group]!;
}

function replaceLiteral(
  ctx: PatchContext,
  entry: string,
  text: string,
  literal: string,
  next: string,
  label: string,
): void {
  ctx.replace(entry, locateLiteral(text, literal, label), next, label);
}

export const fileNavWorkbench: PatchUnit = {
  id: ID,
  title: { zh: '文件导航工作台', en: 'File navigation workbench' },
  description: {
    zh: '把右侧 file-manager 面板扩展为带目录树、只读预览、文件标签、Quick Open、导航历史与工作区持久化的原生文件导航工作台。',
    en: 'Extends the right-side file-manager pane with a native directory tree, read-only preview, file tabs, Quick Open, navigation history and per-workspace persistence.',
  },
  targets: [RENDERER_JS, RENDERER_CSS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  settings: FILE_NAV_WORKBENCH_SETTINGS,
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const entry = targets[RENDERER_JS];
    if (!entry || !targets[RENDERER_CSS]) {
      return fail('target-missing', `${ID} needs the renderer bundle and stylesheet`);
    }
    const text = ctx.text(entry);

    // Capture the host symbols used by the payload and guard against minified
    // name drift at build time.
    const react = capture(
      text,
      /function [\w$]+\(\{source:[\w$]+,target:[\w$]+,mobileOverlay:[\w$]+,canOpenLocalFileManager:[\w$]+,onNavigate:[\w$]+,\.\.\.[\w$]+\}\)\{\s*let\{intl:[\w$]+\}=J\(\),\[[\w$]+,[\w$]+\]=\(0,(?<react>[\w$]+)\.useState\)\(null\)/,
      'react namespace',
      'react',
    );
    const button = capture(
      text,
      /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<button>[\w$]+),\{variant:`ghost`,size:`icon-md`,onClick:\(\)=>\{v\(g,!C\)/,
      'button component',
      'button',
    );
    const jsx = capture(
      text,
      /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<button>[\w$]+),\{variant:`ghost`,size:`icon-md`,onClick:\(\)=>\{v\(g,!C\)/,
      'jsx runtime',
      'jsx',
    );
    const fileIcon = capture(
      text,
      /children:\[N\?\(0,\$\.jsx\)\((?<icon>[\w$]+),\{src:N,className:`shrink-0 size-4`\}\)/,
      'file display icon',
      'icon',
    );
    const resolveDescriptor = capture(
      text,
      /(?<sourceVar>[\w$]+)\?null:(?<resolver>[\w$]+)\(t\.path\)\.fileIconSrc,/,
      'file display descriptor',
      'resolver',
    );
    const createFilterBackend = capture(
      text,
      /function (?<backend>[\w$]+)\(\)\{if\(typeof document>`u`\)return [\w$]+\(\);let e;try\{e=new Worker/,
      'file search Worker backend',
      'backend',
    );
    const fetchIndex = capture(
      text,
      /function (?<fetch>[\w$]+)\(e,t\)\{let n=await e\.listWorkspaceFilesLength/,
      'workspace file index fetch',
      'fetch',
    );
    void resolveDescriptor;
    void createFilterBackend;
    void fetchIndex;

    replaceLiteral(
      ctx,
      entry,
      text,
      'E=T&&(u||n);',
      'E=T&&(u||n);let __zpFN=globalThis.__zcodePatchesFileNavWb?.usePanel({source:e,target:t,onNavigate:i,mobileOverlay:n,isNarrow:u,compact:E,showNavigation:T,canNavigate:w,layoutEpoch:f,containerRef:l,directoryPanelRef:h,previewPanelRef:m,setCompactOverride:S,intl:o})??null;',
      'file navigation hook',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'onClick:()=>{v(g,!C),b(null),S(null)},"aria-label":D,title:D,"aria-expanded":T,children:(0,$.jsx)(_l,{className:`size-4`})})}):null,',
      'onClick:()=>{v(g,!C),b(null),S(null)},"aria-label":D,title:D,"aria-expanded":T,children:(0,$.jsx)(_l,{className:`size-4`})})}):null,__zpFN?.headerNav??null,',
      'file manager header actions',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'children:o.formatMessage({id:`fileManager.title`})})})]}),',
      'children:o.formatMessage({id:`fileManager.title`})})})]}),__zpFN?.tabBar??null,',
      'file manager tab strip',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'onResize:e=>q.debug(`[FileManager] 目录面板尺寸`,e)',
      'onResize:e=>{q.debug(`[FileManager] 目录面板尺寸`,e),__zpFN?.onDirectoryResize?.()}',
      'file manager directory resize hook',
    );

    const statusOld = '(0,$.jsx)(`span`,{children:o.formatMessage({id:`fileManager.empty`})})]})})]},f)]})}';
    const statusNew = statusOld.replace(',f)]})}', ',f),__zpFN?.statusBar??null,__zpFN?.overlay??null]})}');
    replaceLiteral(ctx, entry, text, statusOld, statusNew, 'file manager status bar');

    replaceLiteral(
      ctx,
      entry,
      text,
      'Ze=xe??p.wrapLongLines',
      'Ze=xe??(globalThis.__zcodePatchesFileNavWb?.previewDefaultWrap?.(!!a)??p.wrapLongLines)',
      'preview wrap default',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'f=vp(e=>e.theme),p=vp(e=>e.codePreviewSettings),',
      'f=vp(e=>e.theme),__zpRawSettings=vp(e=>e.codePreviewSettings),p=globalThis.__zcodePatchesFileNavWb?.previewSettings?.(__zpRawSettings,!!a)??__zpRawSettings,',
      'preview settings',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'defaultSize:`192px`',
      'defaultSize:globalThis.__zcodePatchesFileNavWb?.directoryDefaultSize??`192px`',
      'directory default width',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'defaultSize:hr?`52%`:void 0',
      'defaultSize:hr?(globalThis.__zcodePatchesFileNavWb?.conversationColumnDefaultSize??`52%`):void 0',
      'side pane default width',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'expandedSize:`45%`,rememberExpandedSize:!0',
      'expandedSize:(globalThis.__zcodePatchesFileNavWb?.sidePaneDefaultSize??`45%`),rememberExpandedSize:!0',
      'side pane expanded width',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      '[v,y]=(0,Q.useState)(new Set),[b,x]',
      '[v,y]=(0,Q.useState)(globalThis.__zcodePatchesFileNavWb?.expandedSet(t?.trim()||e,e)??new Set),[b,x]',
      'tree expanded initial state',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'y(new Set),x(new Set),C(new Set),T(new Map),D(new Map),k(!1),j(new Set),',
      'y(globalThis.__zcodePatchesFileNavWb?.expandedSet(__zpKey,e)??new Set),x(new Set),C(new Set),T(new Map),D(new Map),k(!1),j(new Set),',
      'tree expanded reset state',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      '[A,j]=(0,Q.useState)(new Set),[M,N]=(0,Q.useState)(!1),P=(0,Q.useRef)(!1);',
      '[A,j]=(0,Q.useState)(new Set),[M,N]=(0,Q.useState)(!1),P=(0,Q.useRef)(!1);let __zpKey=t?.trim()||e,__zpExpKey=(0,Q.useRef)(e);(0,Q.useEffect)(()=>{if(__zpExpKey.current!==e){__zpExpKey.current=e;return}globalThis.__zcodePatchesFileNavWb?.saveExpanded?.(__zpKey,e,v)},[v,e,t]);',
      'tree expanded persistence',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'B(e,0,{force:!0,workspaceGeneration:t}),V({workspaceGeneration:t}),',
      'B(e,0,{force:!0,workspaceGeneration:t}),V({workspaceGeneration:t}),void globalThis.__zcodePatchesFileNavWb?.restoreExpanded?.((p)=>B(p,aj(e,p),{workspaceGeneration:t}),__zpKey,e),',
      'tree expanded restore',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'te=md({count:ee.length,getScrollElement:()=>m.current,estimateSize:()=>b5,overscan:12});',
      'te=md({count:ee.length,getScrollElement:()=>m.current,estimateSize:()=>b5,overscan:12});globalThis.__zcodePatchesFileNavWb?.useTreeContext({workspacePath:e,workspaceIdentity:n,workspaceKey:n?.trim()||e,activePath:s,rows:ee,virtualizer:te,treeData:D,selectedPath:_,setSelectedPath:v,searchQuery:y,setSearchQuery:b,changedOnly:x,setChangedOnly:S});',
      'tree workbench context',
    );

    replaceLiteral(
      ctx,
      entry,
      text,
      'function ZYn({workspacePath:e,workspaceIdentity:t,workspaceRemoteSessionId:n,enabled:r}){let{fileService:i}=FD(e,n,t),[a,o]=',
      'function ZYn({workspacePath:e,workspaceIdentity:t,workspaceRemoteSessionId:n,enabled:r}){let{fileService:i}=FD(e,n,t),__zpReg=globalThis.__zcodePatchesFileNavWb?.registerWorkspaceService(t?.trim()||e,i),[a,o]=',
      'workspace file service registration',
    );

    ctx.appendPayload(entry, 'index', {
      host: {
        React: react,
        jsx,
        Button: button,
        FileDisplayIcon: fileIcon,
        resolveFileDisplayDescriptor: resolveDescriptor,
        createFilterBackend,
        fetchIndex,
      },
    });
    ctx.appendCss(css);
  },
};
