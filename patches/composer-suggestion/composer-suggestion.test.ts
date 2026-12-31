// @vitest-environment happy-dom
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SuggestionResultPayload } from '../../src/payload-kit/bridge.js';
import { installRuntime } from '../../src/payload-kit/flags.js';
import { computeState, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import {
  buildFixture,
  clientFixture,
  MAIN,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { composerSuggestion } from './patch.js';
import { KEYS, HABIT_PROMPT } from './options.js';
import {
  buildSuggestionContext,
  extractConversation,
  fingerprint,
  sanitizeMessageText,
  stableStringify,
} from './lib/context.js';
import { validateSuggestion } from './lib/output.js';
import {
  buildContextPrompt,
  buildProviderRequest,
  contextHint,
  extractSuggestionText,
  ProviderError,
  resolveProvider,
  validateEndpointUrl,
} from './lib/provider.js';
import mainPayload from './payload/main.js';

const UNIT = 'composer-suggestion';
const MARKER = 'zcode-patches:composer-suggestion';

const RENDERER = [
  'var Q={useState(){},useRef(){},useEffect(){},useCallback(){}},$={jsx(){}},vq=(x)=>x,Lq=vq(`KEY_TAB_COMMAND`),Iq=vq(`KEY_ESCAPE_COMMAND`);',
  'var C=1,FZ=()=>``,S=1,y=``,Btn=()=>null,R5t=()=>null,Ltn=()=>null,n9t=()=>null,Onn=()=>``,Ye={formatMessage:()=>``},vK=()=>``,Xe=``,D=0,Sr=0,ct=0,qt=0,Be=1,Ft=0;',
  'function VX(){return []}',
  'function Utn({editorApiRef:e}){let[t]=VX();return(0,Q.useEffect)(()=>{},[]),null}',
  'function Ktn({placeholder:e,disabled:t=!1,submitDisabled:n=!1,allowSubmitWhenEmpty:r=!1}){let P=e?{"aria-placeholder":e,placeholder:(0,$.jsx)(`div`,{className:`pointer-events-none absolute left-0 top-0 ${C?`line-clamp-2`:``} ${FZ({avoidIosInputFocusZoom:S})} text-foreground-subtlest`,children:e})}:{placeholder:null};let F=(0,$.jsx)(n9t,{...P});return (0,$.jsx)(R5t,{children:[(0,$.jsx)(Ltn,{inputTestId:y}),(0,$.jsx)(Utn,{editorApiRef:b}),(0,$.jsx)(Btn,{disabled:t}),F]})}',
  'function Comp({statusContent:e,queueContent:t,snapshot:n,selectionSourceRows:r,inputPending:i=!1,lifecycle:a,sessionId:o=null,skillCatalogSessionId:s=o,fileMentionTaskId:c,pluginUiSessionId:l=o,draftMode:u=!1,draftConfig:d,composerDraft:f,composerDraftScopeToken:p,rootDraftScopeKey:m,stageComposerContent:h,captureComposerContentLifecycleCommit:g,captureComposerSubmissionDraftTransaction:_,updateComposerContent:v,persistComposerContent:y,replaceComposerDraft:b,submissionReady:x=!0,createSubmissionFromComposer:S,telemetryDraftConfig:C,contextHeader:w,centered:T=!1,layout:E=`stacked`,workingDurationMs:D,blockingRequestId:O=null,disabled:k=!1,modelSelectionPending:A=!1,onRetryInitialization:j,onRetryError:M,highspeedCard:N=null,highspeedActivationCardId:P=null,onHighspeedActivationApplied:F,autoFocusEnabled:I=!0,ownsKeyboardShortcut:L,smoothCaret:R,isWebRemoteControl:z=!1,workspacePath:B,workspaceIdentity:V,worktreeCwd:ee,remoteSessionId:te,modelSelectionView:ne=null,modelSelectionState:H=Pln}){',
  'let Pt=(0,Q.useRef)(null);',
  'y6t({inputApiRef:Pt,sessionId:o,enabled:!z,blocked:Ft});',
  'let Zr=E===`inline`&&Sr?vK(D,Ye,Xe):null,Qr=o!==null&&n===null?``:Zr?Ye.formatMessage({id:`chat.history.workingFor`},{duration:Zr}):Ye.formatMessage({id:Onn({hasHistoryMessages:(n?.rows.totalCount??0)>0,isTaskProcessing:ct||i||Sr,compactNewTask:qt||E===`inline`})}),$r=Ye.formatMessage({id:`chat.send`});',
  'return (0,$.jsx)(nnn,{placeholder:Be?Qr:Ye.formatMessage({id:`remote.unavailable`})});}',
].join('\n');

const MAIN_FIXTURE =
  'import{readFileSync as fB}from"node:fs";import{createRequire as lW}from"node:module";' +
  'import{dirname as hB,join as wB}from"node:path";const keep=1;\n';

function fixture(renderer = RENDERER, main = MAIN_FIXTURE): ReturnType<typeof clientFixture> {
  return withFile(withFile(clientFixture(), MAIN, main), RENDERER_JS, `${renderer}\n`);
}

const CATALOG: UnitCatalogEntry[] = [runtime, composerSuggestion].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

describe('composer-suggestion build', () => {
  it('patches main, renderer and CSS with paired markers', async () => {
    const build = await buildFixture([runtime, composerSuggestion], { only: [UNIT] }, fixture());
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    const markers = build.manifest.units.find((unit) => unit.id === UNIT)!.markers;
    expect(markers).toEqual({
      [MAIN]: 2,
      [RENDERER_JS]: 5,
      [RENDERER_CSS]: 2,
    });

    const main = build.files.get(MAIN)!;
    expect(main).toContain(`/*${MARKER}:begin*/`);
    expect(main).toContain('lW(import.meta.url)');

    const renderer = build.files.get(RENDERER_JS)!;
    expect(renderer).toContain('let __zpHook=globalThis.__zpSuggestion?.usePlaceholder?.({');
    expect(renderer).toContain('fallbackPlaceholder:Qr');
    expect(renderer).toContain(
      'globalThis.__zpSuggestion?.LexicalPlugin?(0,$.jsx)(globalThis.__zpSuggestion.LexicalPlugin,{inputApiRef:b}):null),',
    );
    expect(renderer).toContain(
      '...globalThis.__zpSuggestion?.placeholderProps?.(e)??{},className:`pointer-events-none absolute left-0 top-0',
    );
    expect(renderer).toContain('__zpSuggestion');

    const css = build.files.get(RENDERER_CSS)!;
    expect(css).toContain('html[data-zp-on~="composer-suggestion"] [data-zp-suggestion]');
    expect(css).toContain('text-overflow: ellipsis');
  });

  it('stops when anchors are missing or duplicated', async () => {
    const noMain = fixture().filter((file) => file.path !== MAIN);
    await expect(buildFixture([runtime, composerSuggestion], { only: [UNIT] }, noMain)).rejects.toMatchObject(
      {
        code: 'target-missing',
      },
    );
    const missingMainAnchor = fixture(
      RENDERER,
      'import{createRequire as lW}from"node:module";const keep=1;\n',
    );
    await expect(
      buildFixture([runtime, composerSuggestion], { only: [UNIT] }, missingMainAnchor),
    ).rejects.toMatchObject({
      code: 'anchor-missing',
    });

    const missingInputAnchor = fixture(RENDERER.replace('y6t({inputApiRef:Pt,', 'l4x({inputApiRef:Pt,'));
    await expect(
      buildFixture([runtime, composerSuggestion], { only: [UNIT] }, missingInputAnchor),
    ).rejects.toMatchObject({
      code: 'anchor-missing',
    });

    const doubled = fixture(`${RENDERER}\n${RENDERER}`);
    await expect(
      buildFixture([runtime, composerSuggestion], { only: [UNIT] }, doubled),
    ).rejects.toMatchObject({
      code: 'anchor-count',
    });
  });
});

describe('context extraction', () => {
  it('keeps the last eight messages, strips media payloads and prioritizes the last assistant', () => {
    const rows: unknown[] = [];
    for (let index = 0; index < 8; index += 1) {
      rows.push({ kind: 'userInput', text: `user ${index}`, rowId: index * 2, visibility: 'visible' });
      rows.push({
        kind: 'assistantText',
        text: `assistant ${index} ![img](data:image/png;base64,AAAA)`,
        rowId: index * 2 + 1,
        visibility: 'visible',
        state: 'complete',
      });
    }
    rows.push({ kind: 'toolCall', text: 'tool payload', rowId: 99, visibility: 'visible' });
    const snapshot = {
      meta: { title: '测试会话' },
      config: { mode: 'plan', provider: 'opencode-go-chat', model: 'deepseek-v4.1-flash' },
      control: { canStop: false, stopState: 'idle', phase: 'completedSuccess' },
      goal: { objective: '完成计划', status: 'active' },
      plan: {
        items: [
          { content: '第一步', status: 'inProgress' },
          { content: '第二步', status: 'pending' },
        ],
      },
      rows: { window: rows, totalCount: rows.length, firstRowId: 0 },
    };
    const built = buildSuggestionContext({
      snapshot,
      workspacePath: '/home/me/work/project-a',
      locale: 'zh-CN',
    });
    expect(built.eligible).toBe(true);
    expect(built.context.mode).toBe('plan');
    expect(built.context.title).toBe('测试会话');
    expect(built.context.workspaceName).toBe('project-a');
    expect(built.context.messages).toHaveLength(8);
    expect(built.context.messages[0]?.role).toBe('user');
    expect(built.context.messages.at(-1)?.role).toBe('assistant');
    expect(built.context.messages.at(-1)?.text).not.toContain('data:image');
    expect(built.context.messages.at(-1)?.text).toContain('[图片]');
    expect(built.context.overview).toMatchObject({
      totalRows: rows.length,
      firstUserText: 'user 0',
      goal: '完成计划（状态：active）',
      plan: '▶ 第一步；○ 第二步',
      lastAssistantState: 'complete',
    });
    expect(sanitizeMessageText('说明\n```ts\nconst secret = 1;\n```\n结束')).toBe(
      '说明\n```ts\nconst secret = 1;\n```\n结束',
    );
    expect(sanitizeMessageText(`说明\n\`\`\`\n${'x'.repeat(250)}\n\`\`\`\n结束`)).toBe(
      '说明\n[代码块]\n结束',
    );
    expect(built.providerId).toBe('opencode-go-chat');
    expect(built.modelId).toBe('deepseek-v4.1-flash');

    const extract = extractConversation(snapshot);
    expect(extract.lastKind).toBe('assistant');
    expect(extract.streaming).toBe(false);
    expect(extract.lastMessageId).toBe('15');
  });

  it('marks streaming or user-last conversations ineligible and caps total context', () => {
    const streaming = buildSuggestionContext({
      snapshot: {
        rows: {
          window: [
            { kind: 'userInput', text: 'hi', rowId: 1 },
            { kind: 'assistantText', text: 'lo', rowId: 2, state: 'streaming' },
          ],
        },
      },
    });
    expect(streaming.eligible).toBe(false);

    const long = Array.from({ length: 8 }, (_, index) => ({
      kind: index % 2 === 0 ? 'userInput' : 'assistantText',
      text: `${index}:${'字'.repeat(900)}`,
      rowId: index + 1,
      state: 'complete',
    }));
    const huge = buildSuggestionContext({
      snapshot: { rows: { window: long }, config: { mode: 'build', provider: 'p', model: 'm' } },
      workspacePath: '/tmp/ws',
    });
    const total =
      huge.context.messages.reduce((sum, message) => sum + message.text.length, 0) +
      huge.context.title.length +
      huge.context.mode.length +
      huge.context.workspaceName.length +
      huge.context.locale.length;
    expect(total).toBeLessThanOrEqual(4000);
    expect(huge.context.messages.at(-1)?.text.length).toBeGreaterThan(800);
  });

  it('builds a draft context without messages and returns stable fingerprints', () => {
    const built = buildSuggestionContext({
      draftMode: true,
      draftConfig: { mode: 'build', provider: 'opencode-go-chat', model: 'deepseek-v4.1-flash' },
      workspacePath: '/home/me/work/project-b/',
      locale: 'en-US',
    });
    expect(built.eligible).toBe(true);
    expect(built.context.messages).toEqual([]);
    expect(built.lastMessageId).toBe('draft');
    expect(built.providerId).toBe('opencode-go-chat');
    expect(fingerprint(built.context)).toBe(fingerprint(built.context));
    expect(fingerprint(built.context)).not.toBe(fingerprint({ ...built.context, title: 'x' }));
    expect(stableStringify({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
  });
});

describe('suggestion output validation', () => {
  it('accepts short single-line text after stripping quotes and whitespace', () => {
    expect(validateSuggestion('  “提交并推送”  ', { maxChars: 24 })).toEqual({
      ok: true,
      value: '提交并推送',
    });
    expect(validateSuggestion('继续', { maxChars: 24, fallbackPlaceholder: '继续' })).toEqual({
      ok: false,
      reason: 'equals-placeholder',
    });
  });

  it('rejects NONE, multiline, lists, explanations and overlong text', () => {
    expect(validateSuggestion('NONE', { maxChars: 24 })).toMatchObject({ ok: false, reason: 'none' });
    expect(validateSuggestion('继续\n看下结果', { maxChars: 24 })).toMatchObject({
      ok: false,
      reason: 'multiline',
    });
    expect(validateSuggestion('- 继续', { maxChars: 24 })).toMatchObject({ ok: false, reason: 'format' });
    expect(validateSuggestion('建议：继续', { maxChars: 24 })).toMatchObject({
      ok: false,
      reason: 'format',
    });
    expect(validateSuggestion('这一句话特别特别特别特别特别特别特别长', { maxChars: 10 })).toMatchObject({
      ok: false,
      reason: 'too-long',
    });
    expect(validateSuggestion('', { maxChars: 24 })).toMatchObject({ ok: false, reason: 'empty' });
  });
});

describe('provider resolution', () => {
  const personal = {
    schemaVersion: 1,
    config: {
      providerConfigRules: {
        providerRules: [
          {
            providerId: 'opencode-go-chat',
            templateId: 'opencode-go-chat',
            enabled: true,
            config: { access: { type: 'api-key', apiKey: 'test-key' } },
          },
        ],
      },
      modelConfigRules: {
        manualProviderModelRules: [
          {
            providerId: 'opencode-go-chat',
            modelId: 'deepseek-v4.1-flash',
            config: {
              enabled: true,
              optionSpecs: {
                reasoningLevel: {
                  values: ['low', 'high', 'max'],
                  map: '{"reasoning_effort": reasoningLevel}',
                },
              },
            },
          },
        ],
      },
    },
  };
  const builtin = {
    schemaVersion: 1,
    config: {
      providerConfigRules: {
        providerRules: [],
        templateRules: [
          {
            templateId: 'opencode-go-chat',
            config: {
              api: { type: 'openai-chat-completions', baseUrl: 'https://opencode.ai/zen/go/v1' },
              access: { type: 'api-key' },
            },
          },
        ],
      },
    },
  };

  it('merges the personal api key with the built-in template endpoint', () => {
    const provider = resolveProvider(personal, builtin, 'opencode-go-chat', 'deepseek-v4.1-flash');
    expect(provider.apiType).toBe('openai-chat-completions');
    expect(provider.apiKey).toBe('test-key');
    const request = buildProviderRequest(
      provider,
      HABIT_PROMPT,
      {
        title: '',
        mode: 'build',
        workspaceName: 'ws',
        locale: 'zh-CN',
        messages: [],
      },
      24,
      'sess_abc123',
    );
    expect(request.url).toBe('https://opencode.ai/zen/go/v1/chat/completions');
    expect(request.headers.Authorization).toBe('Bearer test-key');
    expect(request.headers['x-opencode-session']).toBe('abc123');
    const body = JSON.parse(request.body) as Record<string, unknown>;
    expect(body.model).toBe('deepseek-v4.1-flash');
    expect(body.max_tokens).toBe(48);
    expect(body.temperature).toBe(0.4);
    expect(body.stream).toBe(false);
    expect(body.reasoning_effort).toBe('off');
    expect(String((body.messages as Array<{ content: string }>)[0]?.content)).toContain('硬性限制');
  });

  it('supports Anthropic headers and rejects local/private endpoints', () => {
    const anthropic = resolveProvider(
      {
        config: {
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'a',
                config: {
                  api: { type: 'anthropic-messages', baseUrl: 'https://api.example.com/api' },
                  access: { type: 'api-key', apiKey: 'k' },
                },
              },
            ],
          },
        },
      },
      null,
      'a',
      'm',
    );
    const request = buildProviderRequest(
      anthropic,
      'p',
      { title: '', mode: 'plan', workspaceName: '', locale: 'zh-CN', messages: [] },
      24,
    );
    expect(request.url).toBe('https://api.example.com/api/v1/messages');
    expect(request.headers['x-api-key']).toBe('k');
    expect(request.headers['anthropic-version']).toBe('2023-06-01');
    expect(() => validateEndpointUrl('http://localhost:8080/v1')).toThrow(ProviderError);
    expect(() => validateEndpointUrl('http://192.168.1.2/v1')).toThrow(ProviderError);
    expect(() => validateEndpointUrl('ftp://example.com/v1')).toThrow(ProviderError);
    expect(() => resolveProvider(personal, builtin, 'missing', 'm')).toThrow(ProviderError);
  });

  it('derives a deterministic output hint from the last assistant report', () => {
    const base = {
      title: '',
      mode: 'build',
      workspaceName: 'ws',
      locale: 'zh-CN',
    };
    expect(
      contextHint({
        ...base,
        messages: [{ role: 'assistant', text: '改动目前未提交、未推送。' }],
      }),
    ).toBe('提交');
    expect(
      contextHint({
        ...base,
        title: '同步审计完成',
        messages: [{ role: 'assistant', text: '待决清单：无。' }],
      }),
    ).toBe('有什么需要我关注的吗');
    expect(
      contextHint({
        ...base,
        messages: [{ role: 'assistant', text: '重启后的自动重装已经完成并验收。' }],
      }),
    ).toBe('重启了');
    expect(
      contextHint({
        ...base,
        messages: [{ role: 'assistant', text: '告诉我要不要继续查？' }],
      }),
    ).toBe('需要');
    expect(
      contextHint({
        ...base,
        messages: [{ role: 'assistant', text: '已完成。' }],
      }),
    ).toBe('继续');
    expect(contextHint({ ...base, messages: [] })).toBeUndefined();
    expect(
      buildContextPrompt({
        ...base,
        messages: [{ role: 'assistant', text: '改动目前未提交、未推送。' }],
      }),
    ).toContain('输出参考：提交');
  });

  it('extracts text from chat, Anthropic and Responses payloads', () => {
    expect(extractSuggestionText({ choices: [{ message: { content: '继续' } }] })).toBe('继续');
    expect(extractSuggestionText({ content: [{ type: 'text', text: '看下结果' }] })).toBe('看下结果');
    expect(extractSuggestionText({ output_text: '提交了吗' })).toBe('提交了吗');
    expect(extractSuggestionText({ output: [{ content: [{ text: '好了' }] }] })).toBe('好了');
  });
});

describe('main payload', () => {
  let dir: string | undefined;
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    delete (globalThis as { __zcodePatches?: unknown }).__zcodePatches;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function setup(home: string, fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const results: SuggestionResultPayload[] = [];
    const sender = {
      id: 7,
      getURL: () => 'file:///app/out/renderer/index.html',
      isDestroyed: () => false,
      send: (channel: string, payload: SuggestionResultPayload) => {
        if (channel === 'zp:suggestion-result') results.push(payload);
      },
    };
    const electron = {
      ipcMain: {
        handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
          handlers.set(channel, listener);
        },
      },
      net: { fetch: vi.fn(fetchImpl) },
      app: { getAppPath: () => join(home, 'resources', 'app.asar') },
    };
    const nodeModules = new Map<string, unknown>([
      ['electron', electron],
      ['node:fs', nodeFs],
      ['node:path', nodePath],
      ['node:os', nodeOs],
    ]);
    mainPayload({ require: <T>(id: string) => nodeModules.get(id) as T }, {});
    return { handlers, results, electron, sender };
  }

  it('requests the current session provider, validates output and pushes a result', async () => {
    dir = mkdtempSync(join(tmpdir(), 'zp-composer-suggestion-'));
    const dataDir = join(dir, 'data');
    const resources = join(dir, 'resources');
    mkdirSync(join(dataDir, 'v2'), { recursive: true });
    mkdirSync(join(resources, 'config', 'provider'), { recursive: true });
    writeFileSync(
      join(dataDir, 'v2', 'provider_config.json'),
      JSON.stringify({
        schemaVersion: 1,
        config: {
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'opencode-go-chat',
                templateId: 'opencode-go-chat',
                enabled: true,
                config: { access: { type: 'api-key', apiKey: 'main-test-key' } },
              },
            ],
          },
        },
      }),
    );
    writeFileSync(
      join(resources, 'config', 'provider', 'zcode-builtin.json'),
      JSON.stringify({
        schemaVersion: 1,
        config: {
          providerConfigRules: {
            providerRules: [],
            templateRules: [
              {
                templateId: 'opencode-go-chat',
                config: {
                  api: { type: 'openai-chat-completions', baseUrl: 'https://opencode.ai/zen/go/v1' },
                  access: { type: 'api-key' },
                },
              },
            ],
          },
        },
      }),
    );
    process.env.ZCODE_DATA_DIR = dataDir;
    process.env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE = join(
      resources,
      'config',
      'provider',
      'zcode-builtin.json',
    );
    process.env.ZCODE_PATCHES_HOME = join(dir, 'cache');

    const state = computeState(
      { [UNIT]: true },
      {
        [KEYS.enabled]: true,
        [KEYS.habitPrompt]: '测试习惯',
        [KEYS.maxChars]: 24,
        [KEYS.timeoutMs]: 1000,
        [KEYS.debounceMs]: 600,
      },
      CATALOG,
    );
    installRuntime('test', CATALOG, state);
    const { handlers, results, electron, sender } = setup(dir, () =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ choices: [{ message: { content: '“继续”' } }] })),
      } as unknown as Response),
    );
    const handler = handlers.get('zp:suggestion-request')!;
    const ack = handler(
      { sender },
      {
        requestId: 'r1',
        sessionId: 'sess-1',
        contextHash: 'hash-1',
        lastMessageId: '12',
        fallbackPlaceholder: '提出后续修改要求',
        providerId: 'opencode-go-chat',
        modelId: 'deepseek-v4.1-flash',
        context: { title: '', mode: 'build', workspaceName: 'ws', locale: 'zh-CN', messages: [] },
      },
    );
    expect(ack).toEqual({ accepted: true, requestId: 'r1' });
    await vi.waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]).toMatchObject({
      requestId: 'r1',
      sessionId: 'sess-1',
      contextHash: 'hash-1',
      status: 'ok',
      suggestion: '继续',
    });
    const call = (electron.net.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(call[0]).toBe('https://opencode.ai/zen/go/v1/chat/completions');
    expect((call[1].headers as Record<string, string>).Authorization).toBe('Bearer main-test-key');
    if (typeof call[1].body !== 'string') throw new Error('request body is not a string');
    const body = JSON.parse(call[1].body) as { temperature: number; max_tokens: number };
    expect(body.temperature).toBe(0.4);
    expect(body.max_tokens).toBe(48);
  });

  it('returns rejected for NONE and refuses malformed or disabled requests', async () => {
    dir = mkdtempSync(join(tmpdir(), 'zp-composer-suggestion-'));
    const dataDir = join(dir, 'data');
    const resources = join(dir, 'resources');
    mkdirSync(join(dataDir, 'v2'), { recursive: true });
    mkdirSync(join(resources, 'config', 'provider'), { recursive: true });
    writeFileSync(
      join(dataDir, 'v2', 'provider_config.json'),
      JSON.stringify({
        config: {
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'p',
                config: {
                  api: { type: 'openai-chat-completions', baseUrl: 'https://example.com/v1' },
                  access: { type: 'api-key', apiKey: 'k' },
                },
              },
            ],
          },
        },
      }),
    );
    process.env.ZCODE_DATA_DIR = dataDir;
    process.env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE = join(
      resources,
      'config',
      'provider',
      'zcode-builtin.json',
    );
    process.env.ZCODE_PATCHES_HOME = join(dir, 'cache');
    const baseValues = {
      [KEYS.enabled]: true,
      [KEYS.habitPrompt]: 'p',
      [KEYS.maxChars]: 24,
      [KEYS.timeoutMs]: 1000,
      [KEYS.debounceMs]: 600,
    };
    installRuntime('test', CATALOG, computeState({ [UNIT]: true }, baseValues, CATALOG));
    const { handlers, results, sender } = setup(dir, () =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ choices: [{ message: { content: 'NONE' } }] })),
      } as unknown as Response),
    );
    const handler = handlers.get('zp:suggestion-request')!;
    expect(handler({ sender }, { requestId: 'bad' })).toEqual({ accepted: false, reason: 'malformed' });
    handler(
      { sender },
      {
        requestId: 'r2',
        sessionId: 's',
        contextHash: 'h',
        lastMessageId: '1',
        fallbackPlaceholder: '',
        providerId: 'p',
        modelId: 'm',
        context: { title: '', mode: 'build', workspaceName: '', locale: 'zh-CN', messages: [] },
      },
    );
    await vi.waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]?.status).toBe('rejected');
    expect(results[0]?.reason).toBe('none');

    installRuntime(
      'test',
      CATALOG,
      computeState({ [UNIT]: true }, { ...baseValues, [KEYS.enabled]: false }, CATALOG),
    );
    expect(
      handler(
        { sender },
        {
          requestId: 'r3',
          sessionId: 's',
          contextHash: 'h',
          lastMessageId: '1',
          fallbackPlaceholder: '',
          providerId: 'p',
          modelId: 'm',
          context: { title: '', mode: 'build', workspaceName: '', locale: 'zh-CN', messages: [] },
        },
      ),
    ).toEqual({ accepted: false, reason: 'disabled' });
  });
});
