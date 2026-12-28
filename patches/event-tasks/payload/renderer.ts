/**
 * Renderer UI for event tasks: adds an "Event tasks" tab beside the scheduled
 * tasks tabs in the Automations page and renders its own list, editor and run
 * history without touching the host React tree. Event sources are arbitrary
 * per-task modules; there is no preset source type picker.
 */

import { flag } from '../../../src/payload-kit/flags.js';
import { currentLocale } from '../../../src/payload-kit/i18n.js';
import type {
  EventModelOption,
  EventModelsResult,
  EventProviderOption,
  EventTaskChanged,
  EventTaskStatus,
} from '../lib/ipc.js';
import {
  EVENT_TASKS_UNIT,
  MAX_DEBOUNCE_MS,
  MAX_PER_HOUR_LIMIT,
  summarizeSource,
  type BusyPolicy,
  type EventTask,
  type RunRecord,
  type RunStatus,
  type TaskMode,
} from '../lib/schema.js';

interface EventTasksBridge {
  list(): Promise<{ enabled: boolean; tasks: EventTask[] }>;
  create(input: unknown): Promise<{ task: EventTask }>;
  update(taskId: string, input: unknown): Promise<{ task: EventTask }>;
  remove(taskId: string): Promise<{ deleted: boolean }>;
  setEnabled(taskId: string, enabled: boolean): Promise<{ task: EventTask }>;
  runNow(taskId: string): Promise<{ started: boolean; runId?: string; queued?: boolean }>;
  runs(taskId: string, limit?: number): Promise<{ runs: RunRecord[] }>;
  clearSeen(taskId: string): Promise<{ ok: boolean }>;
  models(): Promise<EventModelsResult>;
  status(): Promise<EventTaskStatus>;
  onChanged(listener: (payload: EventTaskChanged) => void): () => void;
}

type Screen =
  | { kind: 'list' }
  | { kind: 'form'; mode: 'create' | 'edit'; taskId?: string; draft: FormDraft }
  | { kind: 'history'; taskId: string };

interface FormDraft {
  title: string;
  prompt: string;
  workspacePath: string;
  initialWorkspacePath: string;
  workspaceIdentity: string;
  projectId: string;
  sourceMode: 'code' | 'module';
  sourceCode: string;
  sourceModule: string;
  sourceConfig: string;
  debounceMs: string;
  busyPolicy: BusyPolicy;
  maxPerHour: string;
  maxQueue: string;
  mode: TaskMode;
  enabled: boolean;
  providerId: string;
  modelId: string;
  reasoningLevel: string;
}

const DEFAULT_SOURCE_CODE = `// 在这里定义“什么算一件事发生”。ctx 提供 emit/getState/setState/isSeen/markSeen/onExternalEvent/config/log/reportError/now。
// 下面只是空模板：可以自由使用任何 Node ESM 能力（fs、net、child_process、fetch 等）。
export default function createSource(ctx) {
  return {
    start() {},
    stop() {},
  };
}`;

const ROOT_SELECTOR = '[data-automations-content][data-zp-event-workspace]';
const VIEW_ATTR = 'data-zp-event-view';
const PANEL_ATTR = 'data-zp-event-panel';
const TABBAR_ATTR = 'data-zp-event-tabbar';

let root: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let eventViewActive = false;
let wasActive = false;
let currentScreen: Screen = { kind: 'list' };
let tasks: EventTask[] = [];
const runsByTask: Record<string, RunRecord[]> = {};
let modelsResult: EventModelsResult | null = null;
let modelsLoading = false;
let modelsAttempted = false;
let notice = '';
let errorText = '';
let formError = '';
let formTouched = false;
let busy = false;
let pendingDeleteId: string | null = null;
let pendingDeleteTimer: number | undefined;
let unsubscribeChanges: (() => void) | null = null;
let renderScheduled = false;
let refreshScheduled = false;
let scanScheduled = false;
const tabHandlers = new WeakSet<HTMLElement>();
let zh = true;

function pick(zhText: string, enText: string): string {
  return zh ? zhText : enText;
}

function bridge(): EventTasksBridge | undefined {
  return (window as unknown as { zcodeEventTasks?: EventTasksBridge }).zcodeEventTasks;
}

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: {
    className?: string;
    text?: string;
    attrs?: Record<string, string>;
    testid?: string;
  } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.testid) node.setAttribute('data-testid', options.testid);
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) node.setAttribute(key, value);
  }
  return node;
}

function makeButton(
  label: string,
  className: string,
  onClick: () => void,
  testid?: string,
): HTMLButtonElement {
  const button = make('button', { className, text: label, ...(testid ? { testid } : {}) });
  button.type = 'button';
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return button;
}

