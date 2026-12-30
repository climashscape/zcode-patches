import {
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_MESSAGES,
  MAX_FIELD_CHARS,
  MAX_LAST_ASSISTANT_CHARS,
  MAX_LAST_USER_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_OLDER_MESSAGE_CHARS,
  MAX_TITLE_CHARS,
  type SuggestionContext,
  type SuggestionMessage,
  type SuggestionRole,
  type SuggestionSessionOverview,
} from './protocol.js';

export interface ExtractedMessage {
  role: SuggestionRole;
  text: string;
  rowId: string;
  state: string;
}

export interface ConversationExtract {
  messages: ExtractedMessage[];
  lastKind: SuggestionRole | null;
  lastMessageId: string;
  lastText: string;
  streaming: boolean;
  title: string;
  mode: string;
  providerId: string;
  modelId: string;
  overview: SuggestionSessionOverview;
}

export interface ContextInput {
  snapshot?: unknown;
  draftMode?: boolean;
  draftConfig?: unknown;
  workspacePath?: unknown;
  locale?: string;
}

export interface BuiltSuggestionContext {
  context: SuggestionContext;
  lastMessageId: string;
  eligible: boolean;
  providerId: string;
  modelId: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function codepoints(value: string): string[] {
  return Array.from(value);
}

function clip(value: string, max: number): string {
  const points = codepoints(value);
  return points.length <= max ? value : `${points.slice(0, Math.max(0, max - 1)).join('')}…`;
}

/** Keep the conclusion of a long final assistant report, where its next-step cue lives. */
function clipHeadTail(value: string, max: number): string {
  const points = codepoints(value);
  if (points.length <= max) return value;
  const head = Math.floor(max * 0.3);
  const tail = Math.max(0, max - head - 1);
  return `${points.slice(0, head).join('')}…${points.slice(-tail).join('')}`;
}

/** Strip media payloads, file blobs and long code blocks; keep the visible prose. */
export function sanitizeMessageText(raw: string, maxChars = MAX_MESSAGE_CHARS): string {
  let value = raw.replace(/\r\n?/g, '\n');
  value = value.replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]{20,}/gi, '[附件]');
  value = value.replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]');
  value = value.replace(/<image[^>]*>/gi, '[图片]');
  value = value.replace(/```[\s\S]*?```/g, (block) => (block.length <= 220 ? block.trim() : '[代码块]'));
  value = value.split('\u0000').join('');
  value = value
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clip(value, maxChars);
}

function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  if (!trimmed) return '';
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return clip(parts[parts.length - 1] ?? '', MAX_FIELD_CHARS);
}

function normalizedMode(config: Record<string, unknown> | undefined): string {
  if (!config) return 'build';
  const mode = text(config.mode).trim().toLowerCase();
  if (config.planEnabled === true || mode === 'plan' || mode.includes('plan')) return 'plan';
  return 'build';
}

function modelOf(config: Record<string, unknown> | undefined): { providerId: string; modelId: string } {
  if (!config) return { providerId: '', modelId: '' };
  const selection = record(config.modelSelection);
  return {
    providerId: clip(text(config.provider).trim() || text(selection?.providerId).trim(), MAX_FIELD_CHARS),
    modelId: clip(text(config.model).trim() || text(selection?.modelId).trim(), MAX_FIELD_CHARS),
  };
}

