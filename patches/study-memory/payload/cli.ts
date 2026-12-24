/**
 * CLI-side study memory runtime. The CLI bundle is a plain Node script outside
 * app.asar, so it cannot see the renderer runtime; it reads the unit switch
 * and values from the same `zcode-patches/settings.json` the desktop uses.
 */

import type { StudyFs, StudyOs, StudyPath } from '../lib/fs-ledger.js';
import {
  captureEntry,
  normalizeSourcePath,
  readEntries,
  resolveEntries,
  resolveLedgerDir,
} from '../lib/fs-ledger.js';
import {
  entriesForSource,
  formatRecall,
  mergeHookResults,
  parsePrompt,
  questionLooksLikeStudy,
  searchEntries,
  selectEntries,
  type HookResultLike,
  type SelectionRef,
  type StudyEntry,
} from '../lib/ledger.js';
import { socraticAdvance, socraticOnPrompt, type SocraticState } from '../lib/socratic.js';

export interface StudyCliHost {
  fs: StudyFs;
  path: StudyPath;
  os: StudyOs;
}

interface RuntimeLike {
  sessionId?: string;
  workingDirectory?: string;
}

interface StudySettings {
  enabled: boolean;
  directory: string;
  autoCapture: boolean;
  socratic: boolean;
}

interface PendingPrompt {
  question: string;
  refs: SelectionRef[];
  cwd: string;
}

export interface StudyHookApi {
  prompt(prompt: unknown, attachments: unknown, runtime: RuntimeLike): HookResultLike | null;
  postTool(
    runtime: RuntimeLike,
    toolName: unknown,
    toolInput: unknown,
    toolResponse: unknown,
  ): HookResultLike | null;
  stop(responseText: unknown, toolCalls: unknown, runtime: RuntimeLike, stopHookActive: unknown): void;
  merge<T extends HookResultLike>(
    primary: T | undefined,
    extra: HookResultLike | null | undefined,
  ): T | undefined;
}

declare global {
  var __zcodePatchesStudy: StudyHookApi | undefined;
}

const UNIT_ID = 'study-memory';
const MAX_PENDING = 64;
const SEARCH_INTENT = /(?:之前|以前|上次|问过|记得|记忆|旧问答|研读|复习|recall|study)/i;
const RESUME_INTENT = /(?:继续|接着|上次|读到哪|学哪|学习进度|continue|resume)/i;

interface ActiveStudy {
  source: string;
  quote: string;
}

let cliHost: StudyCliHost | undefined;
const pending = new Map<string, PendingPrompt>();
const postSeen = new Map<string, Set<string>>();
const socratic = new Map<string, SocraticState>();
const activeStudy = new Map<string, ActiveStudy>();

function env(): Record<string, string | undefined> {
  return typeof process !== 'undefined' ? process.env : {};
}

