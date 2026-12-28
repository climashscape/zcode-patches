/**
 * Generic event source loader. There are no preset event kinds: each task
 * points at a local ESM module (inline materialized or an absolute path) whose
 * default export receives a context and decides what counts as an event.
 */

import type { EventTask } from './schema.js';

export interface SourceEventInput {
  id: string;
  summary: string;
  at?: number;
  data?: Record<string, unknown>;
}

export interface ExternalEventInput {
  id?: string;
  summary?: string;
  at?: number;
  data?: Record<string, unknown>;
}

export interface SourceModuleContext {
  task: {
    id: string;
    title: string;
    prompt: string;
    workspacePath: string;
    workspaceIdentity?: string;
  };
  config: Record<string, unknown>;
  now(): number;
  log(message: string): void;
  reportError(message: string | undefined): void;
  emit(event: SourceEventInput): boolean;
  getState(): Record<string, unknown>;
  setState(state: Record<string, unknown>): void;
  isSeen(id: string): boolean;
  markSeen(id: string): void;
  onExternalEvent(listener: (event: ExternalEventInput) => void): () => void;
}

export interface SourceModuleInstance {
  start?(): void | Promise<void>;
  stop?(): void | Promise<void>;
}

export interface SourceWatchHandle {
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  close?(): void;
}

export interface SourceModuleFs {
  existsSync(path: string): boolean;
  watch?(path: string, listener: (...args: unknown[]) => void): SourceWatchHandle;
}

export interface SourceModuleDetectorOptions {
  task: EventTask;
  modulePath: string;
  moduleUrl: string;
  context: SourceModuleContext;
  watchModule?: boolean;
  /** Watch a directory instead of the module file itself (atomic editor saves replace the inode). */
  watchDir?: string;
  deps: {
    fs: SourceModuleFs;
    setTimer(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
    clearTimer(handle: ReturnType<typeof setTimeout>): void;
    log(message: string): void;
    onModuleChanged?: () => void;
  };
}

export interface SourceDetector {
  start(): void;
  stop(): void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as unknown as { unref?: () => void }).unref?.();
}

function resolveFactory(loaded: unknown): ((context: SourceModuleContext) => unknown) | undefined {
  let candidate: unknown = loaded;
  if (loaded && typeof loaded === 'object' && 'default' in loaded) {
    candidate = loaded.default;
  }
  if (typeof candidate === 'function') {
    return candidate as (context: SourceModuleContext) => unknown;
  }
  if (candidate && typeof candidate === 'object' && 'create' in candidate) {
    const create = (candidate as { create?: unknown }).create;
    if (typeof create === 'function') {
      return (context: SourceModuleContext) =>
        (create as (c: SourceModuleContext) => unknown).call(candidate, context);
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class SourceModuleDetector implements SourceDetector {
  private stopped = true;
  private instance?: SourceModuleInstance;
  private retry?: ReturnType<typeof setTimeout>;
  private watcher?: SourceWatchHandle;
  private watchTimer?: ReturnType<typeof setTimeout>;
  private watchRetry?: ReturnType<typeof setTimeout>;

  constructor(private readonly options: SourceModuleDetectorOptions) {}

  start(): void {
    this.stopped = false;
    this.watchSourceFile();
    void this.load();
  }

  stop(): void {
    this.stopped = true;
    if (this.retry !== undefined) {
      this.options.deps.clearTimer(this.retry);
      this.retry = undefined;
    }
    if (this.watchTimer !== undefined) {
      this.options.deps.clearTimer(this.watchTimer);
      this.watchTimer = undefined;
    }
    if (this.watchRetry !== undefined) {
      this.options.deps.clearTimer(this.watchRetry);
      this.watchRetry = undefined;
    }
    try {
      this.watcher?.close?.();
    } catch {
      // Ignore close failures.
    }
    this.watcher = undefined;
    const instance = this.instance;
    this.instance = undefined;
    if (instance?.stop) {
      try {
        const result = instance.stop();
        if (result && typeof result.catch === 'function') {
          void result.catch(() => undefined);
        }
      } catch (error) {
        this.options.deps.log(`source stop failed: ${errorMessage(error)}`);
      }
    }
  }

  private watchSourceFile(): void {
    if (!this.options.watchModule) return;
    const fs = this.options.deps.fs;
    if (typeof fs.watch !== 'function') return;
    const target = this.options.watchDir ?? this.options.modulePath;
    if (!fs.existsSync(target)) return;
    const base = this.options.modulePath.slice(this.options.modulePath.lastIndexOf('/') + 1);
    const scheduleRetry = (): void => {
      if (this.stopped || this.watchRetry !== undefined) return;
      this.watchRetry = this.options.deps.setTimer(() => {
        this.watchRetry = undefined;
        if (!this.stopped) this.watchSourceFile();
      }, 5000);
      unrefTimer(this.watchRetry);
    };
    try {
      const watcher = fs.watch(target, (...args: unknown[]) => {
        if (this.stopped) return;
        const filename = args[1];
        if (this.options.watchDir && typeof filename === 'string' && filename !== base) return;
        if (this.watchTimer !== undefined) this.options.deps.clearTimer(this.watchTimer);
        this.watchTimer = this.options.deps.setTimer(() => {
          this.watchTimer = undefined;
          if (this.stopped) return;
          this.options.deps.onModuleChanged?.();
        }, 250);
        unrefTimer(this.watchTimer);
      });
      watcher.on?.('error', () => {
        try {
          watcher.close?.();
        } catch {
          // Already closed.
        }
        if (this.watcher === watcher) this.watcher = undefined;
        scheduleRetry();
      });
      this.watcher = watcher;
    } catch {
      this.watcher = undefined;
      scheduleRetry();
    }
  }

  private async load(): Promise<void> {
    if (this.stopped) return;
    try {
      const loaded: unknown = await import(/* @vite-ignore */ this.options.moduleUrl);
      if (this.stopped) return;
      const factory = resolveFactory(loaded);
      if (!factory) throw new Error('事件源模块必须默认导出初始化函数');
      const created = await factory(this.options.context);
      if (this.stopped) {
        if (isRecord(created) && typeof created.stop === 'function') {
          try {
            await (created.stop as () => unknown).call(created);
          } catch {
            // Stopping after a late load is best effort.
          }
        }
        return;
      }
      const instance: SourceModuleInstance = isRecord(created)
        ? {
            ...(typeof created.start === 'function'
              ? { start: created.start as () => void | Promise<void> }
              : {}),
            ...(typeof created.stop === 'function'
              ? { stop: created.stop as () => void | Promise<void> }
              : {}),
          }
        : {};
      this.instance = instance;
      if (instance.start) await instance.start();
      if (this.stopped) {
        if (instance.stop) await instance.stop();
        else this.instance = undefined;
        return;
      }
      this.options.context.reportError(undefined);
      this.options.deps.log(`source started task=${this.options.task.id} module=${this.options.modulePath}`);
    } catch (error) {
      if (this.stopped) return;
      const message = errorMessage(error);
      this.options.context.reportError(`事件源启动失败：${message}`);
      this.options.deps.log(`source failed task=${this.options.task.id}: ${message}`);
      if (this.retry !== undefined) this.options.deps.clearTimer(this.retry);
      this.retry = this.options.deps.setTimer(() => {
        this.retry = undefined;
        void this.load();
      }, 30_000);
      unrefTimer(this.retry);
    }
  }
}
