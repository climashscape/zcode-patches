import { describe, expect, it } from 'vitest';

import {
  buildFixture,
  clientFixture,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { browserFloat } from './patch.js';
import { clampRect, isBrowserTab, pickActiveId, resizeRect, type FloatRect } from './payload/renderer.js';

const UNIT = 'browser-float';
const MARKER = 'zcode-patches:browser-float';

const Q = 'Q';
const JSX = '$';

const FIXTURE = [
  `function r(a){return a}function hie(){return{}}function Z(){return''}function jE(){return true}function AE(x){return x}`,
  `function ME(e,t){return true}function NE(e,t){return e.filter(e=>ME(e,t))}function n3e(e){return e.residency!=='suspended'&&e.residency!=='suspend-pending'}`,
  `function J(){return {intl:{formatMessage(){return''}},locale:'zh-CN'}}function Us(){return {}}function Od(){return {}}function uD(){return 0}function Gf(x){return x}`,
  `function Qx(e){return e}function $x(e){return undefined}function E2n(e,t){return t}function $6n(e,a,b){return ''}`,
  `var Q={useState(v){return [v,()=>{}]},useEffect(){},useMemo(f){return f()},useRef(){return{current:null}}};var ${JSX}={jsx(){return null},jsxs(){return null},Fragment:'Fragment'};`,
  `var tg=r(hie(),1),cge=Object.freeze({position:\`absolute\`,border:0,width:1,height:1,padding:0,margin:-1,overflow:\`hidden\`,clip:\`rect(0, 0, 0, 0)\`,whiteSpace:\`nowrap\`,wordWrap:\`normal\`});`,
  `var EH=5,g9n=[],Ye={mode:'normal',viewport:{width:1,height:1},zoom:'fit'};function A2n(x){return x}function v9n(){}function v2n(){}function x2n(){}function j2n(){let r=false,i={},t=1,o={current:null},g={};!r&&!o.current&&(o.current=A2n(t?{mode:\`responsive\`,viewport:{...g},zoom:\`fit\`}:i?.embeddedBrowserViewportPreference??Ye));return null}function U6n(){}`,
  `let su=()=>{},re={current:{sidePaneState:null}},oe=()=>0,it=x=>{},at=(0,${Q}.useCallback)(()=>NE(re.current.sidePaneState?.tabs??[],oe()),[oe]),ot=(0,${Q}.useCallback)(e=>{it(at().filter(t=>t.id===e))},[it,at]);`,
  `function S9n({services:e,isDesktop:t,isWindowsDesktop:n,isMacDesktop:r,isVisible:i,sidePaneState:a,recentClosedSidePaneTabs:o,isBrowserOpen:s,supportsEmbeddedBrowser:c=!0,workspaceAbsPath:l,taskCwd:u,workspaceIdentity:d,workspaceRemoteSessionId:f,activeTaskId:p,sidePaneOwnerId:m,gitState:h,activeGitSourceId:g,panelRef:_,panelElementRef:v,browserNavigationRequest:y,browserRestoreUrls:b,screenshotSurfaceRequest:x=null,screenshotSurfaceTabId:S=null,fileChangeFindActiveIndex:C,fileChangeFindNavigationRequestId:w,fileChangeFindQuery:T,onFileChangeFindMatchCountChange:E,onCloseGit:D,onActivateTab:O,onOpenNewTab:k,onReorderTab:A,onCloseTab:j,onCloseOtherTabs:M,onCloseAllTabs:N,onReopenClosedTab:P,onOpenBrowserTab:F,onOpenBrowserPermissionSettings:I,onOpenWhiteboard:L,onOpenDeveloperTools:R,onOpenFileManager:z,onNavigateFileManager:B,onCodeViewerFocusRequestApplied:V,onOpenPluginMarket:ee,onCreateTask:te,onOpenTerminalTab:ne,onOpenReviewTab:H,onOpenSelectionSideConversation:re,onRevealGitFileInTree:ie,onOpenBrowserUrl:ae,onOpenCodeViewer:oe,onOpenFileLink:U,onOpenSubagentSession:W,onWorkflowActorSession:se,onOpenWorkflowWorkspace:ce,onOpenWorkflowArtifact:le,onOpenWorkflowRun:ue,onOpenBackgroundBash:de,onRefreshGit:fe,onBrowserNavigationRequestHandled:pe,onBrowserUrlChange:me,onBrowserPageMetadataChange:he,onSelectGitSource:ge,frameClassName:_e=\`rounded-xl border border-border\`,captionControlsStyle:ve,showWindowControls:ye,onCloseSidePane:be,toggleSidePaneShortcutLabel:xe,fullViewToggle:Se,fullView:Ce=null,fullViewSlotRef:we,mobileOverlay:Te=!1,mobileStacked:Ee=!1}){`,
  `let De=uD(),Oe=Gf({workspacePath:l,workspaceIdentity:d,remoteSessionId:f??void 0,sessionId:p}),ke='k',{intl:Ae,locale:je}=J(),Me=0,Ne=0,Pe=0,Fe=!i,Ie=!i,Le=d?.trim()||l,Re=0,ze=0,Be=a?.tabs??g9n,Ve=x,He=!!Ve,Ue=S?Be.find(e=>e.id===S):Ve?E2n(Be,Ve):void 0,We=(0,${Q}.useMemo)(()=>NE(Be,{workspaceKey:Le,ownerTaskId:m,pluginUiSessionId:Oe.sessionId,pluginUiWorkspaceKey:ke}),[m,Be,Le,Oe.sessionId,ke]),Ge=(0,${Q}.useMemo)(()=>new Set(We.map(e=>e.id)),[We]),Ke=a?.activeTabId??\`\`,qe=We.some(e=>e.id===Ke)?Ke:We.at(-1)?.id??\`\`,Je=Ce?.surface===\`conversation\`?\`\`:qe,Ye=U?e=>U({path:e,label:Qx(e),workspacePath:$x(e)??void 0,serviceScope:\`base-local\`}):void 0,Xe=e=>{Ce?.onSelectSurface(\`side-pane\`),O(e)},[Ze,Qe]=(0,${Q}.useState)(null);(0,${Q}.useEffect)(()=>{We.some(e=>e.type===\`plugin-market\`)||Qe(null)},[We]);let $e=We.length>0,et=null,tt=null,nt=0,rt=true,it=0,pt={useResizablePanel:true,defaultSize:1,minSize:1,maxSize:1,collapsedSize:0};`,
  `let za={type:\`browser\`,id:'x',origin:'x'};`,
  `let z9=(0,${JSX}.jsx)(v9n,{tab:za},za.id);`,
  `let z2=(0,${JSX}.jsx)(v2n,{tab:za,onOpenPermissionSettings:I,onOpenLocalFile:Ye,isPanelVisible:i,isSelected:za.id===Je});`,
  `let zp=(0,${JSX}.jsx)(x2n,{origin:za.origin,isVisible:i&&za.id===Je});`,
  `let zj=(0,${JSX}.jsx)(j2n,{browserKey:za.id,onOpenPermissionSettings:I,onOpenLocalFile:Ye});`,
  `let zt=We.map(e=>{let t=$6n(e,Ae.formatMessage,je);return(0,${JSX}.jsx)(U6n,{tab:e,title:t},e.id)});`,
  `let Ot=(0,${JSX}.jsx)(\`div\`,{children:Be.map(a=>(a.type===\`browser\`||a.type===\`browser-use\`)&&!n3e(a)?null:null)});`,
  `return pt.useResizablePanel?(0,${JSX}.jsx)(${JSX}.Fragment,{children:Ot}):(0,${JSX}.jsx)(${JSX}.Fragment,{children:(0,${JSX}.jsx)(\`div\`,{className:Z(\`h-full w-full min-w-0 border-l border-border bg-background transition-opacity duration-200 ease-out\`,i||He?\`opacity-100\`:\`pointer-events-none opacity-0\`),children:Ot})})}`,
  // Workspace shell S9n call site: passes __zpChatView beside the untouched isVisible prop.
  `function shell(z,n,ye,t,mr,Ot,de,un){return {isVisible:z&&n===\`chat\`&&ye&&(t.mobileOverlay||mr),onCloseSidePane:Ot,toggleSidePaneShortcutLabel:de,fullViewToggle:!t.mobileOverlay&&un}}`,
  // Sut browser handlers: they no longer expand the side pane.
  `function sut(u,U,se,P,q,o,n,i,t,r){o&&U(),q.info(\`[App] \${o?\`切换\`:\`后台挂载\`}右侧面板 mode=browser workspace=\${n} sessionId=\${i} url=\${t.url}\`)}`,
  `function toggleDemo(){let i=false,U=()=>{},kE=()=>0,a=0;{i||U();let o=kE(a);}}`,
  `function newTabDemo(){let U=()=>{},se=(f)=>f(),k3e=()=>0,kE=()=>0,q={info(){}},t='';if(0){}U(),se(e=>{let n=k3e(e),r=kE(n);return q.info(\`[App] 新建右侧浏览器 tab=\${r?.id??\`none\`} workspace=\${t} tabs=\${n.tabs.length}\`),n})}`,
  `function permDemo(u,se,O3e){u&&(U(),se(t=>O3e(t,{origin:'x'})))}`,
  // Settings page: section list and browser section usage.
  `var dur=[{id:\`computerUse\`,groupId:\`basics\`},{id:\`browser\`,groupId:\`basics\`}];function zz(){return true}function pur({isDesktop:e=!1}={}){let r=e||false,i=dur.filter(e=>e.id===\`computerUse\`&&!r?!1:zz(e.id));return i}`,
  `function settingsDemo(){let w=\`browser\`,e=1,t=1,ct='',pt='',Jt=false;return w===\`browser\`?(0,${JSX}.jsx)(Plr,{isDesktop:!!e,isWindowsDesktop:t,workspacePath:ct,workspaceIdentity:pt,embeddedBrowserAllowInsecureCertificates:Jt,onEmbeddedBrowserAllowInsecureCertificatesChange:()=>{}}):null}`,
  `function Plr({isDesktop:e,isWindowsDesktop:t=!1,workspacePath:n,workspaceIdentity:r,embeddedBrowserAllowInsecureCertificates:i=!1,onEmbeddedBrowserAllowInsecureCertificatesChange:a=async()=>{}}){let{intl:o}=J(),s=Us(),{pluginManagementService:c,skillsService:l}=Od();return null}`,
].join('\n');

function fixture() {
  return withFile(clientFixture(), RENDERER_JS, `${FIXTURE}\nexport{};\n`);
}

describe('browser-float build', () => {
  it('patches the renderer, appends the payload and guarded stylesheet', async () => {
    const build = await buildFixture([runtime, browserFloat], { only: [UNIT] }, fixture());
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    const text = build.files.get(RENDERER_JS)!;

    // Side pane filter excludes browser tabs for the unit only.
    expect(text).toContain(
      'function NE(e,t){return e.filter(e=>ME(e,t)&&!(globalThis.__zcodePatches?.flags?.["browser-float"]===true&&globalThis.__zpBrowserFloat?.isBrowserTab?.(e)))}',
    );
    expect(text).toContain(
      'ot=(0,Q.useCallback)(e=>{let __owned=re.current.sidePaneState?.tabs??[];it(__owned.filter(t=>t.id===e&&ME(t,oe())))},[it,re,oe])',
    );
    expect(text).toContain(
      `(globalThis.__zcodePatches?.flags?.["browser-float"]===true?(i?.embeddedBrowserViewportPreference&&i.embeddedBrowserViewportPreference.mode===\`normal\`?i.embeddedBrowserViewportPreference:Ye):(i?.embeddedBrowserViewportPreference??Ye))`,
    );
    // Browser opening never expands the side pane any more.
    expect(text).not.toContain('o&&U(),q.info(');
    expect(text).not.toContain('i||U();let o=kE(a)');
    expect(text).not.toContain('}U(),se(e=>{let n=k3e(e)');
    expect(text).not.toContain('u&&(U(),se(');
    // S9n view flag: shell prop and S9n prop.
    expect(text).toContain('toggleSidePaneShortcutLabel:de,__zpChatView:n===`chat`,');
    expect(text).toContain(
      'fullViewSlotRef:we,mobileOverlay:Te=!1,__zpChatView:__zpCV=!1,/*zcode-patches:browser-float*/mobileStacked:Ee=!1}){',
    );
    expect(text).toContain(
      'let[__zpBFRev,__zpBFSetRev]=(0,Q.useState)(0);(0,Q.useEffect)(()=>{let e=()=>__zpBFSetRev(t=>t+1);return window.addEventListener(`zp:change`,e),()=>window.removeEventListener(`zp:change`,e)},[]);let De=uD()',
    );
    // Owned browser tabs, active tab memory, subscription and portal are present.
    expect(text).toContain('[m,Be,Le,Oe.sessionId,ke,__zpBFRev]');
    expect(text).toContain('__zpBFTabs=(0,Q.useMemo)');
    expect(text).toContain('__zpBFTabs=(0,Q.useMemo)(()=>');
    expect(text).toContain('[m,Be,Le,Oe.sessionId,ke,__zpBFRev]),');
    expect(text).toContain('__zpBFActive=globalThis.__zpBrowserFloat?.activeId?.(__zpBFTabs,Ke,');
    expect(text).toContain('window.addEventListener(`zp:change`,e)');
    expect(text).toContain('(0,tg.createPortal)(__elp,__h)');
    expect(text).toContain(
      'Be.filter(a=>!(globalThis.__zcodePatches?.flags?.["browser-float"]===true&&globalThis.__zpBrowserFloat?.isBrowserTab?.(a))).map(a=>',
    );
    // Settings section is hidden for this unit and the payload renderer is appended.
    expect(text).toContain(
      'i=dur.filter(e=>e.id===`computerUse`&&!r?!1:zz(e.id)).filter(e=>!(globalThis.__zcodePatches?.flags?.["browser-float"]===true&&e.id===`browser`));',
    );
    expect(text).toContain('__zpBrowserFloat');
    expect(text.split(MARKER).length - 1).toBeGreaterThan(10);

    const css = build.files.get(RENDERER_CSS)!;
    expect(css).toContain(`/*${MARKER}:begin*/`);
    expect(css).toContain('html[data-zp-on~="browser-float"] .zp-bf');
    expect(css).toContain('position: fixed');
    expect(css).toContain(".zp-bf[data-visible='false']");
    expect(css).toContain('.zp-bf-resize-se');
    expect(css).toContain('cursor: nwse-resize');
  });
});

describe('browser-float payload helpers', () => {
  it('recognises browser-owned tabs only', () => {
    expect(isBrowserTab({ type: 'browser' })).toBe(true);
    expect(isBrowserTab({ type: 'browser-use' })).toBe(true);
    expect(isBrowserTab({ type: 'browser-permissions' })).toBe(true);
    expect(isBrowserTab({ type: 'terminal' })).toBe(false);
    expect(isBrowserTab(null)).toBe(false);
    expect(isBrowserTab({})).toBe(false);
  });

  it('remembers the active tab per scope and falls back to the last tab', () => {
    const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(pickActiveId(tabs, 'b', 'scope-1')).toBe('b');
    // Unknown active keeps the remembered one for this scope.
    expect(pickActiveId(tabs, '', 'scope-1')).toBe('b');
    // Another scope falls back to the last available tab.
    expect(pickActiveId(tabs, '', 'scope-2')).toBe('c');
    // Empty list never resolves an id.
    expect(pickActiveId([], 'b', 'scope-1')).toBe('');
  });

  it('resizes freely from edges and corners while keeping the opposite edge fixed', () => {
    const start: FloatRect = { left: 100, top: 100, width: 460, height: 340 };
    expect(resizeRect('se', 80, 50, start)).toEqual({
      left: 100,
      top: 100,
      width: 540,
      height: 390,
    });
    // Dragging the west edge left grows width and moves left, right edge stays at 560.
    expect(resizeRect('w', -40, 0, start)).toEqual({
      left: 60,
      top: 100,
      width: 500,
      height: 340,
    });
    // Dragging the north-west corner moves both edges.
    expect(resizeRect('nw', -40, -30, start)).toEqual({
      left: 60,
      top: 70,
      width: 500,
      height: 370,
    });
    // Shrinking stops at the minimum size instead of flipping the edge.
    expect(resizeRect('e', -1000, 0, start).width).toBe(320);
    expect(resizeRect('s', 0, -1000, start).height).toBe(220);
  });

  it('keeps the window inside the viewport', () => {
    const clamped = clampRect({ left: -40, top: -20, width: 100, height: 100 });
    expect(clamped).toEqual({ left: 8, top: 8, width: 320, height: 220 });
  });
});