function formatTime(timestamp: number | undefined): string {
  if (!timestamp) return '—';
  try {
    return new Date(timestamp).toLocaleString(zh ? 'zh-CN' : 'en-US', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return new Date(timestamp).toISOString();
  }
}

function statusLabel(status: RunStatus | undefined): string {
  switch (status) {
    case 'starting':
      return pick('排队启动', 'Starting');
    case 'running':
      return pick('运行中', 'Running');
    case 'succeeded':
      return pick('成功', 'Succeeded');
    case 'failed':
      return pick('失败', 'Failed');
    case 'skipped':
      return pick('已跳过', 'Skipped');
    default:
      return pick('未运行', 'Never run');
  }
}

function modeLabel(mode: TaskMode): string {
  switch (mode) {
    case 'default':
      return pick('默认（default）', 'Default (default)');
    case 'build':
      return pick('构建（build）', 'Build (build)');
    case 'edit':
      return pick('编辑（edit）', 'Edit (edit)');
    case 'plan':
      return pick('计划（plan）', 'Plan (plan)');
    case 'guarded':
      return pick('受保护（guarded）', 'Guarded (guarded)');
    case 'yolo':
      return pick('完全访问（yolo）', 'Full access (yolo)');
    default:
      return mode;
  }
}

const PRIMARY_MODES: TaskMode[] = ['default', 'build', 'edit', 'plan', 'guarded', 'yolo'];

function modeOptions(current: TaskMode): TaskMode[] {
  return PRIMARY_MODES.includes(current) ? PRIMARY_MODES : [...PRIMARY_MODES, current];
}

function busyPolicyLabel(policy: BusyPolicy): string {
  switch (policy) {
    case 'merge':
      return pick('合并', 'Merge');
    case 'queue':
      return pick('排队', 'Queue');
    case 'drop':
      return pick('丢弃', 'Drop');
  }
}

function modelLabel(task: EventTask): string {
  const selection = task.modelSelection;
  if (!selection) return pick('项目默认模型', 'Project default');
  const level = selection.options?.reasoningLevel;
  return `${selection.providerId}/${selection.modelId}${level ? ` · ${level}` : ''}`;
}

function showNotice(message: string): void {
  notice = message;
  errorText = '';
  scheduleRender();
  window.setTimeout(() => {
    if (notice === message) {
      notice = '';
      scheduleRender();
    }
  }, 5000);
}

function showError(message: string): void {
  errorText = message;
  notice = '';
  scheduleRender();
}

function scheduleRender(): void {
  if (renderScheduled) return;
  renderScheduled = true;
  window.setTimeout(() => {
    renderScheduled = false;
    renderPanel();
  }, 20);
}

function scheduleRefresh(delay = 150): void {
  if (refreshScheduled) return;
  refreshScheduled = true;
  window.setTimeout(() => {
    refreshScheduled = false;
    void refreshData();
  }, delay);
}

async function refreshData(): Promise<void> {
  const api = bridge();
  if (!api) return;
  try {
    const result = await api.list();
    tasks = Array.isArray(result.tasks) ? result.tasks : [];
    if (errorText) errorText = '';
    if (currentScreen.kind === 'history') {
      try {
        const history = await api.runs(currentScreen.taskId);
        runsByTask[currentScreen.taskId] = history.runs;
      } catch {
        runsByTask[currentScreen.taskId] = runsByTask[currentScreen.taskId] ?? [];
      }
      scheduleRender();
    } else if (currentScreen.kind === 'list') {
      scheduleRender();
    }
  } catch (error) {
    errorText = error instanceof Error ? error.message : String(error);
    if (currentScreen.kind !== 'form') scheduleRender();
  }
}

async function ensureModels(force = false): Promise<void> {
  if (modelsLoading || (modelsAttempted && !force)) return;
  const api = bridge();
  if (!api) return;
  modelsLoading = true;
  modelsAttempted = true;
  try {
    modelsResult = await api.models();
  } catch (error) {
    modelsResult = { providers: [], error: error instanceof Error ? error.message : String(error) };
  } finally {
    modelsLoading = false;
    if (currentScreen.kind === 'form' && !formTouched) scheduleRender();
  }
}

function emptyDraft(workspacePath: string, workspaceIdentity: string): FormDraft {
  return {
    title: '',
    prompt: '',
    workspacePath,
    initialWorkspacePath: workspacePath,
    workspaceIdentity,
    projectId: '',
    sourceMode: 'code',
    sourceCode: DEFAULT_SOURCE_CODE,
    sourceModule: '',
    sourceConfig: '',
    debounceMs: '2000',
    busyPolicy: 'merge',
    maxPerHour: '30',
    maxQueue: '20',
    mode: 'build',
    enabled: true,
    providerId: '',
    modelId: '',
    reasoningLevel: '',
  };
}

function draftFromTask(task: EventTask): FormDraft {
  return {
    ...emptyDraft(task.workspacePath, task.workspaceIdentity ?? ''),
    title: task.title,
    prompt: task.prompt,
    projectId: task.projectId ?? '',
    sourceMode: task.source.module ? 'module' : 'code',
    sourceCode: task.source.code ?? DEFAULT_SOURCE_CODE,
    sourceModule: task.source.module ?? '',
    sourceConfig: task.source.config ? JSON.stringify(task.source.config, null, 2) : '',
    debounceMs: String(task.debounceMs),
    busyPolicy: task.busyPolicy,
    maxPerHour: String(task.maxPerHour),
    maxQueue: String(task.maxQueue),
    mode: task.mode,
    enabled: task.enabled,
    providerId: task.modelSelection?.providerId ?? '',
    modelId: task.modelSelection?.modelId ?? '',
    reasoningLevel: task.modelSelection?.options?.reasoningLevel ?? '',
  };
}

function openList(): void {
  currentScreen = { kind: 'list' };
  formError = '';
  scheduleRender();
}

function openForm(mode: 'create' | 'edit', task?: EventTask): void {
  const draft = task
    ? draftFromTask(task)
    : emptyDraft(
        root?.getAttribute('data-zp-event-workspace') ?? '',
        root?.getAttribute('data-zp-event-workspace-identity') ?? '',
      );
  currentScreen = { kind: 'form', mode, ...(task ? { taskId: task.id } : {}), draft };
  formError = '';
  formTouched = false;
  if (!modelsAttempted || modelsResult?.error) void ensureModels(true);
  scheduleRender();
}

function openHistory(taskId: string): void {
  currentScreen = { kind: 'history', taskId };
  scheduleRender();
  const api = bridge();
  if (api) {
    void api
      .runs(taskId)
      .then((result) => {
        runsByTask[taskId] = result.runs;
        scheduleRender();
      })
      .catch((error: unknown) => {
        showError(error instanceof Error ? error.message : String(error));
      });
  }
}

function buildSourceInput(draft: FormDraft): Record<string, unknown> {
  let config: Record<string, unknown> | undefined;
  if (draft.sourceConfig.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft.sourceConfig);
    } catch {
      throw new Error(pick('事件源参数必须是合法 JSON', 'Source config must be valid JSON'));
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(pick('事件源参数必须是 JSON 对象', 'Source config must be a JSON object'));
    }
    config = parsed as Record<string, unknown>;
  }
  if (draft.sourceMode === 'module') {
    const modulePath = draft.sourceModule.trim();
    if (!modulePath) throw new Error(pick('请填写事件源模块路径', 'Source module path is required'));
    if (!modulePath.startsWith('/')) {
      throw new Error(pick('事件源模块路径必须是绝对路径', 'Source module path must be absolute'));
    }
    if (modulePath.split('/').includes('..')) {
      throw new Error(pick('事件源模块路径不能包含 ..', 'Source module path must not contain ..'));
    }
    return { module: modulePath, ...(config ? { config } : {}) };
  }
  const code = draft.sourceCode.trim();
  if (!code) throw new Error(pick('请填写事件源脚本', 'Source script is required'));
  return { code, ...(config ? { config } : {}) };
}

function parseIntField(value: string, label: string, options: { min: number; max: number }): number {
  const text = value.trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(pick(`${label} 必须是非负整数`, `${label} must be a non-negative integer`));
  }
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < options.min || parsed > options.max) {
    throw new Error(
      pick(
        `${label} 必须在 ${options.min} 到 ${options.max} 之间`,
        `${label} must be between ${options.min} and ${options.max}`,
      ),
    );
  }
  return parsed;
}

