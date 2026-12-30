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
const ACTIONS_ATTR = 'data-zp-event-actions';

interface OpenTaskMenu {
  taskId: string;
  anchor: HTMLElement;
  element: HTMLElement;
  onPointerDown: (event: PointerEvent) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onViewportChange: () => void;
}

let root: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let rowActions: HTMLElement | null = null;
let openMenu: OpenTaskMenu | null = null;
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

function icon(paths: string[], options: { size?: number; strokeWidth?: number } = {}): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const size = options.size ?? 16;
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(options.strokeWidth ?? 2));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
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
  closeTaskMenu();
  currentScreen = { kind: 'list' };
  formError = '';
  scheduleRender();
}

function openForm(mode: 'create' | 'edit', task?: EventTask): void {
  closeTaskMenu();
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
  closeTaskMenu();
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

function closeTaskMenu(): void {
  if (!openMenu) return;
  const { element, anchor, onPointerDown, onKeyDown, onViewportChange } = openMenu;
  document.removeEventListener('pointerdown', onPointerDown, true);
  document.removeEventListener('keydown', onKeyDown, true);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
  element.remove();
  anchor.setAttribute('aria-expanded', 'false');
  openMenu = null;
}

function runTaskNow(task: EventTask): void {
  const api = bridge();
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
}

function toggleTask(task: EventTask): void {
  void bridge()
    ?.setEnabled(task.id, !task.enabled)
    .then(() => refreshData())
    .catch((error: unknown) => showError(error instanceof Error ? error.message : String(error)));
}

function removeTask(task: EventTask): void {
  void bridge()
    ?.remove(task.id)
    .then(() => {
      showNotice(pick('事件任务已删除', 'Event task deleted'));
      void refreshData();
    })
    .catch((error: unknown) => showError(error instanceof Error ? error.message : String(error)));
}

function openTaskMenu(task: EventTask, anchor: HTMLElement): void {
  if (openMenu?.anchor === anchor) {
    closeTaskMenu();
    return;
  }
  closeTaskMenu();
  const menu = make('div', { className: 'zpe-menu', attrs: { role: 'menu' } });
  const addItem = (
    label: string,
    testid: string,
    paths: string[],
    action: (button: HTMLButtonElement) => void,
    danger = false,
  ): HTMLButtonElement => {
    const button = make('button', {
      className: `zpe-menu-item${danger ? ' is-danger' : ''}`,
      testid,
      attrs: { role: 'menuitem' },
    });
    button.type = 'button';
    const iconBox = make('span', { className: 'zpe-menu-icon' });
    iconBox.append(icon(paths));
    button.append(iconBox, make('span', { className: 'zpe-menu-label', text: label }));
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      action(button);
    });
    menu.append(button);
    return button;
  };
  addItem(pick('立即运行', 'Run now'), 'event-task-run', ['M8 5v14l11-7z'], () => {
    closeTaskMenu();
    runTaskNow(task);
  });
  addItem(
    pick('历史', 'History'),
    'event-task-history',
    ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 7v5l3 2'],
    () => {
      closeTaskMenu();
      openHistory(task.id);
    },
  );
  addItem(pick('编辑', 'Edit'), 'event-task-edit', ['M4 20h4L19 9l-4-4L4 16z', 'M13 6l4 4'], () => {
    closeTaskMenu();
    openForm('edit', task);
  });
  addItem(
    task.enabled ? pick('停用', 'Disable') : pick('启用', 'Enable'),
    'event-task-toggle',
    task.enabled ? ['M8 5v14', 'M16 5v14'] : ['M8 5v14l11-7z'],
    () => {
      closeTaskMenu();
      toggleTask(task);
    },
  );
  menu.append(make('div', { className: 'zpe-menu-sep', attrs: { role: 'separator' } }));
  addItem(
    pendingDeleteId === task.id ? pick('确认删除', 'Confirm delete') : pick('删除', 'Delete'),
    'event-task-delete',
    ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
    (button) => {
      if (pendingDeleteId !== task.id) {
        pendingDeleteId = task.id;
        if (pendingDeleteTimer !== undefined) window.clearTimeout(pendingDeleteTimer);
        pendingDeleteTimer = window.setTimeout(() => {
          pendingDeleteId = null;
          pendingDeleteTimer = undefined;
          if (openMenu?.taskId === task.id) {
            const label = button.querySelector<HTMLElement>('.zpe-menu-label');
            if (label) label.textContent = pick('删除', 'Delete');
          }
        }, 4000);
        const label = button.querySelector<HTMLElement>('.zpe-menu-label');
        if (label) label.textContent = pick('确认删除', 'Confirm delete');
        return;
      }
      pendingDeleteId = null;
      if (pendingDeleteTimer !== undefined) window.clearTimeout(pendingDeleteTimer);
      pendingDeleteTimer = undefined;
      closeTaskMenu();
      removeTask(task);
    },
    true,
  );
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  let left = rect.right - menuRect.width;
  if (left < 8) left = 8;
  let top = rect.bottom + 4;
  if (top + menuRect.height > window.innerHeight - 8) {
    top = Math.max(8, rect.top - menuRect.height - 4);
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  anchor.setAttribute('aria-expanded', 'true');
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Node | null;
    if (target && (menu.contains(target) || anchor.contains(target))) return;
    closeTaskMenu();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    closeTaskMenu();
    anchor.focus();
  };
  const onViewportChange = () => closeTaskMenu();
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
  openMenu = { taskId: task.id, anchor, element: menu, onPointerDown, onKeyDown, onViewportChange };
}

