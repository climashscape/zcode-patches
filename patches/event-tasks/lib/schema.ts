/**
 * Event task model, normalization and validation shared by the main process,
 * the MCP server and the renderer form. Event sources are not a fixed set:
 * each task carries its own module (inline code or an absolute .mjs path) and
 * optional JSON config; the module decides what counts as an event.
 */

export const EVENT_TASKS_UNIT = 'event-tasks';
export const EVENT_TASKS_SCHEMA_VERSION = 1;
export const EVENT_TASKS_DIR_NAME = 'event-tasks';
export const MAX_TASKS = 100;
export const MAX_RUNS_PER_TASK = 50;
export const MAX_SEEN_PER_TASK = 2000;
export const MAX_EVENTS_PER_RUN = 40;
export const MAX_DEBOUNCE_MS = 600_000;
export const MAX_PER_HOUR_LIMIT = 1000;
export const MAX_SOURCE_CODE = 200_000;
export const MAX_SOURCE_CONFIG = 65_536;
export const MAX_EVENT_ID = 512;
/** Serialized JSON length cap for an event's `data` payload. */
export const MAX_EVENT_DATA = 16_384;
/** Serialized JSON length cap for a source module's persisted detector state. */
export const MAX_DETECTOR_STATE = 131_072;

export const TASK_MODES = [
  'build',
  'plan',
  'guarded',
  'yolo',
  'auto',
  'edit',
  'acceptEdits',
  'autoEdit',
  'default',
  'dontAsk',
  'bypassPermissions',
] as const;
export type TaskMode = (typeof TASK_MODES)[number];

export type BusyPolicy = 'merge' | 'queue' | 'drop';

export interface ModelSelectionInput {
  providerId: string;
  modelId: string;
  options?: { reasoningLevel?: string };
}

export interface EventSource {
  /** Inline ESM module source. Mutually exclusive with `module`. */
  code?: string;
  /** Absolute path to a local ESM module. Mutually exclusive with `code`. */
  module?: string;
  /** Arbitrary JSON passed to the source module as `ctx.config`. */
  config?: Record<string, unknown>;
}

export interface EventTask {
  id: string;
  title: string;
  prompt: string;
  workspacePath: string;
  workspaceIdentity?: string;
  projectId?: string;
  modelSelection?: ModelSelectionInput;
  mode: TaskMode;
  enabled: boolean;
  source: EventSource;
  debounceMs: number;
  busyPolicy: BusyPolicy;
  maxPerHour: number;
  maxQueue: number;
  createdAt: number;
  updatedAt: number;
  runCount: number;
  lastRunAt?: number;
  lastStatus?: RunStatus;
  lastError?: string;
}

export type RunStatus = 'starting' | 'running' | 'succeeded' | 'failed' | 'skipped';

export interface EventBrief {
  id: string;
  summary: string;
  at: number;
  data?: Record<string, unknown>;
}

export interface RunRecord {
  id: string;
  taskId: string;
  trigger: 'event' | 'manual';
  startedAt: number;
  finishedAt?: number;
  status: RunStatus;
  skipReason?: string;
  events: EventBrief[];
  sessionId?: string;
  error?: string;
}

export interface PendingBatch {
  trigger: 'event' | 'manual';
  events: EventBrief[];
  createdAt: number;
}

export interface StoredTaskFile {
  schemaVersion: number;
  tasks: EventTask[];
}

export interface PersistedTaskState {
  seen: string[];
  detector: Record<string, unknown>;
  hourlyStarts: number[];
  runs: RunRecord[];
}

export interface StoredStateFile {
  schemaVersion: number;
  tasks: Record<string, PersistedTaskState>;
}

const BUSY_POLICIES = new Set<BusyPolicy>(['merge', 'queue', 'drop']);
const TASK_MODE_SET = new Set<string>(TASK_MODES);
let idCounter = 0;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type JsonRecordResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: 'not-object' | 'unserializable' | 'too-large' };

/**
 * Deep-copy a JSON object while enforcing a serialized size cap. Keeps module
 * supplied event data and detector state from breaking atomic persistence.
 */
export function snapshotJsonRecord(value: unknown, maxLength: number): JsonRecordResult {
  if (!isPlainObject(value)) return { ok: false, reason: 'not-object' };
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return { ok: false, reason: 'unserializable' };
  }
  if (typeof text !== 'string') return { ok: false, reason: 'unserializable' };
  if (text.length > maxLength) return { ok: false, reason: 'too-large' };
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isPlainObject(parsed)) return { ok: false, reason: 'not-object' };
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, reason: 'unserializable' };
  }
}

