/** Schema version written into every document and registry JSON file. */
export const ENV_SCHEMA_VERSION = 1;

export const DEFAULT_APP_ID = 'browser';
export const DEFAULT_INSTANCE_ID = 'personal';
export const DEFAULT_INSTANCE_KEY = `${DEFAULT_APP_ID}:${DEFAULT_INSTANCE_ID}`;

export type JsonPrimitive = string | number | boolean | null;

export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null) return true;
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (!isPlainObject(value)) return false;
  return Object.values(value).every(isJsonValue);
}

export type EnvErrorCode =
  | 'invalid-request'
  | 'invalid-params'
  | 'invalid-id'
  | 'invalid-path'
  | 'invalid-json'
  | 'invalid-manifest'
  | 'invalid-audit-entry'
  | 'not-found'
  | 'version-not-found'
  | 'version-exists'
  | 'no-previous-version'
  | 'conflict'
  | 'corrupt'
  | 'unsupported-schema'
  | 'unsafe-path'
  | 'unsafe-symlink'
  | 'fs-unsupported'
  | 'io-error'
  | 'unauthorized'
  | 'method-not-found'
  | 'line-too-large'
  | 'client-closed'
  | 'connection-closed'
  | 'internal-error';

export interface EnvErrorPayload {
  code: EnvErrorCode;
  message: string;
  details?: unknown;
}

export class EnvError extends Error {
  readonly code: EnvErrorCode;
  readonly details?: unknown;