function cardStatus(task: EventTask): {
  label: string;
  paths: string[];
  className: string;
  title: string;
} {
  if (!task.enabled) {
    return {
      label: pick('已停用', 'Disabled'),
      paths: ['M8 5v14', 'M16 5v14'],
      className: 'is-off',
      title: task.lastError || statusLabel(task.lastStatus),
    };
  }
  if (task.lastStatus === 'running' || task.lastStatus === 'starting') {
    return {
      label: statusLabel(task.lastStatus),
      paths: ['M8 5v14l11-7z'],
      className: 'is-running',
      title: statusLabel(task.lastStatus),
    };
  }
  // Source startup failures and ctx.reportError set lastError without touching
  // lastStatus, so surface the error even when the last run did not fail.
  if (task.lastStatus === 'failed' || task.lastError) {
    return {
      label: task.lastStatus === 'failed' ? statusLabel('failed') : pick('异常', 'Error'),
      paths: ['M12 4 21 20H3Z', 'M12 10v4', 'M12 17h.01'],
      className: 'is-failed',
      title:
        task.lastStatus === 'failed'
          ? task.lastError ||
            pick('上次运行失败，打开运行历史查看详情', 'Last run failed; open run history for details')
          : task.lastError || statusLabel('failed'),
    };
  }
  if (task.lastStatus === 'skipped') {
    return {
      label: statusLabel('skipped'),
      paths: ['M12 4 21 20H3Z', 'M12 10v4', 'M12 17h.01'],
      className: 'is-warning',
      title: pick(
        '上次触发已跳过，打开运行历史查看原因',
        'Last trigger was skipped; open run history for the reason',
      ),
    };
  }
  return {
    label: pick('已启用', 'Enabled'),
    paths: ['M5 12l4 4L19 6'],
    className: 'is-active',
    title: statusLabel(task.lastStatus),
  };
}

function sourceLabel(source: EventTask['source']): string {
  if (source.module) {
    const name = source.module.split('/').filter(Boolean).pop() ?? source.module;
    return pick(`模块：${name}`, `Module: ${name}`);
  }
  return pick('内联脚本', 'Inline script');
}

