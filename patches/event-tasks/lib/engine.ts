/**
 * Event task scheduling core: deduplicates emitted events, applies debounce,
 * busy policies and the hourly cap, and records run history. Event source
 * modules and the host bridge are injected through callbacks.
 */

import {
  EVENT_TASKS_SCHEMA_VERSION,
  MAX_DEBOUNCE_MS,
  MAX_DETECTOR_STATE,
  MAX_EVENT_DATA,
  MAX_EVENT_ID,
  MAX_EVENTS_PER_RUN,
  MAX_RUNS_PER_TASK,
  MAX_SEEN_PER_TASK,
  MAX_TASKS,
  cloneJsonRecord,
  generateEventTaskId,
  normalizeTaskInput,
  snapshotJsonRecord,
  type EventBrief,
  type EventTask,
  type PersistedTaskState,
  type PendingBatch,
  type RunRecord,
  type RunStatus,
  type StoredStateFile,
} from './schema.js';

export interface TimerHandle {
  unref?: () => void;
}

export interface EngineOptions {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
  randomId?: () => string;
  dispatch: (task: EventTask, run: RunRecord, prompt: string) => void;
  onChange?: (taskId?: string) => void;
  onLog?: (message: string) => void;
}

interface TaskRuntime {
  task: EventTask;
  seen: string[];
  detector: Record<string, unknown>;
  hourlyStarts: number[];
  runs: RunRecord[];
  pendingEvents: EventBrief[];
  debounceTimer?: TimerHandle;
  queue: PendingBatch[];
  mergeBuffer: EventBrief[];
  activeRunId?: string;
  activeRun?: RunRecord;
  runTimer?: TimerHandle;
}

const HOUR_MS = 3_600_000;
const RUN_TIMEOUT_MS = 6 * 60 * 60 * 1000;

export function buildRunPrompt(task: EventTask, events: EventBrief[], run: RunRecord): string {
  const lines: string[] = [task.prompt.trim()];
  lines.push('', '---', `[事件任务] ${task.title}`);
  lines.push(`触发方式：${run.trigger === 'manual' ? '手动运行' : '事件触发'}`);
  lines.push(`触发时间：${new Date(run.startedAt).toISOString()}`);
  if (events.length === 0) {
    lines.push('本次为手动触发，没有附带新事件。');
  } else {
    lines.push(`事件数量：${events.length}`);
    lines.push('事件详情：');
    for (const event of events.slice(-20)) {
      const time = new Date(event.at).toISOString();
      lines.push(`- ${time} ${event.summary}`);
      if (event.data && Object.keys(event.data).length > 0) {
        try {
          const text = JSON.stringify(event.data);
          if (text.length <= 600) lines.push(`  数据：${text}`);
        } catch {
          // Ignore non-serializable event data.
        }
      }
    }
    if (events.length > 20) lines.push(`- 另有 ${events.length - 20} 条更早的事件已省略`);
  }
  lines.push('', '请根据以上事件完成任务指令；如果不需要行动，简要说明原因即可。');
  return lines.join('\n');
}

function brief(event: EventBrief): EventBrief {
  const data = event.data ? snapshotJsonRecord(event.data, MAX_EVENT_DATA) : undefined;
  return {
    id: event.id.slice(0, MAX_EVENT_ID),
    summary: event.summary.slice(0, 2000),
    at: Number.isFinite(event.at) ? event.at : Date.now(),
    ...(data?.ok ? { data: data.value } : {}),
  };
}

export class EventTaskEngine {
  private readonly runtimes = new Map<string, TaskRuntime>();
  private readonly runIndex = new Map<string, { runtime: TaskRuntime; run: RunRecord }>();
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => TimerHandle;
  private readonly clearTimer: (handle: TimerHandle) => void;
  private readonly randomId: () => string;
  private readonly dispatch: (task: EventTask, run: RunRecord, prompt: string) => void;
  private readonly onChange: (taskId?: string) => void;
  private readonly onLog: (message: string) => void;

  constructor(options: EngineOptions) {
    this.now = options.now ?? (() => Date.now());
    this.setTimer =
      options.setTimer ??
      ((fn, ms) => {
        const handle = setTimeout(fn, ms);
        handle.unref?.();
        return handle;
      });
    this.clearTimer =
      options.clearTimer ??
      ((handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      });
    this.randomId =
      options.randomId ??
      (() => {
        const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
        if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID().slice(0, 12);
        return Math.random().toString(36).slice(2, 12);
      });
    this.dispatch = options.dispatch;
    this.onChange = options.onChange ?? (() => undefined);
    this.onLog = options.onLog ?? (() => undefined);
  }

