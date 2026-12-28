/**
 * Main-process owner of event tasks: persistence, IPC, local control socket
 * for the MCP server and external event senders, event source module
 * lifecycle and the bridge that forwards runs to the host process.
 */

import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { flag } from '../../../src/payload-kit/flags.js';
import { resolveToolPaths } from '../../../src/payload-kit/paths.js';
import { EventTaskEngine } from '../lib/engine.js';
import {
  EVENT_IPC,
  EVENT_TASKS_SOCKET_NAME,
  EVENT_TASKS_VERSION,
  type EventModelsResult,
  type EventProviderOption,
  type EventTaskStatus,
} from '../lib/ipc.js';
import type { EventTask, ModelSelectionInput } from '../lib/schema.js';
import {
  EVENT_TASKS_UNIT,
  MAX_DETECTOR_STATE,
  MAX_EVENT_ID,
  cloneJsonRecord,
  hashString,
} from '../lib/schema.js';
import {
  SourceModuleDetector,
  type ExternalEventInput,
  type SourceDetector,
  type SourceModuleContext,
  type SourceModuleFs,
  type SourceWatchHandle,
} from '../lib/source-module.js';
import { EventTaskStore, type EventStoreFs } from '../lib/store.js';

function preferredSelectionOf(raw: unknown): ModelSelectionInput | undefined {
  if (!isRecord(raw)) return undefined;
  const providerId = typeof raw.providerId === 'string' ? raw.providerId : '';
  const modelId = typeof raw.modelId === 'string' ? raw.modelId : '';
  if (!providerId || !modelId) return undefined;
  const options =
    isRecord(raw.options) && typeof raw.options.reasoningLevel === 'string'
      ? { reasoningLevel: raw.options.reasoningLevel }
      : undefined;
  return { providerId, modelId, ...(options ? { options } : {}) };
}

export interface MainHost {
  require<T>(id: string): T;
}

interface WebContentsLike {
  getURL(): string;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

interface IpcEvent {
  sender?: { getURL?(): string; isDestroyed?(): boolean };
  returnValue?: unknown;
}

interface MainElectron {
  ipcMain: {
    handle(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => unknown): void;
    removeHandler?(channel: string): void;
  };
  webContents: { getAllWebContents(): WebContentsLike[] };
}

interface NetSocketLike {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  write(data: string): unknown;
  end?(): unknown;
  destroy?(): unknown;
  setEncoding?(encoding: string): unknown;
}

interface NetServerLike {
  listen(path: string, callback?: () => void): unknown;
  close(callback?: () => void): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  unref?(): unknown;
}

interface NetModuleLike {
  createServer(listener: (socket: NetSocketLike) => void): NetServerLike;
}

interface OsLike {
  homedir(): string;
  tmpdir(): string;
}

interface HostPortLike {
  postMessage(message: unknown): void;
}

interface HostMessage {
  type?: unknown;
  runId?: unknown;
  requestId?: unknown;
  ok?: unknown;
  taskId?: unknown;
  sessionId?: unknown;
  error?: unknown;
  failureKind?: unknown;
  outcome?: unknown;
  providers?: unknown;
  preferredSelection?: unknown;
}

type MainFs = EventStoreFs &
  SourceModuleFs & {
    readdirSync(path: string): string[];
    statSync(path: string): { isFile(): boolean; isDirectory(): boolean; mtimeMs: number; size: number };
    readFileSync(path: string, encoding: 'utf8'): string;
    mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): unknown;
    watch?(path: string, listener: (...args: unknown[]) => void): SourceWatchHandle;
  };

interface MainModules {
  fs: MainFs;
  path: { join(...parts: string[]): string; dirname(path: string): string };
  os: OsLike;
  net: NetModuleLike;
  url: { pathToFileURL(path: string): { href: string } };
  electron: MainElectron;
}

interface DispatchState {
  message: Record<string, unknown>;
  attempt: number;
  timer?: ReturnType<typeof setTimeout>;
  accepted: boolean;
}

interface ModelRequest {
  resolve(result: EventModelsResult): void;
  timer: ReturnType<typeof setTimeout>;
}

const RETRY_DELAYS = [400, 800, 1600, 3200, 6400];
const DISPATCH_TIMEOUT_MS = 30_000;
const PERSIST_DEBOUNCE_MS = 250;
const MAX_CONTROL_LINE = 1_048_576;
const PREPARE_RETRY_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function isTransientFailure(message: HostMessage): boolean {
  if (message.failureKind === 'transient') return true;
  const text = typeof message.error === 'string' ? message.error : '';
  return /not initialized|not started|startup is not ready|no local host|unavailable|尚未就绪|尚未 start|未初始化|不可用/i.test(
    text,
  );
}

