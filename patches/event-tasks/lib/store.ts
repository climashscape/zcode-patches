/**
 * File-backed storage for event tasks and their runtime state. Everything
 * lives under `<patchesDir>/event-tasks/`; writes go through a sibling temp
 * file so a crash never leaves a half-written JSON file.
 */

import {
  EVENT_TASKS_DIR_NAME,
  EVENT_TASKS_SCHEMA_VERSION,
  normalizePersistedState,
  normalizeStoredTask,
  type EventTask,
  type StoredStateFile,
  type StoredTaskFile,
} from './schema.js';

export interface EventStoreFs {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding?: 'utf8'): string;
  writeFileSync(path: string, data: string, options?: { mode?: number }): void;
  appendFileSync(path: string, data: string, options?: { mode?: number }): void;
  renameSync(from: string, to: string): void;
  unlinkSync(path: string): void;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): void;
  chmodSync?(path: string, mode: number): void;
}

export interface EventStorePath {
  join(...parts: string[]): string;
  dirname(path: string): string;
}

export interface LoadedTasks {
  tasks: EventTask[];
  problems: string[];
}

export class EventTaskStore {
  readonly dir: string;
  readonly tasksFile: string;
  readonly stateFile: string;
  readonly controlFile: string;
  readonly logFile: string;
  private preserveCorruptTasks = false;

  constructor(
    private readonly fs: EventStoreFs,
    private readonly path: EventStorePath,
    readonly patchesDir: string,
    readonly logDir: string,
  ) {
    this.dir = this.path.join(patchesDir, EVENT_TASKS_DIR_NAME);
    this.tasksFile = this.path.join(this.dir, 'tasks.json');
    this.stateFile = this.path.join(this.dir, 'state.json');
    this.controlFile = this.path.join(this.dir, 'control.json');
    this.logFile = this.path.join(logDir, 'event-tasks.log');
  }

  ensureDirs(): void {
    try {
      this.fs.mkdirSync(this.patchesDir, { recursive: true, mode: 0o700 });
      this.fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      this.fs.mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
      this.fs.chmodSync?.(this.dir, 0o700);
    } catch {
      // Read-only data directories still let the in-memory engine run.
    }
  }

  loadTasks(): LoadedTasks {
    const problems: string[] = [];
    if (!this.fs.existsSync(this.tasksFile)) return { tasks: [], problems };
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.fs.readFileSync(this.tasksFile, 'utf8'));
    } catch (error) {
      problems.push(`tasks.json 无法解析：${error instanceof Error ? error.message : String(error)}`);
      this.preserveCorruptTasks = true;
      return { tasks: [], problems };
    }
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { schemaVersion?: unknown }).schemaVersion === 'number' &&
      (parsed as { schemaVersion: number }).schemaVersion > EVENT_TASKS_SCHEMA_VERSION
    ) {
      problems.push('tasks.json 使用更高版本 schemaVersion，拒绝读取与覆盖');
      throw new Error('tasks.json schemaVersion is newer than this build supports');
    }
    const list =
      typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { tasks?: unknown }).tasks)
        ? (parsed as { tasks: unknown[] }).tasks
        : [];
    const tasks: EventTask[] = [];
    for (const item of list) {
      const task = normalizeStoredTask(item);
      if (task) tasks.push(task);
      else problems.push('跳过一条无法解析的事件任务');
    }
    return { tasks, problems };
  }

  saveTasks(tasks: EventTask[]): void {
    this.ensureDirs();
    if (this.preserveCorruptTasks) {
      try {
        if (this.fs.existsSync(this.tasksFile)) {
          const backup = `${this.tasksFile}.corrupt.bak`;
          this.fs.writeFileSync(backup, this.fs.readFileSync(this.tasksFile, 'utf8'), { mode: 0o600 });
          this.fs.chmodSync?.(backup, 0o600);
        }
      } catch {
        // Keep going: at least the valid tasks are saved.
      }
      this.preserveCorruptTasks = false;
    }
    const file: StoredTaskFile = { schemaVersion: EVENT_TASKS_SCHEMA_VERSION, tasks };
    this.writeAtomic(this.tasksFile, file);
  }

  loadState(): StoredStateFile {
    if (!this.fs.existsSync(this.stateFile)) {
      return { schemaVersion: EVENT_TASKS_SCHEMA_VERSION, tasks: {} };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.fs.readFileSync(this.stateFile, 'utf8'));
    } catch {
      return { schemaVersion: EVENT_TASKS_SCHEMA_VERSION, tasks: {} };
    }
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { schemaVersion?: unknown }).schemaVersion === 'number' &&
      (parsed as { schemaVersion: number }).schemaVersion > EVENT_TASKS_SCHEMA_VERSION
    ) {
      throw new Error('state.json schemaVersion is newer than this build supports');
    }
    return normalizePersistedState(parsed);
  }

  saveState(state: StoredStateFile): void {
    this.ensureDirs();
    this.writeAtomic(this.stateFile, {
      schemaVersion: EVENT_TASKS_SCHEMA_VERSION,
      tasks: state.tasks,
    });
  }

  writeControl(info: { socketPath: string; pid: number; updatedAt: number }): void {
    this.ensureDirs();
    this.writeAtomic(this.controlFile, info);
  }

  clearControl(): void {
    try {
      if (this.fs.existsSync(this.controlFile)) this.fs.unlinkSync(this.controlFile);
    } catch {
      // The next start overwrites a stale file anyway.
    }
  }

  readControl(): { socketPath: string; pid?: number } | null {
    try {
      if (!this.fs.existsSync(this.controlFile)) return null;
      const parsed: unknown = JSON.parse(this.fs.readFileSync(this.controlFile, 'utf8'));
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as { socketPath?: unknown }).socketPath === 'string'
      ) {
        return {
          socketPath: (parsed as { socketPath: string }).socketPath,
          ...(typeof (parsed as { pid?: unknown }).pid === 'number'
            ? { pid: (parsed as { pid: number }).pid }
            : {}),
        };
      }
    } catch {
      // Ignore malformed control metadata.
    }
    return null;
  }

  appendLog(line: string): void {
    try {
      this.ensureDirs();
      const existed = this.fs.existsSync(this.logFile);
      this.fs.appendFileSync(this.logFile, line, { mode: 0o600 });
      if (!existed) this.fs.chmodSync?.(this.logFile, 0o600);
    } catch {
      // Diagnostics must never break the engine.
    }
  }

  private writeAtomic(target: string, value: unknown): void {
    const text = `${JSON.stringify(value, null, 2)}\n`;
    const temp = `${target}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(temp, text, { mode: 0o600 });
      this.fs.chmodSync?.(temp, 0o600);
      this.fs.renameSync(temp, target);
    } catch (error) {
      try {
        if (this.fs.existsSync(temp)) this.fs.unlinkSync(temp);
      } catch {
        // Best effort cleanup.
      }
      throw error;
    }
  }
}
