/**
 * Pure download-history model: record lifecycle, search, clearing, filename
 * collision handling and validated JSON persistence. No Node APIs live here.
 */

export const DOWNLOADS_SCHEMA_VERSION = 1;
export const MAX_DOWNLOAD_RECORDS = 1000;
const MAX_FILENAME_LENGTH = 120;
const MAX_UNIQUE_ATTEMPTS = 9999;

export type DownloadStatus =
  'downloading' | 'paused' | 'completed' | 'cancelled' | 'interrupted' | 'failed' | 'handed-off';

export type DownloadSource = 'browser' | 'handoff';

export interface DownloadRecord {
  id: string;
  url: string;
  filename: string;
  mime: string;
  totalBytes: number;
  receivedBytes: number;
  savePath: string;
  status: DownloadStatus;
  source: DownloadSource;
  startedAt: number;
  updatedAt: number;
  finishedAt: number | null;
  error: string | null;
  message: string | null;
  capabilityId: string | null;
  handoffId: string | null;
}

export type DownloadErrorCode = 'invalid-entry' | 'invalid-json' | 'invalid-params';

export class DownloadError extends Error {
  readonly code: DownloadErrorCode;

  constructor(code: DownloadErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DownloadError';
    this.code = code;
  }
}

export interface CreateDownloadInput {
  id?: string;
  url: string;
  filename?: string;
  mime?: string;
  totalBytes?: number;
  receivedBytes?: number;
  savePath?: string;
  status?: DownloadStatus;
  source?: DownloadSource;
  capabilityId?: string;
  handoffId?: string;
  message?: string;
  error?: string;
  startedAt?: number;
  finishedAt?: number | null;
}

export interface CreateDownloadOptions {
  now?: number;
  id?: string;
}

export interface UpdateDownloadPatch {
  filename?: string;
  mime?: string;
  totalBytes?: number;
  receivedBytes?: number;
  savePath?: string;
  status?: DownloadStatus;
  error?: string | null;
  message?: string | null;
  capabilityId?: string | null;
  handoffId?: string | null;
  finishedAt?: number | null;
}

const STATUSES: readonly DownloadStatus[] = [
  'downloading',
  'paused',
  'completed',
  'cancelled',
  'interrupted',
  'failed',
  'handed-off',
];
const SOURCES: readonly DownloadSource[] = ['browser', 'handoff'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDownloadStatus(value: unknown): value is DownloadStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

function isDownloadSource(value: unknown): value is DownloadSource {
  return typeof value === 'string' && (SOURCES as readonly string[]).includes(value);
}

function ensureTimestamp(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new DownloadError('invalid-entry', `${field} must be a finite non-negative timestamp`);
  }
  return value;
}

function ensureByteCount(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new DownloadError('invalid-entry', `${field} must be a non-negative finite number`);
  }
  return Math.floor(value);
}

function ensureText(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new DownloadError('invalid-entry', `${field} must be a string`);
  }
  return value;
}

function ensureNullableText(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return ensureText(value, field);
}

function ensureUrl(value: unknown, code: DownloadErrorCode = 'invalid-entry'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new DownloadError(code, 'download url must be a non-empty string');
  }
  return value.trim();
}

let fallbackIdCounter = 0;

export function isActiveDownloadStatus(status: DownloadStatus): boolean {
  return status === 'downloading' || status === 'paused';
}

export function isTerminalDownloadStatus(status: DownloadStatus): boolean {
  return !isActiveDownloadStatus(status);
}

/** Strip any directory part and characters that would poison a file name. */
export function sanitizeDownloadFilename(raw: unknown, fallback = 'download'): string {
  let text = typeof raw === 'string' ? raw : '';
  // Keep only the basename; both separators are removed so Windows-style paths cannot leak.
  const slash = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  if (slash >= 0) text = text.slice(slash + 1);
  let filtered = '';
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    const code = character.charCodeAt(0);
    filtered += code < 32 || code === 127 || '<>:"|?*'.includes(character) ? ' ' : character;
  }
  const cleaned = filtered
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, MAX_FILENAME_LENGTH)
    .trim();
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback;
}

export function splitDownloadFilename(filename: string): { stem: string; extension: string } {
  const name = sanitizeDownloadFilename(filename);
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return { stem: name, extension: '' };
  return { stem: name.slice(0, dot), extension: name.slice(dot + 1) };
}

/**
 * Choose a free path inside `directory`; duplicate names get ` (1)`, ` (2)`, ...
 * The caller owns path safety and passes its own `exists`/`join`.
 */
export function uniqueDownloadPath(
  directory: string,
  filename: string,
  exists: (path: string) => boolean,
  join: (...parts: string[]) => string,
): string {
  const { stem, extension } = splitDownloadFilename(filename);
  const suffix = extension ? `.${extension}` : '';
  const first = join(directory, `${stem}${suffix}`);
  if (!exists(first)) return first;
  for (let attempt = 1; attempt <= MAX_UNIQUE_ATTEMPTS; attempt += 1) {
    const candidate = join(directory, `${stem} (${attempt})${suffix}`);
    if (!exists(candidate)) return candidate;
  }
  return join(directory, `${stem} (${Date.now().toString(36)})${suffix}`);
}

