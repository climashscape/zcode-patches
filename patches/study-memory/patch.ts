import { fail } from '../../src/engine/errors.js';
import { locate, locateOne, type Located } from '../../src/engine/locate.js';
import {
  CLI,
  CLI_ENTRY,
  MAIN,
  PRELOAD,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
} from '../../src/engine/unit.js';
import { STUDY_MEMORY_ID, STUDY_MEMORY_SETTINGS } from './settings.js';
import styles from './styles.css.js';

const ID = STUDY_MEMORY_ID;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceLiteral(ctx: PatchContext, oldText: string, replacement: string, label: string): void {
  const found = locate(ctx.text(CLI_ENTRY), new RegExp(escapeRegExp(oldText)), label, 1)[0] as Located;
  ctx.replace(CLI_ENTRY, found, replacement, label);
}

const USER_PROMPT_HOOK =
  'async function s0i(e,t,n,o){return this.hookRunner?this.hookRunner.run({agentName:this.config.agentName,attachmentsSummary:oAc(t),cwd:this.workingDirectory,hookEventName:kc.UserPromptSubmit,mode:this.getMode(),prompt:e,sessionId:this.sessionId,timestamp:new Date().toISOString(),traceId:n.traceId,turnId:n.turnId},{signal:o}):zNt}';

const USER_PROMPT_WRAPPED =
  'async function s0i(e,t,n,o){let __zs=null;try{__zs=globalThis.__zcodePatchesStudy?.prompt?.(e,t,this)??null}catch{}let __zh=this.hookRunner?await this.hookRunner.run({agentName:this.config.agentName,attachmentsSummary:oAc(t),cwd:this.workingDirectory,hookEventName:kc.UserPromptSubmit,mode:this.getMode(),prompt:e,sessionId:this.sessionId,timestamp:new Date().toISOString(),traceId:n.traceId,turnId:n.turnId},{signal:o}):zNt;return globalThis.__zcodePatchesStudy?.merge?.(__zh,__zs)??__zh}';

const STOP_HOOK_PREFIX = 'async function a0i(e,t,n,o,i=!1){if(!this.hookRunner)return zNt;';
const STOP_HOOK_WRAPPED =
  'async function a0i(e,t,n,o,i=!1){try{globalThis.__zcodePatchesStudy?.stop?.(e,t,this,i)}catch{}if(!this.hookRunner)return zNt;';

const POST_TOOL_HOOK =
  'async function w$o(e,t,n,o,i,a,c){return e.hookRunner?e.hookRunner.run({artifactRefs:i?[i]:void 0,cwd:e.getWorkingDirectory(),hookEventName:kc.PostToolUse,mode:e.getMode(),sessionId:e.sessionId,timestamp:new Date().toISOString(),toolCallId:t.id,toolInput:n,toolName:t.name,toolResponse:o,toolResultPreview:W8o(o),traceId:a.traceId,turnId:a.turnId??e.turnId},{matchValue:t.name,matchValues:E$e(t.name),signal:c}):{additionalContexts:[]}}';

const POST_TOOL_WRAPPED =
  'async function w$o(e,t,n,o,i,a,c){let __zs=null;try{__zs=globalThis.__zcodePatchesStudy?.postTool?.(e,t.name,n,o)??null}catch{}let __zh=e.hookRunner?await e.hookRunner.run({artifactRefs:i?[i]:void 0,cwd:e.getWorkingDirectory(),hookEventName:kc.PostToolUse,mode:e.getMode(),sessionId:e.sessionId,timestamp:new Date().toISOString(),toolCallId:t.id,toolInput:n,toolName:t.name,toolResponse:o,toolResultPreview:W8o(o),traceId:a.traceId,turnId:a.turnId??e.turnId},{matchValue:t.name,matchValues:E$e(t.name),signal:c}):{additionalContexts:[]};return globalThis.__zcodePatchesStudy?.merge?.(__zh,__zs)??__zh}';