function renderTaskCard(task: EventTask): HTMLElement {
  const card = make('div', {
    className: 'zpe-card',
    testid: 'event-task-card',
    attrs: { 'data-task-id': task.id, role: 'button', tabindex: '0' },
  });
  const titleText = task.title || pick('未命名事件任务', 'Untitled event task');
  const promptText = task.prompt.replace(/\s+/g, ' ').trim();
  const statusInfo = cardStatus(task);
  const main = make('div', { className: 'zpe-card-main' });
  const title = make('span', { className: 'zpe-card-title', text: titleText });
  title.setAttribute('title', titleText);
  const prompt = make('p', { className: 'zpe-card-prompt', text: promptText });
  prompt.setAttribute('title', promptText);
  const footer = make('div', { className: 'zpe-card-footer' });
  const footerLeft = make('div', { className: 'zpe-card-footer-left' });
  const status = make('span', {
    className: `zpe-card-status ${statusInfo.className}`,
    attrs: { title: statusInfo.title },
  });
  const statusIcon = make('span', { className: 'zpe-icon-box' });
  statusIcon.append(icon(statusInfo.paths));
  status.append(statusIcon, make('span', { text: statusInfo.label }));
  const sourceChip = make('span', {
    className: 'zpe-source-chip',
    attrs: {
      title: pick(
        `事件源：${summarizeSource(task.source, 'zh')}`,
        `Source: ${summarizeSource(task.source, 'en')}`,
      ),
    },
  });
  const sourceIcon = make('span', { className: 'zpe-icon-box' });
  sourceIcon.append(icon(['M3 12h4l3-7 4 14 3-7h4']));
  sourceChip.append(
    sourceIcon,
    make('span', { className: 'zpe-source-chip-text', text: sourceLabel(task.source) }),
  );
  const runCount = make('span', {
    className: 'zpe-run-count',
    text: pick(`已运行 ${task.runCount} 次`, `Runs: ${task.runCount}`),
    attrs: {
      title: task.lastRunAt
        ? pick(`上次运行：${formatTime(task.lastRunAt)}`, `Last run: ${formatTime(task.lastRunAt)}`)
        : pick('尚未运行', 'Never run'),
    },
  });
  footerLeft.append(status, sourceChip);
  footer.append(footerLeft, runCount);
  main.append(title, prompt, footer);

  const menuWrap = make('div', { className: 'zpe-card-menu-wrap' });
  const menuButton = make('button', {
    className: 'zpe-card-menu-btn',
    testid: 'event-task-menu',
    attrs: {
      'aria-label': pick('更多操作', 'More actions'),
      'aria-haspopup': 'menu',
      'aria-expanded': openMenu?.taskId === task.id ? 'true' : 'false',
    },
  });
  menuButton.type = 'button';
  menuButton.append(icon(['M5 12h.01', 'M12 12h.01', 'M19 12h.01'], { strokeWidth: 2.5 }));
  menuButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openTaskMenu(task, menuButton);
  });
  menuWrap.append(menuButton);

  card.addEventListener('click', () => openForm('edit', task));
  card.addEventListener('keydown', (event) => {
    if (event.target !== card) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openForm('edit', task);
  });
  card.append(main, menuWrap);
  return card;
}