async function submitForm(draft: FormDraft, mode: 'create' | 'edit', taskId?: string): Promise<void> {
  const api = bridge();
  if (!api) return;
  formError = '';
  try {
    if (!draft.prompt.trim()) throw new Error(pick('任务内容不能为空', 'Task prompt is required'));
    if (!draft.workspacePath.trim())
      throw new Error(pick('工作区路径不能为空', 'Workspace path is required'));
    const source = buildSourceInput(draft);
    if (draft.providerId && !draft.modelId) {
      throw new Error(pick('请选择模型', 'Choose a model'));
    }
    if (!draft.providerId && draft.modelId) {
      throw new Error(pick('请选择模型供应商', 'Choose a provider'));
    }
    const workspacePath = draft.workspacePath.trim();
    const workspaceChanged = workspacePath !== draft.initialWorkspacePath.trim();
    const workspaceIdentity =
      !workspaceChanged && draft.workspaceIdentity.trim() ? draft.workspaceIdentity.trim() : null;
    const projectId = !workspaceChanged && draft.projectId.trim() ? draft.projectId.trim() : null;
    const debounceMs = parseIntField(draft.debounceMs, pick('防抖', 'Debounce'), {
      min: 0,
      max: MAX_DEBOUNCE_MS,
    });
    const maxPerHour = parseIntField(draft.maxPerHour, pick('每小时上限', 'Hourly cap'), {
      min: 0,
      max: MAX_PER_HOUR_LIMIT,
    });
    const maxQueue = parseIntField(draft.maxQueue, pick('排队上限', 'Queue limit'), {
      min: 1,
      max: 100,
    });
    const input: Record<string, unknown> = {
      title: draft.title.trim(),
      prompt: draft.prompt,
      workspacePath,
      workspaceIdentity,
      projectId,
      source,
      debounceMs,
      busyPolicy: draft.busyPolicy,
      maxPerHour,
      maxQueue,
      mode: draft.mode,
      enabled: draft.enabled,
      ...(draft.providerId && draft.modelId
        ? {
            modelSelection: {
              providerId: draft.providerId,
              modelId: draft.modelId,
              ...(draft.reasoningLevel ? { options: { reasoningLevel: draft.reasoningLevel } } : {}),
            },
          }
        : { modelSelection: null }),
    };
    busy = true;
    scheduleRender();
    if (mode === 'create') {
      await api.create(input);
      showNotice(pick('事件任务已创建', 'Event task created'));
    } else if (taskId) {
      await api.update(taskId, input);
      showNotice(pick('事件任务已保存', 'Event task saved'));
    }
    await refreshData();
    openList();
  } catch (error) {
    formError = error instanceof Error ? error.message : String(error);
    scheduleRender();
  } finally {
    busy = false;
    scheduleRender();
  }
}

function renderTaskCard(task: EventTask): HTMLElement {
  const card = make('div', {
    className: 'zpe-card',
    testid: 'event-task-card',
    attrs: { 'data-task-id': task.id },
  });
  const head = make('div', { className: 'zpe-card-head' });
  const titleWrap = make('div', { className: 'zpe-card-title-wrap' });
  titleWrap.append(
    make('span', {
      className: 'zpe-card-title',
      text: task.title || pick('未命名事件任务', 'Untitled event task'),
    }),
    make('span', {
      className: `zpe-badge ${task.enabled ? 'is-on' : 'is-off'}`,
      text: task.enabled ? pick('已启用', 'Enabled') : pick('已停用', 'Disabled'),
    }),
  );
  const switchButton = makeButton(
    task.enabled ? pick('停用', 'Disable') : pick('启用', 'Enable'),
    'zpe-btn zpe-btn-sm',
    () => {
      void bridge()
        ?.setEnabled(task.id, !task.enabled)
        .then(() => refreshData())
        .catch((error: unknown) => showError(error instanceof Error ? error.message : String(error)));
    },
    'event-task-toggle',
  );
  head.append(titleWrap, switchButton);

  const prompt = make('p', {
    className: 'zpe-card-prompt',
    text: task.prompt.length > 180 ? `${task.prompt.slice(0, 180)}…` : task.prompt,
  });
  const meta = make('div', { className: 'zpe-card-meta' });
  const metaItems = [
    pick(`事件源：${summarizeSource(task.source, 'zh')}`, `Source: ${summarizeSource(task.source, 'en')}`),
    pick(`工作区：${task.workspacePath}`, `Workspace: ${task.workspacePath}`),
    pick(
      `模型：${modelLabel(task)} · 权限：${modeLabel(task.mode)}`,
      `Model: ${modelLabel(task)} · Mode: ${modeLabel(task.mode)}`,
    ),
    pick(
      `防抖：${task.debounceMs}ms · 忙时：${busyPolicyLabel(task.busyPolicy)} · 每小时上限：${task.maxPerHour || '不限'}`,
      `Debounce: ${task.debounceMs}ms · Busy: ${busyPolicyLabel(task.busyPolicy)} · Hourly cap: ${task.maxPerHour || 'off'}`,
    ),
  ];
  for (const text of metaItems) {
    meta.append(make('span', { className: 'zpe-meta-item', text }));
  }
  const state = make('div', { className: 'zpe-card-state' });
  state.append(
    make('span', {
      className: 'zpe-status',
      text: statusLabel(task.lastStatus),
      attrs: { 'data-status': task.lastStatus ?? 'idle' },
    }),
    make('span', {
      className: 'zpe-meta-item',
      text: pick(
        `已运行 ${task.runCount} 次${task.lastRunAt ? ` · ${formatTime(task.lastRunAt)}` : ''}`,
        `Runs: ${task.runCount}${task.lastRunAt ? ` · ${formatTime(task.lastRunAt)}` : ''}`,
      ),
    }),
  );
  if (task.lastError) {
    state.append(make('span', { className: 'zpe-inline-error', text: task.lastError }));
  }

  const actions = make('div', { className: 'zpe-card-actions' });
  const api = bridge();
  actions.append(
    makeButton(
      pick('立即运行', 'Run now'),
      'zpe-btn zpe-btn-sm',
      () => {
        if (!api) return;
        void api
          .runNow(task.id)
          .then((result) => {
            showNotice(
              result.started
                ? pick('已启动运行', 'Run started')
                : result.queued
                  ? pick('已加入排队', 'Queued')
                  : pick('未能运行（队列已满）', 'Not started (queue is full)'),
            );
            void refreshData();
          })
          .catch((error: unknown) => showError(error instanceof Error ? error.message : String(error)));
      },
      'event-task-run',
    ),
    makeButton(
      pick('历史', 'History'),
      'zpe-btn zpe-btn-sm',
      () => openHistory(task.id),
      'event-task-history',
    ),
    makeButton(pick('编辑', 'Edit'), 'zpe-btn zpe-btn-sm', () => openForm('edit', task), 'event-task-edit'),
    makeButton(
      pendingDeleteId === task.id ? pick('确认删除', 'Confirm delete') : pick('删除', 'Delete'),
      `zpe-btn zpe-btn-sm ${pendingDeleteId === task.id ? 'zpe-btn-danger' : ''}`,
      () => {
        if (pendingDeleteId !== task.id) {
          pendingDeleteId = task.id;
          if (pendingDeleteTimer !== undefined) window.clearTimeout(pendingDeleteTimer);
          pendingDeleteTimer = window.setTimeout(() => {
            pendingDeleteId = null;
            pendingDeleteTimer = undefined;
            scheduleRender();
          }, 4000);
          scheduleRender();
          return;
        }
        pendingDeleteId = null;
        if (pendingDeleteTimer !== undefined) window.clearTimeout(pendingDeleteTimer);
        pendingDeleteTimer = undefined;
        void api
          ?.remove(task.id)
          .then(() => {
            showNotice(pick('事件任务已删除', 'Event task deleted'));
            void refreshData();
          })
          .catch((error: unknown) => showError(error instanceof Error ? error.message : String(error)));
      },
      'event-task-delete',
    ),
  );

  card.append(head, prompt, meta, state, actions);
  return card;
}