  load(tasks: EventTask[], state: StoredStateFile): void {
    this.runtimes.clear();
    this.runIndex.clear();
    const now = this.now();
    for (const task of tasks.slice(0, MAX_TASKS)) {
      const persisted = state.tasks[task.id];
      const runs: RunRecord[] = [];
      let interrupted = false;
      if (persisted?.runs) {
        for (const item of persisted.runs.slice(0, MAX_RUNS_PER_TASK)) {
          if (item.status === 'starting' || item.status === 'running') {
            interrupted = true;
            runs.push({
              ...item,
              status: 'failed',
              finishedAt: now,
              error: item.error ?? '应用重启，运行中断',
            });
          } else {
            runs.push(item);
          }
        }
      }
      const loadedTask: EventTask = interrupted
        ? { ...task, lastStatus: 'failed', lastError: '应用重启，运行中断' }
        : task;
      const runtime: TaskRuntime = {
        task: loadedTask,
        seen: persisted?.seen ? [...persisted.seen].slice(-MAX_SEEN_PER_TASK) : [],
        detector: persisted?.detector ? cloneJsonRecord(persisted.detector) : {},
        hourlyStarts: (persisted?.hourlyStarts ?? []).filter(
          (at) => at > now - HOUR_MS && at <= now + 60_000,
        ),
        runs,
        pendingEvents: [],
        queue: [],
        mergeBuffer: [],
      };
      this.runtimes.set(loadedTask.id, runtime);
      for (const run of runtime.runs) this.runIndex.set(run.id, { runtime, run });
    }
  }

  snapshotState(): StoredStateFile {
    const tasks: Record<string, PersistedTaskState> = {};
    for (const [id, runtime] of this.runtimes) {
      tasks[id] = {
        seen: [...runtime.seen],
        detector: cloneJsonRecord(runtime.detector),
        hourlyStarts: [...runtime.hourlyStarts],
        runs: runtime.runs.map((run) => ({ ...run, events: run.events.map(brief) })),
      };
    }
    return { schemaVersion: EVENT_TASKS_SCHEMA_VERSION, tasks };
  }

  listTasks(): EventTask[] {
    return [...this.runtimes.values()].map((runtime) => runtime.task);
  }

  getTask(taskId: string): EventTask | null {
    return this.runtimes.get(taskId)?.task ?? null;
  }

  getRuns(taskId: string): RunRecord[] {
    return this.runtimes.get(taskId)?.runs ?? [];
  }

  createTask(input: unknown): EventTask {
    if (this.runtimes.size >= MAX_TASKS) {
      throw new Error(`最多保留 ${MAX_TASKS} 个事件任务，请先删除不再使用的任务`);
    }
    const now = this.now();
    const task = normalizeTaskInput(input, undefined, now);
    if (this.runtimes.has(task.id)) task.id = generateEventTaskId(now);
    this.runtimes.set(task.id, {
      task,
      seen: [],
      detector: {},
      hourlyStarts: [],
      runs: [],
      pendingEvents: [],
      queue: [],
      mergeBuffer: [],
    });
    this.onChange(task.id);
    return task;
  }

  updateTask(taskId: string, patch: unknown): EventTask {
    const runtime = this.requireRuntime(taskId);
    const now = this.now();
    const updated = normalizeTaskInput(patch, runtime.task, now);
    const sourceChanged = JSON.stringify(updated.source) !== JSON.stringify(runtime.task.source);
    runtime.task = updated;
    if (!updated.enabled) this.clearPending(runtime);
    if (sourceChanged) {
      if (runtime.debounceTimer !== undefined) {
        this.clearTimer(runtime.debounceTimer);
        runtime.debounceTimer = undefined;
      }
      runtime.detector = {};
      runtime.pendingEvents = [];
      runtime.mergeBuffer = [];
    }
    this.onChange(taskId);
    return updated;
  }

  deleteTask(taskId: string): boolean {
    const runtime = this.runtimes.get(taskId);
    if (!runtime) return false;
    this.clearPending(runtime);
    if (runtime.debounceTimer !== undefined) {
      this.clearTimer(runtime.debounceTimer);
      runtime.debounceTimer = undefined;
    }
    if (runtime.runTimer !== undefined) {
      this.clearTimer(runtime.runTimer);
      runtime.runTimer = undefined;
    }
    for (const run of runtime.runs) this.runIndex.delete(run.id);
    runtime.queue = [];
    runtime.mergeBuffer = [];
    this.runtimes.delete(taskId);
    this.onChange(taskId);
    return true;
  }

