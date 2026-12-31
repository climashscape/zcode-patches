import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import css from './styles.css.js';

const ID = 'browser-float';

/** Side pane host: the only function taking the side pane props and owning the frame. */
const S9N_SIGNATURE =
  /function (?<s9n>[\w$]+)\(\{services:(?<services>[\w$]+),isDesktop:(?<isDesktop>[\w$]+),isWindowsDesktop:(?<isWindows>[\w$]+),isMacDesktop:(?<isMac>[\w$]+),isVisible:(?<isVisible>[\w$]+),sidePaneState:(?<sideState>[\w$]+),recentClosedSidePaneTabs:(?<recent>[\w$]+),isBrowserOpen:(?<isBrowserOpen>[\w$]+),supportsEmbeddedBrowser:(?<supports>[\w$]+)=!0,workspaceAbsPath:(?<wsPath>[\w$]+),taskCwd:(?<cwd>[\w$]+),workspaceIdentity:(?<wsId>[\w$]+),workspaceRemoteSessionId:(?<remote>[\w$]+),activeTaskId:(?<taskId>[\w$]+),sidePaneOwnerId:(?<ownerId>[\w$]+),[^{}]*?browserNavigationRequest:(?<navReq>[\w$]+),browserRestoreUrls:(?<restore>[\w$]+),screenshotSurfaceRequest:(?<shotReq>[\w$]+)=null,screenshotSurfaceTabId:(?<shotTab>[\w$]+)=null,[^{}]*?onActivateTab:(?<onActivate>[\w$]+),[^{}]*?onCloseTab:(?<closeTab>[\w$]+),[^{}]*?onOpenBrowserTab:(?<openBrowserTab>[\w$]+),onOpenBrowserPermissionSettings:(?<openPerm>[\w$]+),[^{}]*?onOpenFileLink:(?<fileLink>[\w$]+),[^{}]*?onBrowserNavigationRequestHandled:(?<navHandled>[\w$]+),onBrowserUrlChange:(?<urlChange>[\w$]+),onBrowserPageMetadataChange:(?<pageMeta>[\w$]+),[^{}]*?fullView:(?<fullView>[\w$]+)=null,[^{}]*?mobileOverlay:(?<mobileOverlay>[\w$]+)=!1,mobileStacked:(?<mobileStacked>[\w$]+)=!1\}\)/;

/** Props just before `mobileStacked`, kept clear of git-session-scope's `{` insertion. */
const S9N_SIG_EXTRA =
  /fullView:(?<fullView>[\w$]+)=null,fullViewSlotRef:(?<fullViewSlot>[\w$]+),mobileOverlay:(?<mobileOverlay>[\w$]+)=!1,/;

/** First declarations of the S9n body, right after `{`; hook injection point. */
const S9N_BODY_START =
  /let (?<first>[\w$]+)=[\w$]+\(\),(?<ctx>[\w$]+)=[\w$]+\(\{workspacePath:[\w$]+,workspaceIdentity:[\w$]+,remoteSessionId:[\w$]+\?\?void 0,sessionId:[\w$]+\}\),/;

/** Workspace shell keeps its `isVisible` expression; read the view variable without editing it. */
const SHELL_VISIBLE =
  /isVisible:(?<avail>[\w$]+)&&(?<view>[\w$]+)===`chat`&&[\w$]+&&\([\w$]+\.mobileOverlay\|\|[\w$]+\),onCloseSidePane:/;

/** Sibling props of the shell's S9n element, between conversation-window's two edits. */
const SHELL_PROPS =
  /onCloseSidePane:(?<close>[\w$]+),toggleSidePaneShortcutLabel:(?<shortcut>[\w$]+),(?=fullViewToggle:!t\.mobileOverlay)/;

const LOCALE_HOOK = /\{intl:(?<intl>[\w$]+),locale:(?<locale>[\w$]+)\}=J\(\),Me=/;

