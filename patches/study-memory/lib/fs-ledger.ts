/**
 * Filesystem side of study memory. The ledger is one plain Markdown file,
 * `study-memory.md`, inside a user-owned directory. Both the CLI payload
 * (capture/recall) and the desktop main process (preview recall over IPC)
 * call these helpers; there is no database.
 */

import type * as FsModule from 'node:fs';
import type * as OsModule from 'node:os';
import type * as PathModule from 'node:path';

import {
  baseName,
  collapse,
  computeAnchor,
  entryId,
  LEDGER_FILE_NAME,
  parseLedger,
  sameSource,
  selectEntries,
  serializeLedger,
  statusFromAnswer,
  upsertEntry,
  type StudyAnchor,
  type StudyEntry,
} from './ledger.js';

export type StudyFs = Pick<
  typeof FsModule,
  'existsSync' | 'mkdirSync' | 'readFileSync' | 'writeFileSync' | 'renameSync' | 'statSync' | 'realpathSync'
>;

export type StudyPath = Pick<typeof PathModule, 'join' | 'resolve' | 'isAbsolute' | 'sep'>;

export type StudyOs = Pick<typeof OsModule, 'homedir'>;

export const DEFAULT_DIR_NAME = 'ZCodeStudy';
const LEDGER_TEMP_NAME = `${LEDGER_FILE_NAME}.tmp`;
const MAX_LEDGER_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_ANSWER_CHARS = 12000;

function isSafeAbsolute(value: string): boolean {
  if (!value.startsWith('/') || value.includes('\0')) return false;
  return !value.split('/').includes('..');
}

export function resolveLedgerDir(
  fs: StudyFs,
  path: StudyPath,
  os: StudyOs,
  configured: string | undefined,
): string {
  const raw = (configured ?? '').trim();
  if (raw && isSafeAbsolute(raw)) return path.resolve(raw);
  const home = os.homedir();
  const documents = path.join(home, 'Documents');
  let parent = home;
  try {
    if (fs.existsSync(documents)) parent = documents;
  } catch {
    parent = home;
  }
  return path.resolve(path.join(parent, DEFAULT_DIR_NAME));
}

export function normalizeSourcePath(
  fs: StudyFs,
  path: StudyPath,
  source: string,
  workspace?: string,
): string {
  const raw = source.trim();
  if (!raw) return '';
  let resolved: string;
  if (path.isAbsolute(raw)) resolved = path.resolve(raw);
  else resolved = path.resolve(workspace && path.isAbsolute(workspace) ? workspace : '.', raw);
  try {
    if (fs.existsSync(resolved)) return fs.realpathSync(resolved);
  } catch {
    // Keep the resolved path when realpath is unavailable.
  }
  return resolved;
}

export function readEntries(fs: StudyFs, _path: StudyPath, dir: string): StudyEntry[] {
  try {
    const base = dir.trim();
    if (!isSafeAbsolute(base)) return [];
    const file = `${base}/${LEDGER_FILE_NAME}`;
    if (!fs.existsSync(file)) return [];
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_LEDGER_BYTES) return [];
    return parseLedger(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

export function writeEntries(fs: StudyFs, _path: StudyPath, dir: string, entries: StudyEntry[]): string {
  const base = dir.trim();
  if (!isSafeAbsolute(base)) throw new Error('study-memory: invalid ledger directory');
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const file = `${base}/${LEDGER_FILE_NAME}`;
  const temp = `${base}/${LEDGER_TEMP_NAME}`;
  fs.writeFileSync(temp, serializeLedger(entries), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, file);
  return file;
}

export function writeEntry(fs: StudyFs, path: StudyPath, dir: string, entry: StudyEntry): string {
  const base = dir.trim();
  if (!isSafeAbsolute(base)) throw new Error('study-memory: invalid ledger directory');
  const next = upsertEntry(readEntries(fs, path, base), entry);
  return writeEntries(fs, path, base, next);
}

/** Close open questions of one source (and quote when given) once a study thread concludes. */
export function resolveEntries(
  fs: StudyFs,
  path: StudyPath,
  dir: string,
  source: string,
  quote: string,
  now = new Date().toISOString(),
): number {
  const base = dir.trim();
  if (!isSafeAbsolute(base)) return 0;
  const entries = readEntries(fs, path, base);
  const wanted = collapse(quote);
  let changed = 0;
  const next = entries.map((entry) => {
    if (entry.status !== 'open' || !sameSource(entry.source, source)) return entry;
    if (wanted) {
      const stored = collapse(entry.anchor.quote);
      if (!stored) return entry;
      if (!(stored.includes(wanted) || wanted.includes(stored))) return entry;
    }
    changed += 1;
    return { ...entry, status: 'resolved' as const, updated: now };
  });
  if (changed > 0) writeEntries(fs, path, base, next);
  return changed;
}

/** Reads the user-selected source file only; the path is an absolute, NUL-free file path. */
export function anchorForSource(fs: StudyFs, path: StudyPath, source: string, quote: string): StudyAnchor {
  try {
    if (path.isAbsolute(source) && !source.includes('\0') && fs.existsSync(source)) {
      const stat = fs.statSync(source);
      if (stat.isFile() && stat.size <= MAX_SOURCE_BYTES) {
        const text = fs.readFileSync(source, 'utf8');
        const anchor = computeAnchor(text, quote);
        if (anchor.lines || anchor.heading) return anchor;
      }
    }
  } catch {
    // Fall through to the quote-only anchor.
  }
  return { quote: quote.trim(), heading: '', lines: null };
}

export interface CaptureInput {
  fs: StudyFs;
  path: StudyPath;
  dir: string;
  source: string;
  quote: string;
  question: string;
  answer: string;
  now?: string;
}

export function captureEntry(input: CaptureInput): StudyEntry | null {
  const question = input.question.trim();
  const answer = input.answer.trim();
  const source = input.source.trim();
  if (!question || !answer || !source) return null;
  const stamp = input.now ?? new Date().toISOString();
  const anchor = anchorForSource(input.fs, input.path, source, input.quote);
  const entry: StudyEntry = {
    id: entryId(source, input.quote, question),
    source,
    question,
    answer: answer.length > MAX_ANSWER_CHARS ? `${answer.slice(0, MAX_ANSWER_CHARS)}…` : answer,
    status: statusFromAnswer(answer),
    created: stamp,
    updated: stamp,
    anchor,
  };
  writeEntry(input.fs, input.path, input.dir, entry);
  return entry;
}

export function sourceLabel(source: string): string {
  const name = baseName(source);
  return name || source;
}

export function recallForSource(
  fs: StudyFs,
  path: StudyPath,
  dir: string,
  source: string,
  quote: string,
  limit = 4,
): StudyEntry[] {
  return selectEntries(readEntries(fs, path, dir), source, quote, limit);
}