  setEnabled(taskId: string, enabled: boolean): EventTask {
    const runtime = this.requireRuntime(taskId);
    runtime.task = { ...runtime.task, enabled, updatedAt: this.now() };
    if (!enabled) this.clearPending(runtime);
    this.onChange(taskId);
    return runtime.task;
  }

  runNow(taskId: string): { started: boolean; runId?: string; queued?: boolean } {
    const runtime = this.requireRuntime(taskId);
    if (!runtime.task.enabled) throw new Error('任务已停用，请先启用再运行');
    const events: EventBrief[] = [];
    if (runtime.activeRunId) {
      if (runtime.queue.length >= runtime.task.maxQueue) {
        this.recordSkipped(runtime, 'manual', '队列已满', events);
        return { started: false, queued: false };
      }
      runtime.queue.push({ trigger: 'manual', events, createdAt: this.now() });
      this.onChange(taskId);
      return { started: false, queued: true };
    }
    const run = this.startRun(runtime, events, 'manual');
    return { started: true, ...(run ? { runId: run.id } : {}) };
  }

  ingestEvent(
    taskId: string,
    event: { id: string; summary: string; at?: number; data?: Record<string, unknown> },
  ): boolean {
    const runtime = this.runtimes.get(taskId);
    if (!runtime || !runtime.task.enabled) return false;
    const id = typeof event.id === 'string' ? event.id.trim() : '';
    const summary = typeof event.summary === 'string' ? event.summary.trim() : '';
    if (!id || id.length > MAX_EVENT_ID || !summary) return false;
    if (runtime.seen.includes(id)) return false;
    this.rememberSeen(runtime, id);
    let data: Record<string, unknown> | undefined;
    if (event.data !== undefined) {
      const snapshot = snapshotJsonRecord(event.data, MAX_EVENT_DATA);
      if (snapshot.ok) data = snapshot.value;
      else
        this.onLog(
          `event data dropped task=${taskId} id=${id.slice(0, 80)} reason=${snapshot.reason} max=${MAX_EVENT_DATA}`,
        );
    }
    const item: EventBrief = {
      id,
      summary: summary.slice(0, 2000),
      at: typeof event.at === 'number' && Number.isFinite(event.at) ? event.at : this.now(),
      ...(data ? { data } : {}),
    };
    runtime.pendingEvents.push(item);
    if (runtime.pendingEvents.length > MAX_EVENTS_PER_RUN) {
      runtime.pendingEvents.splice(0, runtime.pendingEvents.length - MAX_EVENTS_PER_RUN);
    }
    if (runtime.debounceTimer !== undefined) this.clearTimer(runtime.debounceTimer);
    const delay = Math.min(Math.max(0, runtime.task.debounceMs), MAX_DEBOUNCE_MS);
    runtime.debounceTimer = this.setTimer(() => {
      runtime.debounceTimer = undefined;
      this.flushPending(runtime.task.id);
    }, delay);
    this.onChange(taskId);
    return true;
  }

  hasSeen(taskId: string, id: string): boolean {
    const runtime = this.runtimes.get(taskId);
    if (!runtime) return false;
    const key = typeof id === 'string' ? id.trim() : '';
    return key.length > 0 && key.length <= MAX_EVENT_ID && runtime.seen.includes(key);
  }

  markSeen(taskId: string, id: string): void {
    const runtime = this.runtimes.get(taskId);
    if (!runtime) return;
    const key = typeof id === 'string' ? id.trim() : '';
    if (!key || key.length > MAX_EVENT_ID) return;
    this.rememberSeen(runtime, key);
  }

  clearSeen(taskId: string): void {
    const runtime = this.requireRuntime(taskId);
    runtime.seen = [];
    runtime.detector = {};
    this.onChange(taskId);
  }

  getDetectorState(taskId: string): Record<string, unknown> {
    const runtime = this.runtimes.get(taskId);
    return runtime ? cloneJsonRecord(runtime.detector) : {};
  }

  setDetectorState(taskId: string, state: Record<string, unknown>): boolean {
    const runtime = this.runtimes.get(taskId);
    if (!runtime) return false;
    const snapshot = snapshotJsonRecord(state, MAX_DETECTOR_STATE);
    if (!snapshot.ok) return false;
    runtime.detector = snapshot.value;
    return true;
  }

