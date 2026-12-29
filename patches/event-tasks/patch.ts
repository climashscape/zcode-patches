import { createHash } from 'node:crypto';

import { fail } from '../../src/engine/errors.js';
import { locateOne, locateOneIn, within } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import {
  CLI,
  CLI_ENTRY,
  HOST,
  MAIN,
  PRELOAD,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
} from '../../src/engine/unit.js';
import { EVENT_TASKS_UNIT } from './lib/schema.js';
import styles from './styles.css.js';

const ID = EVENT_TASKS_UNIT;

/** Renderer Automations page component: props containing workspacePath / workspaceIdentity. */
const RENDERER_AUTOMATIONS_PAGE =
  /function (?<fn>[\w$]+)\(\{workspacePath:(?<ws>[\w$]+),workspaceIdentity:(?<ident>[\w$]+),onCreateViaChat:[\w$]+,[^}]*\}\)/;

/** The page's content root in the same component; carries the workspace attributes for our UI. */
const RENDERER_AUTOMATIONS_CONTENT = /\{"data-automations-content":!0/;

/** Main: `resolveCronDispatchHost`, returning the first live host port from the process map. */
const MAIN_HOST_PORTS =
  /function (?<fn>[\w$]+)\(\)\{let (?<first>[\w$]+)=(?<ports>[\w$]+)\.values\(\)\.next\(\);return \k<first>\.done\?null:\k<first>\.value\}/;

/** Main: host process message handler attached right after its exit handler. */
const MAIN_HOST_MESSAGE_PARSE =
  /(?<prefix>\.once\("exit",[\w$]+\)[,;])(?<port>[\w$]+)\.on\("message",(?<msg>[\w$]+)=>\{let (?<parsed>[\w$]+)=(?<schema>[\w$]+)\.safeParse\(\k<msg>\);if\(\k<parsed>\.success\)\{/;

/** Host: parentPort message handler start. */
const HOST_MESSAGE_START =
  /(?<port>[\w$]+)\.on\("message",async (?<msg>[\w$]+)=>\{if\(\k<msg>\.data\?\.type===/;

/** Host: dispatchCronRun's task service and model selection service resolution. */
const HOST_SERVICE_TOKENS =
  /let (?<services>[\w$]+)=(?<resolve>[\w$]+)\((?<arg>[\w$]+)\),(?<taskSvc>[\w$]+)=\k<services>\.getOptional\((?<taskToken>[\w$]+)\);if\(!\k<taskSvc>\)throw new Error\("ZCode task service is not initialized\."\);let (?<modelSvc>[\w$]+)=\k<services>\.getOptional\((?<modelToken>[\w$]+)\);/;

/** Host: local service registry reference in resolveAutomationTargetServices. */
const HOST_LOCAL_SERVICES =
  /if\(!(?<local>[\w$]+)\)throw new Error\("Local Host services are not initialized\."\);return \k<local>\}/;

/** CLI: session id in createZCodeApp. */
const CLI_SESSION_ID =
  /let [\w$]+=[\w$]+\(\),[\w$]+=[\w$]+\.version\?\?"0\.0\.0",(?<sid>[\w$]+)=[\w$]+\.sessionId\?\?[\w$]+\(\)/;

/** CLI: builtInMcpServers argument passed to createAppMcpConfigurationSource. */
const CLI_MCP_PARAM =
  /builtInMcpServers:(?<builtins>[\w$]+),cliStorageRoot:(?<cli>[\w$]+),workingDirectory:(?<wd>[\w$]+),logger:/;

function group(groups: Record<string, string>, name: string, label: string): string {
  const value = groups[name];
  if (!value) return fail('anchor-shape', `${ID}: ${label} did not capture ${name}`);
  return value;
}

/**
 * Event tasks: an independent event-driven automation queue. Event sources are
 * not preset: each task carries its own ESM source module (inline or local
 * path) whose default export receives a context and decides what counts as an
 * event via ctx.emit. When an event fires the host opens a conversation with
 * the configured prompt, workspace, model and permission mode. Seen event ids,
 * debounce, busy merge/queue/drop and an hourly cap are enforced in the main
 * process. Tasks can be created and edited from chat through the built-in
 * `event_tasks` MCP tools.
 */
export const eventTasks: PatchUnit = {
  id: ID,
  title: { zh: '事件任务', en: 'Event tasks' },
  description: {
    zh: '在「自动化」页「定时任务」旁增加「事件任务」：事件源没有预设类型，每个任务自带自己的事件源模块（内联 ESM 脚本或本地模块路径），由模块定义什么算一件事发生并上报事件（邮件、微信、文件、系统通知、外部信号或定时查询等都只是模块写法示例）；触发后按设定的内容、工作区、模型与权限开新对话处理，记住已看事件不重复触发，支持防抖、忙时合并/排队/丢弃与每小时上限，并记录运行历史与次数；也可在对话里通过 event_tasks MCP 工具创建与修改事件源模块。',
    en: 'Adds an Event tasks tab beside Scheduled tasks in the Automations page. Event sources are not preset: each task carries its own source module (inline ESM script or local module path) that defines what counts as an event and reports events (mail, WeChat, files, notifications, external signals or periodic checks are just example module recipes). A fired event opens a new conversation with the configured prompt, workspace, model and permission mode, remembers seen events to avoid duplicates, supports debounce, busy merge/queue/drop and an hourly cap, keeps run history and counts, and can be created or edited from chat through the event_tasks MCP tools.',
  },
  targets: [MAIN, HOST, PRELOAD, RENDERER_JS, CLI],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.3'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const host = targets[HOST];
    const preload = targets[PRELOAD];
    const renderer = targets[RENDERER_JS];
    if (!main || !host || !preload || !renderer) {
      return fail('target-missing', `${ID} needs the main, host, preload and renderer bundles`);
    }

    // ---- Renderer: expose the current workspace on the Automations page ----
    const rendererText = ctx.text(renderer);
    const page = locateOne(rendererText, RENDERER_AUTOMATIONS_PAGE, `${ID} Automations page`);
    const ws = group(page.groups, 'ws', `${ID} Automations page`);
    const ident = group(page.groups, 'ident', `${ID} Automations page`);
    const content = locateOneIn(
      within(rendererText, page.start, rendererText.length),
      RENDERER_AUTOMATIONS_CONTENT,
      `${ID} Automations content root`,
    );
    ctx.replace(
      renderer,
      content,
      `{"data-automations-content":!0,"data-zp-event-workspace":${ws}??"","data-zp-event-workspace-identity":${ident}??""`,
      `${ID} Automations content workspace attributes`,
    );
    ctx.appendPayload(renderer, 'renderer');
    ctx.appendCss(styles);

    // ---- Main: expose the host port map and intercept zpt host messages ----
    const mainText = ctx.text(main);
    const ports = locateOne(mainText, MAIN_HOST_PORTS, `${ID} main host port map`);
    const portsFn = group(ports.groups, 'fn', `${ID} main host port map`);
    const portsFirst = group(ports.groups, 'first', `${ID} main host port map`);
    const portsMap = group(ports.groups, 'ports', `${ID} main host port map`);
    ctx.replace(
      main,
      ports,
      `function ${portsFn}(){let ${portsFirst}=${portsMap}.values().next();return ${portsFirst}.done?null:${portsFirst}.value}` +
        `;try{globalThis.__zcodeEventTasksHostPorts=()=>{let p=${portsMap}.values().next();return p.done?null:p.value}}catch(error){}`,
      `${ID} main host port provider`,
    );
    const parse = locateOne(mainText, MAIN_HOST_MESSAGE_PARSE, `${ID} main host message parse`);
    const parsePrefix = group(parse.groups, 'prefix', `${ID} main host message parse`);
    const mainHostPort = group(parse.groups, 'port', `${ID} main host message parse`);
    const parseMsg = group(parse.groups, 'msg', `${ID} main host message parse`);
    const parsedVar = group(parse.groups, 'parsed', `${ID} main host message parse`);
    const parseSchema = group(parse.groups, 'schema', `${ID} main host message parse`);
    ctx.replace(
      main,
      parse,
      `${parsePrefix}${mainHostPort}.on("message",${parseMsg}=>{if(${parseMsg}&&typeof ${parseMsg}==="object"&&typeof ${parseMsg}.type==="string"&&${parseMsg}.type.indexOf("zpt:event-")===0){try{globalThis.__zcodeEventTasksMain?.onHostMessage?.(${parseMsg})}catch(error){}return}let ${parsedVar}=${parseSchema}.safeParse(${parseMsg});if(${parsedVar}.success){`,
      `${ID} main host message intercept`,
    );
    const createRequire = ctx.symbols(main).importedLocals('createRequire')[0];
    if (!createRequire) {
      return fail('symbol-missing', `${ID}: main bundle does not import createRequire`);
    }
    ctx.appendPayload(main, 'main', { host: { require: `${createRequire}(import.meta.url)` } });

    // ---- Host: dispatch runs through the local task service ----------------
    const hostText = ctx.text(host);
    const messageStart = locateOne(hostText, HOST_MESSAGE_START, `${ID} host message handler`);
    const hostPort = group(messageStart.groups, 'port', `${ID} host message handler`);
    const hostMsg = group(messageStart.groups, 'msg', `${ID} host message handler`);
    ctx.replace(
      host,
      messageStart,
      `${hostPort}.on("message",async ${hostMsg}=>{if(${hostMsg}.data&&typeof ${hostMsg}.data==="object"&&typeof ${hostMsg}.data.type==="string"&&${hostMsg}.data.type.indexOf("zpt:event-")===0){try{const hook=globalThis.__zcodeEventTasksHost;if(!hook)throw new Error("event-tasks host hook is not installed");await hook.handle(${hostMsg}.data)}catch(error){const m=${hostMsg}.data;try{${hostPort}.postMessage({type:m.type==="zpt:event-models"?"zpt:event-models-result":"zpt:event-run-result",...(m.requestId?{requestId:m.requestId}:{}),...(m.runId?{runId:m.runId}:{}),ok:false,error:error instanceof Error?error.message:String(error)})}catch(writeError){}}return}if(${hostMsg}.data?.type===`,
      `${ID} host message intercept`,
    );
    const tokens = locateOne(hostText, HOST_SERVICE_TOKENS, `${ID} host service tokens`);
    const taskToken = group(tokens.groups, 'taskToken', `${ID} host service tokens`);
    const modelToken = group(tokens.groups, 'modelToken', `${ID} host service tokens`);
    const local = locateOne(hostText, HOST_LOCAL_SERVICES, `${ID} host local services`);
    const localName = group(local.groups, 'local', `${ID} host local services`);
    ctx.appendPayload(host, 'host', {
      host: {
        taskToken,
        modelToken,
        getLocal: `()=>${localName}`,
        port: hostPort,
      },
    });

    // ---- Preload: expose the event tasks bridge -----------------------------
    if (/\b(?:const|let|var|function)\s+require\b/.test(ctx.text(preload))) {
      return fail('symbol-ambiguous', `${ID}: the preload bundle shadows require`);
    }
    ctx.appendPayload(preload, 'preload', { host: { electron: 'require("electron")' } });

    // ---- CLI: built-in event_tasks MCP server -------------------------------
    const cliText = ctx.text(CLI_ENTRY);
    const marker = locateOne(cliText, /createZCodeApp requires a Provider Registry/, `${ID} CLI app marker`);
    const mcpParam = locateOne(cliText, CLI_MCP_PARAM, `${ID} CLI built-in MCP parameter`);
    if (marker.start >= mcpParam.start) {
      return fail('anchor-mismatch', `${ID}: built-in MCP parameter is not inside createZCodeApp`);
    }
    const sessionId = locateOneIn(
      within(cliText, marker.start, mcpParam.start),
      CLI_SESSION_ID,
      `${ID} CLI session id`,
    );
    const sid = group(sessionId.groups, 'sid', `${ID} CLI session id`);
    const builtins = group(mcpParam.groups, 'builtins', `${ID} CLI built-in MCP parameter`);
    const cliRoot = group(mcpParam.groups, 'cli', `${ID} CLI built-in MCP parameter`);
    const workdir = group(mcpParam.groups, 'wd', `${ID} CLI built-in MCP parameter`);
    ctx.replace(
      CLI_ENTRY,
      mcpParam,
      `builtInMcpServers:{...${builtins},...((globalThis.__zcodeEventTasksCli?.serverConfig?.(${sid},${workdir}))??{})},cliStorageRoot:${cliRoot},workingDirectory:${workdir},logger:`,
      `${ID} CLI built-in MCP table`,
    );
    const mcpCode = ctx.payload('mcp-server');
    if (!mcpCode) {
      return fail('payload-missing', `${ID} needs the compiled MCP server payload`, {
        payload: 'mcp-server',
      });
    }
    const mcpHash = createHash('sha256').update(mcpCode).digest('hex').slice(0, 12);
    ctx.prependPayload(CLI_ENTRY, 'cli', {
      host: {
        fs: 'require("node:fs")',
        path: 'require("node:path")',
        os: 'require("node:os")',
      },
      data: {
        serverCode: mcpCode,
        serverHash: mcpHash,
        clientVersion: ctx.inputs.clientVersion,
      },
    });
  },
};
