import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fail } from '../../src/engine/errors.js';
import { locateOne } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import {
  CLI,
  CLI_ENTRY,
  HOST,
  MAIN,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
} from '../../src/engine/unit.js';
import { LINUX_CUA_ID, type LinuxCuaData } from './lib/runtime.js';

const ID = LINUX_CUA_ID;

/** Injected flag expression shared by main, host and renderer bundles. */
const FLAG = 'globalThis.__zcodePatches?.flags?.["linux-cua"]===true';
const LINUX_UA = 'typeof navigator<`u`&&/Linux/i.test(navigator.userAgent)';

/** Main process `resolveCuaOsSupport`: non-darwin currently returns not-applicable. */
const MAIN_CUA_OS_SUPPORT =
  /function (?<fn>[\w$]+)\((?<platform>[\w$]+)=process\.platform,(?<releaseName>[\w$]+)=(?<releaseCall>[\w$]+\(\))\)\{if\(\k<platform>!=="darwin"\)return\{kind:"not-applicable"\};/;

/** Host permission service `getStatus`: Linux currently rejected up front. */
const HOST_CUA_GET_STATUS =
  /async getStatus\((?<a>[\w$]+),(?<b>[\w$]+),(?<c>[\w$]+)\)\{if\(process\.platform!=="darwin"&&process\.platform!=="win32"\)return\{available:!1,reason:"CUA permissions are only available on macOS and Windows\."\};/;

/** Renderer platform-support classifier: local Linux is hard-coded unsupported. */
const RENDERER_LOCAL_LINUX = /\{kind:`local-linux`,supported:!1\}/;

/** Renderer Computer Use settings component destructuring. */
const RENDERER_SETTINGS_SIGNATURE =
  /function (?<fn>[\w$]+)\(\{isDesktop:(?<desk>[\w$]+)=!1,isMacDesktop:(?<mac>[\w$]+),isWindowsDesktop:(?<win>[\w$]+)=!1,workspacePath:(?<path>[\w$]+),workspaceIdentity:(?<ident>[\w$]+),remoteSessionId:(?<remote>[\w$]+),remoteTarget:(?<target>[\w$]+),localWorkspacePath:(?<local>[\w$]+)\}\)\{/;

/**
 * Renderer Computer Use settings gate: `m` is mac-desktop availability and `h`
 * is the condition that decides between the real panel and the unsupported
 * notice. Local Linux never satisfies `m` or `n`.
 */
const RENDERER_SETTINGS_GUARD =
  /,m=!(?<win>[\w$]+)&&\((?<mac>[\w$]+)\?\?(?<helper>[\w$]+)\((?<plat>[\w$]+)\)\)&&(?<p>[\w$]+),h=m\|\|\k<win>&&\k<p>,g=(?<gfn>[\w$]+)\(/;

/** Renderer composer helper that decides whether the platform has desktop control. */
const RENDERER_COMPOSER_HELPER =
  /function (?<fn>[\w$]+)\((?<arg>[\w$]+)\)\{return (?<winFn>[\w$]+)\(\)&&typeof \k<arg>\?\.executeDesktopCommand==`function`\}/;

/** CLI `resolveBuiltInNodeReplMcpServers` environment literal. */
const CLI_NODE_REPL_ENV =
  /env:\{\.\.\.(?<browser>[\w$]+)\?\{ZCODE_PLUGIN_ROOT:\k<browser>\.rootPath\}:\{\},\.\.\.(?<cua>[\w$]+)\?\{ZCODE_CUA_PLUGIN_ROOT:\k<cua>\.rootPath\}:\{\}\}/;

/** CLI `resolveBuiltInNodeReplMcpServers` Gbi call rootPath literal. */
const CLI_NODE_REPL_HOST_ROOT = /rootPath:(?<root>[\w$]+)\.rootPath,timeoutMs:6e5\}\)/;

function findAddonPath(): string {
  const explicit = process.env.ZCODE_PATCHES_CUA_ADDON?.trim();
  const here = dirname(fileURLToPath(import.meta.url));
  const roots = [here, resolve(here, '../..'), resolve(here, '../../..'), process.cwd()];
  const candidates: string[] = explicit ? [explicit] : [];
  for (const root of roots) {
    candidates.push(join(root, 'patches/linux-cua/native/ax_native.node'));
    candidates.push(join(root, 'native/ax_native.node'));
    candidates.push(join(root, 'ax_native.node'));
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return fail(
    'native-addon-missing',
    'linux-cua needs the compiled native addon; run `npm run build:native` first (or set ZCODE_PATCHES_CUA_ADDON)',
    { candidates },
  );
}

function requireGroup(groups: Record<string, string>, name: string, label: string): string {
  const value = groups[name];
  if (!value) return fail('anchor-shape', `${ID}: ${label} did not capture ${name}`, { label, name });
  return value;
}

/**
 * Linux Computer Use on X11: ships the AT-SPI/XInput2 native addon, starts
 * node_repl through the official in-process Computer Use broker path, and
 * lifts the hard-coded Linux UI gates in main, host and renderer.
 */
export const linuxCua: PatchUnit = {
  id: ID,
  title: { zh: 'Linux 电脑控制', en: 'Linux Computer Use' },
  description: {
    zh: '在 X11 桌面上启用 ZCode 官方 Computer Use：AT-SPI 无障碍树、私有 XInput2 输入 seat 与 Linux 界面放行；关闭后回到官方不支持状态，不落盘任何文件。',
    en: 'Enables ZCode official Computer Use on X11 desktops with an AT-SPI accessibility tree, a private XInput2 input seat and Linux UI support; when off, behavior returns to the official unsupported state and no files are written.',
  },
  targets: [CLI, MAIN, HOST, RENDERER_JS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.3'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const host = targets[HOST];
    const renderer = targets[RENDERER_JS];
    if (!main || !host || !renderer) {
      return fail('target-missing', `${ID} needs the main, host and renderer bundles`);
    }

    // ---- Main: report Linux as a supported Computer Use OS -----------------
    const mainText = ctx.text(main);
    const osSupport = locateOne(mainText, MAIN_CUA_OS_SUPPORT, 'Linux CUA OS support');
    const osFn = requireGroup(osSupport.groups, 'fn', 'Linux CUA OS support');
    const platform = requireGroup(osSupport.groups, 'platform', 'Linux CUA OS support');
    const releaseName = requireGroup(osSupport.groups, 'releaseName', 'Linux CUA OS support');
    const releaseCall = requireGroup(osSupport.groups, 'releaseCall', 'Linux CUA OS support');
    ctx.replace(
      main,
      osSupport,
      `function ${osFn}(${platform}=process.platform,${releaseName}=${releaseCall}){if(${platform}!=="darwin")return ${platform}==="linux"&&${FLAG}?{kind:"supported"}:{kind:"not-applicable"};`,
      'Linux CUA OS support',
    );

    // ---- Host: Linux permission queries are already granted ----------------
    const hostText = ctx.text(host);
    const getStatus = locateOne(hostText, HOST_CUA_GET_STATUS, 'Linux CUA permission status');
    const statusA = requireGroup(getStatus.groups, 'a', 'Linux CUA permission status');
    const statusB = requireGroup(getStatus.groups, 'b', 'Linux CUA permission status');
    const statusC = requireGroup(getStatus.groups, 'c', 'Linux CUA permission status');
    ctx.replace(
      host,
      getStatus,
      `async getStatus(${statusA},${statusB},${statusC}){if(process.platform==="linux"&&${FLAG})return{available:!0,grantOwner:"linux",grantOwnerDisplayName:"Linux",accessibility:"granted",accessibilityProbeOk:!0,screenRecording:"granted",screenCaptureProbeOk:!0};if(process.platform!=="darwin"&&process.platform!=="win32")return{available:!1,reason:"CUA permissions are only available on macOS and Windows."};`,
      'Linux CUA permission status',
    );

    // ---- Renderer: platform support, settings panel and composer entry -----
    const rendererText = ctx.text(renderer);
    const localLinux = locateOne(rendererText, RENDERER_LOCAL_LINUX, 'Linux local platform support');
    ctx.replace(
      renderer,
      localLinux,
      `{kind:\`local-linux\`,supported:${FLAG}}`,
      'Linux local platform support',
    );

    const settingsSignature = locateOne(
      rendererText,
      RENDERER_SETTINGS_SIGNATURE,
      'Linux CUA settings signature',
    );
    const settingsGuard = locateOne(rendererText, RENDERER_SETTINGS_GUARD, 'Linux CUA settings guard');
    const desktopVar = requireGroup(settingsSignature.groups, 'desk', 'Linux CUA settings signature');
    const macVar = requireGroup(settingsGuard.groups, 'mac', 'Linux CUA settings guard');
    const winVar = requireGroup(settingsGuard.groups, 'win', 'Linux CUA settings guard');
    const platVar = requireGroup(settingsGuard.groups, 'plat', 'Linux CUA settings guard');
    const pVar = requireGroup(settingsGuard.groups, 'p', 'Linux CUA settings guard');
    if (settingsSignature.groups.mac !== macVar || settingsSignature.groups.win !== winVar) {
      return fail('anchor-mismatch', `${ID}: the CUA settings guard does not belong to its component`);
    }
    ctx.replace(
      renderer,
      settingsGuard,
      `,m=!${winVar}&&(${macVar}??${settingsGuard.groups.helper}(${platVar}))&&${pVar},h=m||${winVar}&&${pVar}||(${desktopVar}&&!${macVar}&&!${winVar}&&${pVar}&&${FLAG}),g=${settingsGuard.groups.gfn}(`,
      'Linux CUA settings guard',
    );

    const composerHelper = locateOne(rendererText, RENDERER_COMPOSER_HELPER, 'Linux CUA composer helper');
    const helperFn = requireGroup(composerHelper.groups, 'fn', 'Linux CUA composer helper');
    const helperArg = requireGroup(composerHelper.groups, 'arg', 'Linux CUA composer helper');
    const helperWinFn = requireGroup(composerHelper.groups, 'winFn', 'Linux CUA composer helper');
    ctx.replace(
      renderer,
      composerHelper,
      `function ${helperFn}(${helperArg}){return(${helperWinFn}()||(${LINUX_UA}&&${FLAG}))&&typeof ${helperArg}?.executeDesktopCommand==\`function\`}`,
      'Linux CUA composer helper',
    );

    // ---- CLI: inject the in-process broker and addon into node_repl -------
    const cliText = ctx.text(CLI_ENTRY);
    const nodeReplEnv = locateOne(cliText, CLI_NODE_REPL_ENV, 'Linux CUA node_repl env');
    const browserEnv = requireGroup(nodeReplEnv.groups, 'browser', 'Linux CUA node_repl env');
    const cuaEnv = requireGroup(nodeReplEnv.groups, 'cua', 'Linux CUA node_repl env');
    ctx.replace(
      CLI_ENTRY,
      nodeReplEnv,
      `env:{...${browserEnv}?{ZCODE_PLUGIN_ROOT:${browserEnv}.rootPath}:{},...${cuaEnv}?{ZCODE_CUA_PLUGIN_ROOT:${cuaEnv}.rootPath}:{},...globalThis.__zcodePatchesLinuxCua?.nodeReplEnv?.({cuaPlugin:${cuaEnv}?${cuaEnv}.rootPath:void 0})??{}}`,
      'Linux CUA node_repl env',
    );

    const nodeReplRoot = locateOne(cliText, CLI_NODE_REPL_HOST_ROOT, 'Linux CUA node_repl host root');
    const rootVar = requireGroup(nodeReplRoot.groups, 'root', 'Linux CUA node_repl host root');
    ctx.replace(
      CLI_ENTRY,
      nodeReplRoot,
      `rootPath:globalThis.__zcodePatchesLinuxCua?.nodeReplHostRoot?.(${rootVar}.rootPath)??${rootVar}.rootPath,timeoutMs:6e5})`,
      'Linux CUA node_repl host root',
    );

    const addonPath = findAddonPath();
    const bytes = readFileSync(addonPath);
    if (bytes.length === 0) {
      return fail('native-addon-empty', `${ID}: native addon ${addonPath} is empty`);
    }
    const data: LinuxCuaData = {
      addonBase64: bytes.toString('base64'),
      addonSha256: createHash('sha256').update(bytes).digest('hex'),
      addonSize: bytes.length,
    };
    ctx.prependPayload(CLI_ENTRY, 'cli', {
      host: {
        fs: 'require("node:fs")',
        path: 'require("node:path")',
        os: 'require("node:os")',
      },
      data,
    });
  },
};
