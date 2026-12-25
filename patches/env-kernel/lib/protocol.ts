import {
  isJsonValue,
  isPlainObject,
  type AppDescribeView,
  type AppInstance,
  type AuditEntry,
  type CapabilityRecord,
  type DocumentRecord,
  type DocumentSummary,
  type EnvErrorCode,
  type EnvErrorPayload,
  type EnvEvent,
  type JsonValue,
  type SessionBinding,
} from './types.js';

export type { EnvEvent } from './types.js';

export const MAX_LINE_BYTES = 4 * 1024 * 1024;

export const ENV_METHODS = {
  PING: 'ping',
  APP_LIST: 'app.list',
  APP_DESCRIBE: 'app.describe',
  DOC_LIST: 'doc.list',
  DOC_READ: 'doc.read',
  DOC_WRITE: 'doc.write',
  CAPABILITY_LIST: 'capability.list',
  CAPABILITY_INSTALL: 'capability.install',
  CAPABILITY_ENABLE: 'capability.enable',
  CAPABILITY_DISABLE: 'capability.disable',
  CAPABILITY_ROLLBACK: 'capability.rollback',
  CAPABILITY_REMOVE: 'capability.remove',
  BINDING_BIND: 'binding.bind',
  BINDING_UNBIND: 'binding.unbind',
  BINDING_LIST: 'binding.list',
  AUDIT_LIST: 'audit.list',
  EVENT_SUBSCRIBE: 'event.subscribe',
} as const;

export type EnvId = string | number;

export interface EnvRequest {
  id: EnvId;
  method: string;
  params?: unknown;
}

export interface EnvResponse {
  id: EnvId | null;
  ok: boolean;
  result?: unknown;
  error?: EnvErrorPayload;
}

export type PingParams = Record<string, never>;
export interface PingResult {
  pong: true;
  ts: string;
}

export interface AppListParams {
  appId?: string;
}
export interface AppListResult {
  apps: AppInstance[];
}

export interface AppDescribeParams {
  appId: string;
  instanceId?: string;
}
export type AppDescribeResult = AppDescribeView;

export interface DocListParams {
  appId: string;
  instanceId: string;
}
export interface DocListResult {
  documents: DocumentSummary[];
}

export interface DocReadParams {
  appId: string;
  instanceId: string;
  docId: string;
}
export interface DocReadResult {
  doc: DocumentRecord | null;
}

export interface DocWriteParams {
  appId: string;
  instanceId: string;
  docId: string;
  baseRevision?: number;
  data: JsonValue;
  sessionId?: string;
}
export interface DocWriteResult {
  doc: DocumentRecord;
}

export interface CapabilityListParams {
  appId: string;
}
export interface CapabilityListResult {
  capabilities: CapabilityRecord[];
}

export interface CapabilityInstallParams {
  appId: string;
  sourceDir: string;
  manifest?: unknown;
}
export interface CapabilityInstallResult {
  capability: CapabilityRecord;
}

export interface CapabilityEnableParams {
  appId: string;
  capabilityId: string;
}
export interface CapabilityDisableParams {
  appId: string;
  capabilityId: string;
}
export interface CapabilitySetEnabledResult {
  capability: CapabilityRecord;
}

export interface CapabilityRollbackParams {
  appId: string;
  capabilityId: string;
  targetVersion?: string;
}
export type CapabilityRollbackResult = CapabilitySetEnabledResult;

export interface CapabilityRemoveParams {
  appId: string;
  capabilityId: string;
}
export interface CapabilityRemoveResult {
  removed: true;
  appId: string;
  capabilityId: string;
}

export interface BindingBindParams {
  sessionId: string;
  instanceId: string;
}
export interface BindingBindResult {
  binding: SessionBinding;
  created: boolean;
}

export interface BindingUnbindParams {
  sessionId: string;
  instanceId?: string;
}
export interface BindingUnbindResult {
  unbound: boolean;
  removed: number;
}

export interface BindingListParams {
  sessionId?: string;
  instanceId?: string;
}
export interface BindingListResult {
  bindings: SessionBinding[];
}

export interface AuditListParams {
  date?: string;
  limit?: number;
}
export interface AuditListResult {
  entries: AuditEntry[];
}

export type EventSubscribeParams = Record<string, never>;
export interface EventSubscribeResult {
  subscribed: true;
}

