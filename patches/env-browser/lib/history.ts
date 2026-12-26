/**
 * Pure browsing-history model: visit folding, search, pruning, import merging
 * and validated JSON persistence. No Node APIs live here.
 */

export const HISTORY_SCHEMA_VERSION = 1;

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  visitCount: number;
  lastVisitAt: number;
  firstVisitAt: number;
}

export interface HistoryVisitInput {
  url: string;
  title?: string;
  visitedAt?: number;
}

export interface HistoryImportRecord {
  url: string;
  title?: string;
  visitCount?: number;
  lastVisitAt?: number;
  firstVisitAt?: number;
}

export type HistoryErrorKind = 'invalid-url' | 'invalid-entry' | 'invalid-json' | 'duplicate-entry';

export class HistoryError extends Error {
  readonly code: HistoryErrorKind;

  constructor(code: HistoryErrorKind, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'HistoryError';
    this.code = code;
  }
}

export interface RecordVisitOptions {
  now?: number;
}

export interface MergeImportedOptions {
  now?: number;
}

export interface HistoryStoreOptions {
  now?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hash32(value: string, seed: number): string {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function historyIdForUrl(url: string): string {
  const normalized = typeof url === 'string' ? url.trim() : '';
  return `h-${hash32(normalized, 0x9e3779b9)}${hash32(normalized, 0x85ebca6b)}`;
}

function uniqueId(base: string, used: ReadonlySet<string>): string {
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function ensureUrl(value: unknown, code: HistoryErrorKind): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HistoryError(code, 'history url must be a non-empty string');
  }
  return value.trim();
}

function ensureTimestamp(value: unknown, field: string, code: HistoryErrorKind): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new HistoryError(code, `${field} must be a finite non-negative timestamp`);
  }
  return value;
}

function ensureEntry(value: unknown, label: string, code: HistoryErrorKind): HistoryEntry {
  if (!isRecord(value)) throw new HistoryError(code, `${label} must be an object`);
  if (typeof value.id !== 'string' || !value.id.trim()) {
    throw new HistoryError(code, `${label}.id must be a non-empty string`);
  }
  const url = ensureUrl(value.url, code);
  if (typeof value.title !== 'string') {
    throw new HistoryError(code, `${label}.title must be a string`);
  }
  const visitCount = value.visitCount;
  if (typeof visitCount !== 'number' || !Number.isInteger(visitCount) || visitCount < 1) {
    throw new HistoryError(code, `${label}.visitCount must be a positive integer`);
  }
  const firstVisitAt = ensureTimestamp(value.firstVisitAt, `${label}.firstVisitAt`, code);
  const lastVisitAt = ensureTimestamp(value.lastVisitAt, `${label}.lastVisitAt`, code);
  if (firstVisitAt <= 0) {
    throw new HistoryError(code, `${label}.firstVisitAt must be a positive timestamp`);
  }
  if (lastVisitAt <= 0) {
    throw new HistoryError(code, `${label}.lastVisitAt must be a positive timestamp`);
  }
  if (firstVisitAt > lastVisitAt) {
    throw new HistoryError(code, `${label}.firstVisitAt cannot be later than lastVisitAt`);
  }
  return {
    id: value.id.trim(),
    url,
    title: value.title.trim(),
    visitCount,
    firstVisitAt,
    lastVisitAt,
  };
}

export function validateHistoryEntries(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) {
    throw new HistoryError('invalid-entry', 'history entries must be an array');
  }
  const ids = new Set<string>();
  const urls = new Set<string>();
  return value.map((item, index) => {
    const entry = ensureEntry(item, `entries[${index}]`, 'invalid-entry');
    if (ids.has(entry.id)) {
      throw new HistoryError('duplicate-entry', `duplicate history id: ${entry.id}`);
    }
    if (urls.has(entry.url)) {
      throw new HistoryError('duplicate-entry', `duplicate history url: ${entry.url}`);
    }
    ids.add(entry.id);
    urls.add(entry.url);
    return entry;
  });
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function sortEntries(entries: readonly HistoryEntry[]): HistoryEntry[] {
  return [...entries]
    .map((entry) => ({ ...entry }))
    .sort((left, right) => {
      if (right.lastVisitAt !== left.lastVisitAt) return right.lastVisitAt - left.lastVisitAt;
      if (right.firstVisitAt !== left.firstVisitAt) return right.firstVisitAt - left.firstVisitAt;
      return compareText(left.url, right.url);
    });
}