function renderList(container: HTMLElement): void {
  const toolbar = make('div', { className: 'zpe-toolbar' });
  const summary = make('span', {
    className: 'zpe-muted',
    text: pick(`共 ${tasks.length} 个事件任务`, `${tasks.length} event task${tasks.length === 1 ? '' : 's'}`),
  });
  toolbar.append(
    summary,
    makeButton(
      pick('刷新', 'Refresh'),
      'zpe-btn zpe-btn-sm',
      () => void refreshData(),
      'event-tasks-refresh',
    ),
    makeButton(
      pick('新建事件任务', 'New event task'),
      'zpe-btn zpe-btn-primary',
      () => openForm('create'),
      'event-tasks-create',
    ),
  );
  container.append(toolbar);
  if (notice) container.append(make('div', { className: 'zpe-notice', text: notice }));
  if (errorText) container.append(make('div', { className: 'zpe-error', text: errorText }));

  if (tasks.length === 0) {
    const empty = make('div', { className: 'zpe-empty' });
    empty.append(
      make('p', { text: pick('还没有事件任务', 'No event tasks yet') }),
      make('p', {
        className: 'zpe-muted',
        text: pick(
          '点击「新建事件任务」手动创建，或在对话中让 agent 用 event_task_* 工具创建、修改。每个任务用自己的事件源模块定义什么算一件事发生。',
          'Create one here, or ask the agent in chat to create or edit tasks with the event_task_* tools. Each task defines what counts as an event with its own source module.',
        ),
      }),
      makeButton(
        pick('新建事件任务', 'New event task'),
        'zpe-btn zpe-btn-primary',
        () => openForm('create'),
        'event-tasks-empty-create',
      ),
    );
    container.append(empty);
    return;
  }

  const list = make('div', { className: 'zpe-list', testid: 'event-tasks-list' });
  for (const task of tasks) list.append(renderTaskCard(task));
  container.append(list);
}

function buildField(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const wrapper = make('label', { className: 'zpe-field' });
  wrapper.append(make('span', { className: 'zpe-field-label', text: label }), control);
  if (hint) wrapper.append(make('span', { className: 'zpe-field-hint', text: hint }));
  return wrapper;
}

function inputValue(
  setter: (value: string) => void,
  options: { type?: string; placeholder?: string; testid?: string; multiline?: boolean; rows?: number } = {},
): HTMLInputElement | HTMLTextAreaElement {
  if (options.multiline) {
    const area = make('textarea', {
      className: 'zpe-input zpe-textarea',
      attrs: {
        rows: String(options.rows ?? 4),
        ...(options.placeholder ? { placeholder: options.placeholder } : {}),
      },
      ...(options.testid ? { testid: options.testid } : {}),
    });
    area.addEventListener('input', () => {
      formTouched = true;
      setter(area.value);
    });
    return area;
  }
  const input = make('input', {
    className: 'zpe-input',
    attrs: {
      type: options.type ?? 'text',
      ...(options.placeholder ? { placeholder: options.placeholder } : {}),
    },
    ...(options.testid ? { testid: options.testid } : {}),
  });
  input.addEventListener('input', () => {
    formTouched = true;
    setter(input.value);
  });
  return input;
}

function selectValue(
  options: Array<{ value: string; label: string }>,
  value: string,
  setter: (value: string) => void,
  testid?: string,
): HTMLSelectElement {
  const select = make('select', {
    className: 'zpe-select',
    ...(testid ? { testid } : {}),
  });
  for (const option of options) {
    const node = make('option', { text: option.label, attrs: { value: option.value } });
    if (option.value === value) node.selected = true;
    select.append(node);
  }
  select.addEventListener('change', () => {
    formTouched = true;
    setter(select.value);
  });
  return select;
}

