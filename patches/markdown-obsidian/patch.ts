import { fail } from '../../src/engine/errors.js';
import { type Located, locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchContext, type PatchUnit, type SettingDef } from '../../src/engine/unit.js';

import { MARKUP_KEY, MEDIA_KEY, WIKI_KEY } from './keys.js';

const ID = 'markdown-obsidian';
const API = 'globalThis.__zcodePatchesMd';
/** MessageResponse's new prop: the directory of the note being previewed. */
const BASE = '__zpMdBase';
/** MarkdownPreviewContent's new prop: the code-viewer opener of the preview pane. */
const DOC = '__zpMdDoc';
/** PreviewPaneContent's binding of the same opener. */
const DOC2 = '__zpMdDoc2';
/** The parsed wiki target inside the link renderer. */
const WIKI = '__zpMdWl';

const SETTINGS: SettingDef[] = [
  {
    key: MEDIA_KEY,
    kind: 'toggle',
    label: { zh: 'Obsidian 媒体嵌入', en: 'Obsidian media embeds' },
    description: {
      zh: '把 ![[图片]]、![[视频]]、![[音频]] 与内嵌 HTML 媒体展开成 Markdown 图片，并让本地视频和音频在正文里播放。',
      en: 'Expands ![[image]], ![[video]], ![[audio]] and inline HTML media into markdown images, and plays local video and audio in the message body.',
    },
    default: true,
  },
  {
    key: WIKI_KEY,
    kind: 'toggle',
    label: { zh: 'Obsidian 双链', en: 'Obsidian wiki links' },
    description: {
      zh: '把 [[笔记]]、[[笔记#标题|别名]] 变成可点击的链接，点击后按笔记目录、工作区与文件名搜索定位并打开。',
      en: 'Turns [[note]] and [[note#heading|alias]] into clickable links that resolve through the note directory, the workspace and a file-name search.',
    },
    default: true,
  },
  {
    key: MARKUP_KEY,
    kind: 'toggle',
    label: { zh: '预览增强语法', en: 'Preview markup' },
    description: {
      zh: '在笔记预览里隐藏 frontmatter 与 %% 注释，渲染 > [!note] callout、==高亮== 并去掉块引用后缀。',
      en: 'Hides frontmatter and %% comments in note previews, renders > [!note] callouts and ==highlights==, and strips block-reference suffixes.',
    },
    default: true,
  },
];

/**
 * MessageResponse's normalization head. `normalize(children)` feeds the
 * markdown pipeline; the whole memo is replaced so `![[…]]` expands before
 * Streamdown parses it. The destructured `children` pins the match to this
 * component.
 */
const HEAD =
  /children:(?<children>[\w$]+)\}\)=>\{let (?<wrap>[\w$]+)=(?<wrapMod>[\w$]+)\|\|(?<settings>[\w$]+)\.wrapLongLines,(?<norm>[\w$]+)=\(0,(?<react>[\w$]+)\.useMemo\)\(\(\)=>(?<extract>[\w$]+)\((?<normArg>[\w$]+)\),\[(?<normDep>[\w$]+)\]\)/;

/** The `img` entry of the markdown component map, handing every image to the official component. */
const IMG =
  /img:(?<alt>[\w$]+)=>\(0,(?<jsx>[\w$]+)\.jsx\)\((?<component>[\w$]+),\{\.\.\.\k<alt>,workspacePath:(?<workspace>[\w$]+),workspaceHomePath:(?<home>[\w$]+),sessionId:(?<session>[\w$]+),readAttachment:(?<read>[\w$]+)\}\)/;

/** MarkdownPreviewContent: holds sourcePath, which is the note directory for previews. */
const MQN_HEAD =
  /function (?<component>[\w$]+)\(\{content:(?<content>[\w$]+),sourceKey:(?<sourceKey>[\w$]+),sourceTitle:(?<sourceTitle>[\w$]+),sourcePath:(?<sourcePath>[\w$]+),selectionTarget:(?<selection>[\w$]+),workspacePath:(?<workspace>[\w$]+),theme:(?<theme>[\w$]+),codePreviewSettings:(?<settings>[\w$]+),onOpenBrowserUrl:(?<browser>[\w$]+),footer:(?<footer>[\w$]+)\}\)/;

/** The MessageResponse call inside MarkdownPreviewContent. */
const MQN_CALL =
  /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<component>[\w$]+),\{className:`min-w-0 break-words`,workspacePath:(?<workspace>[\w$]+),theme:(?<theme>[\w$]+),codePreviewSettings:(?<settings>[\w$]+),onOpenExternalUrl:(?<browser>[\w$]+),children:(?<children>[\w$]+)\}\)/;