export function cloneJsonRecord(value: Record<string, unknown>): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(JSON.stringify(value));
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function ensureString(
  value: unknown,
  field: string,
  options: { required?: boolean; max?: number; fallback?: string } = {},
): string {
  const fallback = options.fallback ?? '';
  if (value === undefined || value === null) {
    if (options.required) throw new Error(`${field} 不能为空`);
    return fallback;
  }
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  const text = value.trim();
  if (options.required && text.length === 0) throw new Error(`${field} 不能为空`);
  const max = options.max ?? 4000;
  if (text.length > max) throw new Error(`${field} 超过最大长度 ${max}`);
  return text;
}

export function optionalString(value: unknown, field: string, max = 4000): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  const text = value.trim();
  if (text.length === 0) return undefined;
  if (text.length > max) throw new Error(`${field} 超过最大长度 ${max}`);
  return text;
}

export function ensureInteger(
  value: unknown,
  field: string,
  options: { min: number; max: number; fallback: number },
): number {
  if (value === undefined || value === null || value === '') return options.fallback;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) throw new Error(`${field} 必须是整数`);
  if (parsed < options.min || parsed > options.max) {
    throw new Error(`${field} 必须在 ${options.min} 到 ${options.max} 之间`);
  }
  return parsed;
}

export function ensureAbsolutePath(value: unknown, field: string, required = true): string | undefined {
  const text = ensureString(value, field, { required, max: 4096 });
  if (text.length === 0) return undefined;
  if (text.includes('\0')) throw new Error(`${field} 不能包含空字符`);
  if (!text.startsWith('/')) throw new Error(`${field} 必须是绝对路径`);
  return text;
}

export function normalizeModelSelection(value: unknown): ModelSelectionInput | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) throw new Error('modelSelection 必须是对象或 null');
  const providerId = optionalString(value.providerId, 'modelSelection.providerId', 300);
  const modelId = optionalString(value.modelId, 'modelSelection.modelId', 300);
  if (!providerId && !modelId) return undefined;
  if (!providerId || !modelId) throw new Error('modelSelection 需要同时提供 providerId 和 modelId');
  const options = isPlainObject(value.options) ? value.options : undefined;
  const reasoningLevel = options ? optionalString(options.reasoningLevel, 'reasoningLevel', 100) : undefined;
  return {
    providerId,
    modelId,
    ...(reasoningLevel ? { options: { reasoningLevel } } : {}),
  };
}

/** Validate an arbitrary event source definition: inline code or a module path, plus JSON config. */
export function normalizeSource(raw: unknown): EventSource {
  if (!isPlainObject(raw)) throw new Error('source 必须是对象');
  const rawCode = raw.code;
  if (rawCode !== undefined && rawCode !== null && typeof rawCode !== 'string') {
    throw new Error('source.code 必须是字符串');
  }
  const code =
    typeof rawCode === 'string' && rawCode.trim().length > 0
      ? rawCode.length > MAX_SOURCE_CODE
        ? (() => {
            throw new Error(`source.code 超过最大长度 ${MAX_SOURCE_CODE}`);
          })()
        : rawCode
      : undefined;
  const modulePath = optionalString(raw.module, 'source.module', 4096);
  if (code && modulePath) throw new Error('source.code 与 source.module 只能填写一个');
  if (!code && !modulePath) throw new Error('source 需要提供 code（内联脚本）或 module（模块绝对路径）');
  if (modulePath) {
    if (modulePath.includes('\0')) throw new Error('source.module 不能包含空字符');
    if (!modulePath.startsWith('/')) throw new Error('source.module 必须是绝对路径');
    if (modulePath.split('/').includes('..')) throw new Error('source.module 不能包含 ..');
  }
  let config: Record<string, unknown> | undefined;
  if (raw.config !== undefined && raw.config !== null) {
    if (!isPlainObject(raw.config)) throw new Error('source.config 必须是 JSON 对象');
    let serialized: string;
    try {
      serialized = JSON.stringify(raw.config);
    } catch {
      throw new Error('source.config 不能序列化为 JSON');
    }
    if (serialized.length > MAX_SOURCE_CONFIG) {
      throw new Error(`source.config 超过最大长度 ${MAX_SOURCE_CONFIG}`);
    }
    config = JSON.parse(serialized) as Record<string, unknown>;
  }
  return {
    ...(code ? { code } : {}),
    ...(modulePath ? { module: modulePath } : {}),
    ...(config && Object.keys(config).length > 0 ? { config } : {}),
  };
}