export function validateDownloadRecords(value: unknown): DownloadRecord[] {
  if (!Array.isArray(value)) {
    throw new DownloadError('invalid-entry', 'download records must be an array');
  }
  const ids = new Set<string>();
  return value.map((item, index) => {
    const label = `downloads[${index}]`;
    if (!isRecord(item)) throw new DownloadError('invalid-entry', `${label} must be an object`);
    const id = ensureText(item.id, `${label}.id`).trim();
    if (!id) throw new DownloadError('invalid-entry', `${label}.id must be non-empty`);
    if (ids.has(id)) throw new DownloadError('invalid-entry', `duplicate download id: ${id}`);
    ids.add(id);
    const url = ensureUrl(item.url);
    const filename = sanitizeDownloadFilename(item.filename);
    const mime = ensureText(item.mime, `${label}.mime`);
    const totalBytes = ensureByteCount(item.totalBytes, `${label}.totalBytes`);
    const receivedBytes = ensureByteCount(item.receivedBytes, `${label}.receivedBytes`);
    const savePath = ensureText(item.savePath, `${label}.savePath`);
    if (!isDownloadStatus(item.status)) {
      throw new DownloadError('invalid-entry', `${label}.status is invalid`);
    }
    if (!isDownloadSource(item.source)) {
      throw new DownloadError('invalid-entry', `${label}.source is invalid`);
    }
    const startedAt = ensureTimestamp(item.startedAt, `${label}.startedAt`);
    const updatedAt = ensureTimestamp(item.updatedAt, `${label}.updatedAt`);
    const finishedAt =
      item.finishedAt === null || item.finishedAt === undefined
        ? null
        : ensureTimestamp(item.finishedAt, `${label}.finishedAt`);
    return {
      id,
      url,
      filename,
      mime,
      totalBytes,
      receivedBytes,
      savePath,
      status: item.status,
      source: item.source,
      startedAt,
      updatedAt,
      finishedAt,
      error: ensureNullableText(item.error, `${label}.error`),
      message: ensureNullableText(item.message, `${label}.message`),
      capabilityId: ensureNullableText(item.capabilityId, `${label}.capabilityId`),
      handoffId: ensureNullableText(item.handoffId, `${label}.handoffId`),
    };
  });
}

export function createDownloadRecord(
  input: CreateDownloadInput,
  options: CreateDownloadOptions = {},
): DownloadRecord {
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  fallbackIdCounter += 1;
  const id = (options.id ?? input.id ?? `d-${now.toString(36)}-${fallbackIdCounter.toString(36)}`).trim();
  if (!id) throw new DownloadError('invalid-params', 'download id must be non-empty');
  const url = ensureUrl(input.url, 'invalid-params');
  const source: DownloadSource = isDownloadSource(input.source) ? input.source : 'browser';
  const status: DownloadStatus = input.status ?? (source === 'handoff' ? 'handed-off' : 'downloading');
  if (!isDownloadStatus(status)) {
    throw new DownloadError('invalid-params', 'download status is invalid');
  }
  const startedAt = ensureTimestamp(input.startedAt ?? now, 'startedAt');
  const finishedAt =
    input.finishedAt === undefined ? (isTerminalDownloadStatus(status) ? now : null) : input.finishedAt;
  return {
    id,
    url,
    filename: sanitizeDownloadFilename(input.filename),
    mime: typeof input.mime === 'string' ? input.mime : '',
    totalBytes: ensureByteCount(input.totalBytes ?? 0, 'totalBytes'),
    receivedBytes: ensureByteCount(input.receivedBytes ?? 0, 'receivedBytes'),
    savePath: typeof input.savePath === 'string' ? input.savePath : '',
    status,
    source,
    startedAt,
    updatedAt: now,
    finishedAt,
    error: typeof input.error === 'string' ? input.error : null,
    message: typeof input.message === 'string' ? input.message : null,
    capabilityId: typeof input.capabilityId === 'string' ? input.capabilityId : null,
    handoffId: typeof input.handoffId === 'string' ? input.handoffId : null,
  };
}

export function addDownloadRecord(
  records: readonly DownloadRecord[],
  input: CreateDownloadInput,
  options: CreateDownloadOptions = {},
): { records: DownloadRecord[]; record: DownloadRecord } {
  const record = createDownloadRecord(input, options);
  const next = [record, ...records.filter((item) => item.id !== record.id)].map((item) => ({
    ...item,
  }));
  if (next.length > MAX_DOWNLOAD_RECORDS) next.length = MAX_DOWNLOAD_RECORDS;
  return { records: next, record };
}