function normalizeAbsolute(value: string): string {
  const raw = value.trim().replace(/\\/g, '/');
  if (!raw.startsWith('/') || raw.includes('\0')) return '';
  const parts: string[] = [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return '';
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `/${parts.join('/')}`;
}

function dataDir(_path: StudyPath): string {
  const vars = env();
  const override = normalizeAbsolute(vars.ZCODE_DATA_DIR ?? '');
  if (override) return override;
  const home = normalizeAbsolute(vars.HOME ?? '');
  return home ? `${home}/.zcode` : '';
}

function readSettings(): StudySettings {
  const disabled: StudySettings = {
    enabled: false,
    directory: '',
    autoCapture: true,
    socratic: false,
  };
  try {
    const host = cliHost;
    if (!host) return disabled;
    const base = dataDir(host.path);
    if (!base) return disabled;
    const file = `${base}/zcode-patches/settings.json`;
    const parsed: unknown = JSON.parse(host.fs.readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return disabled;
    const record = parsed as Record<string, unknown>;
    const units = record.units;
    if (typeof units !== 'object' || units === null) return disabled;
    if ((units as Record<string, unknown>)[UNIT_ID] !== true) return disabled;
    const values =
      typeof record.values === 'object' && record.values !== null
        ? (record.values as Record<string, unknown>)
        : {};
    const directoryValue = values['study-memory.directory'];
    const directory = typeof directoryValue === 'string' ? directoryValue : '';
    const autoCapture = values['study-memory.autoCapture'] !== false;
    const socraticOn = values['study-memory.socratic'] === true;
    return { enabled: true, directory, autoCapture, socratic: socraticOn };
  } catch {
    return disabled;
  }
}

function ledgerDir(host: StudyCliHost, settings: StudySettings): string {
  return resolveLedgerDir(host.fs, host.path, host.os, settings.directory);
}

function sessionKey(runtime: RuntimeLike): string {
  return typeof runtime?.sessionId === 'string' ? runtime.sessionId : '';
}

function workingDir(runtime: RuntimeLike): string {
  return typeof runtime?.workingDirectory === 'string' ? runtime.workingDirectory : '';
}

function rememberPending(session: string, item: PendingPrompt): void {
  if (!session) return;
  pending.set(session, item);
  while (pending.size > MAX_PENDING) {
    const oldest = pending.keys().next().value;
    if (typeof oldest !== 'string') break;
    pending.delete(oldest);
  }
}

function markPostSeen(session: string, source: string): boolean {
  if (!session) return false;
  let seen = postSeen.get(session);
  if (!seen) {
    seen = new Set<string>();
    postSeen.set(session, seen);
  }
  if (seen.has(source)) return false;
  seen.add(source);
  if (postSeen.size > MAX_PENDING) {
    const oldest = postSeen.keys().next().value;
    if (typeof oldest === 'string') postSeen.delete(oldest);
  }
  return true;
}

function setActive(session: string, source: string, quote: string): void {
  if (!session || !source) return;
  activeStudy.set(session, { source, quote });
  while (activeStudy.size > MAX_PENDING) {
    const oldest = activeStudy.keys().next().value;
    if (typeof oldest !== 'string') break;
    activeStudy.delete(oldest);
  }
}

function collectRecall(
  host: StudyCliHost,
  refs: readonly SelectionRef[],
  cwd: string,
  allEntries: readonly StudyEntry[],
): {
  entries: StudyEntry[];
  source: string;
} {
  const entries: StudyEntry[] = [];
  const seen = new Set<string>();
  let source = '';
  for (const ref of refs.slice(0, 4)) {
    if (!ref.path) continue;
    const resolved = normalizeSourcePath(host.fs, host.path, ref.path, cwd);
    if (!resolved) continue;
    if (!source) source = resolved;
    for (const entry of selectEntries(allEntries, resolved, ref.text, 4)) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  return { entries, source };
}

function eventPrompt(prompt: unknown, _attachments: unknown, runtime: RuntimeLike): HookResultLike | null {
  const settings = readSettings();
  if (!settings.enabled || typeof prompt !== 'string' || !prompt.trim()) return null;
  const host = cliHost;
  if (!host) return null;
  const parsed = parsePrompt(prompt);
  const session = sessionKey(runtime);
  const cwd = workingDir(runtime);
  const dir = ledgerDir(host, settings);
  const allEntries = readEntries(host.fs, host.path, dir);
  const contexts: string[] = [];
  let studyPrompt = false;

  if (parsed.refs.length > 0) {
    rememberPending(session, { question: parsed.question, refs: parsed.refs, cwd });
    const { entries, source } = collectRecall(host, parsed.refs, cwd, allEntries);
    if (source) {
      const firstRef = parsed.refs.find((ref) => ref.path);
      setActive(session, source, firstRef?.text ?? '');
      const sourceEntries = entriesForSource(allEntries, source);
      if (entries.length > 0) contexts.push(formatRecall(entries.slice(0, 4), source, sourceEntries));
      else if (sourceEntries.length > 0) contexts.push(formatRecall([], source, sourceEntries));
    }
    studyPrompt = true;
  } else {
    const question = parsed.question;
    if (RESUME_INTENT.test(question)) {
      const latest = allEntries
        .slice()
        .sort((left, right) =>
          (right.updated || right.created).localeCompare(left.updated || left.created),
        )[0];
      if (latest) {
        setActive(session, latest.source, latest.anchor.quote);
        const sourceEntries = entriesForSource(allEntries, latest.source);
        const open = sourceEntries
          .filter((entry) => entry.status === 'open' && entry.id !== latest.id)
          .slice(0, 2);
        contexts.push(formatRecall([latest, ...open].slice(0, 4), latest.source, sourceEntries));
        studyPrompt = true;
      }
    }
    if (contexts.length === 0 && SEARCH_INTENT.test(question)) {
      const matches = searchEntries(allEntries, question, 3);
      if (matches.length > 0) {
        const first = matches[0]!;
        setActive(session, first.source, first.anchor.quote);
        contexts.push(formatRecall(matches, first.source, entriesForSource(allEntries, first.source)));
        studyPrompt = true;
      }
    }
    if (contexts.length === 0) {
      const current = session ? activeStudy.get(session) : undefined;
      if (current && questionLooksLikeStudy(question)) {
        const sourceEntries = entriesForSource(allEntries, current.source);
        const matches = selectEntries(sourceEntries, current.source, question, 3);
        const quote = current.quote || matches[0]?.anchor.quote || sourceEntries[0]?.anchor.quote || '';
        rememberPending(session, {
          question,
          refs: [{ path: current.source, text: quote }],
          cwd,
        });
        if (matches.length > 0) contexts.push(formatRecall(matches, current.source, sourceEntries));
        else if (sourceEntries.length > 0) {
          contexts.push(formatRecall([], current.source, sourceEntries));
        }
        studyPrompt = true;
      }
    }
  }

  if (studyPrompt && settings.socratic && session) {
    const prepared = socraticOnPrompt(socratic.get(session), parsed.question);
    socratic.set(session, prepared.state);
    contexts.push(prepared.instruction);
  }
  return contexts.length > 0 ? { additionalContexts: contexts } : null;
}

function toolFilePath(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Record<string, unknown>;
  for (const key of ['file_path', 'filePath', 'path', 'absolute_path']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function eventPostTool(
  runtime: RuntimeLike,
  toolName: unknown,
  toolInput: unknown,
  _toolResponse: unknown,
): HookResultLike | null {
  const settings = readSettings();
  if (!settings.enabled) return null;
  if (typeof toolName !== 'string' || toolName.toLowerCase() !== 'read') return null;
  const host = cliHost;
  if (!host) return null;
  const rawPath = toolFilePath(toolInput);
  if (!rawPath) return null;
  const source = normalizeSourcePath(host.fs, host.path, rawPath, workingDir(runtime));
  if (!source) return null;
  const session = sessionKey(runtime);
  setActive(session, source, '');
  if (!markPostSeen(session, source)) return null;
  const dir = ledgerDir(host, settings);
  const allEntries = readEntries(host.fs, host.path, dir);
  const sourceEntries = entriesForSource(allEntries, source);
  const entries = selectEntries(sourceEntries, source, '', 4);
  if (entries.length === 0) return null;
  return { additionalContexts: [formatRecall(entries, source, sourceEntries)] };
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function eventStop(
  responseText: unknown,
  _toolCalls: unknown,
  runtime: RuntimeLike,
  stopHookActive: unknown,
): void {
  if (stopHookActive === true) return;
  const settings = readSettings();
  if (!settings.enabled) return;
  const session = sessionKey(runtime);
  const item = session ? pending.get(session) : undefined;
  if (session) pending.delete(session);
  const answerText = textOf(responseText);
  const host = cliHost;
  if (!host) return;
  const ref =
    item?.refs.find((entry) => typeof entry.path === 'string' && entry.path.trim()) ?? item?.refs[0];
  const source = ref?.path && item ? normalizeSourcePath(host.fs, host.path, ref.path, item.cwd) : '';

  if (settings.socratic && session) {
    const state = socratic.get(session);
    if (state) {
      const next = socraticAdvance(state, answerText);
      socratic.set(session, next);
      if (next.phase === 'close' && state.phase !== 'close' && source) {
        try {
          resolveEntries(host.fs, host.path, ledgerDir(host, settings), source, ref?.text ?? '');
        } catch {
          // Closing old questions is best-effort and never blocks the turn.
        }
      }
    }
  }

  if (!settings.autoCapture || !item || item.refs.length === 0) return;
  if (!questionLooksLikeStudy(item.question)) return;
  if (!source || !host.fs.existsSync(source)) return;
  const answer = answerText.trim();
  if (!answer) return;
  try {
    captureEntry({
      fs: host.fs,
      path: host.path,
      dir: ledgerDir(host, settings),
      source,
      quote: ref?.text ?? '',
      question: item.question,
      answer,
    });
  } catch {
    // A failed write must never break the agent turn.
  }
}

export default function install(host: StudyCliHost): void {
  cliHost = host;
  globalThis.__zcodePatchesStudy = {
    prompt: eventPrompt,
    postTool: eventPostTool,
    stop: eventStop,
    merge: mergeHookResults,
  };
}