function renderSourceFields(
  draft: FormDraft,
  setDraft: (next: FormDraft) => void,
  updateDraft: (patch: Partial<FormDraft>) => void,
): HTMLElement {
  const box = make('div', { className: 'zpe-trigger-fields' });
  const modeSelect = selectValue(
    [
      { value: 'code', label: pick('内联脚本（写入任务）', 'Inline script (stored in task)') },
      { value: 'module', label: pick('模块文件（绝对路径）', 'Module file (absolute path)') },
    ],
    draft.sourceMode,
    (value) => {
      formTouched = true;
      setDraft({ ...draft, sourceMode: value === 'module' ? 'module' : 'code' });
    },
    'event-source-mode',
  );
  box.append(buildField(pick('事件源存放方式', 'Source location'), modeSelect));

  if (draft.sourceMode === 'module') {
    const moduleInput = inputValue((value) => updateDraft({ sourceModule: value }), {
      placeholder: '/absolute/path/to/source.mjs',
      testid: 'event-form-source-module',
    });
    moduleInput.value = draft.sourceModule;
    box.append(
      buildField(
        pick('事件源模块路径', 'Source module path'),
        moduleInput,
        pick(
          '本地 ESM 模块（默认导出初始化函数）；修改文件后会自动重启事件源。',
          'Local ESM module (default export receives ctx); editing the file restarts the source automatically.',
        ),
      ),
    );
  } else {
    const codeInput = inputValue((value) => updateDraft({ sourceCode: value }), {
      multiline: true,
      rows: 14,
      placeholder: DEFAULT_SOURCE_CODE,
      testid: 'event-form-source-code',
    });
    codeInput.value = draft.sourceCode;
    box.append(
      buildField(
        pick('事件源脚本（ESM 模块）', 'Source script (ESM module)'),
        codeInput,
        pick(
          '默认导出工厂函数 (ctx) => ({ start?, stop? })。ctx.emit({id, summary, data}) 上报事件；ctx.getState/setState 持久化私有状态；ctx.isSeen/markSeen 管理已看；ctx.onExternalEvent 接收外部事件；ctx.config 是下方参数。',
          'Default export factory (ctx) => ({ start?, stop? }). ctx.emit({id, summary, data}) emits events; ctx.getState/setState persists private state; ctx.isSeen/markSeen tracks seen ids; ctx.onExternalEvent receives external events; ctx.config is the JSON below.',
        ),
      ),
    );
  }

  const configInput = inputValue((value) => updateDraft({ sourceConfig: value }), {
    multiline: true,
    placeholder: pick('{"key": "value"}', '{"key": "value"}'),
    testid: 'event-form-source-config',
  });
  configInput.value = draft.sourceConfig;
  box.append(
    buildField(
      pick('事件源参数（JSON，可选）', 'Source config (JSON, optional)'),
      configInput,
      pick('原样作为 ctx.config 传给事件源模块。', 'Passed verbatim as ctx.config to the source module.'),
    ),
  );

  box.append(
    make('p', {
      className: 'zpe-field-hint',
      text: pick(
        '事件源没有预设类型：收到邮件、微信消息、文件变化、系统通知、外部信号、定时查询等都由模块自己实现，可在对话中让 agent 调用 event_task_source_guide 查看契约与示例代码。',
        'There are no preset event kinds: mail, WeChat, file changes, notifications, external signals, periodic checks and anything else are all implemented by the module. Ask the agent to call event_task_source_guide for the contract and example snippets.',
      ),
    }),
  );
  return box;
}

function defaultReasoningLevelOf(model: EventModelOption | undefined): string {
  if (!model) return '';
  return model.defaultReasoningLevel ?? model.reasoningLevels[model.reasoningLevels.length - 1] ?? '';
}

function manualModelFields(
  draft: FormDraft,
  updateDraft: (patch: Partial<FormDraft>) => void,
  showProvider: boolean,
): HTMLElement {
  const row = make('div', { className: 'zpe-inline-fields' });
  if (showProvider) {
    const providerInput = inputValue((value) => updateDraft({ providerId: value }), {
      placeholder: 'providerId',
      testid: 'event-model-provider-text',
    });
    providerInput.value = draft.providerId;
    row.append(providerInput);
  }
  const modelInput = inputValue((value) => updateDraft({ modelId: value }), {
    placeholder: 'modelId',
    testid: 'event-model-id-text',
  });
  modelInput.value = draft.modelId;
  const levelInput = inputValue((value) => updateDraft({ reasoningLevel: value }), {
    placeholder: pick('思考档位（可选）', 'reasoning level (optional)'),
  });
  levelInput.value = draft.reasoningLevel;
  row.append(modelInput, levelInput);
  return row;
}

function renderModelFields(
  draft: FormDraft,
  setDraft: (next: FormDraft) => void,
  updateDraft: (patch: Partial<FormDraft>) => void,
): HTMLElement {
  const box = make('div', { className: 'zpe-model-fields' });
  const providers: EventProviderOption[] = modelsResult?.providers ?? [];
  if (providers.length > 0) {
    const providerKnown = providers.some((item) => item.providerId === draft.providerId);
    const providerSelect = selectValue(
      [
        { value: '', label: pick('跟随项目默认模型', 'Follow project default') },
        ...providers.map((provider) => ({
          value: provider.providerId,
          label: provider.providerName
            ? `${provider.providerName} (${provider.providerId})`
            : provider.providerId,
        })),
        ...(draft.providerId && !providerKnown
          ? [{ value: draft.providerId, label: `${draft.providerId}${pick('（当前）', ' (current)')}` }]
          : []),
      ],
      draft.providerId,
      (value) => {
        const provider = providers.find((item) => item.providerId === value);
        const firstModel = provider?.models[0];
        setDraft({
          ...draft,
          providerId: value,
          modelId: value ? (provider ? (firstModel?.modelId ?? '') : draft.modelId) : '',
          reasoningLevel: value
            ? provider
              ? defaultReasoningLevelOf(firstModel)
              : draft.reasoningLevel
            : '',
        });
      },
      'event-model-provider',
    );
    box.append(buildField(pick('模型供应商', 'Model provider'), providerSelect));
    const provider = providers.find((item) => item.providerId === draft.providerId);
    if (provider) {
      const models = provider.models;
      const modelKnown = models.some((item) => item.modelId === draft.modelId);
      const modelSelect = selectValue(
        [
          ...models.map((model) => ({ value: model.modelId, label: model.modelId })),
          ...(draft.modelId && !modelKnown
            ? [{ value: draft.modelId, label: `${draft.modelId}${pick('（当前）', ' (current)')}` }]
            : []),
        ],
        draft.modelId,
        (value) => {
          const model = models.find((item) => item.modelId === value);
          setDraft({
            ...draft,
            modelId: value,
            reasoningLevel: defaultReasoningLevelOf(model),
          });
        },
        'event-model-id',
      );
      box.append(buildField(pick('模型', 'Model'), modelSelect));
      const model = models.find((item) => item.modelId === draft.modelId);
      if (model && model.reasoningLevels.length > 0) {
        const levelKnown = !draft.reasoningLevel || model.reasoningLevels.includes(draft.reasoningLevel);
        const levelSelect = selectValue(
          [
            { value: '', label: pick('默认档位', 'Default level') },
            ...model.reasoningLevels.map((level) => ({ value: level, label: level })),
            ...(!levelKnown
              ? [
                  {
                    value: draft.reasoningLevel,
                    label: `${draft.reasoningLevel}${pick('（当前，模型已不支持）', ' (current, unsupported)')}`,
                  },
                ]
              : []),
          ],
          draft.reasoningLevel,
          (value) => setDraft({ ...draft, reasoningLevel: value }),
          'event-model-level',
        );
        box.append(buildField(pick('思考档位', 'Reasoning level'), levelSelect));
      }
    } else if (draft.providerId) {
      box.append(
        make('p', {
          className: 'zpe-field-hint',
          text: pick(
            '模型列表中没有这个供应商的详情，可手动填写模型与思考档位。',
            'This provider is not in the model list; enter the model and reasoning level manually.',
          ),
        }),
        manualModelFields(draft, updateDraft, false),
      );
    }
  } else {
    box.append(
      make('p', {
        className: 'zpe-field-hint',
        text: modelsLoading
          ? pick('正在读取模型列表…', 'Loading models…')
          : pick(
              `无法读取模型列表${modelsResult?.error ? `（${modelsResult.error}）` : ''}，可手动填写 providerId / modelId，留空则跟随项目默认模型。`,
              `Could not load models${modelsResult?.error ? ` (${modelsResult.error})` : ''}. Enter providerId / modelId manually, or leave blank to follow the project default.`,
            ),
      }),
    );
    box.append(manualModelFields(draft, updateDraft, true));
  }
  return box;
}