const WE_MEMO =
  /(?<we>[\w$]+)=\(0,(?<react>[\w$]+)\.useMemo\)\(\(\)=>[\w$]+\((?<tabsArg>[\w$]+),\{(?<ctx>workspaceKey:[\w$]+,ownerTaskId:[\w$]+,pluginUiSessionId:[\w$]+\.sessionId,pluginUiWorkspaceKey:[\w$]+)\}\),\[(?<deps>[^\]]+)\]\),(?<ge>[\w$]+)=\(0,\k<react>\.useMemo\)\(\(\)=>new Set\(\k<we>\.map\(e=>e\.id\)\),\[\k<we>\]\),/;

const ACTIVE_CALC =
  /(?<calc>[\w$]+)=(?<we2>[\w$]+)\.some\(e=>e\.id===(?<ke>[\w$]+)\)\?\k<ke>:\k<we2>\.at\(-1\)\?\.id\?\?``,Je=(?<fullView>[\w$]+)\?\.surface===`conversation`\?``:\k<calc>,/;

const VIEW_NOTICE =
  /(?<xe>[\w$]+)=e=>\{(?<fullView>[\w$]+)\?\.onSelectSurface\(`side-pane`\),(?<onActivate>[\w$]+)\(e\)\},/;

const SHOT_RESOLVED =
  /(?<ve>[\w$]+)=x,He=!!\k<ve>,(?<ue>[\w$]+)=(?<shotTab2>[\w$]+)\?(?<be3>[\w$]+)\.find\(e=>e\.id===\k<shotTab2>\):\k<ve>\?[\w$]+\(\k<be3>,\k<ve>\):void 0,/;

