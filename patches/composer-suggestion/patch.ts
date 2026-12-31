import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { MAIN, RENDERER_CSS, RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import { COMPOSER_SUGGESTION_SETTINGS } from './settings.js';
import styles from './styles.css.js';

const ID = 'composer-suggestion';
const GLOBAL = 'globalThis.__zpSuggestion';

/** The main bundle owns a single createRequire import in the chunk next to the path helpers. */
const CREATE_REQUIRE =
  /import\{createRequire as (?<createRequire>[\w$]+)\}from"node:module";import\{dirname as [\w$]+,join as [\w$]+\}from"node:path"/;

const COMPOSER_SIGNATURE =
  /function [\w$]+\(\{statusContent:[\w$]+,queueContent:[\w$]+,snapshot:(?<snapshot>[\w$]+),selectionSourceRows:[\w$]+,inputPending:(?<inputPending>[\w$]+)=!1,lifecycle:[\w$]+,sessionId:(?<sessionId>[\w$]+)=null,[\s\S]*?draftMode:(?<draftMode>[\w$]+)=!1,draftConfig:(?<draftConfig>[\w$]+),[\s\S]*?layout:(?<layout>[\w$]+)=`stacked`,workingDurationMs:(?<workingDurationMs>[\w$]+),blockingRequestId:(?<blockingRequestId>[\w$]+)=null,disabled:(?<disabled>[\w$]+)=!1,[\s\S]*?isWebRemoteControl:(?<isWebRemoteControl>[\w$]+)=!1,workspacePath:(?<workspacePath>[\w$]+),workspaceIdentity:(?<workspaceIdentity>[\w$]+),[^}]*?remoteSessionId:(?<remoteSessionId>[\w$]+),[^}]*?modelSelectionView:(?<modelSelectionView>[\w$]+)=null,/;

const PLACEHOLDER =
  /let (?<zr>[\w$]+)=(?<layout>[\w$]+)===`inline`&&(?<canStop>[\w$]+)\?(?<workFn>[\w$]+)\((?<wd>[\w$]+),(?<intl>[\w$]+),(?<loc>[\w$]+)\):null,(?<qr>[\w$]+)=(?<sid>[\w$]+)!==null&&(?<snap>[\w$]+)===null\?``:(?<zr2>[\w$]+)\?(?<intl2>[\w$]+)\.formatMessage\(\{id:`chat\.history\.workingFor`\},\{duration:(?<zr3>[\w$]+)\}\):(?<intl3>[\w$]+)\.formatMessage\(\{id:(?<keyFn>[\w$]+)\(\{hasHistoryMessages:\((?<snap2>[\w$]+)\?\.rows\.totalCount\?\?0\)>0,isTaskProcessing:(?<pending>[\w$]+)\|\|(?<inputPending>[\w$]+)\|\|(?<canStop2>[\w$]+),compactNewTask:(?<compact>[\w$]+)\|\|(?<layout2>[\w$]+)===`inline`\}\)\}\),(?<nextVar>[\w$]+)=/;

const INPUT_REF =
  /y6t\(\{inputApiRef:(?<inputRef>[\w$]+),sessionId:[\w$]+,enabled:![\w$]+,blocked:[\w$]+\}\)/;

const LEXICAL_PLUGIN =
  /function (?<utn>[\w$]+)\(\{editorApiRef:(?<editorApiRef>[\w$]+)\}\)\{let\[[\w$]+\]=(?<useLexical>[\w$]+)\(\);return\(0,(?<react>[\w$]+)\.useEffect/;

const PLUGIN_SLOT = /\(0,(?<jsx>[\w$]+)\.jsx\)\((?<utn>[\w$]+),\{editorApiRef:(?<inputRef>[\w$]+)\}\),/;

const PLACEHOLDER_PROPS =
  /placeholder:\(0,(?<jsx>[\w$]+)\.jsx\)\(`div`,\{className:`pointer-events-none absolute left-0 top-0 \$\{[\w$]+\?`line-clamp-2`:``\} \$\{[\w$]+\(\{avoidIosInputFocusZoom:[\w$]+\}\)\} text-foreground-subtlest`,children:(?<child>[\w$]+)\}\)/;

const KEY_COMMANDS = {
  tab: /(?<tab>[\w$]+)=[\w$]+\(`KEY_TAB_COMMAND`\)/,
  escape: /(?<esc>[\w$]+)=[\w$]+\(`KEY_ESCAPE_COMMAND`\)/,
};

function anchor(text: string, pattern: RegExp, label: string): Located {
  return locate(text, pattern, label, 1)[0]!;
}

/**
 * Dynamic composer placeholder: when the local session is idle after an
 * assistant message (or in a new-task draft), ask the main process for one
 * short next-line suggestion generated from the current session context plus
 * the user's habit prompt. Tab or a click fills it as real editable text; any
 * failure, timeout, rejection or suppression falls back to the original
 * placeholder. The model request runs in the main process, outside the
 * session timeline and without touching the official plugin cache.
 */
export const composerSuggestion: PatchUnit = {
  id: ID,
  title: { zh: '输入框下一句建议', en: 'Composer next-line suggestion' },
  description: {
    zh: '输入框为空且会话空闲时，用基于当前会话上下文与习惯 prompt 生成的简短下一句建议替换 placeholder；Tab 或点击填入草稿，不自动发送，失败回退原 placeholder。默认关，实验性。',
    en: 'When the composer is empty and the session is idle, replaces the placeholder with a short next-line suggestion generated from the session context and the habit prompt; Tab or click fills the draft without sending, and failures fall back to the original placeholder. Off by default, experimental.',
  },
  targets: [MAIN, RENDERER_JS, RENDERER_CSS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.4'],
  settings: COMPOSER_SUGGESTION_SETTINGS,
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const renderer = targets[RENDERER_JS];
    if (!main) return fail('target-missing', `${ID} needs the main bundle`);
    if (!renderer) return fail('target-missing', `${ID} needs the renderer bundle`);

    const createRequire = anchor(ctx.text(main), CREATE_REQUIRE, `${ID} createRequire import`).groups
      .createRequire!;
    ctx.appendPayload(main, 'main', {
      host: { require: `${createRequire}(import.meta.url)` },
      data: {},
    });

    const text = ctx.text(renderer);
    const signature = anchor(text, COMPOSER_SIGNATURE, `${ID} composer signature`);
    const placeholder = anchor(text, PLACEHOLDER, `${ID} composer placeholder`);
    const inputRef = anchor(text, INPUT_REF, `${ID} composer input ref`);
    const lexical = anchor(text, LEXICAL_PLUGIN, `${ID} lexical api plugin`);
    const pluginSlot = anchor(text, PLUGIN_SLOT, `${ID} lexical plugin slot`);
    const placeholderProps = anchor(text, PLACEHOLDER_PROPS, `${ID} lexical placeholder props`);
    const tab = anchor(text, KEY_COMMANDS.tab, `${ID} KEY_TAB_COMMAND`);
    const escape = anchor(text, KEY_COMMANDS.escape, `${ID} KEY_ESCAPE_COMMAND`);

    const sig = signature.groups;
    const ph = placeholder.groups;
    const nextSuffix = `,${ph.nextVar}=`;
    if (!placeholder.text.endsWith(nextSuffix)) {
      return fail('anchor-shape', `${ID} placeholder anchor did not capture the following binding`);
    }
    const head = placeholder.text.slice(0, -nextSuffix.length);
    const hookProps = [
      `sessionId:${sig.sessionId}`,
      `snapshot:${sig.snapshot}`,
      `inputRef:${inputRef.groups.inputRef}`,
      `workspacePath:${sig.workspacePath}`,
      `workspaceIdentity:${sig.workspaceIdentity}`,
      `remoteSessionId:${sig.remoteSessionId}`,
      `isWebRemoteControl:${sig.isWebRemoteControl}`,
      `draftMode:${sig.draftMode}`,
      `draftConfig:${sig.draftConfig}`,
      `layout:${ph.layout}`,
      `disabled:${sig.disabled}`,
      `blockingRequestId:${sig.blockingRequestId}`,
      `inputPending:${ph.inputPending}`,
      `pending:${ph.pending}`,
      `canStop:${ph.canStop2}`,
      `fallbackPlaceholder:${ph.qr}`,
      `modelSelectionView:${sig.modelSelectionView}`,
    ].join(',');
    ctx.replace(
      renderer,
      placeholder,
      `${head};let __zpHook=${GLOBAL}?.usePlaceholder?.({${hookProps}})??null;if(__zpHook)${ph.qr}=__zpHook;let ${ph.nextVar}=`,
      `${ID} composer placeholder hook`,
    );

    ctx.insertAfter(
      renderer,
      pluginSlot,
      `(${GLOBAL}?.LexicalPlugin?(0,${pluginSlot.groups.jsx}.jsx)(${GLOBAL}.LexicalPlugin,{inputApiRef:${pluginSlot.groups.inputRef}}):null),`,
      `${ID} lexical plugin slot`,
    );

    const placeholderObject = placeholderProps.text.indexOf('{className:');
    if (placeholderObject < 0) {
      return fail('anchor-shape', `${ID} placeholder props anchor has no className object`);
    }
    const placeholderNext = `${placeholderProps.text.slice(0, placeholderObject + 1)}...${GLOBAL}?.placeholderProps?.(${placeholderProps.groups.child})??{},${placeholderProps.text.slice(placeholderObject + 1)}`;
    ctx.replace(renderer, placeholderProps, placeholderNext, `${ID} lexical placeholder props`);

    ctx.appendPayload(renderer, 'renderer', {
      host: {
        React: lexical.groups.react!,
        useLexicalComposerContext: lexical.groups.useLexical!,
        KEY_TAB_COMMAND: tab.groups.tab!,
        KEY_ESCAPE_COMMAND: escape.groups.esc!,
      },
      data: {},
    });
    ctx.appendCss(styles);
  },
};
