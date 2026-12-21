import { fail } from '../../src/engine/errors.js';
import { locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { MAIN, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import { OPEN_WITH_SETTINGS } from './settings.js';

/**
 * `getEditorDefsForCurrentPlatform()` on 4.2.0: macOS and Windows keep their
 * official lists; Linux resolves through one function call. The final branch
 * is where run-time discovery takes over.
 */
const EDITOR_DEFS =
  /function (?<editorDefs>[\w$]+)\(\)\{return process\.platform==="darwin"\?\[(?<darwin>[^\]]*)\]:process\.platform==="win32"\?\[(?<win32>[^\]]*)\]:(?<linux>[\w$]+)\(\)\}/;

/** The file-application filter inside `getInstalledEditors(filePath?)`. */
const INSTALLED_FILTER =
  /(?<defs>[\w$]+)\(\)\.filter\((?<item>[\w$]+)=>(?<matches>[\w$]+)\(\k<item>,(?<path>[\w$]+)\)\)/;

/** The base editor list drops file applications; directory-capable apps are appended separately. */
const BASE_FILTER = /(?<defs>[\w$]+)\(\)\.filter\((?<item>[\w$]+)=>!\("fileExtensions"in \k<item>\)\)/;

/** `let t=await getBaseInstalledEditors(),` immediately before the path-dependent filter. */
const BASE_LIST = (linux: string): RegExp =>
  new RegExp(`let (?<base>[\\w$]+)=await (?<loader>[\\w$]+)\\(\\),(?=[\\w$]+=${linux}\\(\\)\\.filter\\()`);

/** The base editor cache: an empty first result must not pin the list forever. */
const BASE_CACHE = (loader: string): RegExp =>
  new RegExp(`async function ${loader}\\(\\)\\{if\\((?<cache>[\\w$]+)\\)return \\k<cache>;`);

/** The command branch of `openInEditor`, which ignored per-application launch arguments. */
const OPEN_COMMAND =
  /if\((?<def>[\w$]+)\.command\)try\{return await (?<exec>[\w$]+)\(\k<def>\.command,\[(?<path>[\w$]+)\]\)/;

/**
 * Open a file or folder with another application. The candidates come from the
 * desktop entries the system declares (`XDG_DATA_DIRS`, `~/.local/share`), and
 * the MIME of the requested path decides which entries belong in the menu.
 */
export const openWith: PatchUnit = {
  id: 'open-with',
  title: { zh: '用其他应用打开', en: 'Open with another application' },
  description: {
    zh: '从系统声明的 .desktop 条目里发现可打开当前文件或文件夹的应用，按文件的 MIME 类型筛选，不再依赖写死的候选清单。',
    en: 'Discover applications from the desktop entries the system declares, filtered by the MIME type of the file or folder; no fixed candidate list.',
  },
  targets: [MAIN],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: OPEN_WITH_SETTINGS,
  apply(ctx: PatchContext): void {
    const main = resolveTargets(ctx.archive)[MAIN];
    if (!main) return fail('target-missing', 'open-with needs the main bundle');
    const text = ctx.text(main);

    const editorDefs = locate(text, EDITOR_DEFS, 'platform editor list', 1)[0]!;
    const installed = locate(text, INSTALLED_FILTER, 'installed editor filter', 1)[0]!;
    const base = locate(text, BASE_FILTER, 'base editor filter', 1)[0]!;
    const command = locate(text, OPEN_COMMAND, 'openInEditor command branch', 1)[0]!;

    const linux = editorDefs.groups.linux!;
    const baseList = locate(text, BASE_LIST(linux), 'installed editor base list', 1)[0]!;
    const baseCache = locate(text, BASE_CACHE(baseList.groups.loader!), 'base editor cache', 1)[0]!;
    if (installed.groups.defs !== linux || base.groups.defs !== editorDefs.groups.editorDefs) {
      return fail('anchor-mismatch', 'the editor filters do not use the expected official lists', {
        editorDefs: editorDefs.groups.editorDefs,
        linux,
        installed: installed.groups.defs,
        base: base.groups.defs,
      });
    }

    // Merge instead of replacing: openInEditor resolves official ids through
    // this list, and the run-time scan is empty or absent until it completes.
    ctx.replace(
      main,
      editorDefs,
      `function ${editorDefs.groups.editorDefs}(){return process.platform==="darwin"?[${editorDefs.groups.darwin}]:process.platform==="win32"?[${editorDefs.groups.win32}]:[...${linux}(),...(globalThis.__zcodePatchesOpenWith?.apps?.()??[])]}`,
      'run-time Linux editor list',
    );
    ctx.replace(
      main,
      installed,
      `${installed.groups.defs}().filter(${installed.groups.item}=>${installed.groups.matches}(${installed.groups.item},${installed.groups.path})).concat(await globalThis.__zcodePatchesOpenWith?.matching?.(${installed.groups.path})??[])`,
      'append MIME-matched applications',
    );
    ctx.replace(
      main,
      base,
      `${base.groups.defs}().filter(${base.groups.item}=>!("fileExtensions"in ${base.groups.item})).concat(globalThis.__zcodePatchesOpenWith?.baseApps?.()??[])`,
      'append directory-capable applications',
    );
    ctx.replace(
      main,
      baseList,
      `let ${baseList.groups.base}=${ctx.flag()}&&${installed.groups.path}?[]:await ${baseList.groups.loader}(),`,
      'drop the base list when a file path is given',
    );
    ctx.replace(
      main,
      baseCache,
      `async function ${baseList.groups.loader}(){if(${baseCache.groups.cache}&&(!${ctx.flag()}||${baseCache.groups.cache}.length))return ${baseCache.groups.cache};`,
      'retry an empty base editor cache',
    );
    ctx.replace(
      main,
      command,
      `if(${command.groups.def}.command)try{return await ${command.groups.exec}(${command.groups.def}.command,[...(${ctx.flag()}&&Array.isArray(${command.groups.def}.launchArgs)?${command.groups.def}.launchArgs:[]),${command.groups.path}])`,
      'pass desktop launch arguments',
    );
    ctx.appendPayload(main, 'apps', { host: { staticApps: linux } });
  },
};