function renderList(container: HTMLElement): void {
  if (tasks.length > 0) {
    const head = make('div', { className: 'zpe-list-head' });
    const title = make('h2', { className: 'zpe-list-title' });
    title.append(
      make('span', { text: pick('已创建任务', 'Created tasks') }),
      make('span', { className: 'zpe-count', text: String(tasks.length) }),
    );
    head.append(title);
    container.append(head);
  }
  if (notice) container.append(make('div', { className: 'zpe-notice', text: notice }));
  if (errorText) container.append(make('div', { className: 'zpe-error', text: errorText }));

  if (tasks.length === 0) {
    const empty = make('div', { className: 'zpe-empty' });
    const emptyActions = make('div', { className: 'zpe-empty-actions' });
    emptyActions.append(
      makeButton(
        pick('新建事件任务', 'New event task'),
        'zpe-btn zpe-btn-primary',
        () => openForm('create'),
        'event-tasks-empty-create',
      ),
    );
    empty.append(
      make('p', {
        className: 'zpe-empty-title',
        text: pick('还没有事件任务', 'No event tasks yet'),
      }),
      make('p', {
        className: 'zpe-empty-hint',
        text: pick(
          '点击「新建事件任务」手动创建，或在对话中让 agent 用 event_task_* 工具创建、修改。每个任务用自己的事件源模块定义什么算一件事发生。',
          'Create one here, or ask the agent in chat to create or edit tasks with the event_task_* tools. Each task defines what counts as an event with its own source module.',
        ),
      }),
      emptyActions,
    );
    container.append(empty);
    return;
  }

  const list = make('div', { className: 'zpe-list', testid: 'event-tasks-list' });
  for (const task of tasks) list.append(renderTaskCard(task));
  container.append(list);
}

function buildRowActions(): HTMLElement {
  const actions = make('div', { className: 'zpe-row-actions', attrs: { [ACTIONS_ATTR]: 'true' } });
  const refresh = make('button', {
    className: 'zpe-icon-btn',
    testid: 'event-tasks-refresh',
    attrs: {
      'aria-label': pick('刷新', 'Refresh'),
      title: pick('刷新', 'Refresh'),
    },
  });
  refresh.type = 'button';
  refresh.append(icon(['M21 12a9 9 0 1 1-2.64-6.36L21 8', 'M21 3v5h-5'], { size: 14, strokeWidth: 2 }));
  refresh.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void refreshData();
  });
  actions.append(
    refresh,
    makeButton(
      pick('新建事件任务', 'New event task'),
      'zpe-btn zpe-btn-primary',
      () => openForm('create'),
      'event-tasks-create',
    ),
  );
  return actions;
}

function syncRowActions(): void {
  if (!root) return;
  if (!eventViewActive || currentScreen.kind !== 'list') {
    rowActions?.remove();
    return;
  }
  if (!rowActions) rowActions = buildRowActions();
  const officialRow = root.querySelector<HTMLElement>('[data-testid="offpeak-tab"]');
  const host =
    officialRow && officialRow.parentElement && officialRow.parentElement !== root
      ? officialRow.parentElement
      : root.querySelector<HTMLElement>(`[${TABBAR_ATTR}]`);
  if (!host) {
    rowActions.remove();
    return;
  }
  if (rowActions.parentElement !== host || host.lastElementChild !== rowActions) {
    host.append(rowActions);
  }
}

function buildField(label: string, control: HTMLElement, hint?: string, className?: string): HTMLElement {
  const wrapper = make('label', {
    className: `zpe-field${className ? ` ${className}` : ''}`,
  });
  wrapper.append(make('span', { className: 'zpe-field-label', text: label }), control);
  if (hint) wrapper.append(make('span', { className: 'zpe-field-hint', text: hint }));
  return wrapper;
}

function formSection(title: string, ...children: HTMLElement[]): HTMLElement {
  const section = make('section', { className: 'zpe-form-section' });
  section.append(make('h2', { className: 'zpe-form-section-title', text: title }), ...children);
  return section;
}