export function updateDownloadRecord(
  records: readonly DownloadRecord[],
  id: string,
  patch: UpdateDownloadPatch,
  now: number = Date.now(),
): DownloadRecord[] {
  const timestamp = ensureTimestamp(now, 'now');
  const target = typeof id === 'string' ? id.trim() : '';
  if (!target) throw new DownloadError('invalid-params', 'download id must be non-empty');
  return records.map((entry) => {
    if (entry.id !== target) return { ...entry };
    const status = patch.status ?? entry.status;
    if (!isDownloadStatus(status)) {
      throw new DownloadError('invalid-params', `invalid download status: ${String(patch.status)}`);
    }
    const terminal = isTerminalDownloadStatus(status);
    const finishedAt =
      patch.finishedAt !== undefined ? patch.finishedAt : terminal ? (entry.finishedAt ?? timestamp) : null;
    return {
      ...entry,
      filename: patch.filename === undefined ? entry.filename : sanitizeDownloadFilename(patch.filename),
      mime: patch.mime === undefined ? entry.mime : ensureText(patch.mime, 'mime'),
      totalBytes:
        patch.totalBytes === undefined ? entry.totalBytes : ensureByteCount(patch.totalBytes, 'totalBytes'),
      receivedBytes:
        patch.receivedBytes === undefined
          ? entry.receivedBytes
          : ensureByteCount(patch.receivedBytes, 'receivedBytes'),
      savePath: patch.savePath === undefined ? entry.savePath : ensureText(patch.savePath, 'savePath'),
      status,
      error: patch.error === undefined ? entry.error : patch.error,
      message: patch.message === undefined ? entry.message : patch.message,
      capabilityId: patch.capabilityId === undefined ? entry.capabilityId : patch.capabilityId,
      handoffId: patch.handoffId === undefined ? entry.handoffId : patch.handoffId,
      finishedAt,
      updatedAt: timestamp,
    };
  });
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function sortDownloads(entries: readonly DownloadRecord[]): DownloadRecord[] {
  return [...entries]
    .map((entry) => ({ ...entry }))
    .sort((left, right) => {
      if (right.startedAt !== left.startedAt) return right.startedAt - left.startedAt;
      return compareText(right.id, left.id);
    });
}

function matchesDownloadQuery(entry: DownloadRecord, wanted: string): boolean {
  if (!wanted) return true;
  return (
    entry.filename.toLowerCase().includes(wanted) ||
    entry.url.toLowerCase().includes(wanted) ||
    entry.savePath.toLowerCase().includes(wanted) ||
    entry.status.toLowerCase().includes(wanted) ||
    (entry.capabilityId ?? '').toLowerCase().includes(wanted) ||
    (entry.message ?? '').toLowerCase().includes(wanted)
  );
}

export function searchDownloads(
  records: readonly DownloadRecord[],
  query: string,
  limit = 50,
  offset = 0,
): DownloadRecord[] {
  const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 50;
  return sortDownloads(records)
    .filter((entry) => matchesDownloadQuery(entry, wanted))
    .slice(start, start + max);
}

export function countSearchDownloads(records: readonly DownloadRecord[], query: string): number {
  const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!wanted) return records.length;
  return records.filter((entry) => matchesDownloadQuery(entry, wanted)).length;
}

export function removeDownloadRecord(records: readonly DownloadRecord[], id: string): DownloadRecord[] {
  const target = typeof id === 'string' ? id.trim() : '';
  if (!target) return records.map((entry) => ({ ...entry }));
  return records.filter((entry) => entry.id !== target).map((entry) => ({ ...entry }));
}

/** Clear history; active downloads stay visible until they finish unless explicitly included. */
export function clearDownloadHistory(
  records: readonly DownloadRecord[],
  options: { includeActive?: boolean } = {},
): DownloadRecord[] {
  if (options.includeActive === true) return [];
  return records.filter((entry) => isActiveDownloadStatus(entry.status)).map((entry) => ({ ...entry }));
}

export function serializeDownloads(entries: readonly DownloadRecord[]): string {
  const validated = validateDownloadRecords(entries);
  return JSON.stringify({ schemaVersion: DOWNLOADS_SCHEMA_VERSION, downloads: validated });
}

export function parseDownloads(json: string): DownloadRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new DownloadError('invalid-json', 'downloads JSON is malformed', { cause: error });
  }
  if (!isRecord(parsed)) {
    throw new DownloadError('invalid-json', 'downloads JSON must be an object');
  }
  if (parsed.schemaVersion !== DOWNLOADS_SCHEMA_VERSION) {
    throw new DownloadError('invalid-json', 'unsupported downloads schema version');
  }
  try {
    return validateDownloadRecords(parsed.downloads);
  } catch (error) {
    if (error instanceof DownloadError) {
      throw new DownloadError('invalid-json', error.message, { cause: error });
    }
    throw error;
  }
}

/** Only http(s) URLs can be handed to an external downloader. */
export function isHandoffEligibleDownloadUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Derive a sensible filename from a URL path when the caller has none. */
export function filenameFromDownloadUrl(url: string, fallback = 'download'): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      decoded = segment;
    }
    return sanitizeDownloadFilename(decoded, fallback);
  } catch {
    return sanitizeDownloadFilename('', fallback);
  }
}