function renderForm(container: HTMLElement, screen: Extract<Screen, { kind: 'form' }>): void {
  const draft = screen.draft;
  const setDraft = (next: FormDraft): void => {
    screen.draft = next;
    formTouched = true;
    scheduleRender();
  };
  const updateDraft = (patch: Partial<FormDraft>): void => {
    Object.assign(screen.draft, patch);
    formTouched = true;
  };
  const header = make('div', { className: 'zpe-screen-head' });
  header.append(
    makeButton(pick('← 返回', '← Back'), 'zpe-btn zpe-btn-sm', () => openList()),
    make('h3', {
      className: 'zpe-section-title',
      text:
        screen.mode === 'create'
          ? pick('新建事件任务', 'New event task')
          : pick('编辑事件任务', 'Edit event task'),
    }),
  );
  container.append(header);
  if (formError) container.append(make('div', { className: 'zpe-error', text: formError }));

  const form = make('div', { className: 'zpe-form', testid: 'event-tasks-form' });

  const title = inputValue(
    (value) => {
      screen.draft.title = value;
    },
    {
      placeholder: pick('例如：邮件来了就整理待办', 'e.g. Triage incoming mail'),
      testid: 'event-form-title',
    },
  );
  title.value = draft.title;
  form.append(buildField(pick('标题', 'Title'), title));

  const prompt = inputValue(
    (value) => {
      screen.draft.prompt = value;
    },
    {
      multiline: true,
      placeholder: pick(
        '事件发生时，在新会话里要做什么？事件详情会自动附在指令后面。',
        'What should the new conversation do when the event fires? Event details are appended automatically.',
      ),
      testid: 'event-form-prompt',
    },
  );
  prompt.value = draft.prompt;
  form.append(buildField(pick('任务内容', 'Task prompt'), prompt));

  const workspace = inputValue(
    (value) => {
      screen.draft.workspacePath = value;
    },
    { placeholder: '/absolute/workspace/path', testid: 'event-form-workspace' },
  );
  workspace.value = draft.workspacePath;
  form.append(
    buildField(
      pick('工作区路径', 'Workspace path'),
      workspace,
      pick('事件触发后在该工作区新建会话', 'The event creates a new conversation in this workspace'),
    ),
  );

  const sourceBox = make('div', { className: 'zpe-form-section' });
  sourceBox.append(
    make('h4', { className: 'zpe-form-section-title', text: pick('事件定义', 'Event definition') }),
    renderSourceFields(draft, setDraft, updateDraft),
  );
  form.append(sourceBox);

  const behavior = make('div', { className: 'zpe-form-section' });
  behavior.append(
    make('h4', { className: 'zpe-form-section-title', text: pick('触发控制', 'Trigger control') }),
  );
  const behaviorRow = make('div', { className: 'zpe-inline-fields' });
  const debounce = inputValue(
    (value) => {
      screen.draft.debounceMs = value;
    },
    { type: 'number', placeholder: '2000', testid: 'event-form-debounce' },
  );
  debounce.value = draft.debounceMs;
  behaviorRow.append(
    buildField(
      pick('防抖（毫秒）', 'Debounce (ms)'),
      debounce,
      pick(
        `0 – ${MAX_DEBOUNCE_MS}，窗口内多次事件合并处理`,
        `0–${MAX_DEBOUNCE_MS}; events in the window are merged`,
      ),
    ),
  );
  const busySelect = selectValue(
    (['merge', 'queue', 'drop'] as BusyPolicy[]).map((value) => ({ value, label: busyPolicyLabel(value) })),
    draft.busyPolicy,
    (value) => {
      screen.draft.busyPolicy = value as BusyPolicy;
      formTouched = true;
    },
    'event-form-busy',
  );
  behaviorRow.append(buildField(pick('忙时策略', 'When busy'), busySelect));
  const maxPerHour = inputValue(
    (value) => {
      screen.draft.maxPerHour = value;
    },
    { type: 'number', placeholder: '30', testid: 'event-form-max-per-hour' },
  );
  maxPerHour.value = draft.maxPerHour;
  behaviorRow.append(
    buildField(pick('每小时上限', 'Hourly cap'), maxPerHour, pick('0 表示不限制', '0 = unlimited')),
  );
  const maxQueue = inputValue(
    (value) => {
      screen.draft.maxQueue = value;
    },
    { type: 'number', placeholder: '20' },
  );
  maxQueue.value = draft.maxQueue;
  behaviorRow.append(buildField(pick('排队上限', 'Queue limit'), maxQueue));
  behavior.append(behaviorRow);
  form.append(behavior);

  const modelSection = make('div', { className: 'zpe-form-section' });
  modelSection.append(
    make('h4', { className: 'zpe-form-section-title', text: pick('模型与权限', 'Model & permissions') }),
    renderModelFields(draft, setDraft, updateDraft),
  );
  const modeSelect = selectValue(
    modeOptions(draft.mode).map((value) => ({
      value,
      label: modeLabel(value),
    })),
    draft.mode,
    (value) => {
      screen.draft.mode = value as TaskMode;
      formTouched = true;
    },
    'event-form-mode',
  );
  modelSection.append(buildField(pick('权限模式', 'Permission mode'), modeSelect));
  const enabledLabel = make('label', { className: 'zpe-checkbox' });
  const enabledBox = make('input', { attrs: { type: 'checkbox' }, testid: 'event-form-enabled' });
  enabledBox.checked = draft.enabled;
  enabledBox.addEventListener('change', () => {
    screen.draft.enabled = enabledBox.checked;
    formTouched = true;
  });
  enabledLabel.append(
    enabledBox,
    make('span', {
      text: screen.mode === 'create' ? pick('创建后立即启用', 'Enabled') : pick('启用', 'Enabled'),
    }),
  );
  modelSection.append(enabledLabel);
  form.append(modelSection);

  const footer = make('div', { className: 'zpe-form-footer' });
  footer.append(
    makeButton(pick('取消', 'Cancel'), 'zpe-btn', () => openList(), 'event-form-cancel'),
    makeButton(
      busy ? pick('保存中…', 'Saving…') : pick('保存', 'Save'),
      'zpe-btn zpe-btn-primary',
      () => {
        if (!busy) void submitForm(screen.draft, screen.mode, screen.taskId);
      },
      'event-form-submit',
    ),
  );
  form.append(footer);
  container.append(form);
}