  noteTaskError(taskId: string, message: string | undefined): void {
    const runtime = this.runtimes.get(taskId);
    if (!runtime) return;
    const next = message ? message.slice(0, 1000) : undefined;
    if (runtime.task.lastError === next) return;
    const updated: EventTask = { ...runtime.task };
    if (next) updated.lastError = next;
    else delete updated.lastError;
    runtime.task = updated;
    this.onChange(taskId);
  }

  runAccepted(runId: string, sessionId?: string): void {
    const entry = this.runIndex.get(runId);
    if (!entry) return;
    const { runtime, run } = entry;
    if (run.finishedAt !== undefined) return;
    run.status = 'running';
    if (sessionId) run.sessionId = sessionId;
    runtime.task = { ...runtime.task, lastStatus: 'running' };
    this.onChange(runtime.task.id);
  }

  runDispatchFailed(runId: string, error: string): void {
    this.finishRun(runId, 'failed', error);
  }

  runFinished(runId: string, outcome: 'succeeded' | 'failed', error?: string): void {
    this.finishRun(runId, outcome, error);
  }

  private finishRun(runId: string, outcome: RunStatus, error?: string): void {
    const entry = this.runIndex.get(runId);
    if (!entry) return;
    const { runtime, run } = entry;
    if (run.finishedAt !== undefined) return;
    run.status = outcome;
    run.finishedAt = this.now();
    if (error) run.error = error.slice(0, 4000);
    if (runtime.activeRunId === runId) {
      if (runtime.runTimer !== undefined) {
        this.clearTimer(runtime.runTimer);
        runtime.runTimer = undefined;
      }
      runtime.activeRunId = undefined;
      runtime.activeRun = undefined;
    }
    runtime.task = {
      ...runtime.task,
      lastStatus: outcome,
      ...(outcome === 'failed' && error ? { lastError: error.slice(0, 1000) } : {}),
    };
    this.onChange(runtime.task.id);
    this.drain(runtime);
  }

  private flushPending(taskId: string): void {
    const runtime = this.runtimes.get(taskId);
    if (!runtime) return;
    const events = runtime.pendingEvents.splice(0);
    if (events.length === 0) return;
    if (!runtime.task.enabled) return;
    this.requestRun(runtime, events, 'event');
  }

  private requestRun(runtime: TaskRuntime, events: EventBrief[], trigger: 'event' | 'manual'): boolean {
    if (!runtime.task.enabled) return false;
    const now = this.now();
    if (runtime.activeRunId) {
      if (trigger === 'manual') {
        if (runtime.queue.length >= runtime.task.maxQueue) {
          this.recordSkipped(runtime, trigger, '队列已满', events);
          return false;
        }
        runtime.queue.push({ trigger: 'manual', events: events.map(brief), createdAt: now });
        this.onChange(runtime.task.id);
        return false;
      }
      const policy = runtime.task.busyPolicy;
      if (policy === 'drop') {
        this.recordSkipped(runtime, trigger, '忙时丢弃', events);
        return false;
      }
      if (policy === 'merge') {
        runtime.mergeBuffer.push(...events.map(brief));
        if (runtime.mergeBuffer.length > MAX_EVENTS_PER_RUN) {
          runtime.mergeBuffer.splice(0, runtime.mergeBuffer.length - MAX_EVENTS_PER_RUN);
        }
        return false;
      }
      if (runtime.queue.length >= runtime.task.maxQueue) {
        this.recordSkipped(runtime, trigger, '队列已满', events);
        return false;
      }
      runtime.queue.push({ trigger, events: events.map(brief), createdAt: now });
      this.onChange(runtime.task.id);
      return false;
    }
    if (trigger === 'event' && this.hourlyCapped(runtime, now)) {
      this.recordSkipped(runtime, trigger, '每小时上限', events);
      return false;
    }
    this.startRun(runtime, events, trigger);
    return true;
  }

  private hourlyCapped(runtime: TaskRuntime, now: number): boolean {
    runtime.hourlyStarts = runtime.hourlyStarts.filter((at) => at > now - HOUR_MS && at <= now + 60_000);
    if (runtime.task.maxPerHour <= 0) return false;
    return runtime.hourlyStarts.length >= runtime.task.maxPerHour;
  }