/** The messageComponents useMemo dependencies; the new base path must join them. */
const DEPS =
  /\}\),\[(?<deps>[\w$.]+(?:,[\w$.]+)*)\]\);return\(0,(?<jsx>[\w$]+)\.jsx\)\((?<component>[\w$]+),\{className:O,fallbackText:b,resetKey:k,scope:A,/;

/** The memo comparator of MessageResponse; base path changes must re-render. */
const CMP =
  /(?<left>[\w$]+)\.onOpenExternalUrl===(?<right>[\w$]+)\.onOpenExternalUrl\);(?<component>[\w$]+)\.displayName=/;

/** The external-link branch that degrades to a span when the preview pane has no browser callback. */
const EXT =
  /(?<judge>[\w$]+)\((?<href>[\w$]+)\)&&(?<callback>[\w$]+)\?\(0,(?<jsx>[\w$]+)\.jsx\)\((?<component>[\w$]+),\{className:(?<className>[\w$]+),href:\k<href>,onOpenExternalUrl:\k<callback>,children:(?<children>[\w$]+)\}\)/;

/** MessageResponse's own open callbacks and workspace identity. */
const BH =
  /onOpenCodeViewer:(?<openViewer>[\w$]+),onOpenFileLink:(?<openFile>[\w$]+),onOpenExternalUrl:(?<external>[\w$]+),renderZCodeFileCitations:[\w$]+=!1,workspacePath:(?<workspace>[\w$]+),workspaceHomePath:(?<home>[\w$]+),workspaceIdentity:(?<identity>[\w$]+),workspaceRemoteSessionId:(?<remote>[\w$]+)/;

/** The `a` renderer map head, resolving local links through the app's resolver. */
const LINK =
  /a:\(\{children:(?<children>[\w$]+),className:(?<className>[\w$]+),href:(?<href>[\w$]+),node:(?<node>[\w$]+)\}\)=>\{let (?<decoded>[\w$]+)=typeof \k<href>==`string`\?(?<decode>[\w$]+)\(\k<href>\):``,(?<local>[\w$]+)=(?<resolve>[\w$]+)\((?<workspace>[\w$]+),(?<decoded2>[\w$]+),\{homePath:(?<home>[\w$]+)\}\);/;

/** PreviewPane: the only holder of the code-viewer callback upstream of the note preview. */
const PREVIEW_HEAD =
  /function (?<component>[\w$]+)\(\{source:[\w$]+,workspacePath:[\w$]+,onOpenBrowserUrl:[\w$]+,onOpenCodeViewer:(?<viewer>[\w$]+),/;

/** PreviewPaneContent: receives the callback from PreviewPane and passes it to MarkdownPreviewContent. */
const AQN_HEAD =
  /function (?<component>[\w$]+)\(\{source:[\w$]+,filePreview:[\w$]+,fileTooLarge:[\w$]+,filePartial:[\w$]+=!1,onOpenPartialFile:[\w$]+,[^}]*?onOpenBrowserUrl:(?<browser>[\w$]+),markdownSelectionTarget:(?<selection>[\w$]+),/;

/** The workspace service hook: the throwing `useServices` is immediately followed by it. */
const SERVICES =
  /useServices 必须在 ServiceProvider 内使用`\);return [\w$]+\}\s*function (?<hook>[\w$]+)\(\)\{return\(0,[\w$]+\.useContext\)\(/;

/**
 * Obsidian's `![[…]]` embed and `[[…]]` link syntax, plus the preview-only
 * markup the app does not understand. Streamdown only parses standard
 * markdown, so the source is normalized before it reaches the parser: media
 * embeds become images (the image renderer below turns local video and audio
 * into a player), wiki links become sentinel links the `a` renderer resolves,
 * and note previews lose frontmatter, comments, callouts and highlights.
 */
export const markdownObsidian: PatchUnit = {
  id: ID,
  title: { zh: 'Obsidian Markdown 增强', en: 'Obsidian markdown enhancements' },
  description: {
    zh: '在聊天与笔记预览里支持 Obsidian 的媒体嵌入、双链和预览语法：本地图片按笔记目录解析，视频与音频在正文播放，双链可点击打开。',
    en: 'Supports Obsidian media embeds, wiki links and preview markup in chat and note previews: local images resolve against the note directory, video and audio play in the body, and wiki links open on click.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: SETTINGS,
  apply(ctx: PatchContext): void {
    const entry = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!entry) return fail('target-missing', `${ID} needs the renderer bundle`);
    const text = ctx.text(entry);
    const symbols = ctx.symbols(entry);
    for (const name of [BASE, DOC, DOC2, WIKI]) {
      if (symbols.hasWord(name)) {
        return fail('symbol-taken', `${entry} already declares ${name}`);
      }
    }

    const head = exactlyOne(text, HEAD, 'MessageResponse normalization head');
    const h = captures(head, [
      'children',
      'wrap',
      'wrapMod',
      'settings',
      'norm',
      'react',
      'extract',
      'normArg',
      'normDep',
    ]);
    if (h.normArg !== h.children || h.normDep !== h.children) {
      return fail('anchor-mismatch', `${ID}: the normalization memo does not operate on children`, {
        children: h.children,
        arg: h.normArg,
        dep: h.normDep,
      });
    }
    const img = exactlyOne(text, IMG, 'markdown image mapping');
    const i = captures(img, ['alt', 'jsx', 'component', 'workspace', 'home', 'session', 'read']);
    const mqn = exactlyOne(text, MQN_HEAD, 'MarkdownPreviewContent head');
    const m = captures(mqn, ['component', 'sourcePath']);
    const mqnCall = exactlyOne(text, MQN_CALL, 'MarkdownPreviewContent call');
    const mc = captures(mqnCall, [
      'jsx',
      'component',
      'workspace',
      'theme',
      'settings',
      'browser',
      'children',
    ]);
    const deps = exactlyOne(text, DEPS, 'message components memo deps');
    const d = captures(deps, ['deps', 'jsx', 'component']);
    const cmp = exactlyOne(text, CMP, 'MessageResponse memo comparator');
    const c = captures(cmp, ['left', 'right', 'component']);
    const ext = exactlyOne(text, EXT, 'external link branch');
    const e = captures(ext, ['judge', 'href', 'callback', 'jsx', 'component', 'className', 'children']);
    const bh = exactlyOne(text, BH, 'MessageResponse callbacks');
    const b = captures(bh, ['openViewer', 'openFile', 'workspace', 'home', 'identity', 'remote']);
    const link = exactlyOne(text, LINK, 'markdown link mapping');
    const l = captures(link, [
      'children',
      'className',
      'href',
      'node',
      'decoded',
      'decode',
      'local',
      'resolve',
      'workspace',
      'decoded2',
      'home',
    ]);
    if (l.workspace !== b.workspace || l.home !== b.home) {
      return fail('anchor-mismatch', `${ID}: the link mapping and MessageResponse use different workspaces`, {
        link: [l.workspace, l.home],
        response: [b.workspace, b.home],
      });
    }
    const preview = exactlyOne(text, PREVIEW_HEAD, 'PreviewPane head');
    const p = captures(preview, ['viewer']);
    const aqn = exactlyOne(text, AQN_HEAD, 'PreviewPaneContent head');
    const a = captures(aqn, ['component', 'browser', 'selection']);
    const aqnCall = exactlyOne(
      text,
      new RegExp(
        `\\(0,(?<jsx>[\\w$]+)\\.jsx\\)\\(${escapeRegExp(a.component)},\\{[\\s\\S]{0,4000}?onOpenBrowserUrl:(?<browser>[\\w$]+),markdownSelectionTarget:`,
      ),
      'PreviewPane to PreviewPaneContent call',
    );
    const ac = captures(aqnCall, ['jsx', 'browser']);
    const mqnCalls = locate(
      text,
      new RegExp(
        `\\(0,(?<jsx>[\\w$]+)\\.jsx\\)\\(${escapeRegExp(m.component)},\\{((?:(?!\\}\\)).)*?onOpenBrowserUrl:[\\w$]+[^}]*?)\\}\\)`,
      ),
      'MarkdownPreviewContent calls',
      2,
    );
    const services = exactlyOne(text, SERVICES, 'workspace service hook');
    const svc = captures(services, ['hook']);

    ctx.replace(
      entry,
      head,
      `children:${h.children},markdownBasePath:${BASE}})=>{let ${h.wrap}=${h.wrapMod}||${h.settings}.wrapLongLines,` +
        `${h.norm}=(0,${h.react}.useMemo)(()=>${API}?.expand?.(${h.extract}(${h.children}),!!${BASE})` +
        `??${h.extract}(${h.children}),[${h.normDep}])`,
      'MessageResponse normalization',
    );
    ctx.replace(
      entry,
      img,
      `img:${i.alt}=>(0,${i.jsx}.jsx)(${API}?.Media??${i.component},{...${i.alt},` +
        `workspacePath:${i.workspace},workspaceHomePath:${i.home},sessionId:${i.session},` +
        `readAttachment:${i.read},markdownBasePath:${BASE}})`,
      'markdown image mapping',
    );
    ctx.replace(entry, mqn, `${mqn.text.slice(0, -2)},onOpenCodeViewer:${DOC}})`, 'preview content props');
    ctx.replace(
      entry,
      mqnCall,
      `(0,${mc.jsx}.jsx)(${mc.component},{className:\`min-w-0 break-words\`,workspacePath:${mc.workspace},` +
        `markdownBasePath:${API}?.abs?.(${m.sourcePath},${mc.workspace})??${mc.workspace},` +
        `theme:${mc.theme},codePreviewSettings:${mc.settings},onOpenExternalUrl:${mc.browser},` +
        `onOpenCodeViewer:${DOC},children:${mc.children}})`,
      'preview content call',
    );
    ctx.replace(
      entry,
      deps,
      `}),[${d.deps},${BASE}]);return(0,${d.jsx}.jsx)(${d.component},{className:O,fallbackText:b,resetKey:k,scope:A,`,
      'message components memo deps',
    );
    ctx.replace(
      entry,
      cmp,
      `${c.left}.onOpenExternalUrl===${c.right}.onOpenExternalUrl&&` +
        `${c.left}.markdownBasePath===${c.right}.markdownBasePath);${c.component}.displayName=`,
      'memo comparator',
    );
    ctx.replace(
      entry,
      ext,
      `${e.judge}(${e.href})?(0,${e.jsx}.jsx)(${e.component},{className:${e.className},` +
        `href:${e.href},onOpenExternalUrl:${e.callback}||` +
        `(${ctx.flag()}?function(u){window.zcode?.openExternal?.(u)}:void 0),children:${e.children}})`,
      'external link fallback',
    );
    ctx.replace(
      entry,
      link,
      `a:({children:${l.children},className:${l.className},href:${l.href},node:${l.node}})=>{` +
        `let ${l.decoded}=typeof ${l.href}==\`string\`?${l.decode}(${l.href}):\`\`,` +
        `${WIKI}=${API}?.wiki?.(${l.decoded}),` +
        `${l.local}=${WIKI}?null:(${API}?.resolveLink?.(${l.workspace},${l.decoded},${l.home},${BASE})` +
        `??${l.resolve}(${l.workspace},${l.decoded},{homePath:${l.home}}));` +
        `if(${WIKI})return(0,${i.jsx}.jsx)(${API}.WikiLink,{...${WIKI},className:${l.className},` +
        `children:${l.children},onOpen:${b.openViewer},onOpenFile:${b.openFile},` +
        `workspacePath:${l.workspace},workspaceIdentity:${b.identity},` +
        `workspaceRemoteSessionId:${b.remote},markdownBasePath:${BASE}});` +
        `if(${API}?.hasImage?.(${l.children})&&${l.local}){` +
        `let zcRef=${l.local},zcPath=zcRef.path,zcName=typeof zcPath===\`string\`?zcPath.split(\`/\`).pop()||zcPath:\`\`,` +
        `zcLink={path:zcPath,label:zcName,relativePath:zcName,workspacePath:${l.workspace},` +
        `workspaceIdentity:${b.identity},workspaceRemoteSessionId:${b.remote}};` +
        `return(0,${i.jsx}.jsx)(\`a\`,{href:\`#\`,className:${l.className},title:zcPath,onClick:e=>{e.preventDefault();` +
        `${b.openViewer}?${b.openViewer}(zcLink):${b.openFile}?.({type:\`file\`,title:zcName,path:zcPath,` +
        `workspacePath:${l.workspace},workspaceIdentity:${b.identity},workspaceRemoteSessionId:${b.remote}})},` +
        `children:${l.children}})}`,
      'markdown link mapping',
    );
    const aqnText = aqn.text.replace(
      `markdownSelectionTarget:${a.selection},`,
      `onOpenCodeViewer:${DOC2},markdownSelectionTarget:${a.selection},`,
    );
    if (aqnText === aqn.text) {
      return fail('anchor-shape', `${ID}: the preview content props do not carry the selection target`);
    }
    ctx.replace(entry, aqn, aqnText, 'preview pane content props');
    const aqnCallText = aqnCall.text.replace(
      `onOpenBrowserUrl:${ac.browser},markdownSelectionTarget:`,
      `onOpenBrowserUrl:${ac.browser},onOpenCodeViewer:${p.viewer},markdownSelectionTarget:`,
    );
    if (aqnCallText === aqnCall.text) {
      return fail('anchor-shape', `${ID}: the preview content call does not carry the browser callback`);
    }
    ctx.replace(entry, aqnCall, aqnCallText, 'preview pane content call');
    for (const call of mqnCalls) {
      ctx.replace(
        entry,
        call,
        `${call.text.slice(0, -2)},onOpenCodeViewer:${DOC2}})`,
        'preview content call',
      );
    }

    ctx.appendPayload(entry, 'main', {
      host: {
        react: h.react,
        jsx: i.jsx,
        useServices: svc.hook,
        resolveLink: l.resolve,
        markdownImage: i.component,
      },
    });
  },
};

/** Exactly one match: none is `anchor-missing`, several are `anchor-count`. */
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

/** Named captures as a record whose keys are known to be present. */
function captures<N extends string>(located: Located, names: readonly N[]): Record<N, string> {
  const out = {} as Record<N, string>;
  for (const name of names) {
    const value = located.groups[name];
    if (value === undefined) {
      return fail('anchor-missing', `${ID}: the anchor does not capture ${name}`);
    }
    out[name] = value;
  }
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