export function extractConversation(snapshot: unknown): ConversationExtract {
  const root = record(snapshot);
  const rows =
    root && Array.isArray(record(root.rows)?.window) ? (record(root.rows)!.window as unknown[]) : [];
  const extracted: ExtractedMessage[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = record(rows[index]);
    if (!row) continue;
    if (row.visibility !== undefined && row.visibility !== 'visible') continue;
    const kind = row.kind;
    if (kind !== 'userInput' && kind !== 'assistantText') continue;
    const raw = text(row.text);
    const cleaned = sanitizeMessageText(raw);
    const rowId =
      typeof row.rowId === 'number' || typeof row.rowId === 'string' ? String(row.rowId) : `${kind}:${index}`;
    extracted.push({
      role: kind === 'userInput' ? 'user' : 'assistant',
      text: cleaned,
      rowId,
      state: text(row.state),
    });
  }
  const last = extracted[extracted.length - 1];
  const visible = extracted.filter((message) => message.text.length > 0);
  const messages = visible.slice(-MAX_CONTEXT_MESSAGES);
  if (last?.role === 'assistant' && !messages.some((message) => message.role === 'user')) {
    const lastUser = [...visible].reverse().find((message) => message.role === 'user');
    if (lastUser) messages.unshift(lastUser);
  }
  const meta = record(root?.meta);
  const config = record(root?.config);
  const model = modelOf(config);
  const rowWindow = record(root?.rows);
  const totalRows = typeof rowWindow?.totalCount === 'number' ? rowWindow.totalCount : undefined;
  const firstRowId = rowWindow?.firstRowId;
  const firstWindowRow = rows.length > 0 ? record(rows[0]) : undefined;
  const firstWindowRowId =
    typeof firstWindowRow?.rowId === 'number' || typeof firstWindowRow?.rowId === 'string'
      ? String(firstWindowRow.rowId)
      : undefined;
  const firstRowIdText =
    typeof firstRowId === 'number' || typeof firstRowId === 'string' ? String(firstRowId) : undefined;
  const windowAtTop =
    firstRowId === undefined ||
    firstRowId === null ||
    (firstRowIdText !== undefined && firstRowIdText === firstWindowRowId);
  const firstVisibleUser = visible.find((message) => message.role === 'user');
  const goalRecord = record(root?.goal);
  const goalObjective = clip(text(goalRecord?.objective).trim(), 180);
  const goalStatus = clip(text(goalRecord?.status).trim(), 24);
  const goal = goalObjective ? `${goalObjective}${goalStatus ? `（状态：${goalStatus}）` : ''}` : undefined;
  const planRecord = record(root?.plan);
  const planItems = Array.isArray(planRecord?.items) ? planRecord.items : [];
  const formattedPlan = planItems
    .map((item) => {
      const entry = record(item);
      const content = clip(text(entry?.content).trim(), 100);
      if (!content) return '';
      const status = text(entry?.status);
      const marker = status === 'completed' ? '✓' : status === 'inProgress' ? '▶' : '○';
      return `${marker} ${content}`;
    })
    .filter(Boolean);
  const plan =
    formattedPlan.length > 0
      ? clip(
          formattedPlan.slice(0, 6).join('；') +
            (formattedPlan.length > 6 ? `；…共 ${formattedPlan.length} 项` : ''),
          320,
        )
      : undefined;
  const overview: SuggestionSessionOverview = {
    ...(totalRows !== undefined ? { totalRows } : {}),
    ...(windowAtTop && firstVisibleUser ? { firstUserText: clip(firstVisibleUser.text, 240) } : {}),
    ...(goal ? { goal } : {}),
    ...(plan ? { plan } : {}),
    ...(last?.state ? { lastAssistantState: clip(last.state, 32) } : {}),
  };
  return {
    messages,
    lastKind: last?.role ?? null,
    lastMessageId: last?.rowId ?? '',
    lastText: last?.text ?? '',
    streaming: last?.role === 'assistant' && last.state === 'streaming',
    title: clip(text(meta?.title).trim(), MAX_TITLE_CHARS),
    mode: normalizedMode(config),
    providerId: model.providerId,
    modelId: model.modelId,
    overview,
  };
}