function screenHeader(options: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  actions?: HTMLElement[];
}): HTMLElement {
  const head = make('div', { className: 'zpe-screen-head' });
  const main = make('div', { className: 'zpe-screen-head-main' });
  const back = make('button', {
    className: 'zpe-icon-btn zpe-back-btn',
    testid: 'event-screen-back',
    attrs: { 'aria-label': pick('返回', 'Back'), title: pick('返回', 'Back') },
  });
  back.type = 'button';
  back.append(icon(['M19 12H5', 'M12 19l-7-7 7-7']));
  back.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    options.onBack();
  });
  const titles = make('div', { className: 'zpe-screen-titles' });
  titles.append(make('h1', { className: 'zpe-screen-title', text: options.title }));
  if (options.subtitle) {
    titles.append(make('p', { className: 'zpe-screen-subtitle', text: options.subtitle }));
  }
  main.append(back, titles);
  head.append(main);
  if (options.actions && options.actions.length > 0) {
    const actions = make('div', { className: 'zpe-screen-actions' });
    actions.append(...options.actions);
    head.append(actions);
  }
  return head;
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
  const box = make('div', { className: 'zpe-field-stack' });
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
  box.append(
    buildField(pick('事件源存放方式', 'Source location'), modeSelect, undefined, 'zpe-field-compact'),
  );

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
  const box = make('div', { className: 'zpe-field-stack' });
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
    const row = make('div', { className: 'zpe-inline-fields zpe-model-row' });
    row.append(buildField(pick('模型供应商', 'Model provider'), providerSelect));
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
      row.append(buildField(pick('模型', 'Model'), modelSelect));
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
        row.append(buildField(pick('思考档位', 'Reasoning level'), levelSelect));
      }
    }
    box.append(row);
    if (!provider && draft.providerId) {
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
  const cancelButton = makeButton(pick('取消', 'Cancel'), 'zpe-btn', () => openList(), 'event-form-cancel');
  const submitButton = makeButton(
    busy ? pick('保存中…', 'Saving…') : pick('保存', 'Save'),
    'zpe-btn zpe-btn-primary',
    () => {
      if (!busy) void submitForm(screen.draft, screen.mode, screen.taskId);
    },
    'event-form-submit',
  );
  if (busy) submitButton.disabled = true;
  const editingTaskId = screen.mode === 'edit' ? screen.taskId : undefined;
  const editingTask = editingTaskId ? tasks.find((item) => item.id === editingTaskId) : undefined;
  const headerActions: HTMLElement[] = [];
  if (editingTaskId) {
    headerActions.push(
      makeButton(
        pick('运行历史', 'Run history'),
        'zpe-btn',
        () => openHistory(editingTaskId),
        'event-form-history',
      ),
    );
  }
  headerActions.push(cancelButton, submitButton);
  container.append(
    screenHeader({
      title:
        screen.mode === 'create'
          ? pick('新建事件任务', 'New event task')
          : pick('编辑事件任务', 'Edit event task'),
      subtitle:
        screen.mode === 'create'
          ? pick(
              '事件发生时，会在指定工作区新建会话并执行任务内容。',
              'When an event fires, a new conversation runs the task prompt in the workspace below.',
            )
          : pick(
              '修改事件源、触发控制或模型权限。',
              'Edit the event source, trigger control or model permissions.',
            ),
      onBack: openList,
      actions: headerActions,
    }),
  );
  if (formError) container.append(make('div', { className: 'zpe-error', text: formError }));
  if (editingTask?.lastError) {
    container.append(
      make('div', {
        className: 'zpe-error',
        text: pick(`最近错误：${editingTask.lastError}`, `Last error: ${editingTask.lastError}`),
      }),
    );
  }

  const form = make('div', { className: 'zpe-form', testid: 'event-tasks-form' });
  const basics = make('div', { className: 'zpe-form-fields' });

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
  basics.append(buildField(pick('标题', 'Title'), title));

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
  basics.append(buildField(pick('任务内容', 'Task prompt'), prompt));

  const workspace = inputValue(
    (value) => {
      screen.draft.workspacePath = value;
    },
    { placeholder: '/absolute/workspace/path', testid: 'event-form-workspace' },
  );
  workspace.value = draft.workspacePath;
  basics.append(
    buildField(
      pick('工作区路径', 'Workspace path'),
      workspace,
      pick('事件触发后在该工作区新建会话', 'The event creates a new conversation in this workspace'),
    ),
  );
  form.append(basics);

  form.append(
    formSection(pick('事件定义', 'Event definition'), renderSourceFields(draft, setDraft, updateDraft)),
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
      pick('窗口内多次事件合并处理', 'Multiple events in the window are merged'),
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
  form.append(formSection(pick('触发控制', 'Trigger control'), behaviorRow));

  const modelSection = make('section', { className: 'zpe-form-section' });
  modelSection.append(
    make('h2', { className: 'zpe-form-section-title', text: pick('模型与权限', 'Model & permissions') }),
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
  const enabledLabel = make('label', { className: 'zpe-switch' });
  const enabledBox = make('input', { attrs: { type: 'checkbox' }, testid: 'event-form-enabled' });
  enabledBox.checked = draft.enabled;
  enabledBox.addEventListener('change', () => {
    screen.draft.enabled = enabledBox.checked;
    formTouched = true;
  });
  const switchTrack = make('span', { className: 'zpe-switch-track' });
  switchTrack.append(make('span', { className: 'zpe-switch-thumb' }));
  enabledLabel.append(
    enabledBox,
    switchTrack,
    make('span', {
      text: screen.mode === 'create' ? pick('创建后立即启用', 'Enabled') : pick('启用', 'Enabled'),
    }),
  );
  const permissionRow = make('div', { className: 'zpe-permission-row' });
  permissionRow.append(buildField(pick('权限模式', 'Permission mode'), modeSelect), enabledLabel);
  modelSection.append(permissionRow);
  form.append(modelSection);

  container.append(form);
}

function renderHistory(container: HTMLElement, taskId: string): void {
  const task = tasks.find((item) => item.id === taskId);
  const clearSeen = makeButton(
    pick('清除已看事件', 'Clear seen events'),
    'zpe-btn',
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
  );
  container.append(
    screenHeader({
      title: pick('运行历史', 'Run history'),
      ...(task ? { subtitle: task.title || pick('未命名事件任务', 'Untitled event task') } : {}),
      onBack: openList,
      actions: [clearSeen],
    }),
  );
  if (notice) container.append(make('div', { className: 'zpe-notice', text: notice }));
  if (errorText) container.append(make('div', { className: 'zpe-error', text: errorText }));
  const runs = runsByTask[taskId] ?? [];
  if (runs.length === 0) {
    container.append(
      make('div', {
        className: 'zpe-empty zpe-empty-compact',
        text: pick('还没有运行记录。', 'No runs recorded yet.'),
      }),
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
              className: 'zpe-meta-item zpe-history-duration',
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
          className: 'zpe-inline-warning',
          text: pick(`跳过原因：${run.skipReason}`, `Skipped: ${run.skipReason}`),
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
      const session = makeButton(pick('复制会话 ID', 'Copy session ID'), 'zpe-btn zpe-btn-sm', () => {
        void navigator.clipboard?.writeText(run.sessionId ?? '').then(
          () => showNotice(pick('会话 ID 已复制', 'Session ID copied')),
          () => showError(pick('复制失败', 'Copy failed')),
        );
      });
      session.title = run.sessionId;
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
    closeTaskMenu();
    panel.replaceChildren();
    root.removeAttribute(VIEW_ATTR);
    return;
  }
  closeTaskMenu();
  panel.replaceChildren();
  const body = make('div', { className: 'zpe-body' });
  if (currentScreen.kind === 'list') renderList(body);
  else if (currentScreen.kind === 'form') renderForm(body, currentScreen);
  else renderHistory(body, currentScreen.taskId);
  panel.append(body);
  syncRowActions();
}

function ensureStandaloneTabBar(): void {
  if (!root) return;
  const existing = root.querySelector<HTMLElement>(`[${TABBAR_ATTR}]`);
  const hasOfficial = Boolean(root.querySelector('[data-testid="offpeak-tab"]'));
  if (hasOfficial) {
    existing?.remove();
    return;
  }
  const scheduledLabel = pick('定时任务', 'Scheduled tasks');
  const eventLabel = pick('事件任务', 'Event tasks');
  let bar = existing;
  if (!bar) {
    bar = make('div', { className: 'zpe-tabbar', attrs: { [TABBAR_ATTR]: 'true' } });
    const tabs = make('div', { className: 'zpe-tabbar-tabs' });
    const scheduled = make('button', {
      className: 'zpe-tab-btn',
      text: scheduledLabel,
      testid: 'scheduled-tasks-tab-standalone',
    });
    scheduled.type = 'button';
    scheduled.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setView(null);
    });
    const eventButton = make('button', {
      className: 'zpe-tab-btn',
      text: eventLabel,
      testid: 'event-tasks-tab-standalone',
    });
    eventButton.type = 'button';
    eventButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setView('events');
    });
    tabs.append(scheduled, eventButton);
    bar.append(tabs);
    const header = root.firstElementChild;
    if (header && header.nextSibling) root.insertBefore(bar, header.nextSibling);
    else root.append(bar);
  }
  const scheduled = bar.querySelector<HTMLButtonElement>('[data-testid="scheduled-tasks-tab-standalone"]');
  const eventButton = bar.querySelector<HTMLButtonElement>('[data-testid="event-tasks-tab-standalone"]');
  if (scheduled) {
    if (scheduled.textContent !== scheduledLabel) scheduled.textContent = scheduledLabel;
    const cls = `zpe-tab-btn${!eventViewActive ? ' is-active' : ''}`;
    if (scheduled.className !== cls) scheduled.className = cls;
    const pressed = !eventViewActive ? 'true' : 'false';
    if (scheduled.getAttribute('aria-pressed') !== pressed) scheduled.setAttribute('aria-pressed', pressed);
  }
  if (eventButton) {
    if (eventButton.textContent !== eventLabel) eventButton.textContent = eventLabel;
    const cls = `zpe-tab-btn${eventViewActive ? ' is-active' : ''}`;
    if (eventButton.className !== cls) eventButton.className = cls;
    const pressed = eventViewActive ? 'true' : 'false';
    if (eventButton.getAttribute('aria-pressed') !== pressed)
      eventButton.setAttribute('aria-pressed', pressed);
  }
  const header = root.firstElementChild;
  if (header && header !== bar && bar.previousElementSibling !== header) {
    if (header.nextSibling) root.insertBefore(bar, header.nextSibling);
    else root.append(bar);
  }
}

