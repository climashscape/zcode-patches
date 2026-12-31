import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { MAIN, PRELOAD, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import { ENV_BROWSER_SETTINGS } from './settings.js';
import { WEBAUTHN_SHIM_SCRIPT } from './lib/webauthn-shim.js';

const ID = 'env-browser';

/** Official in-app browser guest preload. */
const EMBEDDED_BROWSER_PRELOAD_ENTRY = /^\/out\/preload\/embeddedBrowserJavaScriptDialog\.cjs$/;

/**
 * Appended to the official in-app browser preload: exposes the passkey bridge
 * and installs the navigator.credentials shim at document-start so the ZCode
 * in-app browser can use the same software WebAuthn authenticator.
 */
function embeddedBrowserPasskeyCode(shimSource: string): string {
  return `(function () {
  try {
    var electron = require('electron');
    if (!electron || !electron.contextBridge || !electron.ipcRenderer) return;
    try {
      electron.contextBridge.exposeInMainWorld('__zcodePasskey', {
        create: function (options) {
          return electron.ipcRenderer.invoke('zp:env-browser:passkey', {
            op: 'create',
            options: options,
          });
        },
        get: function (options) {
          return electron.ipcRenderer.invoke('zp:env-browser:passkey', {
            op: 'get',
            options: options,
          });
        },
      });
    } catch (error) {}
    try {
      electron.contextBridge.executeInMainWorld({
        func: function () {
${shimSource}
        },
        args: [],
      });
    } catch (error) {}
  } catch (error) {}
})();`;
}

/** The main bundle builds its own require beside the path helpers. */
const CREATE_REQUIRE =
  /import\{createRequire as (?<createRequire>[\w$]+)\}from"node:module";import\{dirname as [\w$]+,join as [\w$]+\}from"node:path"/;

const PRELOAD_REQUIRE_SHADOW = /\b(?:const|let|var|function)\s+require\b/;

/** Side pane URL memory bridge: `{browserRestoreUrls:s,handleBrowserUrlChange:(0,react.useCallback)(`. */
const SIDE_PANE_URLS_ANCHOR =
  /\{browserRestoreUrls:(?<urls>[\w$]+),handleBrowserUrlChange:\(0,(?<react>[\w$]+)\.useCallback\)\(/;

/** Side pane state hook: useState(sidePaneState) then the owner and workspace refs. */
const SIDE_PANE_REPORT_ANCHOR =
  /\[(?<paneState>[\w$]+),[\w$]+\]=\(0,(?<react>[\w$]+)\.useState\)\([\w$]+\.sidePaneState\),[\s\S]{0,400}?(?<ownerRef>[\w$]+)=\(0,\k<react>\.useRef\)\((?<ownerTask>[\w$]+)\);\k<ownerRef>\.current=\k<ownerTask>;let (?<workspaceRef>[\w$]+)=\(0,\k<react>\.useRef\)\((?<workspaceKey>[\w$]+)\);\k<workspaceRef>\.current=\k<workspaceKey>;/;

/** Workspace view state: `let[view,setView]=(0,react.useState)("chat")`. */
const ROOT_VIEW_STATE_ANCHOR =
  /let\[(?<view>[\w$]+),(?<setter>[\w$]+)\]=\x280,(?<react>[\w$]+)\.useState\x29\(`chat`\),/;

/** Plugin store sidebar button ends right before the plugin nav-primary slot. */
const SIDEBAR_NAV_ANCHOR =
  /(?<props>[\w$]+)\.isWebRemoteControl\?null:\(0,(?<jsx>[\w$]+)\.jsxs\)\((?<button>[\w$]+),\{variant:`ghost`,size:`lg`,className:`w-full justify-start gap-2 \$\{\k<props>\.pluginStoreActive\?`bg-selected text-foreground`:``\}`,"aria-pressed":\k<props>\.pluginStoreActive\?\?!1,"data-testid":`plugin-store-sidebar-open`,onClick:\(\)=>\k<props>\.onOpenPluginStore\?\.\(\),children:\[\(0,\k<jsx>\.jsx\)\([\w$]+,\{className:`size-4`\}\),[\w$]+\.formatMessage\(\{id:`workspace\.openPluginsSettings`\}\)\]\}\),(?=!\k<props>\.isWebRemoteControl&&\k<props>\.navPrimarySlot\?)/;

/** Sidebar props object: `pluginStoreActive:view==="plugin-store",navPrimarySlot:...`. */
const SIDEBAR_ACTIVE_ANCHOR = /pluginStoreActive:(?<view>[\w$]+)===`plugin-store`,navPrimarySlot:/;

/** Primary back/forward routing treats plugin-store as returning to chat. */
const BACK_FORWARD_ANCHOR =
  /(?<backVar>[\w$]+)=(?<view>[\w$]+)===`plugin-store`\?(?<chat>[\w$]+):(?<taskBack>[\w$]+),(?<canBackVar>[\w$]+)=\k<view>===`plugin-store`\|\|(?<taskCanBack>[\w$]+);/;

/** Remote-control shells fall back to chat for non-chat full pages. */
const REMOTE_VIEW_RESET_ANCHOR =
  /(?<remote>[\w$]+)&&\((?<view>[\w$]+)===`automations`\|\|\k<view>===`plugin-store`\)&&(?<setter>[\w$]+)\(`chat`\)/;

/** Chat header is hidden on automations and plugin-store pages. */
const HEADER_HIDDEN_ANCHOR =
  /(?<visible>[\w$]+)=(?<view>[\w$]+)!==`automations`&&\k<view>!==`plugin-store`&&/;

/** Side pane host is hidden on automations and plugin-store pages. */
const SIDE_PANE_HIDDEN_ANCHOR =
  /(?<remote>[\w$]+)\|\|(?<view>[\w$]+)!==`automations`&&\k<view>!==`plugin-store`\?/;

/** Two plugin-store page branches share the frame and layout props. */
const PAGE_BRANCH_ANCHOR =
  /:(?<view>[\w$]+)===`plugin-store`&&!(?<remote>[\w$]+)\?\(0,(?<jsx>[\w$]+)\.jsx\)\(`main`,{className:`flex h-full min-h-0 flex-1 flex-col bg-background`,children:\(0,\k<jsx>\.jsx\)\((?<frame>[\w$]+),\{isDesktop:!!(?<desktop>[\w$]+),leadingInsetClassName:(?<inset>[\w$]+),showWindowControls:(?<controls>[\w$]+),sectionLabel:(?<intl>[\w$]+)\.formatMessage\(\{id:`workspace\.openPluginsSettings`\}\)/;

/** Platform-effect scope: workspace/session navigation callbacks. */
const PLATFORM_EFFECT_PARAMS_ANCHOR =
  /canBootstrapInitialWorkspace:(?<can>[\w$]+)=!0,addTab:(?<add>[\w$]+),setIsBootstrappingInitialWorkspace:(?<setBoot>[\w$]+),platform:(?<platform>[\w$]+),activateTabByPath:(?<activate>[\w$]+),startDraftInWorkspace:(?<draft>[\w$]+),startNewTaskFromActiveWorkspace:[\w$]+,openWorkspace:[\w$]+,openWorkspacePath:(?<open>[\w$]+),/;

/** End of the platform subscription effect: 8 disposers and its 5 deps. */
const PLATFORM_EFFECT_CLEANUP_ANCHOR =
  /;return\(\)=>\{(?<cleanup>(?:[\w$]+\(\),){7}[\w$]+\(\))\}\},\[(?<deps>(?:[\w$]+,){4}[\w$]+)\]\)/;

const PLATFORM_NOTIFICATION_STORE_ANCHOR =
  /onTaskNotificationClick\([\s\S]{0,300}?(?<store>[\w$]+)\.getState\(\)\.workspaces/;

const OPEN_STANDALONE_BROWSER_CONDITION =
  'typeof window.zcodeEnvBrowserApp?.open===`function`&&' +
  '(globalThis.__zcodePatches?.flags?.[`env-browser`]===true||' +
  'window.zcodePatches?.flags?.[`env-browser`]===true)';

const UI_ASSETS = {
  html: 'browser.html',
  css: 'browser.css',
  js: 'browser.js',
  icon: 'app-icon.png',
  iconSvg: 'app-icon.svg',
} as const;

type UiAssetKey = keyof typeof UI_ASSETS;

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

function many(text: string, pattern: RegExp, label: string, expected: number): Located[] {
  const found = locate(text, pattern, label, 'one-or-more');
  if (found.length !== expected) {
    return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected ${expected}`, {
      label,
      count: found.length,
      expected,
    });
  }
  return found;
}

function launchpadIconJsx(jsx: string, className: string): string {
  return (
    `(0,${jsx}.jsxs)(\`svg\`,{viewBox:\`0 0 24 24\`,className:\`${className}\`,fill:\`none\`,stroke:\`currentColor\`,` +
    `strokeWidth:1.5,strokeLinecap:\`round\`,strokeLinejoin:\`round\`,"aria-hidden":\`true\`,children:[` +
    `(0,${jsx}.jsx)(\`path\`,{d:\`M12 1.8c4.3 2.3 6.4 5.6 6.4 9.2 0 2.1-.7 4-1.9 5.5H7.5C6.3 15 5.6 13.1 5.6 11c0-3.6 2.1-6.9 6.4-9.2z\`}),` +
    `(0,${jsx}.jsx)(\`circle\`,{cx:12,cy:9.8,r:1.8}),` +
    `(0,${jsx}.jsx)(\`path\`,{d:\`M7.5 16.5 4.6 21.2l4.3-1.7\`}),` +
    `(0,${jsx}.jsx)(\`path\`,{d:\`M16.5 16.5l2.9 4.7-4.3-1.7\`}),` +
    `(0,${jsx}.jsx)(\`path\`,{d:\`M12 16.8v3.8\`})` +
    `]})`
  );
}

const LAUNCHPAD_CSS = `
[data-testid="env-apps-page"] .zlp-root {
  --zlp-bg:
    radial-gradient(720px 460px at 50% 4%, rgba(124, 165, 255, 0.36), transparent 64%),
    radial-gradient(680px 480px at 88% 94%, rgba(196, 142, 255, 0.28), transparent 66%),
    radial-gradient(620px 440px at 6% 88%, rgba(96, 214, 202, 0.24), transparent 64%),
    linear-gradient(158deg, #f1f5ff 0%, #e5ecf8 50%, #eee8fb 100%);
  --zlp-fg: #172033;
  --zlp-icon-shadow: drop-shadow(0 12px 20px rgba(48, 77, 155, 0.3));
  --zlp-icon-shadow-hover: drop-shadow(0 18px 28px rgba(48, 77, 155, 0.38));
  --zlp-label-shadow: 0 1px 2px rgba(255, 255, 255, 0.55);
  position: relative;
  isolation: isolate;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 48px 40px 44px;
  background: var(--zlp-bg);
  color: var(--zlp-fg);
}
[data-testid="env-apps-page"] .zlp-root::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.28), transparent 24%, transparent 78%, rgba(255, 255, 255, 0.14));
}
[data-testid="env-apps-page"] .zlp-stage {
  position: relative;
  z-index: 1;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  width: 100%;
  max-width: 960px;
  margin: auto;
}
[data-testid="env-apps-page"] .zlp-title {
  position: absolute;
  top: 28px;
  left: 40px;
  z-index: 2;
  margin: 0;
  color: var(--zlp-fg);
  font-size: 22px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0.02em;
  opacity: 0.82;
  text-align: left;
  text-shadow: var(--zlp-label-shadow);
}
[data-testid="env-apps-page"] .zlp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, 120px);
  justify-content: center;
  align-items: start;
  gap: 28px 16px;
  width: 100%;
}
[data-testid="env-apps-page"] .zlp-app {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 120px;
  padding: 6px 0 8px;
  border: 0;
  border-radius: 18px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
[data-testid="env-apps-page"] .zlp-app:focus-visible {
  outline: none;
}
[data-testid="env-apps-page"] .zlp-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72px;
  height: 72px;
  border-radius: 18px;
  background: transparent;
  filter: var(--zlp-icon-shadow);
  transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), filter 0.18s ease;
}
[data-testid="env-apps-page"] .zlp-app:hover .zlp-icon {
  transform: translateY(-4px) scale(1.035);
  filter: var(--zlp-icon-shadow-hover);
}
[data-testid="env-apps-page"] .zlp-app:active .zlp-icon {
  transform: scale(0.965);
}
[data-testid="env-apps-page"] .zlp-app:focus-visible .zlp-icon {
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.55);
}
[data-testid="env-apps-page"] .zlp-icon > svg {
  display: block;
  width: 100%;
  height: 100%;
}
[data-testid="env-apps-page"] .zlp-label {
  max-width: 112px;
  overflow: hidden;
  color: var(--zlp-fg);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
  text-align: center;
  text-overflow: ellipsis;
  text-shadow: var(--zlp-label-shadow);
  white-space: nowrap;
}
@media (max-width: 720px) {
  [data-testid="env-apps-page"] .zlp-root {
    padding: 44px 20px 28px;
  }
  [data-testid="env-apps-page"] .zlp-title {
    top: 20px;
    left: 20px;
    font-size: 20px;
  }
  [data-testid="env-apps-page"] .zlp-grid {
    grid-template-columns: repeat(auto-fit, 108px);
    gap: 24px 12px;
  }
  [data-testid="env-apps-page"] .zlp-app {
    width: 108px;
  }
  [data-testid="env-apps-page"] .zlp-icon {
    width: 64px;
    height: 64px;
    border-radius: 16px;
  }
}
html.dark [data-testid="env-apps-page"] .zlp-root,
html[data-theme='dark'] [data-testid="env-apps-page"] .zlp-root {
  --zlp-bg:
    radial-gradient(720px 460px at 50% 4%, rgba(84, 122, 255, 0.34), transparent 64%),
    radial-gradient(680px 480px at 88% 94%, rgba(156, 94, 255, 0.28), transparent 66%),
    radial-gradient(620px 440px at 6% 88%, rgba(46, 160, 186, 0.24), transparent 64%),
    linear-gradient(158deg, #0a1124 0%, #121b35 50%, #1d1638 100%);
  --zlp-fg: #f8fafc;
  --zlp-icon-shadow: drop-shadow(0 14px 22px rgba(0, 0, 0, 0.52));
  --zlp-icon-shadow-hover: drop-shadow(0 20px 30px rgba(0, 0, 0, 0.6));
  --zlp-label-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
}
html.dark [data-testid="env-apps-page"] .zlp-root::before,
html[data-theme='dark'] [data-testid="env-apps-page"] .zlp-root::before {
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.08), transparent 22%, transparent 80%, rgba(0, 0, 0, 0.18));
}
`;

function envAppsSidebarButton(jsx: string, button: string, props: string): string {
  const icon = launchpadIconJsx(jsx, 'size-5');
  const activeClass = '${' + props + '.envAppsActive?`bg-selected text-foreground`:``}';
  return (
    `(0,${jsx}.jsxs)(${button},{variant:\`ghost\`,size:\`lg\`,className:\`w-full justify-start gap-2 ${activeClass}\`,` +
    `"aria-pressed":${props}.envAppsActive??!1,"data-testid":\`env-apps-sidebar-open\`,` +
    `onClick:()=>globalThis.__zcodeEnvAppsOpen?.(),children:[${icon},\`启动台\`]})`
  );
}

function envAppsPage(
  jsx: string,
  frame: string,
  desktop: string,
  inset: string,
  controls: string,
  iconSvg: string,
): string {
  const styleTag = `(0,${jsx}.jsx)(\`style\`,{children:${JSON.stringify(LAUNCHPAD_CSS)}})`;
  const appButton =
    `(0,${jsx}.jsxs)(\`button\`,{type:\`button\`,` +
    `"data-testid":\`env-apps-browser-row\`,` +
    `className:\`zlp-app\`,` +
    `title:\`打开 ZCode Browser\`,` +
    `onClick:()=>{void window.zcodeEnvBrowserApp?.open?.()},children:[` +
    `(0,${jsx}.jsx)(\`span\`,{className:\`zlp-icon\`,dangerouslySetInnerHTML:{__html:${JSON.stringify(iconSvg)}}}),` +
    `(0,${jsx}.jsx)(\`span\`,{className:\`zlp-label\`,children:\`ZCode Browser\`})` +
    `]})`;
  return (
    `(0,${jsx}.jsx)(\`main\`,{"data-testid":\`env-apps-page\`,className:\`flex h-full min-h-0 flex-1 flex-col bg-background\`,children:` +
    `(0,${jsx}.jsx)(${frame},{isDesktop:!!${desktop},leadingInsetClassName:${inset},showWindowControls:${controls},` +
    `sectionLabel:\`启动台\`,ariaLabel:\`启动台\`,children:` +
    `(0,${jsx}.jsxs)(\`div\`,{className:\`zlp-root\`,"data-testid":\`env-apps-launchpad\`,children:[` +
    `${styleTag},` +
    `(0,${jsx}.jsx)(\`h1\`,{className:\`zlp-title\`,children:\`启动台\`}),` +
    `(0,${jsx}.jsx)(\`div\`,{className:\`zlp-stage\`,children:` +
    `(0,${jsx}.jsx)(\`div\`,{className:\`zlp-grid\`,children:${appButton}})` +
    `})` +
    `]})` +
    `})})`
  );
}

function uiAssetCandidates(key: UiAssetKey): URL[] {
  const file = UI_ASSETS[key];
  return [
    new URL(`./ui/${file}`, import.meta.url),
    new URL(`../../../patches/env-browser/ui/${file}`, import.meta.url),
  ];
}

function missingUiAsset(key: UiAssetKey, candidates: URL[]): never {
  const file = UI_ASSETS[key];
  return fail('target-missing', `${ID} needs the UI asset ${file}`, {
    asset: file,
    candidates: candidates.map((candidate) => fileURLToPath(candidate)),
  });
}

function readUiAsset(key: UiAssetKey): string {
  const candidates = uiAssetCandidates(key);
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, 'utf8');
    } catch {
      // Try the next layout: source checkout first, then dist next to patches/.
    }
  }
  return missingUiAsset(key, candidates);
}

function readUiAssetBase64(key: UiAssetKey): string {
  const candidates = uiAssetCandidates(key);
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate).toString('base64');
    } catch {
      // Try the next layout: source checkout first, then dist next to patches/.
    }
  }
  return missingUiAsset(key, candidates);
}

/**
 * Standalone browser app. The main payload materializes the UI files and the
 * window/guest preload scripts under `<envRoot>/apps/browser/ui/<hash>/`,
 * opens a single Electron BrowserWindow with webviews enabled, tracks tabs,
 * bookmarks, history, an encrypted password vault and installed capabilities,
 * and injects enabled page capabilities into attached guest webContents.
 * Off by default while experimental.
 */
export const envBrowser: PatchUnit = {
  id: ID,
  title: { zh: 'ZCode Browser', en: 'ZCode Browser' },
  description: {
    zh: 'ZCode Browser：在独立 BrowserWindow 中提供标签页、书签、历史记录、本地加密密码库与页面能力管理；关闭时保持实验性默认关闭，不写任何文件。',
    en: 'ZCode Browser: provides tabs, bookmarks, history, an encrypted local password vault and page capability management in a standalone BrowserWindow; experimental and off by default, writing nothing while disabled.',
  },
  targets: [MAIN, PRELOAD, RENDERER_JS],
  optionalEntries: [EMBEDDED_BROWSER_PRELOAD_ENTRY],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime', 'env-kernel'],
  compat: ['4.2.3'],
  settings: ENV_BROWSER_SETTINGS,
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const preload = targets[PRELOAD];
    const renderer = targets[RENDERER_JS];
    if (!main) return fail('target-missing', `${ID} needs the main bundle`);
    if (!preload) return fail('target-missing', `${ID} needs the preload bundle`);
    if (!renderer) return fail('target-missing', `${ID} needs the renderer bundle`);

    const embeddedPreloads = ctx.archive.find((entry) => EMBEDDED_BROWSER_PRELOAD_ENTRY.test(entry));
    if (embeddedPreloads.length > 1) {
      return fail(
        'entry-count',
        `${ID} embedded browser preload matched ${embeddedPreloads.length} entries`,
        {
          entries: embeddedPreloads,
        },
      );
    }
    if (embeddedPreloads.length === 1) {
      // The official preload's trailing main-world calls throw (they reference a
      // bundler-local helper from the main world) and abort the rest of the file,
      // so the passkey bridge and shim have to be prepended to the top.
      const code = `${embeddedBrowserPasskeyCode(WEBAUTHN_SHIM_SCRIPT)}\n/*zcode-patches:${ID}*/\n`;
      ctx.edits(embeddedPreloads[0]!).prepend(code, ID);
    }

    const mainText = ctx.text(main);
    const preloadText = ctx.text(preload);
    const rendererText = ctx.text(renderer);
    const anchor = one(mainText, CREATE_REQUIRE, `${ID} main createRequire import`);
    const createRequire = anchor.groups.createRequire!;

    if (PRELOAD_REQUIRE_SHADOW.test(preloadText)) {
      return fail(
        'symbol-ambiguous',
        'the preload bundle shadows require; the env-browser bridge cannot load electron',
      );
    }

    const mainCode = ctx.payload('main');
    if (!mainCode) {
      return fail('payload-missing', `${ID} needs the compiled main payload`, {
        payload: 'main',
      });
    }
    const preloadCode = ctx.payload('preload');
    const guestPreloadCode = ctx.payload('guestPreload');
    if (!preloadCode) {
      return fail('payload-missing', `${ID} needs the compiled preload payload`, {
        payload: 'preload',
      });
    }
    if (!guestPreloadCode) {
      return fail('payload-missing', `${ID} needs the compiled guestPreload payload`, {
        payload: 'guestPreload',
      });
    }
    const rendererCode = ctx.payload('renderer');
    if (!rendererCode) {
      return fail('payload-missing', `${ID} needs the compiled renderer payload`, {
        payload: 'renderer',
      });
    }

    // ---- Renderer: side pane report hook --------------------------------
    const sidePane = one(rendererText, SIDE_PANE_REPORT_ANCHOR, `${ID} side pane state hook`);
    const paneState = sidePane.groups.paneState!;
    const react = sidePane.groups.react!;
    const ownerRef = sidePane.groups.ownerRef!;
    const ownerTask = sidePane.groups.ownerTask!;
    const workspaceRef = sidePane.groups.workspaceRef!;
    const workspaceKey = sidePane.groups.workspaceKey!;
    if (!paneState || !react || !ownerRef || !ownerTask || !workspaceRef || !workspaceKey) {
      return fail('anchor-shape', `${ID}: side pane hook did not capture its state and scope names`);
    }
    const reportEffect =
      `(0,${react}.useEffect)(()=>{globalThis.__zcodeEnvBrowserRenderer?.reportSidePane?.(` +
      `{workspaceKey:${workspaceKey},ownerTaskId:${ownerTask},` +
      `activeTabId:${paneState}?.activeTabId??null,` +
      `tabs:(${paneState}?.tabs??[]).filter(t=>t&&(t.type===\`browser\`||t.type===\`browser-use\`))})},` +
      `[${paneState},${workspaceKey},${ownerTask}]);`;
    const ownerNeedle = `${ownerRef}.current=${ownerTask};`;
    const ownerAt = sidePane.text.indexOf(ownerNeedle);
    if (ownerAt < 0 || sidePane.text.indexOf(ownerNeedle, ownerAt + ownerNeedle.length) >= 0) {
      return fail('anchor-shape', `${ID}: side pane owner ref is not unique inside the anchor`);
    }
    const patchedSidePane =
      sidePane.text.slice(0, ownerAt + ownerNeedle.length) +
      reportEffect +
      sidePane.text.slice(ownerAt + ownerNeedle.length);
    ctx.replace(renderer, sidePane, patchedSidePane, 'side pane tabs report hook');

    // ---- Renderer: live tab URLs for the side pane report ----------------
    const sidePaneUrls = one(rendererText, SIDE_PANE_URLS_ANCHOR, `${ID} side pane URL memory`);
    const sidePaneUrlsVar = sidePaneUrls.groups.urls!;
    const sidePaneUrlsReact = sidePaneUrls.groups.react!;
    if (!sidePaneUrlsVar || !sidePaneUrlsReact) {
      return fail('anchor-shape', `${ID}: side pane URL anchor did not capture identifiers`);
    }
    ctx.replace(
      renderer,
      sidePaneUrls,
      `(0,${sidePaneUrlsReact}.useEffect)(()=>{globalThis.__zcodeEnvBrowserRenderer?.setSidePaneUrls?.(${sidePaneUrlsVar})},[${sidePaneUrlsVar}]),` +
        sidePaneUrls.text,
      'side pane URL report hook',
    );

    // ---- Renderer: fourth full-page workspace view ("启动台") --------
    const viewState = one(rendererText, ROOT_VIEW_STATE_ANCHOR, `${ID} root view state`);
    const viewVar = viewState.groups.view!;
    const setViewVar = viewState.groups.setter!;
    const reactVar = viewState.groups.react!;
    if (!viewVar || !setViewVar || !reactVar) {
      return fail('anchor-shape', `${ID}: root view state anchor did not capture identifiers`);
    }
    ctx.replace(
      renderer,
      viewState,
      `let[${viewVar},${setViewVar}]=(0,${reactVar}.useState)(\`chat\`),` +
        `__zcodeEnvAppsView=(globalThis.__zcodeEnvAppsOpen=()=>${setViewVar}(\`env-apps\`),` +
        `globalThis.__zcodeEnvAppsShowChat=()=>${setViewVar}(\`chat\`)),`,
      'env apps view setter',
    );

    const effectParams = one(rendererText, PLATFORM_EFFECT_PARAMS_ANCHOR, `${ID} platform effect params`);
    const activateTab = effectParams.groups.activate!;
    const startDraft = effectParams.groups.draft!;
    const openWorkspacePath = effectParams.groups.open!;
    if (!activateTab || !startDraft || !openWorkspacePath) {
      return fail('anchor-shape', `${ID}: platform effect params did not capture callbacks`);
    }
    const effectCleanup = one(rendererText, PLATFORM_EFFECT_CLEANUP_ANCHOR, `${ID} platform effect cleanup`);
    const cleanupList = effectCleanup.groups.cleanup!;
    const effectDeps = effectCleanup.groups.deps!;
    if (!cleanupList || !effectDeps) {
      return fail('anchor-shape', `${ID}: platform effect cleanup did not capture names`);
    }
    const notificationStoreAnchor = one(
      rendererText,
      PLATFORM_NOTIFICATION_STORE_ANCHOR,
      `${ID} notification store`,
    );
    const sessionStore = notificationStoreAnchor.groups.store!;
    if (!sessionStore) {
      return fail('anchor-shape', `${ID}: notification anchor did not capture the store`);
    }
    const openSessionHandler =
      `,__zcodeEnvAppsDispose=(()=>{const b=window.zcodeEnvBrowserApp;` +
      `if(!b||typeof b.onOpenSessionRequest!==\`function\`)return()=>{};` +
      `return b.onOpenSessionRequest((e)=>{if(!e||typeof e!==\`object\`)return;` +
      `const p=typeof e.workspacePath===\`string\`?e.workspacePath.trim():\`\`;if(!p)return;` +
      `const i=typeof e.workspaceIdentity===\`string\`&&e.workspaceIdentity.trim()?e.workspaceIdentity.trim():void 0;` +
      `const t=typeof e.taskId===\`string\`?e.taskId.trim():\`\`;` +
      `const r=typeof e.prompt===\`string\`&&e.prompt.trim()?e.prompt.trim():\`\`;` +
      `globalThis.__zcodeEnvAppsShowChat?.();` +
      `Promise.resolve(${openWorkspacePath}(p)).then(()=>{` +
      `if(t){${activateTab}(p,i?{workspaceIdentity:i}:void 0);${sessionStore}.getState().setActiveTaskId(p,t,i);}` +
      `else if(r){${startDraft}(p,i,{initialPrompt:r});}` +
      `}).catch(()=>{});});})()`;
    ctx.replace(
      renderer,
      effectCleanup,
      `${openSessionHandler};return()=>{${cleanupList},__zcodeEnvAppsDispose()}},[${effectDeps}])`,
      'env browser open-session bridge',
    );

    const sidebarNav = one(rendererText, SIDEBAR_NAV_ANCHOR, `${ID} sidebar navigation`);
    const sidebarJsx = sidebarNav.groups.jsx!;
    const sidebarButton = sidebarNav.groups.button!;
    const sidebarProps = sidebarNav.groups.props!;
    if (!sidebarJsx || !sidebarButton || !sidebarProps) {
      return fail('anchor-shape', `${ID}: sidebar navigation anchor did not capture identifiers`);
    }
    ctx.insertAfter(
      renderer,
      sidebarNav,
      `(${OPEN_STANDALONE_BROWSER_CONDITION}?${envAppsSidebarButton(
        sidebarJsx,
        sidebarButton,
        sidebarProps,
      )}:null),`,
      'env apps sidebar entry',
    );

    const sidebarActive = one(rendererText, SIDEBAR_ACTIVE_ANCHOR, `${ID} sidebar active state`);
    const sidebarActiveView = sidebarActive.groups.view!;
    if (!sidebarActiveView) {
      return fail('anchor-shape', `${ID}: sidebar active anchor did not capture view`);
    }
    ctx.replace(
      renderer,
      sidebarActive,
      `pluginStoreActive:${sidebarActiveView}===\`plugin-store\`,` +
        `envAppsActive:${sidebarActiveView}===\`env-apps\`,navPrimarySlot:`,
      'env apps sidebar active state',
    );

    const backForward = one(rendererText, BACK_FORWARD_ANCHOR, `${ID} back/forward routing`);
    const backVar = backForward.groups.backVar!;
    const backView = backForward.groups.view!;
    const backChat = backForward.groups.chat!;
    const taskBack = backForward.groups.taskBack!;
    const canBackVar = backForward.groups.canBackVar!;
    const taskCanBack = backForward.groups.taskCanBack!;
    if (!backVar || !backView || !backChat || !taskBack || !canBackVar || !taskCanBack) {
      return fail('anchor-shape', `${ID}: back/forward anchor did not capture identifiers`);
    }
    ctx.replace(
      renderer,
      backForward,
      `${backVar}=${backView}===\`plugin-store\`||${backView}===\`env-apps\`?${backChat}:${taskBack},` +
        `${canBackVar}=${backView}===\`plugin-store\`||${backView}===\`env-apps\`||${taskCanBack};`,
      'env apps back routing',
    );

    const remoteReset = one(rendererText, REMOTE_VIEW_RESET_ANCHOR, `${ID} remote view reset`);
    const remoteShell = remoteReset.groups.remote!;
    const resetView = remoteReset.groups.view!;
    const resetSetter = remoteReset.groups.setter!;
    if (!remoteShell || !resetView || !resetSetter) {
      return fail('anchor-shape', `${ID}: remote view reset anchor did not capture identifiers`);
    }
    ctx.replace(
      renderer,
      remoteReset,
      `${remoteShell}&&(${resetView}===\`automations\`||${resetView}===\`plugin-store\`||` +
        `${resetView}===\`env-apps\`)&&${resetSetter}(\`chat\`)`,
      'env apps remote reset',
    );

    const headerHidden = one(rendererText, HEADER_HIDDEN_ANCHOR, `${ID} header visibility`);
    const headerVisibleVar = headerHidden.groups.visible!;
    const headerViewVar = headerHidden.groups.view!;
    if (!headerVisibleVar || !headerViewVar) {
      return fail('anchor-shape', `${ID}: header visibility anchor did not capture identifiers`);
    }
    ctx.replace(
      renderer,
      headerHidden,
      `${headerVisibleVar}=${headerViewVar}!==\`automations\`&&${headerViewVar}!==\`plugin-store\`&&` +
        `${headerViewVar}!==\`env-apps\`&&`,
      'env apps header visibility',
    );

    const sidePaneHidden = one(rendererText, SIDE_PANE_HIDDEN_ANCHOR, `${ID} side pane visibility`);
    const paneRemoteVar = sidePaneHidden.groups.remote!;
    const paneViewVar = sidePaneHidden.groups.view!;
    if (!paneRemoteVar || !paneViewVar) {
      return fail('anchor-shape', `${ID}: side pane visibility anchor did not capture identifiers`);
    }
    ctx.replace(
      renderer,
      sidePaneHidden,
      `${paneRemoteVar}||${paneViewVar}!==\`automations\`&&${paneViewVar}!==\`plugin-store\`&&` +
        `${paneViewVar}!==\`env-apps\`?`,
      'env apps side pane visibility',
    );

    const iconSvg = readUiAsset('iconSvg');
    const pageBranches = many(rendererText, PAGE_BRANCH_ANCHOR, `${ID} page branches`, 2);
    for (const branch of pageBranches) {
      const pageView = branch.groups.view!;
      const pageRemote = branch.groups.remote!;
      const pageJsx = branch.groups.jsx!;
      const pageFrame = branch.groups.frame!;
      const pageDesktop = branch.groups.desktop!;
      const pageInset = branch.groups.inset!;
      const pageControls = branch.groups.controls!;
      if (!pageView || !pageRemote || !pageJsx || !pageFrame || !pageDesktop || !pageInset || !pageControls) {
        return fail('anchor-shape', `${ID}: page branch anchor did not capture identifiers`);
      }
      const page = envAppsPage(pageJsx, pageFrame, pageDesktop, pageInset, pageControls, iconSvg);
      ctx.replace(
        renderer,
        branch,
        `:${pageView}===\`env-apps\`&&!${pageRemote}?${page}${branch.text}`,
        'env apps page branch',
      );
    }

    const html = readUiAsset('html');
    const css = readUiAsset('css');
    const js = readUiAsset('js');
    const icon = readUiAssetBase64('icon');

    ctx.appendPayload(main, 'main', {
      host: { require: `${createRequire}(import.meta.url)` },
      data: {
        uiAssets: { html, css, js, icon },
        preloadCode,
        guestPreloadCode,
        version: ctx.inputs.clientVersion,
        launcher: true,
        browserMainCode: mainCode,
      },
    });
    ctx.appendPayload(preload, 'preload', {
      host: { electron: 'require("electron")' },
      data: {},
    });
    ctx.appendPayload(renderer, 'renderer', { data: {} });
  },
};