export function normalizeTaskInput(raw: unknown, existing: EventTask | undefined, now: number): EventTask {
  if (!isPlainObject(raw)) throw new Error('任务数据必须是对象');
  const promptRaw = raw.prompt === undefined ? existing?.prompt : raw.prompt;
  const prompt = ensureString(promptRaw, 'prompt', { required: true, max: 20_000 });
  const titleRaw = raw.title === undefined ? existing?.title : raw.title;
  const titleText = optionalString(titleRaw, 'title', 200);
  const title = titleText || prompt.slice(0, 40) || '未命名事件任务';
  const workspacePathRaw = raw.workspacePath === undefined ? existing?.workspacePath : raw.workspacePath;
  const workspacePath = ensureAbsolutePath(workspacePathRaw, 'workspacePath')!;
  const workspaceIdentity =
    raw.workspaceIdentity === undefined
      ? existing?.workspaceIdentity
      : optionalString(raw.workspaceIdentity, 'workspaceIdentity', 400);
  const projectId =
    raw.projectId === undefined ? existing?.projectId : optionalString(raw.projectId, 'projectId', 400);
  const source = raw.source === undefined ? existing?.source : normalizeSource(raw.source);
  if (!source) throw new Error('source 不能为空');
  const modeRaw = raw.mode === undefined ? existing?.mode : raw.mode;
  if (raw.mode !== undefined && (typeof raw.mode !== 'string' || !TASK_MODE_SET.has(raw.mode))) {
    throw new Error(`mode 只能是 ${TASK_MODES.join(' / ')}`);
  }
  const mode = typeof modeRaw === 'string' && TASK_MODE_SET.has(modeRaw) ? (modeRaw as TaskMode) : 'build';
  const busyRaw = raw.busyPolicy === undefined ? existing?.busyPolicy : raw.busyPolicy;
  if (busyRaw !== undefined && !BUSY_POLICIES.has(busyRaw as BusyPolicy)) {
    throw new Error('busyPolicy 只能是 merge / queue / drop');
  }
  const busyPolicy = (busyRaw as BusyPolicy | undefined) ?? 'merge';
  const modelSelection =
    raw.modelSelection === undefined ? existing?.modelSelection : normalizeModelSelection(raw.modelSelection);
  return {
    id: existing?.id ?? generateEventTaskId(now),
    title,
    prompt,
    workspacePath,
    ...(workspaceIdentity ? { workspaceIdentity } : {}),
    ...(projectId ? { projectId } : {}),
    ...(modelSelection ? { modelSelection } : {}),
    mode,
    enabled:
      raw.enabled === undefined
        ? (existing?.enabled ?? true)
        : typeof raw.enabled === 'boolean'
          ? raw.enabled
          : (() => {
              throw new Error('enabled 必须是布尔值');
            })(),
    source,
    debounceMs: ensureInteger(raw.debounceMs, 'debounceMs', {
      min: 0,
      max: MAX_DEBOUNCE_MS,
      fallback: existing?.debounceMs ?? 2000,
    }),
    busyPolicy,
    maxPerHour: ensureInteger(raw.maxPerHour, 'maxPerHour', {
      min: 0,
      max: MAX_PER_HOUR_LIMIT,
      fallback: existing?.maxPerHour ?? 30,
    }),
    maxQueue: ensureInteger(raw.maxQueue, 'maxQueue', {
      min: 1,
      max: 100,
      fallback: existing?.maxQueue ?? 20,
    }),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    runCount: existing?.runCount ?? 0,
    ...(existing?.lastRunAt !== undefined ? { lastRunAt: existing.lastRunAt } : {}),
    ...(existing?.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
    ...(existing?.lastError !== undefined ? { lastError: existing.lastError } : {}),
  };
}

export function normalizeStoredTask(raw: unknown): EventTask | null {
  if (!isPlainObject(raw) || typeof raw.id !== 'string' || raw.id.length === 0) return null;
  try {
    const now = typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now();
    const existing: Partial<EventTask> = {
      id: raw.id,
      ...(typeof raw.createdAt === 'number' ? { createdAt: raw.createdAt } : {}),
      ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
      ...(typeof raw.runCount === 'number' && Number.isFinite(raw.runCount)
        ? { runCount: raw.runCount }
        : {}),
      ...(typeof raw.lastRunAt === 'number' ? { lastRunAt: raw.lastRunAt } : {}),
      ...(typeof raw.lastStatus === 'string' ? { lastStatus: raw.lastStatus as RunStatus } : {}),
      ...(typeof raw.lastError === 'string' && raw.lastError ? { lastError: raw.lastError } : {}),
    };
    const task = normalizeTaskInput(raw, existing as EventTask | undefined, now);
    return { ...task, createdAt: existing.createdAt ?? now, runCount: existing.runCount ?? 0 };
  } catch {
    return null;
  }
}

export function generateEventTaskId(now = Date.now()): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  idCounter += 1;
  const random =
    typeof cryptoApi?.randomUUID === 'function' ? cryptoApi.randomUUID().slice(0, 8) : idCounter.toString(36);
  return `event-${now.toString(36)}-${random}`;
}