  private startRun(
    runtime: TaskRuntime,
    events: EventBrief[],
    trigger: 'event' | 'manual',
  ): RunRecord | null {
    const now = this.now();
    const run: RunRecord = {
      id: `run-${now.toString(36)}-${this.randomId()}`,
      taskId: runtime.task.id,
      trigger,
      startedAt: now,
      status: 'starting',
      events: events.slice(-MAX_EVENTS_PER_RUN).map(brief),
    };
    runtime.runs.unshift(run);
    if (runtime.runs.length > MAX_RUNS_PER_TASK) runtime.runs.length = MAX_RUNS_PER_TASK;
    runtime.activeRunId = run.id;
    runtime.activeRun = run;
    runtime.runTimer = this.setTimer(() => {
      runtime.runTimer = undefined;
      if (runtime.activeRunId === run.id) {
        this.finishRun(run.id, 'failed', '运行超时：长时间未收到完成通知');
      }
    }, RUN_TIMEOUT_MS);
    if (trigger === 'event') runtime.hourlyStarts.push(now);
    const nextTask: EventTask = {
      ...runtime.task,
      runCount: runtime.task.runCount + 1,
      lastRunAt: now,
      lastStatus: 'starting',
    };
    delete nextTask.lastError;
    runtime.task = nextTask;
    this.runIndex.set(run.id, { runtime, run });
    this.onChange(runtime.task.id);
    this.onLog(`trigger ${runtime.task.id} run=${run.id} events=${run.events.length} trigger=${trigger}`);
    try {
      const prompt = buildRunPrompt(runtime.task, run.events, run);
      this.dispatch(runtime.task, run, prompt);
    } catch (error) {
      this.runDispatchFailed(run.id, error instanceof Error ? error.message : String(error));
    }
    return run;
  }

  private drain(runtime: TaskRuntime): void {
    for (let guard = 0; guard < 64; guard += 1) {
      if (runtime.activeRunId) return;
      if (!runtime.task.enabled) {
        runtime.mergeBuffer = [];
        runtime.queue = [];
        return;
      }
      if (runtime.mergeBuffer.length > 0) {
        const events = runtime.mergeBuffer.splice(0);
        const started = this.requestRun(runtime, events, 'event');
        if (started) return;
        if (runtime.activeRunId) return;
        // The batch was merged into the queue or dropped; continue draining.
        if (runtime.queue.length === 0) return;
        continue;
      }
      const next = runtime.queue.shift();
      if (!next) return;
      if (next.trigger === 'event' && this.hourlyCapped(runtime, this.now())) {
        this.recordSkipped(runtime, next.trigger, '每小时上限', next.events);
        continue;
      }
      this.startRun(runtime, next.events, next.trigger);
      return;
    }
  }

  private recordSkipped(
    runtime: TaskRuntime,
    trigger: 'event' | 'manual',
    reason: string,
    events: EventBrief[],
  ): void {
    const now = this.now();
    const run: RunRecord = {
      id: `run-${now.toString(36)}-${this.randomId()}`,
      taskId: runtime.task.id,
      trigger,
      startedAt: now,
      finishedAt: now,
      status: 'skipped',
      skipReason: reason,
      events: events.slice(-MAX_EVENTS_PER_RUN).map(brief),
    };
    runtime.runs.unshift(run);
    if (runtime.runs.length > MAX_RUNS_PER_TASK) runtime.runs.length = MAX_RUNS_PER_TASK;
    this.runIndex.set(run.id, { runtime, run });
    runtime.task = { ...runtime.task, lastStatus: 'skipped' };
    this.onLog(`skip ${runtime.task.id} reason=${reason} events=${events.length}`);
    this.onChange(runtime.task.id);
  }

  private clearPending(runtime: TaskRuntime): void {
    if (runtime.debounceTimer !== undefined) {
      this.clearTimer(runtime.debounceTimer);
      runtime.debounceTimer = undefined;
    }
    runtime.pendingEvents = [];
    runtime.mergeBuffer = [];
    runtime.queue = [];
  }

  private rememberSeen(runtime: TaskRuntime, id: string): void {
    runtime.seen.push(id);
    if (runtime.seen.length > MAX_SEEN_PER_TASK) {
      runtime.seen.splice(0, runtime.seen.length - MAX_SEEN_PER_TASK);
    }
  }

  private requireRuntime(taskId: string): TaskRuntime {
    const runtime = this.runtimes.get(taskId);
    if (!runtime) throw new Error(`找不到事件任务：${taskId}`);
    return runtime;
  }
}