/** Build the bounded context and decide whether the composer is eligible for a suggestion. */
export function buildSuggestionContext(input: ContextInput): BuiltSuggestionContext {
  const locale = clip(text(input.locale).trim() || 'zh-CN', 16);
  const workspaceName = basename(text(input.workspacePath));
  const draftConfig = record(input.draftConfig);
  const draft = input.draftMode === true;

  if (draft) {
    const model = modelOf(draftConfig);
    return {
      context: {
        title: '',
        mode: normalizedMode(draftConfig),
        workspaceName,
        locale,
        messages: [],
      },
      lastMessageId: 'draft',
      eligible: true,
      providerId: model.providerId,
      modelId: model.modelId,
    };
  }

  const extracted = extractConversation(input.snapshot);
  const eligible =
    extracted.lastKind === 'assistant' && !extracted.streaming && extracted.lastText.length > 0;
  const context = buildBoundedContext({
    title: extracted.title,
    mode: extracted.mode,
    workspaceName,
    locale,
    messages: extracted.messages,
    overview: extracted.overview,
  });
  return {
    context,
    lastMessageId: extracted.lastMessageId,
    eligible,
    providerId: extracted.providerId,
    modelId: extracted.modelId,
  };
}

function buildBoundedContext(base: {
  title: string;
  mode: string;
  workspaceName: string;
  locale: string;
  messages: ExtractedMessage[];
  overview?: SuggestionSessionOverview;
}): SuggestionContext {
  const overview = base.overview && Object.keys(base.overview).length > 0 ? base.overview : undefined;
  const metadataBudget = Math.min(
    900,
    base.title.length +
      base.mode.length +
      base.workspaceName.length +
      base.locale.length +
      (overview ? JSON.stringify(overview).length : 0) +
      120,
  );
  let remaining = Math.max(600, MAX_CONTEXT_CHARS - metadataBudget);
  const selected = base.messages.slice(-MAX_CONTEXT_MESSAGES);
  const last = selected[selected.length - 1];
  const out: SuggestionMessage[] = [];
  if (!last) {
    return {
      title: base.title,
      mode: base.mode,
      workspaceName: base.workspaceName,
      locale: base.locale,
      messages: out,
      ...(overview ? { overview } : {}),
    };
  }

  // The final assistant reply gets the largest budget and keeps both its opening and
  // conclusion; the preceding user request anchors the topic. Earlier visible turns get
  // tightly capped slots so the composer still sees recent flow without dumping history.
  let lastUserIndex = -1;
  for (let index = selected.length - 2; index >= 0; index -= 1) {
    if (selected[index]?.role === 'user') {
      lastUserIndex = index;
      break;
    }
  }
  const tail: Array<{ role: SuggestionRole; text: string; at: number }> = [];
  const assistantBudget = Math.min(remaining, MAX_LAST_ASSISTANT_CHARS);
  const assistantText =
    last.role === 'assistant'
      ? clipHeadTail(last.text, assistantBudget)
      : clip(last.text, MAX_LAST_USER_CHARS);
  if (assistantText) {
    tail.push({ role: last.role, text: assistantText, at: selected.length - 1 });
    remaining -= assistantText.length;
  }
  if (lastUserIndex >= 0 && remaining > 0) {
    const userText = clip(selected[lastUserIndex]!.text, Math.min(remaining, MAX_LAST_USER_CHARS));
    if (userText) {
      tail.push({ role: 'user', text: userText, at: lastUserIndex });
      remaining -= userText.length;
    }
  }
  for (let index = selected.length - 2; index >= 0 && remaining > 0; index -= 1) {
    if (index === lastUserIndex) continue;
    const message = selected[index]!;
    const cap = Math.min(remaining, MAX_OLDER_MESSAGE_CHARS);
    const body = message.role === 'assistant' ? clipHeadTail(message.text, cap) : clip(message.text, cap);
    if (!body) continue;
    tail.push({ role: message.role, text: body, at: index });
    remaining -= body.length;
  }
  tail.sort((left, right) => left.at - right.at);
  for (const item of tail) out.push({ role: item.role, text: item.text });
  return {
    title: base.title,
    mode: base.mode,
    workspaceName: base.workspaceName,
    locale: base.locale,
    messages: out,
    ...(overview ? { overview } : {}),
  };
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
  return `{${entries.join(',')}}`;
}

function fnv1a(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Stable 64-bit fingerprint used for request dedupe and late-result rejection. */
export function fingerprint(parts: unknown): string {
  const canonical = stableStringify(parts);
  return `${fnv1a(canonical, 0x811c9dc5)}${fnv1a(canonical, 0x9e3779b9)}`;
}
