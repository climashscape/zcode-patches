import type { SuggestionContext } from './protocol.js';

export interface ResolvedProvider {
  providerId: string;
  modelId: string;
  apiType: string;
  baseUrl: string;
  apiKey: string;
  headers: Record<string, string>;
  supportsReasoningEffort: boolean;
}

export class ProviderError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ProviderError';
  }
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function providerRules(root: unknown, key: 'providerRules' | 'templateRules'): JsonRecord[] {
  const top = record(root);
  const config = record(top?.config) ?? top;
  const rules = record(config?.providerConfigRules);
  return list(rules?.[key])
    .map((item) => record(item))
    .filter((item): item is JsonRecord => item !== undefined);
}

function apiOf(config: JsonRecord | undefined): JsonRecord | undefined {
  return record(config?.api);
}

function accessOf(config: JsonRecord | undefined): JsonRecord | undefined {
  return record(config?.access);
}

function mergedHeaders(base: unknown, overlay: unknown): Record<string, string> {
  const output: Record<string, string> = {};
  const put = (source: unknown): void => {
    const map = record(source);
    if (!map) return;
    for (const [name, value] of Object.entries(map)) {
      if (typeof value !== 'string' || !name.trim() || /[\r\n]/.test(value) || /[\r\n]/.test(name)) {
        continue;
      }
      for (const existing of Object.keys(output)) {
        if (existing.toLowerCase() === name.trim().toLowerCase()) delete output[existing];
      }
      output[name.trim()] = value;
    }
  };
  put(base);
  put(overlay);
  return output;
}

function supportsReasoningEffort(rootRaw: unknown, providerId: string, modelId: string): boolean {
  const top = record(rootRaw);
  const config = record(top?.config) ?? top;
  const modelRules = record(config?.modelConfigRules);
  if (!modelRules) return false;
  for (const key of ['manualProviderModelRules', 'providerModelRules', 'builtinProviderModelRules']) {
    for (const item of list(modelRules[key])) {
      const rule = record(item);
      if (!rule) continue;
      if (text(rule.providerId) !== providerId || text(rule.modelId) !== modelId) continue;
      const ruleConfig = record(rule.config);
      const optionSpecs = record(ruleConfig?.optionSpecs);
      const reasoning = record(optionSpecs?.reasoningLevel);
      const map = text(reasoning?.map);
      if (map.includes('reasoning_effort')) return true;
      const values = list(reasoning?.values).map((value) => text(value));
      if (values.includes('off')) return true;
    }
  }
  return false;
}

/** Resolve the session provider from personal overlay + built-in template rule. */
export function resolveProvider(
  personalRaw: unknown,
  builtinRaw: unknown,
  providerId: string,
  modelId: string,
): ResolvedProvider {
  if (!providerId || !modelId) throw new ProviderError('provider-missing');
  const personal = providerRules(personalRaw, 'providerRules').find(
    (rule) => text(rule.providerId) === providerId,
  );
  const builtinRules = providerRules(builtinRaw, 'providerRules');
  const templateRules = providerRules(builtinRaw, 'templateRules');
  const builtinProvider = builtinRules.find((rule) => text(rule.providerId) === providerId);
  const templateId = text(personal?.templateId) || text(builtinProvider?.templateId);
  const template = templateId
    ? templateRules.find((rule) => text(rule.templateId) === templateId)
    : undefined;
  const baseConfig = record(template?.config) ?? record(builtinProvider?.config);
  const overlayConfig = record(personal?.config);
  const baseApi = apiOf(baseConfig);
  const overlayApi = apiOf(overlayConfig);
  const baseAccess = accessOf(baseConfig);
  const overlayAccess = accessOf(overlayConfig);

  const apiType = text(overlayApi?.type) || text(baseApi?.type);
  const baseUrl = text(overlayApi?.baseUrl) || text(baseApi?.baseUrl);
  const accessType = text(overlayAccess?.type) || text(baseAccess?.type) || 'api-key';
  const apiKey = text(overlayAccess?.apiKey) || text(baseAccess?.apiKey);
  if (!apiType || !baseUrl) throw new ProviderError('provider-incomplete');
  if (accessType !== 'api-key' && accessType !== 'zhipu-coding-plan-api-key') {
    throw new ProviderError('provider-unsupported-auth');
  }
  if (!apiKey) throw new ProviderError('provider-credentials-missing');
  return {
    providerId,
    modelId,
    apiType,
    baseUrl,
    apiKey,
    headers: mergedHeaders(baseApi?.headers, overlayApi?.headers),
    supportsReasoningEffort:
      supportsReasoningEffort(personalRaw, providerId, modelId) ||
      supportsReasoningEffort(builtinRaw, providerId, modelId),
  };
}