export function normalizeRunRecord(raw: unknown): RunRecord | null {
  if (!isPlainObject(raw) || typeof raw.id !== 'string' || typeof raw.taskId !== 'string') return null;
  const events: EventBrief[] = [];
  if (Array.isArray(raw.events)) {
    for (const item of raw.events.slice(0, MAX_EVENTS_PER_RUN)) {
      if (!isPlainObject(item)) continue;
      if (typeof item.id !== 'string' || item.id.length === 0 || typeof item.summary !== 'string') continue;
      const data = isPlainObject(item.data) ? snapshotJsonRecord(item.data, MAX_EVENT_DATA) : undefined;
      events.push({
        id: item.id.slice(0, MAX_EVENT_ID),
        summary: item.summary.slice(0, 2000),
        at: typeof item.at === 'number' ? item.at : Date.now(),
        ...(data?.ok ? { data: data.value } : {}),
      });
    }
  }
  const status = raw.status;
  if (
    status !== 'starting' &&
    status !== 'running' &&
    status !== 'succeeded' &&
    status !== 'failed' &&
    status !== 'skipped'
  ) {
    return null;
  }
  return {
    id: raw.id,
    taskId: raw.taskId,
    trigger: raw.trigger === 'manual' ? 'manual' : 'event',
    startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : Date.now(),
    ...(typeof raw.finishedAt === 'number' ? { finishedAt: raw.finishedAt } : {}),
    status,
    ...(typeof raw.skipReason === 'string' ? { skipReason: raw.skipReason } : {}),
    events,
    ...(typeof raw.sessionId === 'string' && raw.sessionId ? { sessionId: raw.sessionId } : {}),
    ...(typeof raw.error === 'string' && raw.error ? { error: raw.error.slice(0, 4000) } : {}),
  };
}

export function normalizePersistedState(raw: unknown): StoredStateFile {
  const output: StoredStateFile = { schemaVersion: EVENT_TASKS_SCHEMA_VERSION, tasks: {} };
  if (!isPlainObject(raw) || !isPlainObject(raw.tasks)) return output;
  for (const [taskId, value] of Object.entries(raw.tasks)) {
    if (taskId.length === 0 || !isPlainObject(value)) continue;
    const seen = Array.isArray(value.seen)
      ? value.seen
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.slice(0, MAX_EVENT_ID))
          .slice(-MAX_SEEN_PER_TASK)
      : [];
    const hourlyStarts = Array.isArray(value.hourlyStarts)
      ? value.hourlyStarts.filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
      : [];
    const runs: RunRecord[] = [];
    if (Array.isArray(value.runs)) {
      for (const item of value.runs.slice(0, MAX_RUNS_PER_TASK)) {
        const run = normalizeRunRecord(item);
        if (run) runs.push(run);
      }
    }
    const detector = isPlainObject(value.detector)
      ? snapshotJsonRecord(value.detector, MAX_DETECTOR_STATE)
      : undefined;
    output.tasks[taskId] = {
      seen,
      detector: detector?.ok ? detector.value : {},
      hourlyStarts,
      runs,
    };
  }
  return output;
}

/** Stable small fingerprint for event ids; crypto isn't available in every payload runtime. */
export function hashString(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function summarizeSource(source: EventSource, locale: 'zh' | 'en' = 'zh'): string {
  let base: string;
  if (source.module) {
    const name = source.module.split('/').filter(Boolean).pop() ?? source.module;
    base = locale === 'en' ? `Module: ${name}` : `模块：${name}`;
  } else {
    const firstLine =
      (source.code ?? '')
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? '';
    base =
      locale === 'en'
        ? `Inline script${firstLine ? `: ${firstLine.slice(0, 60)}` : ''}`
        : `内联脚本${firstLine ? `：${firstLine.slice(0, 60)}` : ''}`;
  }
  const keys = source.config ? Object.keys(source.config) : [];
  if (keys.length === 0) return base;
  return `${base} · ${locale === 'en' ? 'config' : '参数'} ${keys.slice(0, 6).join(', ')}`;
}