export function recordVisit(
  entries: readonly HistoryEntry[],
  visit: HistoryVisitInput,
  options: RecordVisitOptions = {},
): HistoryEntry[] {
  const url = ensureUrl(visit.url, 'invalid-url');
  const visitedAt = ensureTimestamp(
    visit.visitedAt ?? options.now ?? Date.now(),
    'visitedAt',
    'invalid-entry',
  );
  const incomingTitle = visit.title === undefined ? '' : String(visit.title).trim();
  let found = false;
  const usedIds = new Set<string>();
  for (const entry of entries) usedIds.add(entry.id);
  const next = entries.map((entry) => {
    usedIds.add(entry.id);
    if (entry.url !== url) return { ...entry };
    found = true;
    const isNewest = visitedAt >= entry.lastVisitAt;
    const title = isNewest ? incomingTitle || entry.title : entry.title || incomingTitle;
    return {
      ...entry,
      title,
      visitCount: entry.visitCount + 1,
      firstVisitAt: Math.min(entry.firstVisitAt, visitedAt),
      lastVisitAt: Math.max(entry.lastVisitAt, visitedAt),
    };
  });
  if (!found) {
    next.push({
      id: uniqueId(historyIdForUrl(url), usedIds),
      url,
      title: incomingTitle,
      visitCount: 1,
      firstVisitAt: visitedAt,
      lastVisitAt: visitedAt,
    });
  }
  return sortEntries(next);
}

function matchesHistoryQuery(entry: HistoryEntry, wanted: string): boolean {
  return !wanted || entry.title.toLowerCase().includes(wanted) || entry.url.toLowerCase().includes(wanted);
}

export function searchHistory(
  entries: readonly HistoryEntry[],
  query: string,
  limit?: number,
  offset = 0,
): HistoryEntry[] {
  const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  const matched = sortEntries(entries).filter((entry) => matchesHistoryQuery(entry, wanted));
  if (limit === undefined) return start > 0 ? matched.slice(start) : matched;
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  return matched.slice(start, start + max);
}

export function countSearchHistory(entries: readonly HistoryEntry[], query: string): number {
  const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!wanted) return entries.length;
  return entries.filter((entry) => matchesHistoryQuery(entry, wanted)).length;
}

export function removeHistory(entries: readonly HistoryEntry[], urlOrId: string): HistoryEntry[] {
  const target = typeof urlOrId === 'string' ? urlOrId.trim() : '';
  if (!target) return entries.map((entry) => ({ ...entry }));
  return entries
    .filter((entry) => entry.id !== target && entry.url !== target)
    .map((entry) => ({ ...entry }));
}

export function pruneHistory(entries: readonly HistoryEntry[], before: number): HistoryEntry[] {
  const cutoff = ensureTimestamp(before, 'before', 'invalid-entry');
  return entries.filter((entry) => entry.lastVisitAt >= cutoff).map((entry) => ({ ...entry }));
}

interface NormalizedImport {
  url: string;
  title: string;
  visitCount: number;
  firstVisitAt: number;
  lastVisitAt: number;
}

function normalizeImportRecord(record: unknown, _now: number): NormalizedImport | null {
  if (!isRecord(record)) return null;
  if (typeof record.url !== 'string' || !record.url.trim()) return null;
  const url = record.url.trim();
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const firstRaw = record.firstVisitAt;
  const lastRaw = record.lastVisitAt;
  const validFirst =
    typeof firstRaw === 'number' && Number.isFinite(firstRaw) && firstRaw > 0 ? firstRaw : undefined;
  const validLast =
    typeof lastRaw === 'number' && Number.isFinite(lastRaw) && lastRaw > 0 ? lastRaw : undefined;
  // An imported row without a positive visit timestamp is not a visited page.
  const lastVisitAt = validLast ?? validFirst;
  if (lastVisitAt === undefined) return null;
  let firstVisitAt = validFirst ?? lastVisitAt;
  if (firstVisitAt > lastVisitAt) firstVisitAt = lastVisitAt;
  const countRaw = record.visitCount;
  const visitCount =
    typeof countRaw === 'number' && Number.isFinite(countRaw) && countRaw >= 1 ? Math.floor(countRaw) : 1;
  return { url, title, visitCount, firstVisitAt, lastVisitAt };
}

function mergeSameUrl(left: HistoryEntry, right: HistoryEntry): HistoryEntry {
  const rightIsNewer = right.lastVisitAt >= left.lastVisitAt;
  const title = rightIsNewer ? right.title || left.title : left.title || right.title;
  return {
    id: left.id,
    url: left.url,
    title,
    visitCount: left.visitCount + right.visitCount,
    firstVisitAt: Math.min(left.firstVisitAt, right.firstVisitAt),
    lastVisitAt: Math.max(left.lastVisitAt, right.lastVisitAt),
  };
}

