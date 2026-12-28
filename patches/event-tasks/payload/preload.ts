import {
  EVENT_IPC,
  type EventModelsResult,
  type EventTaskChanged,
  type EventTaskStatus,
} from '../lib/ipc.js';
import type { EventTask, RunRecord } from '../lib/schema.js';

export interface PreloadElectron {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  };
}

export interface EventTasksBridge {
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

export const EVENT_TASKS_BRIDGE_KEY = 'zcodeEventTasks';

/** Expose the plain-data event tasks bridge to the app renderer. */
export default function install(host: { electron: PreloadElectron }): void {
  const { contextBridge, ipcRenderer } = host.electron;
  const wrappers: Array<{
    listener: (payload: EventTaskChanged) => void;
    wrapped: (event: unknown, payload: unknown) => void;
  }> = [];
  const api: EventTasksBridge = {
    list: () => ipcRenderer.invoke(EVENT_IPC.list) as Promise<{ enabled: boolean; tasks: EventTask[] }>,
    create: (input) => ipcRenderer.invoke(EVENT_IPC.create, input) as Promise<{ task: EventTask }>,
    update: (taskId, input) =>
      ipcRenderer.invoke(EVENT_IPC.update, taskId, input) as Promise<{ task: EventTask }>,
    remove: (taskId) => ipcRenderer.invoke(EVENT_IPC.remove, taskId) as Promise<{ deleted: boolean }>,
    setEnabled: (taskId, enabled) =>
      ipcRenderer.invoke(EVENT_IPC.setEnabled, taskId, enabled) as Promise<{ task: EventTask }>,
    runNow: (taskId) =>
      ipcRenderer.invoke(EVENT_IPC.runNow, taskId) as Promise<{
        started: boolean;
        runId?: string;
        queued?: boolean;
      }>,
    runs: (taskId, limit) =>
      ipcRenderer.invoke(EVENT_IPC.runs, taskId, limit) as Promise<{ runs: RunRecord[] }>,
    clearSeen: (taskId) => ipcRenderer.invoke(EVENT_IPC.clearSeen, taskId) as Promise<{ ok: boolean }>,
    models: () => ipcRenderer.invoke(EVENT_IPC.models) as Promise<EventModelsResult>,
    status: () => ipcRenderer.invoke(EVENT_IPC.status) as Promise<EventTaskStatus>,
    onChanged(listener) {
      const wrapped = (_event: unknown, payload: unknown) => {
        if (typeof payload !== 'object' || payload === null) return;
        listener(payload);
      };
      const entry = { listener, wrapped };
      wrappers.push(entry);
      ipcRenderer.on(EVENT_IPC.changed, wrapped);
      return () => {
        const index = wrappers.indexOf(entry);
        if (index >= 0) wrappers.splice(index, 1);
        ipcRenderer.removeListener(EVENT_IPC.changed, wrapped);
      };
    },
  };
  contextBridge.exposeInMainWorld(EVENT_TASKS_BRIDGE_KEY, api);
}
