import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { HOST, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import { STARTUP_CACHE_SETTINGS } from './settings.js';

/** Exactly one match: none is a missing anchor, several means the bundle's shape changed. */
function exactlyOne(text: string, pattern: RegExp, label: string): Located {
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

/** The service logger, defined once at module level: `var st=Ne("zcode-agent-service")`. */
const LOGGER = /(?<![\w$.])(?<logger>[\w$]+)=[\w$]+\("zcode-agent-service"\)/;

const PRESENTATION_START = /async readWorkspacePresentation\((?<workspace>[\w$]+)\)\{/;

/** The successful return of the same method (`return st.info(…),j}`); the logger ties it to the service that logs the request. */
const PRESENTATION_DONE =
  /return (?<logger>[\w$]+)\.info\(void 0,"ZCode Protocol workspace\/readPresentation \\u5B8C\\u6210",\{[^}]*\}\),(?<result>[\w$]+)\}/;

const SCENES_URL = /var (?<url>[\w$]+)=[\w$]+\(process\.env,"\/api\/v1\/client\/scenes"\)/;

/** `createClientScenesService`: `{list}` whose one member sends the GET. The bundler's name helper must survive. */
const SCENES_SERVICE =
  /function (?<service>[\w$]+)\((?<deps>[\w$]+)\)\{return\{list:(?<tag>[\w$]+)\(\(\)=>(?<request>[\w$]+)\(\k<deps>\.apiClient,(?<url>[\w$]+),\{method:"GET"\}\),"list"\)\}\}/;

/** Where the inline guards look for the cache; the payload fills it in at run time. */
const HOOKS = 'globalThis.__zcodePatches?.hooks?.["startup-cache"]';

/**
 * Startup cache of the host process. The first workspace presentation read
 * and the first client scenes fetch of each process answer from a local copy
 * of the previous result instead of waiting for the CLI process; the real
 * request runs on the next call and refreshes the copy.
 */
export const startupCache: PatchUnit = {
  id: 'startup-cache',
  title: { zh: '启动缓存', en: 'Startup cache' },
  description: {
    zh: '启动后第一次读取工作区呈现（模式、斜杠命令）和场景列表时，先用本地保存的上次结果，不等后台进程初始化；随后的请求照常发出并更新缓存。客户端升级后缓存自动失效。',
    en: 'After startup, the first workspace presentation read (modes, slash commands) and the first scenes fetch answer from the locally saved previous result instead of waiting for the background process; later requests go out as usual and refresh the copy. A client upgrade invalidates the copy.',
  },
  targets: [HOST],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: STARTUP_CACHE_SETTINGS,
  apply(ctx: PatchContext): void {
    const host = resolveTargets(ctx.archive)[HOST];
    if (!host) return fail('target-missing', 'startup-cache needs the host bundle');
    const text = ctx.text(host);
    const logger = exactlyOne(text, LOGGER, 'host service logger').groups.logger!;
    const start = exactlyOne(text, PRESENTATION_START, 'readWorkspacePresentation head');
    const done = exactlyOne(text, PRESENTATION_DONE, 'readWorkspacePresentation return');
    if (done.groups.logger !== logger || done.start < start.end) {
      return fail('anchor-mismatch', 'the readWorkspacePresentation return does not belong to its head', {
        headLogger: logger,
        returnLogger: done.groups.logger,
      });
    }
    const url = exactlyOne(text, SCENES_URL, 'client scenes url').groups.url!;
    const scenes = exactlyOne(text, SCENES_SERVICE, 'client scenes service');
    if (scenes.groups.url !== url) {
      return fail('anchor-mismatch', 'the client scenes service does not use the client scenes url', {
        url,
        serviceUrl: scenes.groups.url,
      });
    }

    const workspace = start.groups.workspace!;
    const result = done.groups.result!;
    ctx.insertAfter(
      host,
      start,
      `try{const __zpCached=await ${HOOKS}?.presentation?.(${workspace});if(__zpCached)return __zpCached}catch(error){};`,
      'readWorkspacePresentation cache lookup',
    );
    ctx.insertBefore(
      host,
      done,
      `try{await ${HOOKS}?.putPresentation?.(${workspace},${result})}catch(error){};`,
      'readWorkspacePresentation cache write',
    );
    const { service, deps, tag, request } = scenes.groups;
    ctx.replace(
      host,
      scenes,
      `function ${service}(${deps}){return{list:${tag}(async()=>{try{const __zpCached=await ${HOOKS}?.scenes?.();if(__zpCached)return __zpCached}catch(error){}const __zpFresh=await ${request}(${deps}.apiClient,${url},{method:"GET"});try{await ${HOOKS}?.putScenes?.(__zpFresh)}catch(error){}return __zpFresh},"list")}}`,
      'client scenes service',
    );
    ctx.appendPayload(host, 'cache', { host: { logger, moduleUrl: 'import.meta.url' } });
  },
};