export function mergeImported(
  entries: readonly HistoryEntry[],
  imported: readonly HistoryImportRecord[],
  options: MergeImportedOptions = {},
): HistoryEntry[] {
  const now = ensureTimestamp(options.now ?? Date.now(), 'now', 'invalid-entry');
  const merged = new Map<string, HistoryEntry>();
  const usedIds = new Set<string>();
  for (const raw of entries) {
    const entry = ensureEntry(raw, 'entry', 'invalid-entry');
    usedIds.add(entry.id);
    const existing = merged.get(entry.url);
    merged.set(entry.url, existing ? mergeSameUrl(existing, entry) : entry);
  }
  for (const record of imported) {
    const normalized = normalizeImportRecord(record, now);
    if (!normalized) continue;
    const existing = merged.get(normalized.url);
    if (existing) {
      const incoming: HistoryEntry = {
        id: existing.id,
        url: normalized.url,
        title: normalized.title,
        visitCount: normalized.visitCount,
        firstVisitAt: normalized.firstVisitAt,
        lastVisitAt: normalized.lastVisitAt,
      };
      merged.set(normalized.url, mergeSameUrl(existing, incoming));
      continue;
    }
    const id = uniqueId(historyIdForUrl(normalized.url), usedIds);
    usedIds.add(id);
    merged.set(normalized.url, {
      id,
      url: normalized.url,
      title: normalized.title,
      visitCount: normalized.visitCount,
      firstVisitAt: normalized.firstVisitAt,
      lastVisitAt: normalized.lastVisitAt,
    });
  }
  return sortEntries([...merged.values()]);
}

export function serializeHistory(entries: readonly HistoryEntry[]): string {
  const validated = validateHistoryEntries(entries);
  return JSON.stringify({ schemaVersion: HISTORY_SCHEMA_VERSION, entries: validated });
}

function normalizeLegacyHistoryEntries(entries: readonly unknown[]): unknown[] {
  const normalized: unknown[] = [];
  for (const item of entries) {
    if (!isRecord(item)) {
      normalized.push(item);
      continue;
    }
    const lastVisitAt = item.lastVisitAt;
    if (typeof lastVisitAt === 'number' && (!Number.isFinite(lastVisitAt) || lastVisitAt <= 0)) {
      // Rows from the old unvisited-bookmark import carry no usable visit time at all.
      continue;
    }
    if (typeof lastVisitAt === 'number' && lastVisitAt > 0) {
      const firstVisitAt = item.firstVisitAt;
      if (typeof firstVisitAt === 'number' && (!Number.isFinite(firstVisitAt) || firstVisitAt <= 0)) {
        normalized.push({ ...item, firstVisitAt: lastVisitAt });
        continue;
      }
    }
    normalized.push(item);
  }
  return normalized;
}

export function parseHistory(json: string): HistoryEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new HistoryError('invalid-json', 'history JSON is malformed', { cause: error });
  }
  if (!isRecord(parsed)) throw new HistoryError('invalid-json', 'history JSON must be an object');
  if (parsed.schemaVersion !== HISTORY_SCHEMA_VERSION) {
    throw new HistoryError('invalid-json', 'unsupported history schema version');
  }
  try {
    // Legacy files can carry zero visit timestamps from an old Firefox import. Drop rows
    // without a usable visit time and repair a zero first-visit time on visited rows so
    // one legacy field never makes the whole history file unreadable.
    const rawEntries = Array.isArray(parsed.entries)
      ? normalizeLegacyHistoryEntries(parsed.entries)
      : parsed.entries;
    return validateHistoryEntries(rawEntries);
  } catch (error) {
    if (error instanceof HistoryError) {
      throw new HistoryError('invalid-json', error.message, { cause: error });
    }
    throw error;
  }
}

export class HistoryStore {
  private entries: HistoryEntry[];
  private readonly now: () => number;

  constructor(entries: readonly HistoryEntry[] = [], options: HistoryStoreOptions = {}) {
    this.entries = validateHistoryEntries(entries).map((entry) => ({ ...entry }));
    this.now = options.now ?? Date.now;
  }

  snapshot(): HistoryEntry[] {
    return this.entries.map((entry) => ({ ...entry }));
  }

  recordVisit(visit: HistoryVisitInput): HistoryEntry {
    const visitedAt = visit.visitedAt ?? this.now();
    const next = recordVisit(this.entries, { ...visit, visitedAt });
    const targetUrl = visit.url.trim();
    this.entries = next;
    const entry = next.find((item) => item.url === targetUrl);
    if (!entry) throw new HistoryError('invalid-url', 'visit was not recorded');
    return { ...entry };
  }

  searchHistory(query: string, limit?: number, offset = 0): HistoryEntry[] {
    return searchHistory(this.entries, query, limit, offset);
  }

  countSearchHistory(query: string): number {
    return countSearchHistory(this.entries, query);
  }

  removeHistory(urlOrId: string): boolean {
    const next = removeHistory(this.entries, urlOrId);
    const changed = next.length !== this.entries.length;
    this.entries = next;
    return changed;
  }

  pruneHistory(before: number): number {
    const next = pruneHistory(this.entries, before);
    const removed = this.entries.length - next.length;
    this.entries = next;
    return removed;
  }

  mergeImported(imported: readonly HistoryImportRecord[]): number {
    const beforeUrls = new Set(this.entries.map((entry) => entry.url));
    const next = mergeImported(this.entries, imported, { now: this.now() });
    this.entries = next;
    return next.filter((entry) => !beforeUrls.has(entry.url)).length;
  }

  serialize(): string {
    return serializeHistory(this.entries);
  }

  static parse(json: string, options: HistoryStoreOptions = {}): HistoryStore {
    return new HistoryStore(parseHistory(json), options);
  }
}