  constructor(code: EnvErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'EnvError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function toEnvError(error: unknown): EnvError {
  if (error instanceof EnvError) return error;
  if (error instanceof Error) return new EnvError('internal-error', error.message);
  return new EnvError('internal-error', String(error));
}

export interface EnvEvent {
  event: string;
  seq: number;
  payload: JsonValue;
}

export const ENV_EVENTS = {
  DOC_CHANGED: 'doc.changed',
  CAPABILITY_CHANGED: 'capability.changed',
  BINDING_CHANGED: 'binding.changed',
} as const;

export interface AppRecord {
  appId: string;
  name?: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppInstance {
  /** Composite key: `${appId}:${instanceId}`. */
  id: string;
  appId: string;
  instanceId: string;
  name?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppsRegistry {
  schemaVersion: number;
  apps: AppRecord[];
}

export interface InstancesRegistry {
  schemaVersion: number;
  instances: AppInstance[];
}

export interface SessionBinding {
  sessionId: string;
  instanceId: string;
  boundAt: string;
}

export interface BindingsRegistry {
  schemaVersion: number;
  bindings: SessionBinding[];
}

export interface DocumentRecord {
  schemaVersion: number;
  appId: string;
  instanceId: string;
  docId: string;
  revision: number;
  data: JsonValue;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentSummary {
  docId: string;
  revision: number;
  updatedAt: string;
}

export interface DocumentWriteInput {
  appId: string;
  instanceId: string;
  docId: string;
  /** Omit or pass 0 when creating a document; pass the current revision when updating. */
  baseRevision?: number;
  data: JsonValue;
}

export type DocumentWriteResult =
  | { ok: true; doc: DocumentRecord }
  | { ok: false; code: 'conflict'; current: DocumentRecord | null; message: string }
  | { ok: false; code: Exclude<EnvErrorCode, 'conflict'>; message: string };

export type DocumentReadResult =
  { ok: true; doc: DocumentRecord | null } | { ok: false; code: EnvErrorCode; message: string };

export type DocumentListResult =
  { ok: true; documents: DocumentSummary[] } | { ok: false; code: EnvErrorCode; message: string };

export type CapabilityRunAt = 'document-start' | 'document-end' | 'document-idle';

export type CapabilityWorld = 'isolated' | 'main';

export interface CapabilityPageEntry {
  matches: string[];
  runAt?: CapabilityRunAt;
  world?: CapabilityWorld;
  js?: string;
  css?: string;
  /** Inject into every frame instead of only the top-level one. Defaults to false. */
  allFrames?: boolean;
}

/**
 * Manifest permissions and the capability API each one unlocks:
 * storage → cap.storage.*, notify → cap.notify, messages → cap.sendMessage,
 * page-fetch → cap.page.fetch, page-capture → cap.page.capture,
 * downloads → cap.downloads.save,
 * downloads-handoff → cap.downloads.onRequest (background) and cap.downloads.handoff (action),
 * net → cap.net.request (limited to the manifest `hosts`), ai → cap.ai.complete,
 * assets → cap.assets.url, main-world → page[].world = "main",
 * bookmarks → cap.bookmarks.*, history → cap.history.*,
 * open-external → cap.openExternal (limited to the manifest `protocols`).
 */
export const CAPABILITY_PERMISSIONS = [
  'storage',
  'notify',
  'messages',
  'page-fetch',
  'page-capture',
  'downloads',
  'downloads-handoff',
  'net',
  'ai',
  'assets',
  'main-world',
  'bookmarks',
  'history',
  'open-external',
] as const;

export type CapabilityPermission = (typeof CAPABILITY_PERMISSIONS)[number];

export function isCapabilityPermission(value: unknown): value is CapabilityPermission {
  return typeof value === 'string' && (CAPABILITY_PERMISSIONS as readonly string[]).includes(value);
}

export interface CapabilityUi {
  toolbarButtons?: string[];
  sidePanels?: string[];
  menus?: string[];
  newTabWidgets?: string[];
  settings?: unknown;
}

export interface CapabilityAction {
  id: string;
  label: string;
  description?: string;
  js: string;
}

export type CapabilitySettingType = 'boolean' | 'string' | 'number' | 'select' | 'ai-channel';

export interface CapabilitySettingOption {
  value: string;
  label: string;
}

export interface CapabilitySetting {
  key: string;
  type: CapabilitySettingType;
  label: string;
  description?: string;
  /** Matches `type`; for `select` it is the value of one of the options. */
  default?: string | number | boolean;
  /** Only for `select`, where it is required. */
  options?: CapabilitySettingOption[];
  /** Only for `number`. */
  min?: number;
  max?: number;
  step?: number;
}

export interface CapabilitySecret {
  /** Unique across `settings` and `secrets`. */
  key: string;
  label: string;
  description?: string;
}

export interface CapabilityToolbarButton {
  id: string;
  /** Tooltip and accessible name. */
  label: string;
  /** The id of an action declared in `actions`. */
  action: string;
  /** Package-relative path of an SVG file. */
  icon?: string;
  /** Defaults to true. */
  defaultVisible?: boolean;
  /** When present, the button only shows on pages matching one of the patterns. */
  documentUrlPatterns?: string[];
}

export type CapabilityContextMenuContext =
  'page' | 'link' | 'image' | 'video' | 'audio' | 'selection' | 'frame';

export interface CapabilityContextMenu {
  id: string;
  label: string;
  contexts: CapabilityContextMenuContext[];
  /** The id of an action declared in `actions`. */
  action: string;
  documentUrlPatterns?: string[];
}

export type CapabilityServiceAuth = 'bearer';

/**
 * A local JSON endpoint whose secret field is injected by the browser. The
 * capability never receives the secret; `cap.services.request(id, ...)` only
 * talks to `host:port` read fresh from the declared file.
 */
export interface CapabilityService {
  id: string;
  /** JSON file path (absolute or `~/...`) holding the endpoint fields. */
  file: string;
  /** Loopback host only: 127.0.0.1, localhost or ::1. */
  host: string;
  /** JSON key holding the numeric port (1-65535). */
  portField: string;
  /** JSON key holding the bearer token value. */
  tokenField: string;
  /** Optional JSON key holding the owning process id. */
  pidField?: string;
  /** How the token is attached; defaults to bearer. */
  auth?: CapabilityServiceAuth;
}

export interface CapabilityManifest {
  id: string;
  version: string;
  name?: string;
  description?: string;
  app: string;
  page?: CapabilityPageEntry[];
  background?: string;
  actions?: CapabilityAction[];
  ui?: CapabilityUi;
  /** Every entry passes `isCapabilityPermission`; kept as strings for existing callers. */
  permissions?: string[];
  /** Host allow list for the `net` permission. */
  hosts?: string[];
  /** URL scheme allow list for the `open-external` permission, lowercase and without ":". */
  protocols?: string[];
  /** Local credential-bearing services reachable through `cap.services.*`. */
  services?: CapabilityService[];
  settings?: CapabilitySetting[];
  secrets?: CapabilitySecret[];
  toolbar?: CapabilityToolbarButton[];
  contextMenus?: CapabilityContextMenu[];
}

export type ManifestValidationResult =
  { ok: true; manifest: CapabilityManifest } | { ok: false; issues: string[] };

export interface CapabilityActiveState {
  schemaVersion: number;
  version: string;
  enabled: boolean;
  /** Older versions in rollback order: the last entry is the next rollback target. */
  previous: string[];
}

export interface CapabilityRecord {
  id: string;
  appId: string;
  version: string;
  enabled: boolean;
  previous: string[];
  versions: string[];
  manifest: CapabilityManifest;
}

export type CapabilityFailure = {
  ok: false;
  code: EnvErrorCode;
  message: string;
  issues?: string[];
};

export type CapabilityResult = { ok: true; capability: CapabilityRecord } | CapabilityFailure;

export type CapabilityListingResult = { ok: true; capabilities: CapabilityRecord[] } | CapabilityFailure;

export type CapabilityRemovalResult =
  { ok: true; removed: true; appId: string; capabilityId: string } | CapabilityFailure;

export type AuditOutcome = 'ok' | 'error' | 'denied';

export interface AuditEntry {
  ts: string;
  sessionId?: string;
  capabilityId?: string;
  appId?: string;
  action: string;
  target?: string;
  outcome: AuditOutcome;
}

export interface AuditEntryInput {
  ts?: string;
  sessionId?: string;
  capabilityId?: string;
  appId?: string;
  action: string;
  target?: string;
  outcome: AuditOutcome;
}

export type AuditAppendResult =
  { ok: true; entry: AuditEntry; file: string } | { ok: false; code: EnvErrorCode; message: string };

export type AuditListingResult =
  { ok: true; entries: AuditEntry[] } | { ok: false; code: EnvErrorCode; message: string };

export interface AppDescribeView {
  app: AppRecord;
  instance: AppInstance | null;
  instances: AppInstance[];
  capabilities: CapabilityRecord[];
}