export interface EnvMethodSpecs {
  ping: { params: PingParams; result: PingResult };
  'app.list': { params: AppListParams; result: AppListResult };
  'app.describe': { params: AppDescribeParams; result: AppDescribeResult };
  'doc.list': { params: DocListParams; result: DocListResult };
  'doc.read': { params: DocReadParams; result: DocReadResult };
  'doc.write': { params: DocWriteParams; result: DocWriteResult };
  'capability.list': { params: CapabilityListParams; result: CapabilityListResult };
  'capability.install': { params: CapabilityInstallParams; result: CapabilityInstallResult };
  'capability.enable': { params: CapabilityEnableParams; result: CapabilitySetEnabledResult };
  'capability.disable': { params: CapabilityDisableParams; result: CapabilitySetEnabledResult };
  'capability.rollback': { params: CapabilityRollbackParams; result: CapabilityRollbackResult };
  'capability.remove': { params: CapabilityRemoveParams; result: CapabilityRemoveResult };
  'binding.bind': { params: BindingBindParams; result: BindingBindResult };
  'binding.unbind': { params: BindingUnbindParams; result: BindingUnbindResult };
  'binding.list': { params: BindingListParams; result: BindingListResult };
  'audit.list': { params: AuditListParams; result: AuditListResult };
  'event.subscribe': { params: EventSubscribeParams; result: EventSubscribeResult };
}

export type EnvMethod = keyof EnvMethodSpecs;
export type EnvParamsOf<M extends EnvMethod> = EnvMethodSpecs[M]['params'];
export type EnvResultOf<M extends EnvMethod> = EnvMethodSpecs[M]['result'];

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseRequest(value: unknown): ParseResult<EnvRequest> {
  if (!isPlainObject(value)) return { ok: false, error: 'request must be an object' };
  const id = value.id;
  if (typeof id !== 'string' && typeof id !== 'number') {
    return { ok: false, error: 'id must be a string or number' };
  }
  if (typeof id === 'number' && !Number.isFinite(id)) {
    return { ok: false, error: 'id must be finite' };
  }
  if (typeof id === 'string' && id.length === 0) return { ok: false, error: 'id must not be empty' };
  if (typeof value.method !== 'string' || value.method.length === 0) {
    return { ok: false, error: 'method must be a non-empty string' };
  }
  const params = value.params;
  if (params !== undefined && !isPlainObject(params)) {
    return { ok: false, error: 'params must be an object when present' };
  }
  const request: EnvRequest = { id, method: value.method };
  if (params !== undefined) request.params = params;
  return { ok: true, value: request };
}

export function parseResponse(value: unknown): ParseResult<EnvResponse> {
  if (!isPlainObject(value)) return { ok: false, error: 'response must be an object' };
  const id = value.id;
  if (id !== null && typeof id !== 'string' && typeof id !== 'number') {
    return { ok: false, error: 'response id must be a string, number or null' };
  }
  if (typeof value.ok !== 'boolean') return { ok: false, error: 'ok must be a boolean' };
  if (value.ok) {
    if (value.error !== undefined) return { ok: false, error: 'successful response must not carry error' };
    const response: EnvResponse = { id, ok: true };
    if ('result' in value) response.result = value.result;
    return { ok: true, value: response };
  }
  if (value.result !== undefined) return { ok: false, error: 'failed response must not carry result' };
  const error = value.error;
  if (!isPlainObject(error)) return { ok: false, error: 'error must be an object' };
  if (typeof error.code !== 'string' || error.code.length === 0) {
    return { ok: false, error: 'error.code must be a non-empty string' };
  }
  if (typeof error.message !== 'string') {
    return { ok: false, error: 'error.message must be a string' };
  }
  const payload: EnvErrorPayload = {
    code: error.code as EnvErrorCode,
    message: error.message,
  };
  if (error.details !== undefined) payload.details = error.details;
  return { ok: true, value: { id, ok: false, error: payload } };
}

export function parseEvent(value: unknown): ParseResult<EnvEvent> {
  if (!isPlainObject(value)) return { ok: false, error: 'event must be an object' };
  if (typeof value.event !== 'string' || value.event.length === 0) {
    return { ok: false, error: 'event must be a non-empty string' };
  }
  if (typeof value.seq !== 'number' || !Number.isInteger(value.seq) || value.seq < 0) {
    return { ok: false, error: 'seq must be a non-negative integer' };
  }
  if (!('payload' in value) || !isJsonValue(value.payload)) {
    return { ok: false, error: 'payload must be a JSON value' };
  }
  return {
    ok: true,
    value: { event: value.event, seq: value.seq, payload: value.payload },
  };
}