function renderHistory(container: HTMLElement, taskId: string): void {
  const task = tasks.find((item) => item.id === taskId);
  const header = make('div', { className: 'zpe-screen-head' });
  header.append(
    makeButton(pick('← 返回', '← Back'), 'zpe-btn zpe-btn-sm', () => openList()),
    make('h3', {
      className: 'zpe-section-title',
      text: pick(`运行历史${task ? `：${task.title}` : ''}`, `Run history${task ? `: ${task.title}` : ''}`),
    }),
    makeButton(
      pick('清除已看事件', 'Clear seen events'),
      'zpe-btn zpe-btn-sm',
      () => {
        void bridge()
          ?.clearSeen(taskId)
          .then(() => {
            showNotice(pick('已清除已看事件记录', 'Seen event memory cleared'));
            void refreshData();
          })
          .catch((error: unknown) => showError(error instanceof Error ? error.message : String(error)));
      },
      'event-history-clear-seen',
    ),
  );
  container.append(header);
  if (notice) container.append(make('div', { className: 'zpe-notice', text: notice }));
  if (errorText) container.append(make('div', { className: 'zpe-error', text: errorText }));
  const runs = runsByTask[taskId] ?? [];
  if (runs.length === 0) {
    container.append(
      make('div', { className: 'zpe-empty', text: pick('还没有运行记录。', 'No runs recorded yet.') }),
    );
    return;
  }
  const list = make('div', { className: 'zpe-history-list' });
  for (const run of runs) {
    const item = make('div', { className: 'zpe-history-item' });
    const head = make('div', { className: 'zpe-history-head' });
    head.append(
      make('span', {
        className: 'zpe-status',
        text: statusLabel(run.status),
        attrs: { 'data-status': run.status },
      }),
      make('span', {
        className: 'zpe-meta-item',
        text: `${run.trigger === 'manual' ? pick('手动', 'Manual') : pick('事件', 'Event')} · ${formatTime(run.startedAt)}`,
      }),
      ...(run.finishedAt
        ? [
            make('span', {
              className: 'zpe-meta-item',
              text: pick(
                `耗时 ${Math.max(0, Math.round((run.finishedAt - run.startedAt) / 1000))} 秒`,
                `${Math.max(0, Math.round((run.finishedAt - run.startedAt) / 1000))}s`,
              ),
            }),
          ]
        : []),
    );
    item.append(head);
    if (run.skipReason) {
      item.append(
        make('div', {
          className: 'zpe-inline-error',
          text: `${pick('跳过原因', 'Skipped')}: ${run.skipReason}`,
        }),
      );
    }
    if (run.error) {
      item.append(make('div', { className: 'zpe-inline-error', text: run.error }));
    }
    if (run.events.length > 0) {
      const events = make('ul', { className: 'zpe-event-list' });
      for (const event of run.events.slice(0, 6)) {
        events.append(make('li', { text: `${formatTime(event.at)} ${event.summary}` }));
      }
      if (run.events.length > 6) {
        events.append(
          make('li', {
            className: 'zpe-muted',
            text: pick(`另有 ${run.events.length - 6} 条事件`, `${run.events.length - 6} more events`),
          }),
        );
      }
      item.append(events);
    }
    if (run.sessionId) {
      const session = makeButton(
        `${pick('复制会话 ID', 'Copy session ID')}: ${run.sessionId}`,
        'zpe-btn zpe-btn-sm',
        () => {
          void navigator.clipboard?.writeText(run.sessionId ?? '').then(
            () => showNotice(pick('会话 ID 已复制', 'Session ID copied')),
            () => showError(pick('复制失败', 'Copy failed')),
          );
        },
      );
      item.append(session);
    }
    list.append(item);
  }
  container.append(list);
}

function renderPanel(): void {
  if (!panel || !root) return;
  const active = flag(EVENT_TASKS_UNIT, false);
  if (!active) {
    panel.replaceChildren();
    root.removeAttribute(VIEW_ATTR);
    return;
  }
  panel.replaceChildren();
  const head = make('div', { className: 'zpe-head' });
  const title = make('div', { className: 'zpe-head-title' });
  title.append(
    make('h2', { text: pick('事件任务', 'Event tasks') }),
    make('p', {
      className: 'zpe-muted',
      text: pick(
        '每个任务自带事件源模块，自己定义什么算一件事发生；事件发生后就按设定开一个对话去处理，并记住看过的事件不重复触发。',
        'Each task carries its own event source module defining what counts as an event; when it fires, open a conversation to handle it and remember seen events so nothing fires twice.',
      ),
    }),
  );
  head.append(title);
  const body = make('div', { className: 'zpe-body' });
  if (currentScreen.kind === 'list') renderList(body);
  else if (currentScreen.kind === 'form') renderForm(body, currentScreen);
  else renderHistory(body, currentScreen.taskId);
  panel.append(head, body);
}

function ensureStandaloneTabBar(): void {
  if (!root) return;
  const existing = root.querySelector<HTMLElement>(`[${TABBAR_ATTR}]`);
  const hasOfficial = Boolean(root.querySelector('[data-testid="offpeak-tab"]'));
  if (hasOfficial) {
    if (existing) existing.remove();
    return;
  }
  const label = pick('事件任务', 'Event tasks');
  if (existing) {
    const button = existing.querySelector<HTMLButtonElement>('button');
    if (button && button.textContent !== label) button.textContent = label;
    return;
  }
  const bar = make('div', { className: 'zpe-tabbar', attrs: { [TABBAR_ATTR]: 'true' } });
  const button = make('button', {
    className: `zpe-tab-btn${eventViewActive ? ' is-active' : ''}`,
    text: label,
    testid: 'event-tasks-tab-standalone',
  });
  button.type = 'button';
  button.setAttribute('aria-pressed', eventViewActive ? 'true' : 'false');
  button.addEventListener('click', () => setView(eventViewActive ? null : 'events'));
  bar.append(button);
  const header = root.firstElementChild;
  if (header && header.nextSibling) root.insertBefore(bar, header.nextSibling);
  else root.append(bar);
}