const PREVIEW_PANE_RETURN =
  /\(0,(?<jsx>[\w$]+)\.jsxs\)\(`aside`,\{"data-testid":(?<testid>[\w$]+),className:`flex h-full flex-col overflow-hidden bg-background`,children:\[(?<portal>[\w$]+)\?\(0,(?<portalNs>[\w$]+)\.createPortal\)\((?<portalVal>[\w$]+),(?<portalKey>[\w$]+)\):(?<portalKey2>[\w$]+),\(0,(?<jsx2>[\w$]+)\.jsx\)\(`div`,\{className:`min-h-0 flex-1`,children:(?=[\s\S]{0,800}?source:(?<source>[^,]+),)(?=[\s\S]{0,3000}?workspacePath:(?<workspace>[\w$]+),)/;

/**
 * Study memory: source-anchored Q&A memory backed by a user-owned Markdown
 * ledger. The CLI records selected-text questions and recalls relevant old
 * answers; the preview pane shows old entries inline without a drawer.
 */
export const studyMemory: PatchUnit = {
  id: ID,
  title: { zh: '研读记忆', en: 'Study memory' },
  description: {
    zh: '读长文档、专业书或代码时，带原文选区的问答自动写入 Markdown 账本（来源路径 + 章节 / 引文 / 行号）；再次选中或读到同一来源时旧问答与学习进度自动回到上下文，追问继续归入同书，“继续上次”能在新会话恢复最近研读来源，文件预览顶部直接显示旧问答与未解决疑问；苏格拉底模式收束时关闭旧问题。',
    en: 'While reading long documents, books or code, selected-text Q&A is written into a Markdown ledger with source path and heading/quote/line anchors. Returning to the same selection or file brings old Q&A and study progress back into context, follow-up questions stay in the same source, “continue last time” restores the latest source in a fresh session, the preview pane shows old Q&A and unresolved questions inline, and Socratic mode closes open questions when it finishes.',
  },
  targets: [CLI, MAIN, PRELOAD, RENDERER_JS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  settings: STUDY_MEMORY_SETTINGS,
  apply(ctx: PatchContext): void {
    // ---- CLI bundle: capture + recall + optional Socratic phase ------------
    replaceLiteral(ctx, USER_PROMPT_HOOK, USER_PROMPT_WRAPPED, 'study memory user prompt hook');
    replaceLiteral(ctx, STOP_HOOK_PREFIX, STOP_HOOK_WRAPPED, 'study memory stop hook');
    replaceLiteral(ctx, POST_TOOL_HOOK, POST_TOOL_WRAPPED, 'study memory post-tool hook');
    ctx.prependPayload(CLI_ENTRY, 'cli', {
      host: {
        fs: 'require("node:fs")',
        path: 'require("node:path")',
        os: 'require("node:os")',
      },
    });

    // ---- Renderer: inline memory block at the top of the preview pane -----
    const renderer = ctx.findEntry(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/);
    const rendererText = ctx.text(renderer);
    const pane = locateOne(rendererText, PREVIEW_PANE_RETURN, 'study memory preview pane return');
    const g = pane.groups;
    const required = [
      'jsx',
      'testid',
      'portal',
      'portalNs',
      'portalVal',
      'portalKey',
      'portalKey2',
      'jsx2',
      'source',
      'workspace',
    ] as const;
    for (const name of required) {
      if (!g[name]) return fail('anchor-mismatch', `${ID}: preview pane return is missing ${name}`);
    }
    const replacement =
      `(0,${g.jsx}.jsxs)(\`aside\`,{"data-testid":${g.testid},"data-zp-study-path":(${g.source})?.path??"",` +
      `className:\`flex h-full flex-col overflow-hidden bg-background\`,children:[` +
      `${g.portal}?(0,${g.portalNs}.createPortal)(${g.portalVal},${g.portalKey}):${g.portalKey2},` +
      `(0,${g.jsx2}.jsx)(\`div\`,{"data-zp-study-memory":\`true\`,"data-zp-study-for":(${g.source})?.path??"","data-zp-study-workspace":${g.workspace}}),` +
      `(0,${g.jsx2}.jsx)(\`div\`,{className:\`min-h-0 flex-1\`,children:`;
    ctx.replace(renderer, pane, replacement, 'study memory preview pane slot');
    ctx.appendPayload(renderer, 'renderer');
    ctx.appendCss(styles);

    // ---- Main + preload: read the ledger for the preview over IPC ---------
    const preload = ctx.findEntry(/^\/out\/preload\/index\.(?:cjs|js)$/);
    if (/\b(?:const|let|var|function)\s+require\b/.test(ctx.text(preload))) {
      return fail('symbol-ambiguous', `${ID}: the preload bundle shadows require`);
    }
    ctx.appendPayload(preload, 'preload', { host: { electron: 'require("electron")' } });

    const main = ctx.findEntry(/^\/out\/main\/index\.js$/);
    const createRequire = ctx.symbols(main).importedLocals('createRequire')[0];
    if (!createRequire) return fail('symbol-missing', `${ID}: the main bundle does not import createRequire`);
    ctx.appendPayload(main, 'main', { host: { require: `${createRequire}(import.meta.url)` } });
  },
};