class EventTasksService {
  readonly store: EventTaskStore;
  private engine?: EventTaskEngine;
  private active = false;
  private startupError?: string;
  private readonly detectors = new Map<string, { signature: string; detector: SourceDetector }>();
  private readonly externalListeners = new Map<string, Set<(event: ExternalEventInput) => void>>();
  private readonly dispatches = new Map<string, DispatchState>();
  private readonly modelRequests = new Map<string, ModelRequest>();
  private readonly prepareRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private persistTimer?: ReturnType<typeof setTimeout>;
  private server?: NetServerLike;
  private socketPath?: string;
  private requestCounter = 0;
  private externalCounter = 0;

  constructor(private readonly modules: MainModules) {
    const paths = resolveToolPaths((id) => this.loadModule(id));
    this.store = new EventTaskStore(modules.fs, modules.path, paths.patchesDir, paths.logDir);
  }

  private loadModule<T>(id: string): T {
    const map: Record<string, unknown> = {
      'node:os': this.modules.os,
      'node:path': this.modules.path,
      'node:fs': this.modules.fs,
    };
    return map[id] as T;
  }

  isActive(): boolean {
    return this.active;
  }

  log(message: string): void {
    this.store.appendLog(`${new Date().toISOString()} ${message}\n`);
  }

  start(): void {
    if (this.active) return;
    try {
      this.store.ensureDirs();
      const loaded = this.store.loadTasks();
      for (const problem of loaded.problems) this.log(`problem: ${problem}`);
      const state = this.store.loadState();
      const engine = new EventTaskEngine({
        dispatch: (task, run, prompt) => this.dispatchRun(task, run, prompt),
        onChange: (taskId) => {
          this.schedulePersist();
          this.broadcast(taskId, 'changed');
        },
        onLog: (message) => this.log(message),
      });
      engine.load(loaded.tasks, state);
      this.engine = engine;
      this.active = true;
      this.startupError = undefined;
      this.syncDetectors();
      this.startControlServer();
      this.broadcast(undefined, 'started');
      this.log(`engine started tasks=${loaded.tasks.length}`);
    } catch (error) {
      this.startupError = error instanceof Error ? error.message : String(error);
      this.active = false;
      this.engine = undefined;
      this.log(`engine start failed: ${this.startupError}`);
      this.broadcast(undefined, 'error');
    }
  }