function ensureTabButton(): void {
  if (!root) return;
  ensureStandaloneTabBar();
  const row = root.querySelector<HTMLElement>('[data-testid="offpeak-tab"]');
  if (!row) {
    syncRowActions();
    return;
  }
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
  syncRowActions();
}

function setView(view: 'events' | null): void {
  closeTaskMenu();
  eventViewActive = view === 'events';
  if (root) {
    if (eventViewActive) root.setAttribute(VIEW_ATTR, 'events');
    else root.removeAttribute(VIEW_ATTR);
  }
  ensureTabButton();
  syncRowActions();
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
  closeTaskMenu();
  if (root) root.removeAttribute(VIEW_ATTR);
  panel?.remove();
  panel = null;
  rowActions?.remove();
  rowActions = null;
  root = null;
  eventViewActive = false;
  wasActive = false;
  currentScreen = { kind: 'list' };
  notice = '';
  errorText = '';
  formError = '';
  pendingDeleteId = null;
  if (pendingDeleteTimer !== undefined) {
    window.clearTimeout(pendingDeleteTimer);
    pendingDeleteTimer = undefined;
  }
  for (const node of document.querySelectorAll(
    `[data-testid="event-tasks-tab"], [data-testid="event-tasks-tab-standalone"], [data-testid="scheduled-tasks-tab-standalone"], [${TABBAR_ATTR}], [${PANEL_ATTR}], [${ACTIONS_ATTR}]`,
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
        `[data-testid="event-tasks-tab"], [data-testid="event-tasks-tab-standalone"], [data-testid="scheduled-tasks-tab-standalone"], [${TABBAR_ATTR}], [${PANEL_ATTR}], [${ACTIONS_ATTR}]`,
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