function ensureTabButton(): void {
  if (!root) return;
  ensureStandaloneTabBar();
  const row = root.querySelector<HTMLElement>('[data-testid="offpeak-tab"]');
  if (!row) return;
  let button = row.querySelector<HTMLButtonElement>('[data-testid="event-tasks-tab"]');
  if (!button) {
    button = make('button', { className: 'zpe-tab-btn', testid: 'event-tasks-tab' });
    button.type = 'button';
    button.textContent = pick('事件任务', 'Event tasks');
    const siblings = Array.from(row.querySelectorAll<HTMLButtonElement>('button')).filter(
      (item) => item !== button,
    );
    const activeSample = siblings.find((item) => item.className.includes('bg-selected'));
    const inactiveSample = siblings.find((item) => !item.className.includes('bg-selected'));
    const synthesizedInactive = activeSample
      ? `${activeSample.className
          .split(/\s+/)
          .filter((token) => token && token !== 'bg-selected' && token !== 'text-foreground')
          .join(' ')} text-foreground-subtle hover:bg-hover hover:text-foreground`.trim()
      : '';
    button.dataset.zpeBaseClass = inactiveSample?.className ?? synthesizedInactive;
    button.dataset.zpeActiveClass = activeSample?.className ?? synthesizedInactive;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setView('events');
    });
    row.append(button);
  }
  const baseClass = button.dataset.zpeBaseClass ?? '';
  const activeClass = button.dataset.zpeActiveClass ?? '';
  const nextClass =
    baseClass || activeClass
      ? eventViewActive
        ? activeClass || 'zpe-tab-btn is-active'
        : baseClass || 'zpe-tab-btn'
      : `zpe-tab-btn${eventViewActive ? ' is-active' : ''}`;
  if (button.className !== nextClass) button.className = nextClass;
  const ariaSelected = eventViewActive ? 'true' : 'false';
  if (button.getAttribute('aria-selected') !== ariaSelected) {
    button.setAttribute('aria-selected', ariaSelected);
  }
  if (!tabHandlers.has(row)) {
    tabHandlers.add(row);
    row.addEventListener(
      'click',
      (event) => {
        const target = event.target as HTMLElement | null;
        const clicked = target?.closest('button');
        if (clicked && clicked.getAttribute('data-testid') !== 'event-tasks-tab' && eventViewActive) {
          setView(null);
        }
      },
      true,
    );
  }
}

function setView(view: 'events' | null): void {
  eventViewActive = view === 'events';
  if (root) {
    if (eventViewActive) root.setAttribute(VIEW_ATTR, 'events');
    else root.removeAttribute(VIEW_ATTR);
  }
  ensureTabButton();
  const standalone = root?.querySelector<HTMLElement>(`[${TABBAR_ATTR}] button`);
  if (standalone) {
    const nextClass = `zpe-tab-btn${eventViewActive ? ' is-active' : ''}`;
    if (standalone.className !== nextClass) standalone.className = nextClass;
    const pressed = eventViewActive ? 'true' : 'false';
    if (standalone.getAttribute('aria-pressed') !== pressed) {
      standalone.setAttribute('aria-pressed', pressed);
    }
  }
  if (eventViewActive) {
    if (currentScreen.kind === 'list') {
      void refreshData();
      if (!modelsAttempted) void ensureModels();
    }
    scheduleRender();
  }
}

function ensurePanel(): void {
  if (!root) return;
  if (panel && panel.isConnected && panel.parentElement === root) return;
  panel?.remove();
  panel = make('section', {
    className: 'zpe-panel',
    attrs: { [PANEL_ATTR]: 'true' },
    testid: 'event-tasks-panel',
  });
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', pick('事件任务', 'Event tasks'));
  root.append(panel);
  if (eventViewActive) root.setAttribute(VIEW_ATTR, 'events');
  renderPanel();
}

function teardown(): void {
  if (root) root.removeAttribute(VIEW_ATTR);
  panel?.remove();
  panel = null;
  root = null;
  eventViewActive = false;
  wasActive = false;
  for (const node of document.querySelectorAll(
    `[data-testid="event-tasks-tab"], [data-testid="event-tasks-tab-standalone"], [${TABBAR_ATTR}], [${PANEL_ATTR}]`,
  )) {
    node.remove();
  }
  if (unsubscribeChanges) {
    try {
      unsubscribeChanges();
    } catch {
      // The preload listener may already be gone.
    }
    unsubscribeChanges = null;
  }
}

function mount(): void {
  zh = currentLocale() === 'zh';
  const active = flag(EVENT_TASKS_UNIT, false);
  const nextRoot = document.querySelector<HTMLElement>(ROOT_SELECTOR);
  if (!active || !nextRoot) {
    if (!active) {
      const injected = document.querySelector(
        `[data-testid="event-tasks-tab"], [data-testid="event-tasks-tab-standalone"], [${TABBAR_ATTR}], [${PANEL_ATTR}]`,
      );
      if (root || panel || injected) teardown();
      else wasActive = false;
    }
    return;
  }
  if (root !== nextRoot) {
    root = nextRoot;
    panel = null;
    eventViewActive = root.getAttribute(VIEW_ATTR) === 'events';
  }
  ensurePanel();
  ensureTabButton();
  if (active && !unsubscribeChanges) {
    const api = bridge();
    if (api) {
      unsubscribeChanges = api.onChanged(() => {
        scheduleRefresh();
      });
    }
  }
  if (active && !wasActive) {
    wasActive = true;
    void refreshData();
    if (!modelsAttempted) void ensureModels();
  }
}

function scheduleScan(): void {
  if (scanScheduled) return;
  scanScheduled = true;
  window.setTimeout(() => {
    scanScheduled = false;
    try {
      mount();
    } catch {
      // A broken injection must never disturb the host UI.
    }
  }, 30);
}

export default function install(_host: unknown, _data: unknown): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  zh = currentLocale() === 'zh';
  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-automations-content', 'data-zp-event-workspace', 'data-zp-event-view'],
  });
  window.addEventListener('zp:change', scheduleScan);
  scheduleScan();
}
