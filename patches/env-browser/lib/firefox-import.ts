/**
 * Firefox data import adapters. Inputs are already read and decrypted by the
 * caller (bookmarks HTML, decrypted login records, extracted history rows).
 */

import { flattenBookmarks, parseNetscapeBookmarks } from './bookmarks.js';
import { mergeImported, type HistoryEntry, type HistoryImportRecord } from './history.js';
import { addEntry, normalizePasswordOrigin, type PasswordEntry } from './password-vault.js';

export interface FirefoxImportOptions {
  now?: number;
}

export interface ImportedFirefoxBookmark {
  title: string;
  url: string;
  folderPath: string[];
  addedAt: number;
  updatedAt: number;
}

export interface FirefoxPasswordRecord {
  origin: string;
  username: string;
  password: string;
}

export interface FirefoxHistoryRecord {
  url: string;
  title: string;
  visitCount: number;
  lastVisitAt: number;
  firstVisitAt?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function importFirefoxBookmarks(
  html: string,
  options: FirefoxImportOptions = {},
): ImportedFirefoxBookmark[] {
  const tree = parseNetscapeBookmarks(html, { now: options.now });
  return flattenBookmarks(tree).map((entry) => ({
    title: entry.title,
    url: entry.url,
    folderPath: entry.folderPath,
    addedAt: entry.addedAt,
    updatedAt: entry.updatedAt,
  }));
}

export function importFirefoxPasswords(
  records: readonly FirefoxPasswordRecord[],
  options: FirefoxImportOptions = {},
): PasswordEntry[] {
  if (!Array.isArray(records)) return [];
  const now = options.now ?? Date.now();
  const deduped = new Map<string, FirefoxPasswordRecord>();
  for (const record of records) {
    if (!isRecord(record)) continue;
    if (
      typeof record.origin !== 'string' ||
      typeof record.username !== 'string' ||
      typeof record.password !== 'string'
    ) {
      continue;
    }
    const origin = normalizePasswordOrigin(record.origin);
    if (!origin) continue;
    const key = `${origin}\u0000${record.username}`;
    // Last occurrence wins; Firefox exports can contain stale duplicates.
    deduped.set(key, { origin, username: record.username, password: record.password });
  }
  let entries: PasswordEntry[] = [];
  for (const record of deduped.values()) {
    entries = addEntry(
      entries,
      { origin: record.origin, username: record.username, password: record.password },
      { now },
    );
  }
  return entries;
}

export function importFirefoxHistory(records: readonly FirefoxHistoryRecord[]): HistoryEntry[] {
  if (!Array.isArray(records)) return [];
  const deduped = new Map<string, HistoryImportRecord>();
  for (const raw of records) {
    if (!isRecord(raw)) continue;
    if (typeof raw.url !== 'string' || !raw.url.trim()) continue;
    if (typeof raw.lastVisitAt !== 'number' || !Number.isFinite(raw.lastVisitAt) || raw.lastVisitAt <= 0) {
      continue;
    }
    const url = raw.url.trim();
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const rawCount = raw.visitCount;
    const visitCount =
      typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 1 ? Math.floor(rawCount) : 1;
    const lastVisitAt = Math.trunc(raw.lastVisitAt);
    let firstVisitAt = lastVisitAt;
    if (typeof raw.firstVisitAt === 'number' && Number.isFinite(raw.firstVisitAt) && raw.firstVisitAt >= 0) {
      firstVisitAt = Math.min(Math.trunc(raw.firstVisitAt), lastVisitAt);
    }
    const candidate: HistoryImportRecord = { url, title, visitCount, firstVisitAt, lastVisitAt };
    const existing = deduped.get(url);
    if (!existing) {
      deduped.set(url, candidate);
      continue;
    }
    const existingLast = existing.lastVisitAt ?? 0;
    const existingCount = existing.visitCount ?? 1;
    const existingFirst = existing.firstVisitAt ?? existingLast;
    const keepCandidate =
      lastVisitAt > existingLast || (lastVisitAt === existingLast && visitCount >= existingCount);
    const winner = keepCandidate ? candidate : existing;
    deduped.set(url, {
      ...winner,
      title: (keepCandidate ? title : (existing.title ?? '')) || existing.title || title,
      firstVisitAt: Math.min(existingFirst, firstVisitAt),
      lastVisitAt: Math.max(existingLast, lastVisitAt),
    });
  }
  return mergeImported([], [...deduped.values()]);
}