function isPrivateIpv4(host: string): boolean {
  const match = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const value = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!value.includes(':')) return false;
  if (value === '::1' || value === '::') return true;
  if (
    value.startsWith('fe80:') ||
    value.startsWith('fc') ||
    value.startsWith('fd') ||
    value.startsWith('ff')
  ) {
    return true;
  }
  if (value.startsWith('::ffff:')) return isPrivateIpv4(value.slice('::ffff:'.length));
  return false;
}

/** Only public http(s) endpoints are allowed; local/private/reserved hosts are rejected. */
export function validateEndpointUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ProviderError('endpoint-invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ProviderError('endpoint-invalid');
  if (url.username || url.password) throw new ProviderError('endpoint-invalid');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) throw new ProviderError('endpoint-invalid');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isPrivateIpv4(host) ||
    isPrivateIpv6(host)
  ) {
    throw new ProviderError('endpoint-blocked');
  }
  if (!host.includes('.') && !host.includes(':')) throw new ProviderError('endpoint-blocked');
  return url;
}

function endpointFor(apiType: string, baseUrl: string): URL {
  const base = baseUrl.replace(/\/+$/, '');
  if (apiType === 'openai-chat-completions') {
    const value = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    return validateEndpointUrl(value);
  }
  if (apiType === 'openai-responses') {
    const value = base.endsWith('/responses') ? base : `${base}/responses`;
    return validateEndpointUrl(value);
  }
  if (apiType === 'anthropic-messages') {
    if (base.endsWith('/messages')) return validateEndpointUrl(base);
    const withVersion = /\/v1$/i.test(base) ? base : `${base}/v1`;
    return validateEndpointUrl(`${withVersion}/messages`);
  }
  throw new ProviderError('provider-protocol-unsupported');
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

function setIfAbsent(headers: Record<string, string>, name: string, value: string): void {
  if (!hasHeader(headers, name)) headers[name] = value;
}

export interface BuiltProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export function buildSystemPrompt(habitPrompt: string, maxChars: number): string {
  const base = habitPrompt.trim();
  return (
    `${base}\n\n` +
    `硬性限制：只输出一行简体中文口语，不超过 ${maxChars} 个字；不要引号、编号、前缀、解释、Markdown 或句末标点；` +
    '无法确定时只输出 NONE。\n' +
    '若上下文或本条含「输出参考：X」，必须只原样输出 X，不要改写或加语气词。\n' +
    '没有输出参考时，从习惯 prompt 已有的短句里原样选最贴切的一条；无历史消息且上下文不足时只输出 NONE。'
  );
}

/** Deterministic cue from the last assistant report and title; mirrors the habit prompt triggers. */
export function contextHint(context: SuggestionContext): string | undefined {
  const lastMessage = context.messages[context.messages.length - 1];
  if (!lastMessage || lastMessage.role !== 'assistant') return undefined;
  const last = lastMessage.text;
  const title = context.title;
  if (/重启后的自动|重启后自动|退出并重新进入|等待 ZCode 退出后自动执行/.test(last)) {
    return '重启了';
  }
  if ((/提交\/推送|提交并推送/.test(last) && /还没提交|等你说了再/.test(last)) || /不需要重启/.test(last)) {
    return '提交并推送';
  }
  if (/worktree 位于|合入时主仓|rebase\/合并/.test(last)) return '提交';
  if (/同步|体检|巡检|归档|例行/.test(title) || /待决清单|无人值守|例行/.test(last)) {
    return '有什么需要我关注的吗';
  }
  if (
    /未[^。\n]{0,8}提交|未[^。\n]{0,8}commit|未[^。\n]{0,8}push|未[^。\n]{0,8}推送|没有[^。\n]{0,6}提交|没有 commit|尚未提交|还未提交|未合并|需要提交|要提交的话|提交并挂|改动仍在工作树|改动都在 worktree|改动目前未提交|改动尚未提交|改动未提交/.test(
      last,
    )
  ) {
    return '提交';
  }
  if (
    /reinstall|重装|重新拉起|退出当前 ?ZCode|退出 ZCode|退出并重新进入|重启后|重启安装|挂重启|需要重启|重启一次|再完全退出/.test(
      last,
    )
  ) {
    return '重启了';
  }
  if (/要不要|需要的话|需要我|是否需要|要我|可以吗|行吗|是否/.test(last) || /[？?]\s*$/.test(last)) {
    return '需要';
  }
  return '继续';
}

export function buildContextPrompt(context: SuggestionContext): string {
  const messages = context.messages.length
    ? context.messages
        .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.text}`)
        .join('\n')
    : '（无历史消息）';
  const hint = contextHint(context);
  const overview = context.overview;
  const overviewLines = overview
    ? [
        '会话概览：',
        ...(overview.totalRows !== undefined ? [`消息行总数：${overview.totalRows}`] : []),
        ...(overview.firstUserText ? [`最初用户需求：${overview.firstUserText}`] : []),
        ...(overview.goal ? [`目标：${overview.goal}`] : []),
        ...(overview.plan ? [`当前计划：${overview.plan}`] : []),
        ...(overview.lastAssistantState ? [`最后回复状态：${overview.lastAssistantState}`] : []),
      ]
    : [];
  return [
    '当前会话上下文：',
    `会话标题：${context.title || '（无）'}`,
    `模式：${context.mode}`,
    `工作区目录：${context.workspaceName || '（未知）'}`,
    `界面语言：${context.locale}`,
    ...overviewLines,
    ...(hint ? [`输出参考：${hint}`] : []),
    '最近消息（按时间从早到晚）：',
    messages,
  ].join('\n');
}

function isOpenCodeGoBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    const host = url.hostname.toLowerCase();
    const path = url.pathname.replace(/\/+$/, '').toLowerCase();
    return (
      (host === 'opencode.ai' || host.endsWith('.opencode.ai')) &&
      (path === '/zen/go/v1' || `${path}/`.startsWith('/inference/go/'))
    );
  } catch {
    return false;
  }
}

function sessionHeaderValue(sessionId: string | undefined): string | undefined {
  if (!sessionId) return undefined;
  let value = sessionId.trim();
  for (;;) {
    if (value.startsWith('sess_')) value = value.slice('sess_'.length);
    else if (value.startsWith('subagent_agent_')) value = value.slice('subagent_agent_'.length);
    else break;
  }
  return value && /^[\x21-\x7e]{1,160}$/.test(value) ? value : undefined;
}

export function buildProviderRequest(
  provider: ResolvedProvider,
  habitPrompt: string,
  context: SuggestionContext,
  maxChars: number,
  sessionId?: string,
): BuiltProviderRequest {
  const url = endpointFor(provider.apiType, provider.baseUrl);
  const headers: Record<string, string> = {
    ...provider.headers,
    'Content-Type': 'application/json',
  };
  const attributionSession = sessionHeaderValue(sessionId);
  if (isOpenCodeGoBaseUrl(provider.baseUrl) && attributionSession) {
    headers['x-opencode-session'] = attributionSession;
  }
  const hint = contextHint(context);
  const system =
    buildSystemPrompt(habitPrompt, maxChars) + (hint ? `\n本次输出参考：${hint}。必须只原样输出它。` : '');
  const user = buildContextPrompt(context);
  if (provider.apiType === 'anthropic-messages') {
    setIfAbsent(headers, 'anthropic-version', '2023-06-01');
    setIfAbsent(headers, 'x-api-key', provider.apiKey);
    setIfAbsent(headers, 'Authorization', `Bearer ${provider.apiKey}`);
    return {
      url: url.toString(),
      headers,
      body: JSON.stringify({
        model: provider.modelId,
        system,
        messages: [{ role: 'user', content: user }],
        max_tokens: 48,
        temperature: 0.4,
        stream: false,
      }),
    };
  }
  if (provider.apiType === 'openai-responses') {
    setIfAbsent(headers, 'Authorization', `Bearer ${provider.apiKey}`);
    return {
      url: url.toString(),
      headers,
      body: JSON.stringify({
        model: provider.modelId,
        input: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_output_tokens: 48,
        temperature: 0.4,
        stream: false,
      }),
    };
  }
  setIfAbsent(headers, 'Authorization', `Bearer ${provider.apiKey}`);
  return {
    url: url.toString(),
    headers,
    body: JSON.stringify({
      model: provider.modelId,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      stream: false,
      temperature: 0.4,
      max_tokens: 48,
      ...(provider.supportsReasoningEffort ? { reasoning_effort: 'off' } : {}),
    }),
  };
}

function textFromParts(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .map((part) => {
      const item = record(part);
      return typeof item?.text === 'string' ? item.text : '';
    })
    .filter(Boolean)
    .join('');
}

/** Pull the assistant text out of each supported non-streaming response shape. */
export function extractSuggestionText(payload: unknown): string {
  const root = record(payload);
  if (!root) return '';
  const choices = list(root.choices);
  const firstChoice = record(choices[0]);
  if (firstChoice) {
    const message = record(firstChoice.message);
    const content = textFromParts(message?.content) || textFromParts(firstChoice.text);
    if (content) return content;
  }
  const content = textFromParts(root.content);
  if (content) return content;
  if (typeof root.output_text === 'string') return root.output_text;
  for (const item of list(root.output)) {
    const output = record(item);
    const fromContent = textFromParts(output?.content);
    if (fromContent) return fromContent;
  }
  return '';
}