  stop(): void {
    if (!this.active && !this.engine) return;
    this.active = false;
    this.clearPrepareRetry();
    this.stopDetectors();
    for (const state of this.dispatches.values()) {
      if (state.timer !== undefined) clearTimeout(state.timer);
    }
    this.dispatches.clear();
    for (const [requestId, pending] of this.modelRequests) {
      clearTimeout(pending.timer);
      pending.resolve({ providers: [], error: '事件任务服务已停止' });
      this.modelRequests.delete(requestId);
    }
    if (this.persistTimer !== undefined) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
    try {
      if (this.engine) {
        this.store.saveTasks(this.engine.listTasks());
        this.store.saveState(this.engine.snapshotState());
      }
    } catch (error) {
      this.log(`persist on stop failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.stopControlServer();
    this.engine = undefined;
    this.broadcast(undefined, 'stopped');
    this.log('engine stopped');
  }

  status(): EventTaskStatus {
    return {
      enabled: this.active,
      taskCount: this.engine?.listTasks().length ?? 0,
      ...(this.socketPath ? { socketPath: this.socketPath } : {}),
      dir: this.store.dir,
      ...(this.startupError ? { error: this.startupError } : {}),
      version: EVENT_TASKS_VERSION,
    };
  }

  private requireEngine(): EventTaskEngine {
    if (!this.active || !this.engine) {
      throw new Error(this.startupError ?? '事件任务补丁未开启或服务未启动');
    }
    return this.engine;
  }

  listTasks(): EventTask[] {
    return this.requireEngine().listTasks();
  }

  getTask(taskId: unknown): { task: EventTask; runs: ReturnType<EventTaskEngine['getRuns']> } {
    const id = stringField(taskId);
    if (!id) throw new Error('缺少 taskId');
    const engine = this.requireEngine();
    const task = engine.getTask(id);
    if (!task) throw new Error(`找不到事件任务：${id}`);
    return { task, runs: engine.getRuns(id) };
  }

  createTask(input: unknown): EventTask {
    const engine = this.requireEngine();
    const task = engine.createTask(input);
    this.syncDetectors();
    this.persistNow();
    this.log(`task created id=${task.id} source=${task.source.module ? 'module' : 'inline'}`);
    return task;
  }

  updateTask(taskId: unknown, input: unknown): EventTask {
    const id = stringField(taskId);
    if (!id) throw new Error('缺少 taskId');
    const engine = this.requireEngine();
    const task = engine.updateTask(id, input);
    this.clearPrepareRetry(id);
    this.syncDetectors();
    this.persistNow();
    this.log(`task updated id=${task.id}`);
    return task;
  }

  deleteTask(taskId: unknown): boolean {
    const id = stringField(taskId);
    if (!id) throw new Error('缺少 taskId');
    const engine = this.requireEngine();
    const deleted = engine.deleteTask(id);
    this.externalListeners.delete(id);
    this.clearPrepareRetry(id);
    this.syncDetectors();
    if (deleted) this.cleanupSourceFiles(id);
    this.persistNow();
    if (deleted) this.log(`task deleted id=${id}`);
    return deleted;
  }

  setEnabled(taskId: unknown, enabled: unknown): EventTask {
    const id = stringField(taskId);
    if (!id) throw new Error('缺少 taskId');
    if (typeof enabled !== 'boolean') throw new Error('enabled 必须是布尔值');
    const engine = this.requireEngine();
    const task = engine.setEnabled(id, enabled);
    this.syncDetectors();
    this.persistNow();
    return task;
  }

  runNow(taskId: unknown): { started: boolean; runId?: string; queued?: boolean } {
    const id = stringField(taskId);
    if (!id) throw new Error('缺少 taskId');
    const engine = this.requireEngine();
    const result = engine.runNow(id);
    this.syncDetectors();
    this.persistNow();
    return result;
  }

  getRuns(taskId: unknown, limit?: unknown): ReturnType<EventTaskEngine['getRuns']> {
    const id = stringField(taskId);
    if (!id) throw new Error('缺少 taskId');
    const engine = this.requireEngine();
    if (!engine.getTask(id)) throw new Error(`找不到事件任务：${id}`);
    const max = typeof limit === 'number' && Number.isFinite(limit) ? Math.max(1, Math.min(50, limit)) : 50;
    return engine.getRuns(id).slice(0, max);
  }

  clearSeen(taskId: unknown): boolean {
    const id = stringField(taskId);
    if (!id) throw new Error('缺少 taskId');
    const engine = this.requireEngine();
    if (!engine.getTask(id)) throw new Error(`找不到事件任务：${id}`);
    const entry = this.detectors.get(id);
    if (entry) {
      try {
        entry.detector.stop();
      } catch {
        // Restarting the source below still clears the engine state.
      }
      this.detectors.delete(id);
      this.externalListeners.delete(id);
      this.clearPrepareRetry(id);
    }
    engine.clearSeen(id);
    this.syncDetectors();
    this.persistNow();
    return true;
  }

  private stopDetectors(): void {
    for (const entry of this.detectors.values()) {
      try {
        entry.detector.stop();
      } catch (error) {
        this.log(`detector stop failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.detectors.clear();
    this.externalListeners.clear();
  }

  /** Deliver an external event to a task's source module, or ingest it directly when no listener exists. */
  emitEvent(input: unknown): { accepted: boolean; forwarded: boolean; direct?: boolean } {
    if (!isRecord(input)) throw new Error('emit 参数必须是对象');
    const taskId = stringField(input.taskId);
    if (!taskId) throw new Error('缺少 taskId');
    const engine = this.requireEngine();
    const task = engine.getTask(taskId);
    if (!task) throw new Error(`找不到事件任务：${taskId}`);
    const data = isRecord(input.data) ? input.data : undefined;
    const event: ExternalEventInput = {
      ...(typeof input.id === 'string' && input.id.trim() ? { id: input.id.trim() } : {}),
      ...(typeof input.summary === 'string' && input.summary.trim() ? { summary: input.summary.trim() } : {}),
      ...(typeof input.at === 'number' && Number.isFinite(input.at) ? { at: input.at } : {}),
      ...(data ? { data } : {}),
    };
    const listeners = this.externalListeners.get(taskId);
    if (listeners && listeners.size > 0) {
      for (const listener of [...listeners]) {
        try {
          listener({ ...event });
        } catch (error) {
          this.log(
            `external listener failed task=${taskId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      return { accepted: true, forwarded: true };
    }
    const now = Date.now();
    this.externalCounter += 1;
    const id =
      event.id ??
      `external:${now.toString(36)}:${this.externalCounter.toString(36)}:${hashString(`${taskId}|${event.summary ?? ''}`)}`;
    const accepted = engine.ingestEvent(taskId, {
      id,
      summary: event.summary ?? '外部事件',
      at: event.at ?? now,
      ...(event.data ? { data: event.data } : {}),
    });
    return { accepted, forwarded: false, direct: true };
  }

  requestModels(): Promise<EventModelsResult> {
    if (!this.active) {
      return Promise.resolve({ providers: [], error: '事件任务补丁未开启' });
    }
    const port = this.hostPort();
    if (!port) {
      return Promise.resolve({ providers: [], error: '本地 Host 尚未就绪，请稍后重试' });
    }
    this.requestCounter += 1;
    const requestId = `models-${Date.now().toString(36)}-${this.requestCounter}`;
    return new Promise<EventModelsResult>((resolve) => {
      const timer = setTimeout(() => {
        this.modelRequests.delete(requestId);
        resolve({ providers: [], error: '读取模型列表超时' });
      }, 8000);
      (timer as unknown as { unref?: () => void }).unref?.();
      this.modelRequests.set(requestId, { resolve, timer });
      try {
        port.postMessage({ type: 'zpt:event-models', requestId });
      } catch (error) {
        clearTimeout(timer);
        this.modelRequests.delete(requestId);
        resolve({ providers: [], error: error instanceof Error ? error.message : String(error) });
      }
    });
  }

  onHostMessage(raw: unknown): void {
    if (!isRecord(raw)) return;
    const message = raw as HostMessage;
    if (message.type === 'zpt:event-run-result') {
      this.onRunResult(message);
      return;
    }
    if (message.type === 'zpt:event-run-finished') {
      const runId = stringField(message.runId);
      if (!runId) return;
      const state = this.dispatches.get(runId);
      if (state?.timer !== undefined) clearTimeout(state.timer);
      this.dispatches.delete(runId);
      if (!this.engine) return;
      const outcome = message.outcome === 'succeeded' ? 'succeeded' : 'failed';
      const error = typeof message.error === 'string' ? message.error : undefined;
      this.engine.runFinished(runId, outcome, error);
      return;
    }
    if (message.type === 'zpt:event-models-result') {
      const requestId = stringField(message.requestId);
      if (!requestId) return;
      const pending = this.modelRequests.get(requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.modelRequests.delete(requestId);
      if (message.ok === true) {
        const preferred = preferredSelectionOf(message.preferredSelection);
        pending.resolve({
          providers: normalizeProviders(message.providers),
          ...(preferred ? { preferredSelection: preferred } : {}),
        });
      } else {
        pending.resolve({
          providers: [],
          error: typeof message.error === 'string' ? message.error : '读取模型列表失败',
        });
      }
    }
  }

  private onRunResult(message: HostMessage): void {
    const runId = stringField(message.runId);
    if (!runId) return;
    const state = this.dispatches.get(runId);
    if (state?.timer !== undefined) clearTimeout(state.timer);
    if (!this.engine) return;
    if (message.ok === true) {
      if (state) {
        state.accepted = true;
        delete state.timer;
        this.dispatches.delete(runId);
      }
      const sessionId = stringField(message.sessionId) ?? stringField(message.taskId);
      this.engine.runAccepted(runId, sessionId);
      return;
    }
    const error = typeof message.error === 'string' ? message.error : '派发到 Host 失败';
    const attempt = state?.attempt ?? 0;
    if (state && isTransientFailure(message) && attempt < RETRY_DELAYS.length) {
      this.scheduleDispatchRetry(runId, state, error);
      return;
    }
    this.dispatches.delete(runId);
    this.engine.runDispatchFailed(runId, error);
  }

  private dispatchRun(task: EventTask, run: { id: string }, prompt: string): void {
    const message: Record<string, unknown> = {
      type: 'zpt:event-run',
      runId: run.id,
      prompt,
      task: {
        id: task.id,
        title: task.title,
        workspacePath: task.workspacePath,
        ...(task.workspaceIdentity ? { workspaceIdentity: task.workspaceIdentity } : {}),
        ...(task.projectId ? { projectId: task.projectId } : {}),
        ...(task.modelSelection ? { modelSelection: task.modelSelection } : {}),
        mode: task.mode,
      },
    };
    const state: DispatchState = { message, attempt: 0, accepted: false };
    this.dispatches.set(run.id, state);
    this.sendDispatch(run.id, state);
  }

  private sendDispatch(runId: string, state: DispatchState): void {
    if (!this.active) return;
    const port = this.hostPort();
    if (!port) {
      if (state.attempt < RETRY_DELAYS.length) {
        this.scheduleDispatchRetry(runId, state, '没有可用的本地 Host 进程');
      } else {
        this.dispatches.delete(runId);
        this.engine?.runDispatchFailed(runId, '没有可用的本地 Host 进程');
      }
      return;
    }
    try {
      port.postMessage(state.message);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (state.attempt < RETRY_DELAYS.length) {
        this.scheduleDispatchRetry(runId, state, message);
      } else {
        this.dispatches.delete(runId);
        this.engine?.runDispatchFailed(runId, `派发到 Host 失败：${message}`);
      }
      return;
    }
    const timer = setTimeout(() => {
      if (!this.dispatches.has(runId) || state.accepted) return;
      if (state.attempt < RETRY_DELAYS.length) {
        this.scheduleDispatchRetry(runId, state, '派发超时');
      } else {
        this.dispatches.delete(runId);
        this.engine?.runDispatchFailed(runId, '派发到 Host 超时');
      }
    }, DISPATCH_TIMEOUT_MS);
    (timer as unknown as { unref?: () => void }).unref?.();
    state.timer = timer;
  }

  private scheduleDispatchRetry(runId: string, state: DispatchState, reason: string): void {
    if (state.timer !== undefined) clearTimeout(state.timer);
    const delay = RETRY_DELAYS[Math.min(state.attempt, RETRY_DELAYS.length - 1)] ?? 6400;
    state.attempt += 1;
    this.log(`dispatch retry run=${runId} attempt=${state.attempt} reason=${reason}`);
    const timer = setTimeout(() => {
      state.timer = undefined;
      this.sendDispatch(runId, state);
    }, delay);
    (timer as unknown as { unref?: () => void }).unref?.();
    state.timer = timer;
  }

  private hostPort(): HostPortLike | null {
    try {
      const provider = (globalThis as { __zcodeEventTasksHostPorts?: () => HostPortLike | null })
        .__zcodeEventTasksHostPorts;
      if (typeof provider !== 'function') return null;
      const port = provider();
      return port && typeof port.postMessage === 'function' ? port : null;
    } catch {
      return null;
    }
  }

  private syncDetectors(): void {
    if (!this.active || !this.engine) return;
    const engine = this.engine;
    const tasks = engine.listTasks();
    const wanted = new Map<string, { task: EventTask; signature: string }>();
    for (const task of tasks) {
      if (!task.enabled) continue;
      wanted.set(task.id, {
        task,
        signature: JSON.stringify({ source: task.source, workspacePath: task.workspacePath }),
      });
    }
    for (const taskId of [...this.prepareRetryTimers.keys()]) {
      if (!wanted.has(taskId)) this.clearPrepareRetry(taskId);
    }
    for (const [taskId, entry] of this.detectors) {
      const target = wanted.get(taskId);
      if (target && target.signature === entry.signature) continue;
      try {
        entry.detector.stop();
      } catch {
        // Keep reconciling other detectors.
      }
      this.detectors.delete(taskId);
      this.externalListeners.delete(taskId);
    }
    for (const [taskId, target] of wanted) {
      if (this.detectors.has(taskId)) continue;
      const task = target.task;
      let prepared: { path: string; url: string; watch: boolean };
      try {
        prepared = this.materializeSource(task);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.log(`source prepare failed task=${taskId}: ${message}`);
        engine.noteTaskError(taskId, `事件源准备失败：${message}`);
        this.schedulePrepareRetry(taskId);
        continue;
      }
      this.clearPrepareRetry(taskId);
      const readTask = (): EventTask => engine.getTask(task.id) ?? task;
      const taskInfo: SourceModuleContext['task'] = {
        get id() {
          return task.id;
        },
        get title() {
          return readTask().title;
        },
        get prompt() {
          return readTask().prompt;
        },
        get workspacePath() {
          return readTask().workspacePath;
        },
        get workspaceIdentity() {
          return readTask().workspaceIdentity;
        },
      };
      const context: SourceModuleContext = {
        task: taskInfo,
        config: task.source.config ? cloneJsonRecord(task.source.config) : {},
        now: () => Date.now(),
        log: (message) => {
          this.log(`[${task.id}] ${message.slice(0, 4000)}`);
        },
        reportError: (message) => engine.noteTaskError(task.id, message),
        emit: (event) => {
          if (!event || typeof event.id !== 'string' || !event.id.trim()) {
            throw new Error('ctx.emit 需要非空事件 id');
          }
          const id = event.id.trim();
          if (id.length > MAX_EVENT_ID) {
            throw new Error(`ctx.emit 的事件 id 过长（最多 ${MAX_EVENT_ID} 字符）`);
          }
          const summary = typeof event.summary === 'string' && event.summary.trim() ? event.summary : id;
          return engine.ingestEvent(task.id, {
            id,
            summary,
            ...(typeof event.at === 'number' && Number.isFinite(event.at) ? { at: event.at } : {}),
            ...(isRecord(event.data) ? { data: event.data } : {}),
          });
        },
        getState: () => engine.getDetectorState(task.id),
        setState: (state) => {
          if (!engine.setDetectorState(task.id, isRecord(state) ? state : {})) {
            throw new Error(`ctx.setState 需要不超过 ${MAX_DETECTOR_STATE} 字符的 JSON 对象`);
          }
          this.schedulePersist();
        },
        isSeen: (id) => engine.hasSeen(task.id, id),
        markSeen: (id) => {
          engine.markSeen(task.id, id);
          this.schedulePersist();
        },
        onExternalEvent: (listener) => {
          let listeners = this.externalListeners.get(task.id);
          if (!listeners) {
            listeners = new Set();
            this.externalListeners.set(task.id, listeners);
          }
          listeners.add(listener);
          return () => {
            const current = this.externalListeners.get(task.id);
            if (!current) return;
            current.delete(listener);
            if (current.size === 0) this.externalListeners.delete(task.id);
          };
        },
      };
      try {
        const detector = new SourceModuleDetector({
          task,
          modulePath: prepared.path,
          moduleUrl: prepared.url,
          context,
          watchModule: prepared.watch,
          ...(prepared.watch ? { watchDir: this.modules.path.dirname(prepared.path) } : {}),
          deps: {
            fs: this.modules.fs,
            setTimer: (fn, ms) => setTimeout(fn, ms),
            clearTimer: (handle) => clearTimeout(handle),
            log: (message) => this.log(message),
            onModuleChanged: () => this.restartDetector(task.id, 'module changed'),
          },
        });
        detector.start();
        this.detectors.set(taskId, { signature: target.signature, detector });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.log(`source start failed task=${taskId}: ${message}`);
        engine.noteTaskError(taskId, `事件源启动失败：${message}`);
        this.schedulePrepareRetry(taskId);
      }
    }
  }

  private schedulePrepareRetry(taskId: string): void {
    if (this.prepareRetryTimers.has(taskId)) return;
    const timer = setTimeout(() => {
      this.prepareRetryTimers.delete(taskId);
      if (this.active && this.engine) this.syncDetectors();
    }, PREPARE_RETRY_MS);
    (timer as unknown as { unref?: () => void }).unref?.();
    this.prepareRetryTimers.set(taskId, timer);
  }

  private clearPrepareRetry(taskId?: string): void {
    if (taskId !== undefined) {
      const timer = this.prepareRetryTimers.get(taskId);
      if (timer !== undefined) clearTimeout(timer);
      this.prepareRetryTimers.delete(taskId);
      return;
    }
    for (const timer of this.prepareRetryTimers.values()) clearTimeout(timer);
    this.prepareRetryTimers.clear();
  }

  private materializeSource(task: EventTask): { path: string; url: string; watch: boolean } {
    const source = task.source;
    if (source.code) {
      const sourcesDir = this.modules.path.join(this.store.dir, 'sources');
      try {
        this.modules.fs.mkdirSync(sourcesDir, { recursive: true, mode: 0o700 });
        this.modules.fs.chmodSync?.(sourcesDir, 0o700);
      } catch {
        // Existing directory permissions are best effort.
      }
      const hash = hashString(source.code);
      const filePath = this.modules.path.join(sourcesDir, `${task.id}-${hash}.mjs`);
      let matches = false;
      if (this.modules.fs.existsSync(filePath)) {
        try {
          matches = this.modules.fs.readFileSync(filePath, 'utf8') === source.code;
        } catch {
          matches = false;
        }
      }
      if (!matches) {
        const temp = `${filePath}.${process.pid}.tmp`;
        try {
          this.modules.fs.writeFileSync(temp, source.code, { mode: 0o600 });
          this.modules.fs.chmodSync?.(temp, 0o600);
          this.modules.fs.renameSync(temp, filePath);
        } catch (error) {
          try {
            if (this.modules.fs.existsSync(temp)) this.modules.fs.unlinkSync(temp);
          } catch {
            // Ignore cleanup failure.
          }
          throw error;
        }
      } else {
        try {
          this.modules.fs.chmodSync?.(filePath, 0o600);
        } catch {
          // Best effort permission hardening.
        }
      }
      this.cleanupSourceFiles(task.id, filePath);
      const url = `${this.modules.url.pathToFileURL(filePath).href}?v=${hash}`;
      return { path: filePath, url, watch: false };
    }
    const modulePath = source.module ?? '';
    if (!this.modules.fs.existsSync(modulePath)) {
      throw new Error(`事件源模块不存在：${modulePath}`);
    }
    let stat: { mtimeMs: number; size: number; isFile(): boolean };
    try {
      stat = this.modules.fs.statSync(modulePath);
    } catch (error) {
      throw new Error(
        `事件源模块无法读取：${modulePath}（${error instanceof Error ? error.message : String(error)}）`,
      );
    }
    if (!stat.isFile()) throw new Error(`事件源模块不是文件：${modulePath}`);
    const url = `${this.modules.url.pathToFileURL(modulePath).href}?v=${Math.round(stat.mtimeMs)}-${stat.size}`;
    return { path: modulePath, url, watch: true };
  }

  private cleanupSourceFiles(taskId: string, keepPath?: string): void {
    const sourcesDir = this.modules.path.join(this.store.dir, 'sources');
    if (!this.modules.fs.existsSync(sourcesDir)) return;
    try {
      const names = this.modules.fs.readdirSync(sourcesDir);
      for (const name of names) {
        if (!name.startsWith(`${taskId}-`) || !name.endsWith('.mjs')) continue;
        const full = this.modules.path.join(sourcesDir, name);
        if (keepPath && full === keepPath) continue;
        try {
          this.modules.fs.unlinkSync(full);
        } catch {
          // Best effort cleanup.
        }
      }
    } catch {
      // Ignore directory scan failures.
    }
  }

  private restartDetector(taskId: string, reason = 'restart'): void {
    if (!this.active || !this.engine) return;
    const entry = this.detectors.get(taskId);
    if (!entry) return;
    try {
      entry.detector.stop();
    } catch {
      // Restart is best effort.
    }
    this.detectors.delete(taskId);
    this.externalListeners.delete(taskId);
    this.clearPrepareRetry(taskId);
    this.log(`source restarting task=${taskId} reason=${reason}`);
    this.syncDetectors();
  }

  private schedulePersist(): void {
    if (this.persistTimer !== undefined) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      this.persistNow();
    }, PERSIST_DEBOUNCE_MS);
    (this.persistTimer as unknown as { unref?: () => void }).unref?.();
  }

  private persistNow(): void {
    if (this.persistTimer !== undefined) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
    if (!this.engine || !this.active) return;
    try {
      this.store.saveTasks(this.engine.listTasks());
      this.store.saveState(this.engine.snapshotState());
    } catch (error) {
      this.log(`persist failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private broadcast(taskId: string | undefined, reason: string): void {
    const payload = { ...(taskId ? { taskId } : {}), reason, at: Date.now() };
    for (const contents of this.modules.electron.webContents.getAllWebContents()) {
      try {
        if (!contents.isDestroyed() && isAppWindow(contents.getURL())) {
          contents.send(EVENT_IPC.changed, payload);
        }
      } catch {
        // A window that went away mid-iteration is not an error.
      }
    }
  }

  private startControlServer(): void {
    this.stopControlServer();
    this.store.clearControl();
    const candidate = this.modules.path.join(this.store.dir, EVENT_TASKS_SOCKET_NAME);
    let socketPath = candidate;
    if (Buffer.byteLength(candidate, 'utf8') > 100) {
      const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
      const suffix = hashString(this.store.dir).slice(0, 8);
      const fallbackDir = this.modules.path.join(
        this.modules.os.tmpdir(),
        `zcode-event-tasks-${uid}-${suffix}`,
      );
      try {
        this.modules.fs.mkdirSync(fallbackDir, { recursive: true, mode: 0o700 });
        this.modules.fs.chmodSync?.(fallbackDir, 0o700);
      } catch {
        // The listen call below reports a real failure.
      }
      socketPath = this.modules.path.join(fallbackDir, EVENT_TASKS_SOCKET_NAME);
    }
    try {
      if (this.modules.fs.existsSync(socketPath)) this.modules.fs.unlinkSync(socketPath);
    } catch {
      // A stale socket is replaced below.
    }
    try {
      const server = this.modules.net.createServer((socket) => {
        let buffer = '';
        socket.setEncoding?.('utf8');
        socket.on('data', (chunk: unknown) => {
          buffer += typeof chunk === 'string' ? chunk : '';
          if (buffer.length > MAX_CONTROL_LINE) {
            buffer = '';
            try {
              socket.write(`${JSON.stringify({ ok: false, error: 'control line too large' })}\n`);
            } catch {
              // Ignore broken clients.
            }
            return;
          }
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line) void this.handleControlLine(socket, line);
            newline = buffer.indexOf('\n');
          }
        });
        socket.on('error', () => undefined);
      });
      server.on('error', (error: unknown) => {
        this.log(`control server error: ${error instanceof Error ? error.message : String(error)}`);
        if (this.server === server) {
          this.server = undefined;
          this.socketPath = undefined;
        }
        try {
          server.close();
        } catch {
          // Already closed.
        }
      });
      server.listen(socketPath, () => {
        try {
          this.modules.fs.chmodSync?.(socketPath, 0o600);
        } catch {
          // Best effort; the directory is already 0700.
        }
        this.socketPath = socketPath;
        this.store.writeControl({ socketPath, pid: process.pid, updatedAt: Date.now() });
        this.log(`control socket listening at ${socketPath}`);
      });
      this.server = server;
    } catch (error) {
      this.log(`control server start failed: ${error instanceof Error ? error.message : String(error)}`);
      this.server = undefined;
      this.socketPath = undefined;
    }
  }

  private stopControlServer(): void {
    const server = this.server;
    this.server = undefined;
    const socketPath = this.socketPath;
    this.socketPath = undefined;
    if (server) {
      try {
        server.close();
      } catch {
        // Already closed.
      }
    }
    if (socketPath) {
      try {
        if (this.modules.fs.existsSync(socketPath)) this.modules.fs.unlinkSync(socketPath);
      } catch {
        // Best effort.
      }
    }
    this.store.clearControl();
  }

  private async handleControlLine(socket: NetSocketLike, line: string): Promise<void> {
    let requestId: unknown;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed)) throw new Error('请求必须是 JSON 对象');
      requestId = parsed.id;
      const op = typeof parsed.op === 'string' ? parsed.op : '';
      if (!op) throw new Error('缺少 op');
      const result = await this.controlOp(op, parsed);
      socket.write(
        `${JSON.stringify({ ...(requestId !== undefined ? { id: requestId } : {}), ok: true, result })}\n`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        socket.write(
          `${JSON.stringify({ ...(requestId !== undefined ? { id: requestId } : {}), ok: false, error: message })}\n`,
        );
      } catch {
        // Ignore write errors to closing clients.
      }
    }
  }

  private async controlOp(op: string, request: Record<string, unknown>): Promise<unknown> {
    if (op === 'status') return this.status();
    if (op === 'models') return this.requestModels();
    const engine = this.requireEngine();
    switch (op) {
      case 'list':
        return { tasks: engine.listTasks() };
      case 'get':
        return this.getTask(request.taskId);
      case 'create':
        return { task: this.createTask(request.input ?? request.task) };
      case 'update':
        return { task: this.updateTask(request.taskId, request.input ?? request.patch) };
      case 'delete':
        return { deleted: this.deleteTask(request.taskId) };
      case 'setEnabled':
        return { task: this.setEnabled(request.taskId, request.enabled) };
      case 'runNow':
        return this.runNow(request.taskId);
      case 'history':
        return { runs: this.getRuns(request.taskId, request.limit) };
      case 'clearSeen':
        return { ok: this.clearSeen(request.taskId) };
      case 'emit':
        return this.emitEvent(request);
      default:
        throw new Error(`未知控制操作：${op}`);
    }
  }
}

function normalizeProviders(raw: unknown): EventProviderOption[] {
  if (!Array.isArray(raw)) return [];
  const providers: EventProviderOption[] = [];
  for (const entry of raw.slice(0, 100)) {
    if (!isRecord(entry)) continue;
    const providerId = typeof entry.providerId === 'string' ? entry.providerId : '';
    if (!providerId) continue;
    const models: EventProviderOption['models'] = [];
    if (Array.isArray(entry.models)) {
      for (const model of entry.models.slice(0, 300)) {
        if (!isRecord(model)) continue;
        const modelId = typeof model.modelId === 'string' ? model.modelId : '';
        if (!modelId) continue;
        const reasoningLevels = Array.isArray(model.reasoningLevels)
          ? model.reasoningLevels.filter((level): level is string => typeof level === 'string')
          : [];
        models.push({
          modelId,
          reasoningLevels,
          ...(typeof model.defaultReasoningLevel === 'string'
            ? { defaultReasoningLevel: model.defaultReasoningLevel }
            : {}),
        });
      }
    }
    if (models.length === 0) continue;
    providers.push({
      providerId,
      ...(typeof entry.providerName === 'string' ? { providerName: entry.providerName } : {}),
      models,
    });
  }
  return providers;
}

function isAppEvent(event: IpcEvent): boolean {
  try {
    const sender = event?.sender;
    if (!sender || sender.isDestroyed?.()) return false;
    return isAppWindow(sender.getURL?.() ?? '');
  } catch {
    return false;
  }
}

export default function install(host: MainHost): void {
  const modules: MainModules = {
    fs: host.require<MainFs>('node:fs'),
    path: host.require<MainModules['path']>('node:path'),
    os: host.require<OsLike>('node:os'),
    net: host.require<NetModuleLike>('node:net'),
    url: host.require<MainModules['url']>('node:url'),
    electron: host.require<MainElectron>('electron'),
  };
  const service = new EventTasksService(modules);
  const globalScope = globalThis as { __zcodeEventTasksMain?: { onHostMessage(message: unknown): void } };
  globalScope.__zcodeEventTasksMain = {
    onHostMessage: (message: unknown) => service.onHostMessage(message),
  };

  const requireEnabled = (): EventTasksService => {
    if (!flag(EVENT_TASKS_UNIT, false) || !service.isActive()) {
      throw new Error('事件任务补丁未开启或服务未启动');
    }
    return service;
  };

  const handlers: Array<[string, (event: IpcEvent, ...args: unknown[]) => unknown]> = [
    [EVENT_IPC.status, () => service.status()],
    [EVENT_IPC.list, () => ({ enabled: service.isActive(), tasks: requireEnabled().listTasks() })],
    [EVENT_IPC.create, (_event, input) => ({ task: requireEnabled().createTask(input) })],
    [EVENT_IPC.update, (_event, taskId, input) => ({ task: requireEnabled().updateTask(taskId, input) })],
    [EVENT_IPC.remove, (_event, taskId) => ({ deleted: requireEnabled().deleteTask(taskId) })],
    [
      EVENT_IPC.setEnabled,
      (_event, taskId, enabled) => ({ task: requireEnabled().setEnabled(taskId, enabled) }),
    ],
    [EVENT_IPC.runNow, (_event, taskId) => requireEnabled().runNow(taskId)],
    [EVENT_IPC.runs, (_event, taskId, limit) => ({ runs: requireEnabled().getRuns(taskId, limit) })],
    [EVENT_IPC.clearSeen, (_event, taskId) => ({ ok: requireEnabled().clearSeen(taskId) })],
    [EVENT_IPC.models, () => service.requestModels()],
  ];
  for (const [channel, handler] of handlers) {
    try {
      modules.electron.ipcMain.removeHandler?.(channel);
    } catch {
      // A missing remover only matters on hot reload.
    }
    modules.electron.ipcMain.handle(channel, (event, ...args) => {
      if (!isAppEvent(event)) throw new Error('zp: request from a non-app window');
      return handler(event, ...args);
    });
  }

  const enabled = flag(EVENT_TASKS_UNIT, false);
  if (enabled) service.start();
  try {
    globalThis.__zcodePatches?.subscribe((state) => {
      const next = state?.flags?.[EVENT_TASKS_UNIT] === true;
      if (next && !service.isActive()) service.start();
      else if (!next && service.isActive()) service.stop();
    });
  } catch {
    // Without the runtime the unit stays at its default (off).
  }
}