const TITLE_FN =
  /let (?<tVar>[\w$]+)=(?<titleFn>[\w$]+)\((?<tabP>[\w$]+),(?<tintl>[\w$]+)\.formatMessage,(?<tloc>[\w$]+)\);return\(0,(?<jsx>[\w$]+)\.jsx\)\([\w$]+,\{tab:\k<tabP>,title:\k<tVar>[,}]/;

const CONTENT_MAP =
  /(?<all>[A-Za-z_$][\w$]*)\.map\((?<tabVar>[\w$]+)=>\(\k<tabVar>\.type===`browser`\|\|\k<tabVar>\.type===`browser-use`\)&&!(?<suspendedCheck>[\w$]+)\(\k<tabVar>\)\?/;

const J2N = /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<j2n>[\w$]+),\{browserKey:[\w$]+\.id,onOpenPermissionSettings:/;
const V2N =
  /\(0,\$\.jsx\)\((?<v2n>[\w$]+),\{tab:[\w$]+,onOpenPermissionSettings:[\w$]+,onOpenLocalFile:[\w$]+,isPanelVisible:/;
const X2N = /\(0,\$\.jsx\)\((?<x2n>[\w$]+),\{origin:[\w$]+\.origin,isVisible:[\w$]+&&[\w$]+\.id===[\w$]+\}\)/;
const V9N = /\(0,\$\.jsx\)\((?<v9n>[\w$]+),\{tab:[\w$]+\},[\w$]+\.id\)/;

const RETURN_RESIZABLE = /return (?<resizer>[\w$]+)\.useResizablePanel\?/;
const S9N_TAIL = /pointer-events-none opacity-0`\),children:(?<frame>[\w$]+)\}\)\}\)\}/;

/** `function NE(e, t) { return e.filter(e => ME(e, t)) }`: filter function and matcher name. */
const NE_DEF =
  /function (?<filter>[\w$]+)\((?<a>[\w$]+),(?<b>[\w$]+)\)\{return \k<a>\.filter\((?<p>[\w$]+)=>(?<match>[\w$]+)\(\k<p>,\k<b>\)\)\}/;

/** `at = useCallback(() => PE(stateRef.current.sidePaneState?.tabs ?? [], scopeFn()), [scopeFn])`. */
const OWNED_TABS_DEF =
  /(?<at>[\w$]+)=\(0,(?<react>[\w$]+)\.useCallback\)\(\(\)=>(?<filter>[\w$]+)\((?<stateRef>[\w$]+)\.current\.sidePaneState\?\.tabs\?\?\[\],(?<scopeFn>[\w$]+)\(\)\),\[\k<scopeFn>\]\)/;

/** `ot = useCallback((e) => { it(at().filter((t) => t.id === e)) }, [it, at])` */
const CLOSE_TAB_DEF =
  /(?<closeCb>[\w$]+)=\(0,(?<react>[\w$]+)\.useCallback\)\(e=>\{(?<closeTabs>[\w$]+)\((?<owned>[\w$]+)\(\)\.filter\(t=>t\.id===e\)\)\},\[(?<tabsFn>[\w$]+),\k<owned>\]\)/;

const STRUCTURE_OPEN_URL = /o&&U\(\),q\.info\(`\[App\] \$\{o\?`切换`:`后台挂载`\}右侧面板 mode=browser/;
const STRUCTURE_TOGGLE = /i\|\|U\(\);let [\w$]+=[\w$]+\([\w$]+\)/;
const STRUCTURE_NEW_TAB =
  /\}U\(\),se\(e=>\{let n=k3e\(e\),r=[\w$]+\(n\);return q\.info\(`\[App\] 新建右侧浏览器 tab=/;
const STRUCTURE_PERMISSIONS = /u&&\(U\(\),se\(t=>O3e\(/;

const PUR_FILTER =
  /(?<i>[\w$]+)=(?<list>[\w$]+)\.filter\(e=>e\.id===`computerUse`&&!r\?!1:(?<check>[\w$]+)\(e\.id\)\);/;
const PLR_USAGE = /w===`browser`\?\(0,\$\.jsx\)\((?<plr>[\w$]+),\{isDesktop:!!e,isWindowsDesktop:t,/;
const PLR_SIGNATURE =
  /function (?<plr2>[\w$]+)\(\{isDesktop:e,isWindowsDesktop:t=!1,workspacePath:n,workspaceIdentity:r,embeddedBrowserAllowInsecureCertificates:i=!1,onEmbeddedBrowserAllowInsecureCertificatesChange:a=async\(\)=>\{\}\}\)\{let\{intl:o\}=J\(\),s=(?<useServices>[\w$]+)\(\),/;
const REACT_DOM_VAR =
  /var (?<dom>[\w$]+)=[\w$]+\([\w$]+\(\),1\),[\w$]+=Object\.freeze\(\{position:`absolute`,border:0,width:1,height:1,padding:0,margin:-1,overflow:`hidden`,clip:`rect\(0, 0, 0, 0\)`,whiteSpace:`nowrap`,wordWrap:`normal`\}\)/;

/** Human browser tabs read the saved viewport preference, falling back to the built-in default. */
const VIEWPORT_PREF = /(?<settings>[\w$]+)\?\.embeddedBrowserViewportPreference\?\?(?<fallback>[\w$]+)/;

function one(text: string, pattern: RegExp, label: string): Located {
  const found = locate(text, pattern, label, 'one-or-more');
  if (found.length !== 1) {
    return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected 1`, {
      label,
      count: found.length,
      expected: 1,
    });
  }
  return found[0]!;
}

function need(value: string | undefined, label: string, group: string): string {
  if (!value) {
    return fail('anchor-shape', `${ID}: anchor ${label} did not capture ${group}`);
  }
  return value;
}

/**
 * Turn the panel-embedded browser into a fixed floating window at the top
 * right. Browser, browser-use and permission tabs move out of the side pane
 * (state stays in the host), render through a portal into the float via the
 * official components, and carry their settings (browser settings section and
 * the site permissions page) inside the float. Following the current session,
 * only sessions that own browser tabs show the float.
 */
export const browserFloat: PatchUnit = {
  id: ID,
  title: { zh: '内置浏览器浮窗', en: 'Floating built-in browser' },
  description: {
    zh: '把内置浏览器从右侧面板迁为右上角固定浮窗：browser/browser-use 与站点权限页在浮窗内呈现，浏览器设置分区与标签切换、关闭、新建都收进浮窗；按会话显示，关闭时保持官方行为。默认关，实验性。',
    en: 'Moves the built-in browser out of the side pane into a fixed floating window at the top right: browser/browser-use tabs and the site permissions page render in the float, and the browser settings section, tab switching, closing and new-tab actions live there; shown per session and leaves host behaviour untouched when disabled. Off by default, experimental.',
  },
  targets: [RENDERER_JS, RENDERER_CSS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.4'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const renderer = targets[RENDERER_JS];
    if (!renderer) return fail('target-missing', `${ID} needs the renderer bundle`);
    const text = ctx.text(renderer);
    const flag = ctx.flag();

    // ---- Captured identifiers -------------------------------------------------
    const s9n = one(text, S9N_SIGNATURE, `${ID} side pane host signature`);
    const sg = s9n.groups;
    const services = need(sg.services, 's9n signature', 'services');
    const isDesktop = need(sg.isDesktop, 's9n signature', 'isDesktop');
    const isWindows = need(sg.isWindows, 's9n signature', 'isWindows');
    const wsPath = need(sg.wsPath, 's9n signature', 'wsPath');
    const wsId = need(sg.wsId, 's9n signature', 'wsId');
    const remote = need(sg.remote, 's9n signature', 'remote');
    const ownerId = need(sg.ownerId, 's9n signature', 'ownerId');
    const navReq = need(sg.navReq, 's9n signature', 'navReq');
    const restore = need(sg.restore, 's9n signature', 'restore');
    const closeTab = need(sg.closeTab, 's9n signature', 'closeTab');
    const openBrowserTab = need(sg.openBrowserTab, 's9n signature', 'openBrowserTab');
    const openPerm = need(sg.openPerm, 's9n signature', 'openPerm');
    const navHandled = need(sg.navHandled, 's9n signature', 'navHandled');
    const urlChange = need(sg.urlChange, 's9n signature', 'urlChange');
    const pageMeta = need(sg.pageMeta, 's9n signature', 'pageMeta');
    const fullView = need(sg.fullView, 's9n signature', 'fullView');
    const mobileOverlay = need(sg.mobileOverlay, 's9n signature', 'mobileOverlay');
    const mobileStacked = need(sg.mobileStacked, 's9n signature', 'mobileStacked');

    const localeHook = one(text, LOCALE_HOOK, `${ID} S9n locale hook`);
    const intl = need(localeHook.groups.intl, 'locale hook', 'intl');
    const locale = need(localeHook.groups.locale, 'locale hook', 'locale');

    const shellVisible = one(text, SHELL_VISIBLE, `${ID} shell visibility prop`);
    const shellView = need(shellVisible.groups.view, 'shell visibility', 'view');
    const shellProps = one(text, SHELL_PROPS, `${ID} shell S9n props`);
    const shellClose = need(shellProps.groups.close, 'shell S9n props', 'close');
    const shellShortcut = need(shellProps.groups.shortcut, 'shell S9n props', 'shortcut');

    const signatureExtra = one(text, S9N_SIG_EXTRA, `${ID} S9n signature extra props`);
    const signatureView = need(signatureExtra.groups.fullView, 'S9n signature extra props', 'fullView');
    const signatureSlot = need(
      signatureExtra.groups.fullViewSlot,
      'S9n signature extra props',
      'fullViewSlot',
    );
    const signatureOverlay = need(
      signatureExtra.groups.mobileOverlay,
      'S9n signature extra props',
      'mobileOverlay',
    );

    const bodyStart = one(text, S9N_BODY_START, `${ID} S9n body start`);

    const weMemo = one(text, WE_MEMO, `${ID} side pane tab memo`);
    const react = need(weMemo.groups.react, 'tab memo', 'react');
    const tabsArg = need(weMemo.groups.tabsArg, 'tab memo', 'tabsArg');
    const tabsCtx = need(weMemo.groups.ctx, 'tab memo', 'ctx');
    const tabsDeps = need(weMemo.groups.deps, 'tab memo', 'deps');

    const activeCalc = one(text, ACTIVE_CALC, `${ID} active tab calculation`);
    const activeIdVar = need(activeCalc.groups.ke, 'active calculation', 'ke');

    const viewNotice = one(text, VIEW_NOTICE, `${ID} active tab setter`);
    const setActiveTab = need(viewNotice.groups.onActivate, 'active tab setter', 'onActivate');

    const shotResolved = one(text, SHOT_RESOLVED, `${ID} screenshot surface request`);
    const shotRequest = need(shotResolved.groups.ue, 'screenshot request', 'ue');
    const shotValue = need(shotResolved.groups.ve, 'screenshot request', 've');

    const titleFn = one(text, TITLE_FN, `${ID} side pane tab title helper`);
    const tabTitle = need(titleFn.groups.titleFn, 'title helper', 'titleFn');

    const contentMap = one(text, CONTENT_MAP, `${ID} side pane content map`);
    const allTabsVar = need(contentMap.groups.all, 'content map', 'all');
    const mapTabVar = need(contentMap.groups.tabVar, 'content map', 'tabVar');
    const suspendedCheck = need(contentMap.groups.suspendedCheck, 'content map', 'suspendedCheck');

    const j2n = one(text, J2N, `${ID} browser pane component`);
    const jsx = need(j2n.groups.jsx, 'browser pane', 'jsx');
    const browserPane = need(j2n.groups.j2n, 'browser pane', 'j2n');
    const browserUsePane = need(
      one(text, V2N, `${ID} browser-use pane component`).groups.v2n,
      'browser-use pane',
      'v2n',
    );
    const permissionPane = need(
      one(text, X2N, `${ID} browser permission pane component`).groups.x2n,
      'permission pane',
      'x2n',
    );
    const suspendedPane = need(
      one(text, V9N, `${ID} suspended browser pane component`).groups.v9n,
      'suspended pane',
      'v9n',
    );

    const openLocal = one(
      text,
      /(?<openLocal>[\w$]+)=(?<link>[A-Za-z_$][\w$]*)\?e=>\k<link>\(\{path:e,label:[\w$]+\(e\),workspacePath:[\w$]+\(e\)\?\?void 0,serviceScope:`base-local`\}\):void 0,/,
      `${ID} open local file handler`,
    );
    const localFileHandler = need(openLocal.groups.openLocal, 'open local file', 'openLocal');

    const returnResizable = one(text, RETURN_RESIZABLE, `${ID} resizable panel return`);
    const resizer = need(returnResizable.groups.resizer, 'resizable return', 'resizer');
    const s9nTail = one(text, S9N_TAIL, `${ID} side pane host tail`);

    const settingsUsage = one(text, PLR_USAGE, `${ID} browser settings section usage`);
    const settingsSection = need(settingsUsage.groups.plr, 'settings section usage', 'plr');
    const settingsSignature = one(text, PLR_SIGNATURE, `${ID} browser settings section signature`);
    const useServices = need(settingsSignature.groups.useServices, 'settings signature', 'useServices');

    const reactDom = need(
      one(text, REACT_DOM_VAR, `${ID} react-dom namespace`).groups.dom,
      'react-dom',
      'dom',
    );

    // ---- 1. Side pane filtering: browser tabs no longer belong to the pane -----
    const ownedTabsDef = one(text, OWNED_TABS_DEF, `${ID} owned side pane tabs helper`);
    const ownedStateRef = need(ownedTabsDef.groups.stateRef, 'owned tabs helper', 'stateRef');
    const ownedScopeFn = need(ownedTabsDef.groups.scopeFn, 'owned tabs helper', 'scopeFn');
    const ownedFilterFn = need(ownedTabsDef.groups.filter, 'owned tabs helper', 'filter');
    const neDefs = locate(text, NE_DEF, `${ID} owned tab filter`, 'one-or-more');
    const neDef = neDefs.find((item) => item.groups.filter === ownedFilterFn);
    if (!neDef) {
      return fail('anchor-missing', `${ID}: owned tab filter ${ownedFilterFn} not found`);
    }
    const filterA = need(neDef.groups.a, 'owned tab filter', 'a');
    const filterB = need(neDef.groups.b, 'owned tab filter', 'b');
    const filterP = need(neDef.groups.p, 'owned tab filter', 'p');
    const matchFn = need(neDef.groups.match, 'owned tab filter', 'match');
    ctx.replace(
      renderer,
      neDef,
      `function ${ownedFilterFn}(${filterA},${filterB}){return ${filterA}.filter(${filterP}=>${matchFn}(${filterP},${filterB})&&!(${flag}&&globalThis.__zpBrowserFloat?.isBrowserTab?.(${filterP})))}`,
      `${ID} owned tab filter excludes browser tabs`,
    );
    const closeTabDef = one(text, CLOSE_TAB_DEF, `${ID} close tab callback`);
    const closeCallback = need(closeTabDef.groups.closeCb, 'close tab callback', 'closeCb');
    const closeTabReact = need(closeTabDef.groups.react, 'close tab callback', 'react');
    const closeTabsFn = need(closeTabDef.groups.closeTabs, 'close tab callback', 'closeTabs');
    ctx.replace(
      renderer,
      closeTabDef,
      `${closeCallback}=(0,${closeTabReact}.useCallback)(e=>{let __owned=${ownedStateRef}.current.sidePaneState?.tabs??[];${closeTabsFn}(__owned.filter(t=>t.id===e&&${matchFn}(t,${ownedScopeFn}())))},[${closeTabsFn},${ownedStateRef},${ownedScopeFn}])`,
      `${ID} close tab covers browser tabs`,
    );

    ctx.replace(
      renderer,
      contentMap,
      `${allTabsVar}.filter(${mapTabVar}=>!(${flag}&&globalThis.__zpBrowserFloat?.isBrowserTab?.(${mapTabVar}))).map(${mapTabVar}=>(${mapTabVar}.type===\`browser\`||${mapTabVar}.type===\`browser-use\`)&&!${suspendedCheck}(${mapTabVar})?`,
      `${ID} side pane content skips browser tabs`,
    );

    // ---- 2. Browser-opening handlers must not expand the side pane ------------
    const openUrl = one(text, STRUCTURE_OPEN_URL, `${ID} open browser URL handler`);
    ctx.replace(renderer, openUrl, openUrl.text.replace('o&&U(),', ''), `${ID} open URL keeps pane closed`);
    const toggleBrowser = one(text, STRUCTURE_TOGGLE, `${ID} toggle browser handler`);
    ctx.replace(
      renderer,
      toggleBrowser,
      toggleBrowser.text.replace('i||U();', ''),
      `${ID} toggle browser keeps pane closed`,
    );
    const newTabHandler = one(text, STRUCTURE_NEW_TAB, `${ID} open browser tab handler`);
    ctx.replace(
      renderer,
      newTabHandler,
      newTabHandler.text.replace('}U(),se(', '}se('),
      `${ID} new browser tab keeps pane closed`,
    );
    const permHandler = one(text, STRUCTURE_PERMISSIONS, `${ID} open permissions handler`);
    ctx.replace(
      renderer,
      permHandler,
      permHandler.text.replace('u&&(U(),se(', 'u&&(se('),
      `${ID} permissions handler keeps pane closed`,
    );

    // ---- 3. S9n: pass the active main view flag and a re-render hook -----------
    ctx.replace(
      renderer,
      shellProps,
      `onCloseSidePane:${shellClose},toggleSidePaneShortcutLabel:${shellShortcut},__zpChatView:${shellView}===\`chat\`,`,
      `${ID} shell view flag`,
    );
    ctx.replace(
      renderer,
      signatureExtra,
      `fullView:${signatureView}=null,fullViewSlotRef:${signatureSlot},mobileOverlay:${signatureOverlay}=!1,__zpChatView:__zpCV=!1,`,
      `${ID} S9n view prop`,
    );
    ctx.replace(
      renderer,
      bodyStart,
      `let[__zpBFRev,__zpBFSetRev]=(0,${react}.useState)(0);` +
        `(0,${react}.useEffect)(()=>{let e=()=>__zpBFSetRev(t=>t+1);return window.addEventListener(\`zp:change\`,e),()=>window.removeEventListener(\`zp:change\`,e)},[]);` +
        bodyStart.text,
      `${ID} flag change subscription`,
    );

    // ---- 4. S9n: owned browser tabs, active tab and the portal -----------------
    const weMemoWithRev = weMemo.text.replace(`[${tabsDeps}]`, `[${tabsDeps},__zpBFRev]`);
    if (weMemoWithRev === weMemo.text) {
      return fail('anchor-shape', `${ID}: tab memo did not carry the expected dependency list`);
    }
    ctx.replace(
      renderer,
      weMemo,
      weMemoWithRev +
        `__zpBFTabs=(0,${react}.useMemo)(()=>(${flag})?${tabsArg}.filter(e=>globalThis.__zpBrowserFloat?.isBrowserTab?.(e)&&${matchFn}(e,{${tabsCtx}})):[],[${tabsDeps},__zpBFRev]),`,
      `${ID} browser tab memo`,
    );

    const scopeKey = `(${wsPath}??"")+"\\u0000"+(${wsId}??"")+"\\u0000"+(${ownerId}??"")`;
    ctx.replace(
      renderer,
      activeCalc,
      activeCalc.text +
        `__zpBFActive=globalThis.__zpBrowserFloat?.activeId?.(__zpBFTabs,${activeIdVar},${scopeKey})??\`\`,`,
      `${ID} active browser tab`,
    );

    const floatExpr =
      `(function(){var __zbf=globalThis.__zpBrowserFloat;if(!__zbf||typeof __zbf.view!==\`function\`)return null;` +
      `var __elp=__zbf.view({locale:${locale},visible:!!(__zpCV&&!((${mobileOverlay})||(${mobileStacked}))&&${fullView}?.surface!==\`conversation\`),` +
      `tabs:__zpBFTabs.map(function(a){return{id:a.id,type:a.type,title:${tabTitle}(a,${intl}.formatMessage,${locale}),faviconUrl:a.faviconUrl||null,origin:a.origin||null}}),` +
      `activeId:__zpBFActive,services:${services},` +
      `onActivate:function(id){${setActiveTab}(id)},onClose:function(id){${closeTab}(id)},onNewTab:function(){${openBrowserTab}&&${openBrowserTab}()},` +
      `renderTab:function(id,isActive,isShown){var a=__zpBFTabs.find(function(t){return t.id===id});if(!a)return null;` +
      `if((a.type===\`browser\`||a.type===\`browser-use\`)&&(a.residency===\`suspended\`||a.residency===\`suspend-pending\`))return (0,${jsx}.jsx)(${suspendedPane},{tab:a},\`v9:\`+a.id);` +
      `if(a.type===\`browser-use\`)return (0,${jsx}.jsx)(${browserUsePane},{tab:a,onOpenPermissionSettings:${openPerm},onOpenLocalFile:${localFileHandler},isPanelVisible:isShown,isSelected:isActive,isCurrentTask:true,screenshotSurfaceRequest:${shotRequest}?.id===a.id?${shotValue}:null,automaticRestoreUrl:a.residency===\`restoring\`?${restore}[a.id]??a.restoreUrl??void 0:void 0,initialUrl:a.residency===\`restoring\`?void 0:${restore}[a.id],workspacePath:${wsPath},workspaceIdentity:${wsId},residencyGeneration:a.residencyGeneration,onUrlChange:function(e){${urlChange}(a.id,e)},onPageMetadataChange:function(e){${pageMeta}(a.id,e)}},a.id);` +
      `if(a.type===\`browser-permissions\`)return (0,${jsx}.jsx)(${permissionPane},{origin:a.origin,isVisible:isShown&&isActive},a.id);` +
      `return (0,${jsx}.jsx)(${browserPane},{browserKey:a.id,onOpenPermissionSettings:${openPerm},onOpenLocalFile:${localFileHandler},agentOpened:a.agentOpened,deferEmptyGuest:!0,isResidencyRestore:a.residency===\`restoring\`,isVisible:isShown&&isActive,isSelected:isActive,isCurrentTask:true,automaticRestoreUrl:a.residency===\`restoring\`?${restore}[a.id]??a.initialUrl:void 0,initialUrl:a.residency===\`restoring\`?void 0:${restore}[a.id]??a.initialUrl,faviconUrl:a.faviconUrl,workspacePath:${wsPath},workspaceIdentity:${wsId},workspaceKey:a.workspaceKey??(${wsId}?.trim()||${wsPath}),remoteSessionId:a.remoteSessionId??${remote},residencyGeneration:a.residencyGeneration,sessionId:a.ownerTaskId??\`unscoped\`,onUrlChange:function(e){${urlChange}(a.id,e)},onPageMetadataChange:function(e){${pageMeta}(a.id,e)},navigationRequest:${navReq}?.targetTabId===a.id?{id:${navReq}.id,url:${navReq}.url}:null,onNavigationRequestHandled:${navHandled}},a.id)},` +
      `renderSettings:function(insecure,onInsecureChange){return (0,${jsx}.jsx)(${settingsSection},{isDesktop:${isDesktop},isWindowsDesktop:${isWindows},workspacePath:${wsPath},workspaceIdentity:${wsId},embeddedBrowserAllowInsecureCertificates:!!insecure,onEmbeddedBrowserAllowInsecureCertificatesChange:onInsecureChange})}},${jsx});` +
      `if(!__elp)return null;var __h=__zbf.host();return __h?(0,${reactDom}.createPortal)(__elp,__h):null})()`;

    ctx.replace(
      renderer,
      returnResizable,
      `return (0,${jsx}.jsxs)(${jsx}.Fragment,{children:[${resizer}.useResizablePanel?`,
      `${ID} side pane return wrapper`,
    );
    const tailText = s9nTail.text;
    if (!tailText.endsWith('}')) {
      return fail('anchor-shape', `${ID}: side pane tail did not end on the function brace`);
    }
    ctx.replace(
      renderer,
      s9nTail,
      `${tailText.slice(0, -1)},${floatExpr}]})}`,
      `${ID} floating browser portal`,
    );

    // ---- 5. Human browser tabs in the small float start in natural mode --------
    const viewportPref = one(text, VIEWPORT_PREF, `${ID} viewport preference`);
    const prefSettings = need(viewportPref.groups.settings, 'viewport preference', 'settings');
    const prefFallback = need(viewportPref.groups.fallback, 'viewport preference', 'fallback');
    ctx.replace(
      renderer,
      viewportPref,
      `(${flag}?(${prefSettings}?.embeddedBrowserViewportPreference&&${prefSettings}.embeddedBrowserViewportPreference.mode===\`normal\`?${prefSettings}.embeddedBrowserViewportPreference:${prefFallback}):(${prefSettings}?.embeddedBrowserViewportPreference??${prefFallback}))`,
      `${ID} float viewport preference defaults to natural mode`,
    );

    // ---- 6. Settings page: the Browser section moves into the float -----------
    const pur = one(text, PUR_FILTER, `${ID} settings section list`);
    const purI = need(pur.groups.i, 'settings section list', 'i');
    const purList = need(pur.groups.list, 'settings section list', 'list');
    const purCheck = need(pur.groups.check, 'settings section list', 'check');
    ctx.replace(
      renderer,
      pur,
      `${purI}=${purList}.filter(e=>e.id===\`computerUse\`&&!r?!1:${purCheck}(e.id)).filter(e=>!(${flag}&&e.id===\`browser\`));`,
      `${ID} settings section list hides browser`,
    );

    // ---- 7. Payload + styles ---------------------------------------------------
    ctx.appendPayload(renderer, 'renderer', {
      host: { React: react, useServices },
      data: {},
    });
    ctx.appendCss(css);
  },
};
