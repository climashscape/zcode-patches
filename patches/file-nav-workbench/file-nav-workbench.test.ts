import { describe, expect, it } from 'vitest';

import {
  buildFixture,
  CLIENT_VERSION,
  clientFixture,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { fileNavWorkbench } from './patch.js';

const ID = 'file-nav-workbench';

const RENDERER = [
  'const Q={useState:()=>[],useRef:()=>({current:null}),useEffect:()=>{}},',
  '$={jsx:()=>null,jsxs:()=>null},J=()=>{},EJn=()=>null,vp=()=>undefined,',
  'q={debug(){},warn(){}},X=1,_l=1,x5=1,yXn=1,bXn=1,pl=1,ZJ=1,xXn=[],',
  'mS=1,fS=()=>({fileIconSrc:""}),FD=()=>({fileService:{}}),md=()=>({getVirtualItems:()=>[]}),b5=28,',
  'aj=()=>0,B=()=>Promise.resolve(),V=()=>{},R=()=>{},_=()=>{},',
  'f={current:new Set},p={current:null};',
  'function SXn({source:e,target:t,mobileOverlay:n,canOpenLocalFileManager:r,onNavigate:i,...a}){',
  'let{intl:o}=J(),[s,c]=(0,Q.useState)(null),l=(0,Q.useRef)(null),[u,d]=(0,Q.useState)(n),',
  '[f,p]=(0,Q.useState)(0),m=EJn(),h=EJn();',
  'let g=t.workspaceIdentity?.trim()||t.workspacePath,_=vp(e=>e.fileManagerNavigationOpenByWorkspace[g]),',
  'v=vp(e=>e.setFileManagerNavigationOpen),[y,b]=(0,Q.useState)(null),[x,S]=(0,Q.useState)(n?!e:null),',
  'C=n||u?x??y??_:y??_??!0,w=!!(t.workspacePath&&(!e||e.path)),T=w&&C,E=T&&(u||n);',
  '(0,Q.useLayoutEffect)(()=>{},[T,E,m,h,f]);let D=o.formatMessage({id:T?`fileManager.hideNavigation`:`fileManager.showNavigation`});',
  'return(0,$.jsxs)(`div`,{"data-file-manager-pane":!0,children:[',
  '(0,$.jsxs)(`div`,{className:`flex h-10 shrink-0 items-center border-b border-border/50 bg-surface/30`,children:[',
  'w?(0,$.jsx)(`div`,{className:`relative flex`,children:(0,$.jsx)(X,{variant:`ghost`,size:`icon-md`,onClick:()=>{v(g,!C),b(null),S(null)},"aria-label":D,title:D,"aria-expanded":T,children:(0,$.jsx)(_l,{className:`size-4`})})}):null,',
  '(0,$.jsx)(`div`,{ref:c,className:`min-w-0 flex-1`,children:e?null:(0,$.jsx)(`span`,{className:`px-3 text-ui-base text-foreground-subtle`,children:o.formatMessage({id:`fileManager.title`})})})]}),',
  '(0,$.jsxs)(yXn,{layoutId:`file-manager-layout`,panelIds:xXn,disabled:!T||u||n,className:`min-h-0 flex-1`,children:[',
  '(0,$.jsx)(x5,{id:`directory`,defaultSize:`192px`,children:w?(0,$.jsx)(hXn,{...t}):null,onResize:e=>q.debug(`[FileManager] 目录面板尺寸`,e)}),',
  '(0,$.jsx)(bXn,{"aria-label":o.formatMessage({id:`fileManager.resizeNavigation`})}),',
  '(0,$.jsx)(x5,{id:`preview`,children:e?(0,$.jsx)(FYn,{...a,source:e,headerContainer:s}):(0,$.jsxs)(`div`,{className:`flex h-full flex-col items-center justify-center gap-3 p-4 text-ui-base text-foreground-subtle`,children:[(0,$.jsx)(pl,{className:`size-6`}),(0,$.jsx)(`span`,{children:o.formatMessage({id:`fileManager.empty`})})]})})]},f)]})}',
  'function FYn({source:e,workspacePath:t,onOpenBrowserUrl:n,onOpenCodeViewer:r,renderHeavyContent:i=!0,headerContainer:a}){',
  'let{intl:d}=J(),f=vp(e=>e.theme),p=vp(e=>e.codePreviewSettings),xe=null,he=null,je="github-dark";',
  'let Ze=xe??p.wrapLongLines;return(0,$.jsx)(ZJ,{error:he,codePreviewSettings:p,codeTheme:je,wrapLongLines:Ze})}',
  'function CodeContent({code:e,codePreviewSettings:n}){return(0,$.jsx)(oFe,{code:e,showLineNumbers:n.showLineNumbers})}',
  'function Layout({sidePaneVisible:hr}){return(0,$.jsx)(x5,{defaultSize:hr?`52%`:void 0});}w7n({expandedSize:`45%`,rememberExpandedSize:!0});',
  'function GYn({workspacePath:e,workspaceIdentity:t,workspaceRemoteSessionId:n,enableWorkspaceFeatures:r=!0}){',
  'let{fileService:i}=FD(e,n,t);',
  'let [v,y]=(0,Q.useState)(new Set),[b,x]=(0,Q.useState)(new Set),[S,C]=(0,Q.useState)(new Set),',
  '[w,T]=(0,Q.useState)(new Map),[E,D]=(0,Q.useState)(new Map),[O,k]=(0,Q.useState)(!1),',
  '[A,j]=(0,Q.useState)(new Set),[M,N]=(0,Q.useState)(!1),P=(0,Q.useRef)(!1);',
  '(0,Q.useEffect)(()=>{let t=1;return _(new Map),y(new Set),x(new Set),C(new Set),T(new Map),D(new Map),',
  'k(!1),j(new Set),P.current=!1,N(!1),f.current=new Set,p.current&&=(clearTimeout(p.current),null),',
  'B(e,0,{force:!0,workspaceGeneration:t}),V({workspaceGeneration:t}),()=>{}},[R,B,V,t,e]);',
  'let aj=()=>0;return{v,y}}',
  'function hXn({workspacePath:e,workspaceName:t,workspaceIdentity:n,workspaceRemoteSessionId:r,revealPath:i,temporaryExternalDirectory:a=!1,canOpenLocalFileManager:o=!1,activePreviewPath:s,onClose:c,onOpenBrowserUrl:l,onOpenPreview:u}){',
  'let d=J(),m=(0,Q.useRef)(null),D=GYn({workspacePath:e,workspaceIdentity:n,workspaceRemoteSessionId:r,enableWorkspaceFeatures:!a});',
  'let _,v=()=>{},y="",b=()=>{},x=!1,S=()=>{},ee=[],',
  'te=md({count:ee.length,getScrollElement:()=>m.current,estimateSize:()=>b5,overscan:12});',
  'return null}',
  'function ZYn({workspacePath:e,workspaceIdentity:t,workspaceRemoteSessionId:n,enabled:r}){',
  'let{fileService:i}=FD(e,n,t),[a,o]=(0,Q.useState)("");',
  'return [a,o]}',
  'function YYn(){if(typeof document>`u`)return JYn();let e;try{e=new Worker(new URL("workspaceFileSearchFilter.worker.js",import.meta.url),{type:"module"})}catch(e){return q.warn("x"),JYn()}return{}}',
  'function JYn(){return{}}',
  'async function RBt(e,t){let n=await e.listWorkspaceFilesLength({rootPath:t});return String(n)}',
  'function row(t){let O=!!t,N=O?null:fS(t.path).fileIconSrc,P=1;',
  'return(0,$.jsxs)(ZJ,{children:[N?(0,$.jsx)(mS,{src:N,className:`shrink-0 size-4`}):null]})}',
  'function sample(){return {Ze:1}}',
  'export{SXn,FYn,Layout,GYn,hXn,ZYn,YYn,RBt,row};',
].join('');

function fixtureFiles(renderer = RENDERER) {
  const source = withFile(clientFixture(), RENDERER_JS, `${renderer}\n`);
  return withFile(source, '/package.json', '{"name":"client","version":"4.2.1"}');
}

describe(`${ID} unit build`, () => {
  it('builds against the 4.2.1 shape and injects every workbench anchor', async () => {
    const { manifest, files } = await buildFixture(
      [runtime, fileNavWorkbench],
      { only: [ID] },
      fixtureFiles(),
    );
    expect(manifest.clientVersion).toBe('4.2.1');
    expect(manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const js = files.get(RENDERER_JS)!;
    const css = files.get(RENDERER_CSS)!;
    expect(CLIENT_VERSION).toBe('4.2.0');

    expect(js).toContain('__zpFN=globalThis.__zcodePatchesFileNavWb?.usePanel(');
    expect(js).toContain('__zpFN?.headerNav??null');
    expect(js).toContain('__zpFN?.tabBar??null');
    expect(js).toContain('__zpFN?.statusBar??null,__zpFN?.overlay??null');
    expect(js).toContain('useTreeContext({workspacePath:e,workspaceIdentity:n');
    expect(js).toContain('treeElementRef:m});');
    expect(js).toContain('registerWorkspaceService(t?.trim()||e,i)');
    expect(js).toContain('previewDefaultWrap?.(!!a)');
    expect(js).toContain('previewSettings?.(__zpRawSettings,!!a)??__zpRawSettings');
    expect(js).toContain('showLineNumbers:n.showLineNumbers');
    expect(js).not.toContain('forceLineNumbers');
    expect(js).toContain('defaultSize:`160px`,groupResizeBehavior:`preserve-pixel-size`');
    expect(js).not.toContain('onDirectoryResize');
    expect(js).not.toContain('directoryDefaultSize');
    expect(js).not.toContain('conversationColumnDefaultSize');
    expect(js).not.toContain('sidePaneDefaultSize');
    expect(js).toContain('[v,y]=(0,Q.useState)(new Set),[b,x]');
    expect(js).toContain('y(new Set),x(new Set),C(new Set),T(new Map),D(new Map),k(!1),j(new Set),');
    expect(js).not.toContain('expandedSet');
    expect(js).not.toContain('saveExpanded');
    expect(js).not.toContain('restoreExpanded');

    // Disabled-by-default stylesheet is guarded by the runtime CSS switch.
    expect(css).toContain('html[data-zp-on~="file-nav-workbench"]');
    expect(css).toContain('data-zp-fnb-header-actions');
    expect(css).toContain('data-zp-fnb-active-line="true"');
    expect(css).toContain('var(--color-selected)');
    expect(css).not.toMatch(/font-size:\s*\d+px/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('rejects duplicate anchors and drifted host shapes', async () => {
    await expect(
      buildFixture([runtime, fileNavWorkbench], { only: [ID] }, fixtureFiles(`${RENDERER}\nE=T&&(u||n);`)),
    ).rejects.toMatchObject({ code: 'anchor-count' });
    await expect(
      buildFixture(
        [runtime, fileNavWorkbench],
        { only: [ID] },
        fixtureFiles(RENDERER.replace('e=new Worker', 'e=new Thread')),
      ),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('fails with target-missing when the renderer stylesheet is absent', async () => {
    const files = fixtureFiles().filter((file) => file.path !== RENDERER_CSS);
    await expect(buildFixture([runtime, fileNavWorkbench], { only: [ID] }, files)).rejects.toMatchObject({
      code: 'target-missing',
      detail: { unit: ID, target: 'rendererCss' },
    });
  });
});
