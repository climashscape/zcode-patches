import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import {
  MAIN,
  PRELOAD,
  RENDERER_CSS,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
} from '../../src/engine/unit.js';
import styles from './styles.css.js';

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

const CREATE_REQUIRE =
  /import\{createRequire as (?<createRequire>[\w$]+)\}from"node:module";import\{dirname as [\w$]+,join as [\w$]+\}from"node:path"/;

/**
 * Detached conversation windows. A local project conversation can be dragged
 * out of the task list (or opened from the row context menu) into a small
 * top-level window. The conversation uses move semantics: the main window
 * keeps its task list and right panel, shows a new "detached" full-view
 * surface, and does not mount the conversation area or composer. The small
 * window reuses the existing conversation UI and full-view host, attaches to
 * the same Window Host through another ServicePort attachment, and is tracked
 * by a main-process window/session registry.
 */
export const conversationWindow: PatchUnit = {
  id: 'conversation-window',
  title: { zh: '对话独立窗口', en: 'Detached conversation windows' },
  description: {
    zh: '把本地项目的普通对话拖出主窗口，或从任务行右键选择「在独立窗口打开」，在独立顶层小窗中继续同一后台会话；主窗口保留任务列表与原项目并进入「对话已摘出」全视图状态，可随时收回。',
    en: 'Drag a local project conversation out of the main window, or choose "Open in separate window" from its row menu, to keep the same background session in a small top-level window. The main window keeps its task list and project in a detached full-view state and can take the conversation back at any time.',
  },
  targets: [MAIN, PRELOAD, RENDERER_JS, RENDERER_CSS],
  optionalEntries: [/^\/out\/renderer\/assets\/index-[\w-]+\.js$/],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.4'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const preload = targets[PRELOAD];
    const renderer = targets[RENDERER_JS];
    if (!main) return fail('target-missing', 'conversation-window needs the main bundle');
    if (!preload) return fail('target-missing', 'conversation-window needs the preload bundle');
    if (!renderer) return fail('target-missing', 'conversation-window needs the renderer bundle');
    const rendererEntryPattern = /^\/out\/renderer\/assets\/index-[\w-]+\.js$/;
    const rendererEntryHits = ctx.archive.find((entry) => rendererEntryPattern.test(entry));
    if (rendererEntryHits.length === 0) {
      return fail('target-missing', 'conversation-window needs the renderer entry bundle');
    }
    if (rendererEntryHits.length > 1) {
      return fail(
        'entry-count',
        `renderer entry matches ${rendererEntryHits.length} entries: ${rendererEntryHits.join(', ')}`,
      );
    }
    const rendererEntry = rendererEntryHits[0]!;

    // ---- Preload bridge ---------------------------------------------------
    if (/\b(?:const|let|var|function)\s+require\b/.test(ctx.text(preload))) {
      return fail('symbol-ambiguous', 'the preload bundle shadows require; the bridge cannot load electron');
    }
    ctx.appendPayload(preload, 'preload', { host: { electron: 'require("electron")' } });

    // ---- Main process -----------------------------------------------------
    const mainText = ctx.text(main);
    const createRequire = one(mainText, CREATE_REQUIRE, 'main createRequire import').groups.createRequire!;

    const getWindows = one(
      mainText,
      /function (?<ge>[\w$]+)\(\)\{return (?<bw>[\w$]+)\.getAllWindows\(\)\.filter\(e=>!e\.isDestroyed\(\)&&!(?<ind>[\w$]+)\.ownsWindow\(e\)\)\}i\(\k<ge>,"getApplicationWindowsExcludingCuaIndicator"\);function (?<gi>[\w$]+)\(\)\{return \k<ge>\(\)\.filter\(e=>e!==(?<upd>[\w$]+)&&!(?<closing>[\w$]+)\.has\(e\)\)\}i\(\k<gi>,"getMainApplicationWindows"\)/,
      'main window list helpers',
    );
    const ge = getWindows.groups.ge!;
    const gi = getWindows.groups.gi!;
    ctx.replace(
      main,
      getWindows,
      `function ${ge}(){return ${getWindows.groups.bw}.getAllWindows().filter(e=>!e.isDestroyed()&&!${getWindows.groups.ind}.ownsWindow(e))}i(${ge},"getApplicationWindowsExcludingCuaIndicator");function ${gi}(){return ${ge}().filter(e=>e!==${getWindows.groups.upd}&&!${getWindows.groups.closing}.has(e)&&(!globalThis.__zcodeDetachMain||globalThis.__zcodeDetachMain.isMainWindow(e)))}i(${gi},"getMainApplicationWindows")`,
      'main-only window lookup',
    );

    const coordinator = one(
      mainText,
      new RegExp(`(?<tn>[\\w$]+)=[\\w$]+\\(\\{listWindows:${ge},`),
      'primary window coordinator',
    );
    const tn = coordinator.groups.tn!;
    ctx.replace(
      main,
      coordinator,
      coordinator.text.replace(`listWindows:${ge}`, `listWindows:${gi}`),
      'primary window lookup only main windows',
    );

    const focusForce = one(
      mainText,
      new RegExp(
        `function ([\\w$]+)\\(\\)\\{let e=${ge}\\(\\)\\[0\\];e&&\\(e\\.isMinimized\\(\\)&&e\\.restore\\(\\),e\\.isVisible\\(\\)\\|\\|e\\.show\\(\\),e\\.focus\\(\\)\\)\\}`,
      ),
      'force update focus helper',
    );
    ctx.replace(
      main,
      focusForce,
      focusForce.text.replace(`${ge}()[0]`, `${gi}()[0]`),
      'force update focuses main window only',
    );

    const openFile = one(
      mainText,
      new RegExp(
        `[\\w$]+\\.isReady\\(\\)&&${ge}\\(\\)\\.length===0&&${tn}\\.ensurePrimaryWindow\\("open-file"\\)`,
      ),
      'open-file main window check',
    );
    ctx.replace(
      main,
      openFile,
      openFile.text.replace(`${ge}()`, `${gi}()`),
      'open-file creates main window only when no main exists',
    );

    const openUrl = one(
      mainText,
      new RegExp(`if\\(r&&${ge}\\(\\)\\.length===0\\)\\{[\\w$]+=`),
      'open-url main window check',
    );
    ctx.replace(
      main,
      openUrl,
      openUrl.text.replace(`${ge}()`, `${gi}()`),
      'open-url creates main window only when no main exists',
    );

    const resolveWindows = locate(
      mainText,
      new RegExp(
        `resolveApplicationWindow:i\\(\\(\\)=>${ge}\\(\\)\\[0\\]\\?\\?null,"resolveApplicationWindow"\\)`,
      ),
      'resolveApplicationWindow main lookup',
      'one-or-more',
    );
    for (const found of resolveWindows) {
      ctx.replace(
        main,
        found,
        `resolveApplicationWindow:i(()=>${gi}()[0]??null,"resolveApplicationWindow")`,
        'external route resolves main window only',
      );
    }
    const fallbackResolve = one(
      mainText,
      new RegExp(
        `resolveApplicationWindow:l\\?\\.resolveApplicationWindow\\?\\?\\(\\(\\)=>${ge}\\(\\)\\[0\\]\\?\\?null\\)`,
      ),
      'second-instance fallback main lookup',
    );
    ctx.replace(
      main,
      fallbackResolve,
      fallbackResolve.text.replace(`${ge}()`, `${gi}()`),
      'second-instance resolves main window only',
    );

    const startupWindows = one(
      mainText,
      new RegExp(
        `let (?<u>[\\w$]+)=${ge}\\(\\)\\[0\\];\\k<u>&&(?<m>[\\w$]+)\\(\\k<u>\\.webContents,(?<log>[\\w$]+)\\),(?<c>[\\w$]+)\\(\\{locale:(?<loc>[\\w$]+),logger:\\k<log>,parentWindow:${ge}\\(\\)\\[0\\]\\?\\?null`,
      ),
      'startup main window usage',
    );
    ctx.replace(
      main,
      startupWindows,
      `let ${startupWindows.groups.u}=${gi}()[0];${startupWindows.groups.u}&&${startupWindows.groups.m}(${startupWindows.groups.u}.webContents,${startupWindows.groups.log}),${startupWindows.groups.c}({locale:${startupWindows.groups.loc},logger:${startupWindows.groups.log},parentWindow:${gi}()[0]??null`,
      'startup uses main window only',
    );

    const secondInstance = one(
      mainText,
      new RegExp(
        `if\\(s\\)return;let a=${ge}\\(\\)\\[0\\];a&&\\(a\\.isMinimized\\(\\)&&a\\.restore\\(\\),a\\.isVisible\\(\\)\\|\\|a\\.show\\(\\),a\\.focus\\(\\)\\)`,
      ),
      'second-instance focus target',
    );
    ctx.replace(
      main,
      secondInstance,
      `if(s)return;let a=${gi}()[0];a?(a.isMinimized()&&a.restore(),a.isVisible()||a.show(),a.focus()):${tn}.ensurePrimaryWindow("second-instance")`,
      'second-instance focuses main or creates one',
    );

    const coordinatorCreate = one(
      mainText,
      /createWindow:i\(e=>\{(?<create>[\w$]+)\(e\)\},"createWindow"\)/,
      'coordinator createWindow callback',
    );
    ctx.replace(
      main,
      coordinatorCreate,
      `createWindow:i(e=>{${coordinatorCreate.groups.create}({...e,...(globalThis.__zcodeDetachMain?.bootstrapOverride?.()??{})})},"createWindow")`,
      'restore detached main view on reopen',
    );

    const lastWindow = one(
      mainText,
      new RegExp(`isLastWindow:${gi}\\(\\)\\.length===1`),
      'main window last-window check',
    );
    ctx.replace(
      main,
      lastWindow,
      `isLastWindow:globalThis.__zcodeDetachMain?globalThis.__zcodeDetachMain.isLastBusinessWindow():${gi}().length===1`,
      'count main and conversation windows for last-window logic',
    );

    const v8Bootstrap = one(
      mainText,
      /bootstrap:\{restoreSession:e\.restoreSession,initialWorkspacePath:e\.initialWorkspacePath,initialWorkspacePurpose:e\.initialWorkspacePurpose,unavailableWorkspacePath:e\.unavailableWorkspacePath\}/,
      'main window bootstrap fields',
    );
    ctx.replace(
      main,
      v8Bootstrap,
      'bootstrap:{restoreSession:e.restoreSession,initialWorkspacePath:e.initialWorkspacePath,initialWorkspacePurpose:e.initialWorkspacePurpose,initialWorkspaceIdentity:e.initialWorkspaceIdentity,initialTaskId:e.initialTaskId,windowKind:e.windowKind,unavailableWorkspacePath:e.unavailableWorkspacePath}',
      'forward task/identity bootstrap fields',
    );

    const hostIdCallback = one(
      mainText,
      /onHostId:i\((?<hostId>[\w$]+)=>\{(?<rtMap>[\w$]+)\.set\((?<win>[\w$]+)\.id,\k<hostId>\)\},"onHostId"\)/,
      'task realtime host id callback',
    );
    ctx.replace(
      main,
      hostIdCallback,
      `onHostId:i(${hostIdCallback.groups.hostId}=>{${hostIdCallback.groups.rtMap}.set(${hostIdCallback.groups.win}.id,${hostIdCallback.groups.hostId}),globalThis.__zcodeDetachMain?.rememberHostId?.(${hostIdCallback.groups.win}.id,${hostIdCallback.groups.hostId})},"onHostId")`,
      'remember realtime host id for retained host',
    );

    const zxBootstrap = one(
      mainText,
      /bootstrap:\{restoreSession:e\.bootstrap\?\.restoreSession\?\?!0,supportsSettings:e\.bootstrap\?\.supportsSettings\?\?!0,initialWorkspacePath:e\.bootstrap\?\.initialWorkspacePath,initialWorkspacePurpose:e\.bootstrap\?\.initialWorkspacePurpose,unavailableWorkspacePath:e\.bootstrap\?\.unavailableWorkspacePath\}/,
      'createWindow bootstrap forwarding',
    );
    ctx.replace(
      main,
      zxBootstrap,
      'bootstrap:{restoreSession:e.bootstrap?.restoreSession??!0,supportsSettings:e.bootstrap?.supportsSettings??!0,initialWorkspacePath:e.bootstrap?.initialWorkspacePath,initialWorkspacePurpose:e.bootstrap?.initialWorkspacePurpose,initialWorkspaceIdentity:e.bootstrap?.initialWorkspaceIdentity,initialTaskId:e.bootstrap?.initialTaskId,windowKind:e.bootstrap?.windowKind,unavailableWorkspacePath:e.bootstrap?.unavailableWorkspacePath}',
      'createWindow forwards conversation bootstrap fields',
    );

    const registerWindow = one(
      mainText,
      /let o=t\.webContents\.id,n=t\.id;(?<mark>[\w$]+)\(o\);let s=0,a=null;/,
      'createWindow identifier setup',
    );
    ctx.replace(
      main,
      registerWindow,
      `let o=t.webContents.id,n=t.id;${registerWindow.groups.mark}(o);globalThis.__zcodeDetachMain?.registerWindow?.(t,o,n,e.zpDetach);let s=0,a=null;`,
      'register window type',
    );

    const domReadyLookup = one(
      mainText,
      /let l=e\.windowHostProcessMap\.get\(o\);if\(l&&l\.pid!==void 0\)try\{let (?<payload>[\w$]+)=(?<get>[\w$]+)\(l\);/,
      'createWindow dom-ready host lookup',
    );
    ctx.replace(
      main,
      domReadyLookup,
      `let l=globalThis.__zcodeDetachMain?.resolveHost?.(o)??e.windowHostProcessMap.get(o);if(l&&l.pid!==void 0)try{let ${domReadyLookup.groups.payload}=globalThis.__zcodeDetachMain?.startupPayload?.(l)??${domReadyLookup.groups.get}(l);`,
      'attach small window to shared host',
    );

    const attachPort = one(
      mainText,
      /t\.webContents\.postMessage\((?<proto>[\w$]+)\.ServicePort,(?<payload>[\w$]+),\[(?<port>[\w$]+)\]\)/,
      'createWindow service port attach',
    );
    ctx.replace(
      main,
      attachPort,
      `(t.webContents.postMessage(${attachPort.groups.proto}.ServicePort,${attachPort.groups.payload},[${attachPort.groups.port}]),globalThis.__zcodeDetachMain?.afterAttach?.(t,${attachPort.groups.payload}))`,
      'complete host attachment and deliver ready state',
    );

    const closedPrefix = one(
      mainText,
      /t\.on\("closed",\(\)=>\{[\w$]+\(o\),a\?\.\(\),a=null,/,
      'createWindow closed handler',
    );
    ctx.replace(
      main,
      closedPrefix,
      closedPrefix.text.replace(
        'a=null,',
        'a=null;if(globalThis.__zcodeDetachMain?.handleWindowClosed?.({wcId:o,windowId:n,label:r,win:t,options:e}))return;',
      ),
      'conversation window close restores registry and retains shared host',
    );

    const loadWindowQuery = one(
      mainText,
      /restoreSession:(?<r>[\w$]+)\?\.restoreSession==null\?void 0:String\(\k<r>\.restoreSession\),supportsSettings:\k<r>\?\.supportsSettings==null\?void 0:String\(\k<r>\.supportsSettings\),initialWorkspacePath:\k<r>\?\.initialWorkspacePath,initialWorkspacePurpose:\k<r>\?\.initialWorkspacePurpose,unavailableWorkspacePath:\k<r>\?\.unavailableWorkspacePath,windowKind:/,
      'loadWindow query fields',
    );
    const queryVar = loadWindowQuery.groups.r!;
    ctx.replace(
      main,
      loadWindowQuery,
      `restoreSession:${queryVar}?.restoreSession==null?void 0:String(${queryVar}.restoreSession),supportsSettings:${queryVar}?.supportsSettings==null?void 0:String(${queryVar}.supportsSettings),initialWorkspacePath:${queryVar}?.initialWorkspacePath,initialWorkspacePurpose:${queryVar}?.initialWorkspacePurpose,initialWorkspaceIdentity:${queryVar}?.initialWorkspaceIdentity,initialTaskId:${queryVar}?.initialTaskId,unavailableWorkspacePath:${queryVar}?.unavailableWorkspacePath,windowKind:`,
      'loadWindow forwards task/identity query',
    );

    const syncTabs = one(
      mainText,
      /e\.windowWorkspaceMap\.set\((?<win>[\w$]+)\.id,new Set\((?<data>[\w$]+)\.data\)\),e\.syncTaskRealtimeWorkspaceKeys\(\k<win>\.id,\k<data>\.data\)/,
      'sync window tabs handler',
    );
    ctx.replace(
      main,
      syncTabs,
      `e.windowWorkspaceMap.set(${syncTabs.groups.win}.id,new Set(${syncTabs.groups.data}.data)),e.syncTaskRealtimeWorkspaceKeys(${syncTabs.groups.win}.id,${syncTabs.groups.data}.data),globalThis.__zcodeDetachMain?.onWindowTabs?.(${syncTabs.groups.win}.id,${syncTabs.groups.data}.data)`,
      'track open workspace tabs per main window',
    );

    const mainHost = one(
      mainText,
      /[\w$]+\(\{iconPath:(?<iconPath>[\w$]+),preloadPath:(?<preloadPath>[\w$]+),logger:(?<logger>[\w$]+),forceQuitRef:(?<forceQuit>[\w$]+),handleBeforeClose:/,
      'createWindowInstance options',
    );
    const deviceMid = one(mainText, /deviceMid:(?<deviceMid>[\w$]+),remoteAssets:/, 'main window deviceMid')
      .groups.deviceMid!;
    const hostMap = one(
      mainText,
      /windowHostProcessMap:(?<hostMap>[\w$]+),onHostProcessReady/,
      'window host process map',
    ).groups.hostMap!;
    const rtBus = one(
      mainText,
      /taskRealtimeBus:(?<rtBus>[\w$]+),windowHostProcessMap:(?<hostMap2>[\w$]+)/,
      'task realtime bus binding',
    );
    const rtMap = one(
      mainText,
      /onHostId:i\((?<hostId>[\w$]+)=>\{(?<rtMap>[\w$]+)\.set\((?<win>[\w$]+)\.id,\k<hostId>\)\},"onHostId"\)/,
      'task realtime host map binding',
    ).groups.rtMap!;
    const workspaceMap = one(
      mainText,
      /workspaceKeys:(?<workspaceMap>[\w$]+)\.get\(o\.id\)/,
      'window workspace map binding',
    ).groups.workspaceMap!;
    const wrc = one(
      mainText,
      /webRemoteControlManager:(?<wrc>[\w$]+),disposeRemoteWorkspaceSessionsForWindow:/,
      'web remote control manager binding',
    ).groups.wrc!;
    const getStartupPayload = one(
      mainText,
      /i\((?<fn>[\w$]+),"getDatabaseStartupPortPayload"\)/,
      'host startup payload helper',
    ).groups.fn!;
    const disposeHostProcess = one(mainText, /i\((?<fn>[\w$]+),"disposeHostProcess"\)/, 'host dispose helper')
      .groups.fn!;
    const createWindowLifecycle = one(
      mainText,
      /i\((?<fn>[\w$]+),"createWindow"\)/,
      'createWindow lifecycle function',
    ).groups.fn!;

    ctx.appendPayload(main, 'main', {
      host: {
        require: `${createRequire}(import.meta.url)`,
        createWindowLifecycle,
        hostMap,
        getStartupPayload,
        logger: mainHost.groups.logger!,
        iconPath: mainHost.groups.iconPath!,
        preloadPath: mainHost.groups.preloadPath!,
        forceQuitRef: mainHost.groups.forceQuit!,
        deviceMid,
        windowWorkspaceMap: workspaceMap,
        windowTaskRealtimeHostIdMap: rtMap,
        taskRealtimeBus: rtBus.groups.rtBus!,
        webRemoteControlManager: wrc,
        disposeHostProcess,
      },
    });

    // ---- Renderer UI bundle ------------------------------------------------
    const rendererText = ctx.text(renderer);

    const hook = one(
      rendererText,
      /function (?<hook>[\w$]+)\(\{workspacePath:e,workspaceIdentity:t,ownerId:n,isSidePaneOpen:r,enabled:i\}\)\{let (?<a>[\w$]+)=(?<buildKey>[\w$]+)\(\{workspacePath:e,workspaceIdentity:t,taskId:n\}\),(?<o>[\w$]+)=/,
      'full view hook',
    );
    const hookName = hook.groups.hook!;
    const hookKey = hook.groups.a!;
    const buildKey = hook.groups.buildKey!;
    const hookVar = hook.groups.o!;
    ctx.replace(
      renderer,
      hook,
      `function ${hookName}({workspacePath:e,workspaceIdentity:t,ownerId:n,isSidePaneOpen:r,enabled:i}){let ${hookKey}=${buildKey}({workspacePath:e,workspaceIdentity:t,taskId:n}),zsd=globalThis.__zcodeDetach?.activeRecordFor?.(${hookKey},n)??null,zpSmall=!!globalThis.__zcodeDetach?.isSmallWindow?.();let[zps,zpsSet]=(0,Q.useState)(0),zpRef=(0,Q.useRef)(!1);(0,Q.useEffect)(()=>globalThis.__zcodeDetach?.subscribe?.(()=>zpsSet(e=>e+1)),[]);(0,Q.useEffect)(()=>{globalThis.__zcodeDetach?.reportMainView?.({workspacePath:e,...(t?{workspaceIdentity:t}:{}),taskId:n,detachedKey:zsd?.key??null});return()=>{globalThis.__zcodeDetach?.reportMainView?.({workspacePath:e,...(t?{workspaceIdentity:t}:{}),taskId:null,detachedKey:null})}},[e,t,n,zsd?.key]);zpRef.current=!!(zsd||zpSmall);let ${hookVar}=`,
      'detached full-view state in hook',
    );

    const peekFull = one(
      rendererText,
      /\(0,Q\.useState\)\(\(\)=>\(\{scope:o,value:(?<peekFull>[\w$]+)\(a,n\)\}\)\)/,
      'full view memory peek',
    ).groups.peekFull!;
    const saveFull = one(
      rendererText,
      /(?<saveFull>[\w$]+)\(t\.memoryKey,t\.ownerId,e\)/,
      'full view memory save',
    ).groups.saveFull!;

    const fullViewCompute = one(
      rendererText,
      /let p=i&&r,m=p\?l:null,h=\(0,Q\.useRef\)\(p\);h\.current=p;/,
      'full view host mode computation',
    );
    ctx.replace(
      renderer,
      fullViewCompute,
      'let p=i&&r,m=zpSmall?{surface:`conversation`,floating:`expanded`}:zsd?{surface:`detached`,floating:(l?.floating??`collapsed`)}:(p?l:null),h=(0,Q.useRef)(p);h.current=p;',
      'new detached surface and small-window conversation surface',
    );

    const viewCallbacks = one(
      rendererText,
      /let g=\(0,Q\.useCallback\)\(\(\)=>\{!h\.current\|\|u\.current\.stored\|\|d\((?<empty>[\w$]+)\)\},\[d\]\),_=\(0,Q\.useCallback\)\(\(\)=>\{u\.current\.stored&&d\(null\)\},\[d\]\),v=\(0,Q\.useCallback\)\(\(\)=>\{u\.current\.stored\?d\(null\):h\.current&&d\(\k<empty>\)\},\[d\]\),y=\(0,Q\.useCallback\)\(e=>\{let t=u\.current\.stored;t&&t\.surface!==e&&d\(\{\.\.\.t,surface:e\}\)\},\[d\]\),b=\(0,Q\.useCallback\)\(e=>\{let t=u\.current\.stored;t&&t\.floating!==e&&d\(\{\.\.\.t,floating:e\}\)\},\[d\]\);/,
      'full view controller callbacks',
    );
    const emptyView = viewCallbacks.groups.empty!;
    ctx.replace(
      renderer,
      viewCallbacks,
      `let g=(0,Q.useCallback)(()=>{if(zpRef.current)return;!h.current||u.current.stored||d(${emptyView})},[d]),_=(0,Q.useCallback)(()=>{if(zpRef.current)return;u.current.stored&&d(null)},[d]),v=(0,Q.useCallback)(()=>{if(zpRef.current)return;u.current.stored?d(null):h.current&&d(${emptyView})},[d]),y=(0,Q.useCallback)(e=>{if(zpRef.current)return;let t=u.current.stored;t&&t.surface!==e&&d({...t,surface:e})},[d]),b=(0,Q.useCallback)(e=>{if(zpRef.current)return;let t=u.current.stored;t&&t.floating!==e&&d({...t,floating:e})},[d]);`,
      'keep stored full view unchanged while detached',
    );

    const memoryState = one(
      rendererText,
      /function (?<buildKey2>[\w$]+)\(\{workspacePath:e,workspaceIdentity:t,taskId:n\}\)\{let r=t\?\.trim\(\)\|\|e;return r\.trim\(\)\?r:null\}/,
      'side pane memory key function',
    );
    if (memoryState.groups.buildKey2 !== buildKey) {
      return fail('anchor-mismatch', 'side pane memory key helper changed unexpectedly');
    }
    const readMemory = one(
      rendererText,
      /function (?<readMemory>[\w$]+)\(e\)\{if\(!e\)return [\w$]+;let t=[\w$]+\.get\(e\);return t\?[\w$]+\(e,\{\.\.\.[\w$]+,\.\.\.t,sidePaneState:[\w$]+\(t\.sidePaneState\),sidePaneCollapsedByOwner:\{\.\.\.[\w$]+\.sidePaneCollapsedByOwner,\.\.\.t\.sidePaneCollapsedByOwner\},sidePaneFullViewByOwner:\{\.\.\.t\.sidePaneFullViewByOwner\}\}\):[\w$]+\}/,
      'side pane memory reader',
    ).groups.readMemory!;
    const getCollapsedPref = one(
      rendererText,
      /function (?<fn>[\w$]+)\(e,t\)\{return e\.sidePaneCollapsedByOwner\[t\?\?[\w$]+\]\}/,
      'side pane collapsed preference reader',
    ).groups.fn!;
    const saveCollapsedPref = one(
      rendererText,
      /function (?<fn>[\w$]+)\(e,t,n\)\{if\(!e\)return;let r=[\w$]+\(e\),i=t\?\?[\w$]+;[\w$]+\(e,\{isSidePaneCollapsed:n,sidePaneCollapsedByOwner:\{\.\.\.r\.sidePaneCollapsedByOwner,\[i\]:n\}\}\)\}/,
      'side pane collapsed preference writer',
    ).groups.fn!;

    ctx.appendPayload(renderer, 'renderer', {
      host: {
        buildKey,
        peekFull,
        saveFull,
        readMemory,
        getCollapsedPref,
        saveCollapsedPref,
      },
    });

    // Conversation tab placeholder -------------------------------------------------
    const conversationTab = one(
      rendererText,
      /function (?<tab>[\w$]+)\(\{title:e,isActive:t\}\)\{return\(0,\$\.jsx\)\((?<chip>[\w$]+),\{value:(?<val>[\w$]+),asChild:!0,children:\(0,\$\.jsxs\)\(`div`,{title:e,"data-testid":(?<tid>[\w$]+),"data-active":t\?``:void 0,"data-state":t\?`active`:`inactive`,/,
      'full view conversation tab',
    );
    const tabName = conversationTab.groups.tab!;
    ctx.replace(
      renderer,
      conversationTab,
      `function ${tabName}({title:e,isActive:t,detached:n}){return(0,$.jsx)(${conversationTab.groups.chip},{value:${conversationTab.groups.val},asChild:!0,children:(0,$.jsxs)(\`div\`,{title:e,"data-testid":${conversationTab.groups.tid},"data-active":t?\`\`:void 0,"data-state":t?\`active\`:\`inactive\`,"data-zp-detach-placeholder":n?\`true\`:void 0,"data-running":n?(n.running?\`true\`:\`false\`):void 0,`,
      'conversation tab detached props',
    );
    const tabIcon = one(
      rendererText,
      /children:\[\(0,\$\.jsx\)\((?<icon>[\w$]+),\{className:`size-4 shrink-0`,"aria-hidden":`true`\}\),\(0,\$\.jsx\)\(`span`,{className:`-mr-2 min-w-0 overflow-hidden whitespace-nowrap pr-6 \[mask-image:linear-gradient\(to_right,black_calc\(100%_-_24px\),transparent\)\]`,children:e\}\)\]\}\)\}\)\}/,
      'conversation tab children',
    );
    ctx.replace(
      renderer,
      tabIcon,
      `children:[n?(0,$.jsx)(\`span\`,{"data-zp-detach-running":n.running?\`true\`:\`false\`,className:\`zp-detach-running\`,"aria-hidden":\`true\`}):null,(0,$.jsx)(${tabIcon.groups.icon},{className:\`size-4 shrink-0\`,"aria-hidden":\`true\`}),(0,$.jsx)(\`span\`,{className:\`-mr-2 min-w-0 overflow-hidden whitespace-nowrap pr-6 [mask-image:linear-gradient(to_right,black_calc(100%_-_24px),transparent)]\`,children:e})]})})}`,
      'conversation tab running indicator',
    );

    const tabValue = one(
      rendererText,
      /value:Ce\?\.surface===`conversation`\?(?<val>[\w$]+):qe,onValueChange:e=>\{if\(Ce&&e===`__side-pane-full-view-conversation__`\)\{Ce\.onSelectSurface\(`conversation`\);return\}Xe\(e\)\},/,
      'full view tab selection handler',
    );
    ctx.replace(
      renderer,
      tabValue,
      `value:Ce?.surface===\`conversation\`?${tabValue.groups.val}:qe,onValueChange:e=>{if(Ce&&e===\`__side-pane-full-view-conversation__\`){if(Ce.surface===\`detached\`){Ce.detached?.onFocus?.();return}Ce.onSelectSurface(\`conversation\`);return}Xe(e)},`,
      'detached conversation tab focuses small window',
    );

    const tabRender = one(
      rendererText,
      /Ce\?\(0,\$\.jsx\)\(`div`,{className:`flex h-full shrink-0 items-center pr-1`,children:\(0,\$\.jsx\)\((?<tab>[\w$]+),\{title:Ce\.conversationTitle,isActive:Ce\.surface===`conversation`\}\)\}\):null/,
      'full view conversation tab render',
    );
    ctx.replace(
      renderer,
      tabRender,
      `Ce?(0,$.jsxs)(\`div\`,{className:\`flex h-full shrink-0 items-center pr-1\`,children:[(0,$.jsx)(${tabRender.groups.tab},{title:Ce.conversationTitle,isActive:Ce.surface===\`conversation\`,detached:Ce.detached??void 0}),Ce.surface===\`detached\`&&Ce.detached?(0,$.jsx)(\`button\`,{type:\`button\`,className:\`zp-detach-recall\`,"data-testid":\`zp-detach-recall\`,title:\`收回\`,"aria-label":\`收回\`,onClick:e=>{e.preventDefault(),e.stopPropagation(),Ce.detached?.onRecall?.()},children:\`收回\`}):null]}):null`,
      'detached tab recall button',
    );

    const hostReturn = one(
      rendererText,
      /return\(0,\$\.jsx\)\(`div`,{ref:l,"data-testid":(?<tid>[\w$]+),"data-side-pane-full-view-host":e,/,
      'conversation host return',
    );
    ctx.replace(
      renderer,
      hostReturn,
      `return e===\`detached\`?null:(0,$.jsx)(\`div\`,{ref:l,"data-testid":${hostReturn.groups.tid},"data-side-pane-full-view-host":e,`,
      'do not mount conversation area while detached',
    );

    // Workspace shell full-view mode and panel visibility --------------------------
    const fullViewMode = one(
      rendererText,
      /(?<mode>[\w$]+)=(?<fv>[\w$]+)\?\k<fv>\.surface===`conversation`\?`conversation`:`floating`:`normal`/,
      'workspace shell full-view mode',
    );
    const fullViewModeVar = fullViewMode.groups.mode!;
    const fullViewStateVar = fullViewMode.groups.fv!;
    ctx.replace(
      renderer,
      fullViewMode,
      `${fullViewModeVar}=${fullViewStateVar}?${fullViewStateVar}.surface===\`conversation\`?\`conversation\`:${fullViewStateVar}.surface===\`detached\`?\`detached\`:\`floating\`:\`normal\``,
      'add detached host mode',
    );

    const panelOpen = one(
      rendererText,
      /isVisible:(?<vis>[\w$]+)\}=(?<fn>[\w$]+)\(\{open:n===`chat`&&ye,/,
      'side pane panel open condition',
    );
    ctx.replace(
      renderer,
      panelOpen,
      `isVisible:${panelOpen.groups.vis}}=${panelOpen.groups.fn}({open:n===\`chat\`&&(ye||Yn?.surface===\`detached\`),`,
      'open side pane panel for detached surface',
    );

    const panelVisible = one(
      rendererText,
      /isVisible:z&&n===`chat`&&ye&&\(t\.mobileOverlay\|\|(?<vis>[\w$]+)\)/,
      'side pane panel visibility',
    );
    ctx.replace(
      renderer,
      panelVisible,
      `isVisible:z&&n===\`chat\`&&(Yn?.surface===\`detached\`||(ye&&(t.mobileOverlay||${panelVisible.groups.vis})))`,
      'show side pane panel while detached',
    );

    // Side pane actions run inside whichever window's conversation is shown.
    // The small window has no visible panel, so its tab updates are forwarded
    // to the main window's detached surface instead of vanishing locally.
    const sidePaneStateTail = one(
      rendererText,
      /return (?<filter>[\w$]+)\(t\?\.tabs\?\?\[\],oe\(\)\)\.length===0&&ae\(!0\),re\.current=\{\.\.\.re\.current,sidePaneState:t\},(?<save>[\w$]+)\((?<mem>[\w$]+)\.current,re\.current\),O\(t\),t\},\[oe\]\),/,
      'side pane state setter tail',
    );
    const sidePaneFilter = sidePaneStateTail.groups.filter!;
    ctx.replace(
      renderer,
      sidePaneStateTail,
      sidePaneStateTail.text.replace(
        'O(t),t},[oe]),',
        `O(t),globalThis.__zcodeDetach?.reportSidePane?.({...oe(),activeTabId:t?.activeTabId??null,tabs:${sidePaneFilter}(t?.tabs??[],oe())}),t},[oe]),`,
      ),
      'forward side pane tab updates from the small window',
    );

    const sidePaneSyncEffect = one(
      rendererText,
      /,\[(?<setter>[\w$]+),oe,r\]\);\(0,Q\.useEffect\)\(\(\)=>\{let e=(?<mem>[\w$]+)\.current;if\(e===C\)return;/,
      'side pane scope sync effect',
    );
    const sidePaneSet = sidePaneSyncEffect.groups.setter!;
    const sidePaneMem = sidePaneSyncEffect.groups.mem!;
    const sidePaneApplyEffect =
      '(0,Q.useEffect)(()=>globalThis.__zcodeDetach?.registerSidePaneApplier?.((payload)=>{' +
      'const scope=oe();' +
      "if(!payload||typeof payload!=='object')return false;" +
      'if(payload.workspaceKey!==scope.workspaceKey||payload.ownerTaskId!==scope.ownerTaskId)return false;' +
      "const incoming=Array.isArray(payload.tabs)?payload.tabs.filter(t=>t&&typeof t.id==='string'):[];" +
      "const removed=Array.isArray(payload.removedIds)?payload.removedIds.filter(id=>typeof id==='string'):[];" +
      "const wanted=typeof payload.activeTabId==='string'&&payload.activeTabId?payload.activeTabId:null;" +
      'if(incoming.length===0&&removed.length===0&&!wanted)return false;' +
      'if(payload.reveal!==false)ae(!1);' +
      `${sidePaneSet}(prev=>{` +
      'let tabs=[...(prev?.tabs??[])];' +
      'if(removed.length>0){const gone=new Set(removed);tabs=tabs.filter(t=>!(t&&gone.has(t.id)));}' +
      'for(const tab of incoming){' +
      'const idx=tabs.findIndex(x=>x&&x.id===tab.id);' +
      'if(idx>=0)tabs[idx]=tab;' +
      'else tabs.push(tab);' +
      '}' +
      'let active=prev?.activeTabId;' +
      'if(wanted&&tabs.some(x=>x&&x.id===wanted))active=wanted;' +
      'else if(!active||!tabs.some(x=>x&&x.id===active)){' +
      'const scoped=tabs.filter(x=>x&&typeof x.id==="string"&&(x.workspaceKey==null||x.workspaceKey===payload.workspaceKey)&&(x.ownerTaskId==null||x.ownerTaskId===payload.ownerTaskId));' +
      'active=scoped.length>0?scoped[scoped.length-1].id:(incoming.length>0?incoming[incoming.length-1].id:"");' +
      '}' +
      "return{...prev,tabs,activeTabId:active??''};" +
      '});' +
      'return true;' +
      '}),[]);';
    ctx.replace(
      renderer,
      sidePaneSyncEffect,
      `,[${sidePaneSet},oe,r]);${sidePaneApplyEffect}(0,Q.useEffect)(()=>{let e=${sidePaneMem}.current;if(e===C)return;`,
      'apply forwarded side pane tabs in the main window',
    );

    const shellFullViewProps = one(
      rendererText,
      /fullViewToggle:!t\.mobileOverlay&&(?<ctrl>[\w$]+)\?\{active:(?<act>[\w$]+),onToggle:\k<ctrl>\.toggle,shortcutLabel:(?<lbl>[\w$]+)\}:void 0,fullView:!t\.mobileOverlay&&(?<fv>[\w$]+)&&\k<ctrl>\?\{surface:\k<fv>\.surface,conversationTitle:(?<title>[\w$]+),leadingInsetClassName:(?<inset>[\w$]+),onSelectSurface:\k<ctrl>\.setSurface\}:null,/,
      'workspace shell full-view props',
    );
    const shellProps = shellFullViewProps.groups;
    ctx.replace(
      renderer,
      shellFullViewProps,
      `fullViewToggle:!t.mobileOverlay&&${shellProps.ctrl}&&${shellProps.fv}?.surface!==\`detached\`?{active:${shellProps.act},onToggle:${shellProps.ctrl}.toggle,shortcutLabel:${shellProps.lbl}}:void 0,fullView:!t.mobileOverlay&&${shellProps.fv}&&${shellProps.ctrl}?{surface:${shellProps.fv}.surface,conversationTitle:${shellProps.title},leadingInsetClassName:${shellProps.inset},onSelectSurface:${shellProps.ctrl}.setSurface,detached:${shellProps.fv}.surface===\`detached\`?globalThis.__zcodeDetach?.detachedInfo?.(I,R,De):null}:null,`,
      'pass detached info to panel and hide full-view toggle',
    );

    const appSidePaneOpen = one(
      rendererText,
      /=(?<fn>[\w$]+)\(\{workspacePath:(?<wp>[\w$]+),workspaceIdentity:(?<wi>[\w$]+),ownerId:(?<own>[\w$]+),isSidePaneOpen:(?<open>[\w$]+),enabled:(?<en>[\w$]+)\}\)/,
      'app side pane open state',
    );
    const anAssign = one(
      rendererText,
      new RegExp(`\\b${appSidePaneOpen.groups.open}=!(?<xe>[\\w$]+);`),
      'app side pane collapsed state',
    );
    ctx.replace(
      renderer,
      anAssign,
      `${appSidePaneOpen.groups.open}=!${anAssign.groups.xe}||!!globalThis.__zcodeDetach?.forceSidePaneOpen?.(${appSidePaneOpen.groups.wp},${appSidePaneOpen.groups.wi},${appSidePaneOpen.groups.own});`,
      'force side pane open while detached or small window',
    );

    // Task selection interception --------------------------------------------------
    const selectTaskInChat = one(
      rendererText,
      /(?<fn>[\w$]+)=\(0,Q\.useCallback\)\(\((?<wp>[\w$]+),(?<task>[\w$]+),(?<identity>[\w$]+),(?<remote>[\w$]+),(?<unread>[\w$]+)\)=>\{if\(!(?<guard>[\w$]+)\)\{let [\w$]+=[\w$]+\(\{workspacePath:\k<wp>,workspaceIdentity:\k<identity>,activateTabByPath:/,
      'in-chat task selection callback',
    );
    const innerSelect = one(
      rendererText,
      /typeof (?<unread>[\w$]+)==`number`\?(?<inner>[\w$]+)\((?<wp>[\w$]+),(?<task>[\w$]+),(?<identity>[\w$]+),\k<unread>\):\k<inner>\(\k<wp>,\k<task>,\k<identity>\)/,
      'in-chat task selection inner callback',
    );
    if (
      innerSelect.groups.unread !== selectTaskInChat.groups.unread ||
      innerSelect.groups.wp !== selectTaskInChat.groups.wp ||
      innerSelect.groups.task !== selectTaskInChat.groups.task ||
      innerSelect.groups.identity !== selectTaskInChat.groups.identity
    ) {
      return fail('anchor-mismatch', 'in-chat task selection callback arguments changed');
    }
    const chatSelectStart = `=>{if(!${selectTaskInChat.groups.guard}){let `;
    if (!selectTaskInChat.text.includes(chatSelectStart)) {
      return fail('anchor-mismatch', 'in-chat task selection guard changed unexpectedly');
    }
    ctx.replace(
      renderer,
      selectTaskInChat,
      selectTaskInChat.text.replace(
        chatSelectStart,
        `=>{if(globalThis.__zcodeDetach?.interceptSelect?.(${selectTaskInChat.groups.wp},${selectTaskInChat.groups.task},${selectTaskInChat.groups.identity})){${innerSelect.groups.inner}(${selectTaskInChat.groups.wp},${selectTaskInChat.groups.task},${selectTaskInChat.groups.identity},${selectTaskInChat.groups.unread});return}if(!${selectTaskInChat.groups.guard}){let `,
      ),
      'focus existing detached window and clear unread before switching workspace tabs',
    );
    const selectGuard = one(
      rendererText,
      /if\(!(?<ensure>[\w$]+)\(\{workspacePath:t,workspaceIdentity:r,activateTabByPath:i,addLocalWorkspaceTab:e=>\{l\.getState\(\)\.addTab\(e\)\}\}\)\.accepted\)\{[\w$]+\(e\.formatMessage\(\{id:`automations\.runs\.openSessionFailed`\}\)\);return\}/,
      'task select workspace activation guard',
    );
    ctx.replace(
      renderer,
      selectGuard,
      `let zpDet=globalThis.__zcodeDetach?.interceptSelect?.(t,n,r);${selectGuard.text.replace(/^if\(!/, 'if(!zpDet&&!')}`,
      'focus detached window without switching workspace tabs',
    );
    const selectCommit = one(rendererText, /u\(t,n,h\),a\?\.\(\)/, 'task select commit tail');
    ctx.replace(
      renderer,
      selectCommit,
      'if(zpDet)return;u(t,n,h),a?.()',
      'skip active task switch while detached but keep unread clearing',
    );
    const registerSelect = one(
      rendererText,
      /return\{handleSelectTask:(?<sel>[\w$]+),handleOpenAutomations:/,
      'task selection hook return object',
    );
    ctx.replace(
      renderer,
      registerSelect,
      `return globalThis.__zcodeDetach?.registerSelectTask?.(${registerSelect.groups.sel}),{handleSelectTask:${registerSelect.groups.sel},handleOpenAutomations:`,
      'expose task selector for detach switch',
    );

    // Unread signal ownership ---------------------------------------------------------
    const unreadReceive = one(
      rendererText,
      /,(?<receive>[\w$]+)=e=>\{if\((?<disposed>[\w$]+)\)return;let r=e\.address,a=JSON\.stringify\(\[r\.workspaceIdentity\?\.trim\(\)\|\|r\.workspacePath,r\.taskId\]\),o=l\.current\.get\(a\);/,
      'project unread signal receive handler',
    );
    if (!unreadReceive.text.includes('let r=e.address,a=')) {
      return fail('anchor-mismatch', 'project unread signal receive handler shape changed');
    }
    ctx.replace(
      renderer,
      unreadReceive,
      unreadReceive.text.replace(
        'let r=e.address,a=',
        'let r=e.address;if(globalThis.__zcodeDetach?.shouldHandleUnread?.(r)===false)return;let a=',
      ),
      'route unread signals to the window showing each conversation',
    );

    // Task row metadata and native drag eligibility --------------------------------
    const taskRowProps = one(
      rendererText,
      /"data-task-item-key":Te,"data-mobile-active-task":o\?`true`:void 0,"data-archive-confirming-task-id":/,
      'task row element props',
    );
    ctx.replace(
      renderer,
      taskRowProps,
      '"data-task-item-key":Te,"data-zp-detach":JSON.stringify({workspacePath:e,workspaceIdentity:n.workspaceIdentity||void 0,sessionId:n.taskId,title:te,purpose:n.workspacePurpose,remoteSessionId:t||void 0}),"data-mobile-active-task":o?`true`:void 0,"data-archive-confirming-task-id":',
      'expose task row detach metadata',
    );
    const draggableCalc = one(rendererText, /I=!k&&M&&!F,/, 'task row draggable calculation');
    ctx.replace(
      renderer,
      draggableCalc,
      'I=!k&&(M&&!F||!!globalThis.__zcodeDetach?.canDetachTask?.(n,t)),',
      'allow dragging eligible local conversations out',
    );
    const groupedRowProps = one(
      rendererText,
      /"data-grouped-task-key":we,"data-testid":[\w$]+\([\w$]+,e\.taskId\),"data-task-item-key":we,"data-mobile-active-task":a\?`true`:void 0,/,
      'grouped task row props',
    );
    ctx.replace(
      renderer,
      groupedRowProps,
      groupedRowProps.text.replace(
        '"data-mobile-active-task":',
        '"data-zp-detach":JSON.stringify({workspacePath:e.workspacePath,workspaceIdentity:e.workspaceIdentity||void 0,sessionId:e.taskId,title:M,purpose:e.workspacePurpose,remoteSessionId:r||void 0}),"data-mobile-active-task":',
      ),
      'expose grouped task row detach metadata',
    );

    // ---- Renderer entry ----------------------------------------------------
    const entryText = ctx.text(rendererEntry);
    const queryVars = one(
      entryText,
      /V=z\(`windowKind`\),H=z\(`locale`\),U=o\(H\)\?H:t,/,
      'renderer query flags',
    );
    ctx.replace(
      rendererEntry,
      queryVars,
      'V=z(`windowKind`),H=z(`locale`),U=o(H)?H:t,zpdI=z(`initialWorkspaceIdentity`),zpdT=z(`initialTaskId`),zpdC=V===`conversation`,',
      'read task and identity query params',
    );
    const rootProps = one(
      entryText,
      /services:t,platform:K,isDesktop:!0,assistantCodeCommentCardsEnabled:!0,isMacDesktop:F,isWindowsDesktop:I,restoreSession:an,supportsSettings:B,initialWorkspaceAbsPath:on,initialWorkspacePurpose:sn===`conversation`\?`conversation`:`project`,unavailableWorkspacePath:cn/,
      'renderer root props',
    );
    ctx.replace(
      rendererEntry,
      rootProps,
      'services:t,platform:K,isDesktop:!0,assistantCodeCommentCardsEnabled:!0,isMacDesktop:F,isWindowsDesktop:I,restoreSession:an&&!zpdC,supportsSettings:B&&!zpdC,initialWorkspaceAbsPath:on,initialWorkspacePurpose:sn===`conversation`?`conversation`:`project`,initialWorkspaceIdentity:zpdI,initialTaskId:zpdT,allowOpenWorkspace:!zpdC,allowRemoteWorkspace:!zpdC,unavailableWorkspacePath:cn',
      'root receives initial task and small-window restrictions',
    );

    ctx.appendCss(styles);
  },
};
