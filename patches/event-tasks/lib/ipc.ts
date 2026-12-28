import type { ModelSelectionInput } from './schema.js';

/** IPC channels between renderer, preload and the main process for event tasks. */
export const EVENT_IPC = {
  list: 'zp:event-tasks:list',
  create: 'zp:event-tasks:create',
  update: 'zp:event-tasks:update',
  remove: 'zp:event-tasks:delete',
  setEnabled: 'zp:event-tasks:set-enabled',
  runNow: 'zp:event-tasks:run-now',
  runs: 'zp:event-tasks:runs',
  clearSeen: 'zp:event-tasks:clear-seen',
  models: 'zp:event-tasks:models',
  status: 'zp:event-tasks:status',
  changed: 'zp:event-tasks:changed',
} as const;

export interface EventTaskChanged {
  taskId?: string;
  reason?: string;
  at?: number;
}

export interface EventModelOption {
  modelId: string;
  reasoningLevels: string[];
  defaultReasoningLevel?: string;
}

export interface EventProviderOption {
  providerId: string;
  providerName?: string;
  models: EventModelOption[];
}

export interface EventModelsResult {
  providers: EventProviderOption[];
  preferredSelection?: ModelSelectionInput;
  error?: string;
}

export interface EventTaskStatus {
  enabled: boolean;
  taskCount: number;
  socketPath?: string;
  dir?: string;
  error?: string;
  version: number;
}

export const EVENT_TASKS_VERSION = 1;
export const EVENT_TASKS_SOCKET_NAME = 'control.sock';
export const CONTROL_FILE_NAME = 'control.json';
export const EVENT_TASKS_MCP_SERVER = 'event_tasks';
