import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { MAIN, PRELOAD, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import { ENV_BROWSER_SETTINGS } from './settings.js';

const ID = 'env-browser';

/** The main bundle builds its own require beside the path helpers. */
const CREATE_REQUIRE =
  /import\{createRequire as (?<createRequire>[\w$]+)\}from"node:module";import\{dirname as [\w$]+,join as [\w$]+\}from"node:path"/;

const PRELOAD_REQUIRE_SHADOW = /\b(?:const|let|var|function)\s+require\b/;

/** Side pane state hook: useState(sidePaneState) then the owner and workspace refs. */
const SIDE_PANE_REPORT_ANCHOR =
  /\[(?<paneState>[\w$]+),[\w$]+\]=\(0,(?<react>[\w$]+)\.useState\)\([\w$]+\.sidePaneState\),[\s\S]{0,400}?(?<ownerRef>[\w$]+)=\(0,\k<react>\.useRef\)\((?<ownerTask>[\w$]+)\);\k<ownerRef>\.current=\k<ownerTask>;let (?<workspaceRef>[\w$]+)=\(0,\k<react>\.useRef\)\((?<workspaceKey>[\w$]+)\);\k<workspaceRef>\.current=\k<workspaceKey>;/;

/** Top bar side-pane toggle: `...u?null:(0,$.jsx)(hKn,{isSidePaneOpen:u,onToggleSidePane:f,...`. */
const TOPBAR_OPEN_BROWSER_ANCHOR =
  /(?<open>[\w$]+)\?null:\(0,(?<jsx>[\w$]+)\.jsx\)\([\w$]+,{isSidePaneOpen:\k<open>,onToggleSidePane:[\w$]+,shortcutLabel:[\w$]+,useWindowsCaptionSpacing:[\w$]+/;

/** New tab launcher browser tool: the Globe icon variable beside the tools array. */
const NEW_TAB_BROWSER_ICON_ANCHOR =
  /browser:\{id:`browser`,label:[\s\S]{0,120}?,description:[\s\S]{0,160}?,icon:(?<browserIcon>[\w$]+),onOpen:[\w$]+\}/;

/** New tab launcher tool list passed to the launcher component. */
const NEW_TAB_TOOLS_ANCHOR = /tools:(?<tools>[\w$]+),workspacePath:(?<workspacePath>[\w$]+)/;

const OPEN_STANDALONE_BROWSER_CONDITION =
  'typeof window.zcodeEnvBrowserApp?.open===`function`&&' +
  '(globalThis.__zcodePatches?.flags?.[`env-browser`]===true||' +
  'window.zcodePatches?.flags?.[`env-browser`]===true)';

const UI_ASSETS = {
  html: 'browser.html',
  css: 'browser.css',
  js: 'browser.js',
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

function readUiAsset(key: UiAssetKey): string {
  const file = UI_ASSETS[key];
  const candidates = [
    new URL(`./ui/${file}`, import.meta.url),
    new URL(`../../../patches/env-browser/ui/${file}`, import.meta.url),
  ];
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, 'utf8');
    } catch {
      // Try the next layout: source checkout first, then dist next to patches/.
    }
  }
  return fail('target-missing', `${ID} needs the UI asset ${file}`, {
    asset: file,
    candidates: candidates.map((candidate) => fileURLToPath(candidate)),
  });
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
  title: { zh: '独立浏览器', en: 'Standalone browser' },
  description: {
    zh: '在独立 BrowserWindow 中提供标签页、书签、历史记录、本地加密密码库与页面能力管理；关闭时保持实验性默认关闭，不写任何文件。',
    en: 'Provides tabs, bookmarks, history, an encrypted local password vault and page capability management in a standalone BrowserWindow; experimental and off by default, writing nothing while disabled.',
  },
  targets: [MAIN, PRELOAD, RENDERER_JS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime', 'env-kernel'],
  compat: ['4.2.1'],
  settings: ENV_BROWSER_SETTINGS,
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const preload = targets[PRELOAD];
    const renderer = targets[RENDERER_JS];
    if (!main) return fail('target-missing', `${ID} needs the main bundle`);
    if (!preload) return fail('target-missing', `${ID} needs the preload bundle`);
    if (!renderer) return fail('target-missing', `${ID} needs the renderer bundle`);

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

    // ---- Renderer: top bar standalone browser button --------------------
    const topbar = one(rendererText, TOPBAR_OPEN_BROWSER_ANCHOR, `${ID} top bar side pane toggle`);
    const jsx = topbar.groups.jsx!;
    if (!jsx) return fail('anchor-shape', `${ID}: top bar anchor did not capture the JSX helper`);
    const openButton =
      `(0,${jsx}.jsx)(\`button\`,{type:\`button\`,title:\`打开独立浏览器\`,"aria-label":\`打开独立浏览器\`,` +
      `className:\`h-8 shrink-0 rounded-md border border-border px-2 text-ui-sm [app-region:no-drag] hover:bg-hover\`,` +
      `onClick:()=>{void window.zcodeEnvBrowserApp?.open?.()},children:\`独立浏览器\`})`;
    ctx.insertBefore(
      renderer,
      topbar,
      `(${OPEN_STANDALONE_BROWSER_CONDITION}?${openButton}:null),`,
      'top bar standalone browser button',
    );

    // ---- Renderer: new tab launcher standalone browser tool -------------
    const browserIconAnchor = one(
      rendererText,
      NEW_TAB_BROWSER_ICON_ANCHOR,
      `${ID} new tab browser tool icon`,
    );
    const browserIcon = browserIconAnchor.groups.browserIcon!;
    if (!browserIcon) {
      return fail('anchor-shape', `${ID}: new tab browser tool anchor did not capture its icon`);
    }
    const toolsAnchor = one(rendererText, NEW_TAB_TOOLS_ANCHOR, `${ID} new tab tools list`);
    const tools = toolsAnchor.groups.tools!;
    const workspacePath = toolsAnchor.groups.workspacePath!;
    if (!tools || !workspacePath) {
      return fail('anchor-shape', `${ID}: new tab tools anchor did not capture its identifiers`);
    }
    const envBrowserTool =
      `{id:\`env-browser\`,label:\`独立浏览器\`,description:\`在独立窗口打开浏览器\`,` +
      `icon:${browserIcon},onOpen:()=>{void window.zcodeEnvBrowserApp?.open?.()}}`;
    ctx.replace(
      renderer,
      toolsAnchor,
      `tools:[...${tools},...(${OPEN_STANDALONE_BROWSER_CONDITION}?[${envBrowserTool}]:[])],` +
        `workspacePath:${workspacePath}`,
      'new tab launcher standalone browser tool',
    );

    const html = readUiAsset('html');
    const css = readUiAsset('css');
    const js = readUiAsset('js');

    ctx.appendPayload(main, 'main', {
      host: { require: `${createRequire}(import.meta.url)` },
      data: {
        uiAssets: { html, css, js },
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
