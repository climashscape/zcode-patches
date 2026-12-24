/**
 * Pure study-memory data rules: selection-block parsing, the Markdown ledger,
 * anchors, ranking and recall formatting. No Node APIs live here so both the
 * CLI and main-process payloads (and their tests) share one implementation.
 */

export type StudyStatus = 'open' | 'resolved';

export interface StudyAnchor {
  quote: string;
  heading: string;
  lines: [number, number] | null;
}

export interface StudyEntry {
  id: string;
  source: string;
  question: string;
  answer: string;
  status: StudyStatus;
  created: string;
  updated: string;
  anchor: StudyAnchor;
}

export interface SelectionRef {
  path?: string;
  text: string;
  comment?: string;
}

export interface ParsedPrompt {
  refs: SelectionRef[];
  question: string;
}

export const LEDGER_FILE_NAME = 'study-memory.md';
export const NOTE_GENERATOR = 'zcode-study-memory';

const ENTRY_PREFIX = `<!-- study-memory:entry:v1 `;
const ENTRY_SUFFIX = ' -->';

const SELECT_BLOCK = /(?:^|\n)# userselect:\s*\n```userselect\s*\n([\s\S]*?)\n```[ \t]*(?=\n|$)/g;

const STUDY_HINT =
  /(?:\?|？|为什么|为何|怎么|如何|什么|是否|能否|可否|解释|讲讲|说明|理解|意思|区别|原理|含义|原因|作用|what|why|how|does|is|are|can|could|explain|meaning|difference)/i;

/** Collapse newlines and runs of spaces into one single-line string. */
export function collapse(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
}

export function truncate(value: string, max: number): string {
  const text = String(value ?? '');
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Pull every `# userselect:` block out of a prompt and return the remaining
 * question text. The block is produced by ZCode's own selection bridge.
 */
export function parsePrompt(prompt: string): ParsedPrompt {
  const refs: SelectionRef[] = [];
  const scanner = new RegExp(SELECT_BLOCK.source, SELECT_BLOCK.flags);
  for (const match of prompt.matchAll(scanner)) {
    try {
      const parsed: unknown = JSON.parse(match[1] ?? '[]');
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (typeof item !== 'object' || item === null) continue;
        const record = item as Record<string, unknown>;
        if (typeof record.text !== 'string') continue;
        const ref: SelectionRef = { text: record.text };
        if (typeof record.path === 'string' && record.path.trim()) ref.path = record.path.trim();
        if (typeof record.comment === 'string' && record.comment.trim()) {
          ref.comment = record.comment.trim();
        }
        refs.push(ref);
      }
    } catch {
      // A malformed block is ignored; the plain prompt still works.
    }
  }
  const question = prompt.replace(SELECT_BLOCK, '').trim();
  return { refs, question };
}

/** True when a prompt reads like a question rather than an edit command. */
export function questionLooksLikeStudy(question: string): boolean {
  return STUDY_HINT.test(question);
}

function hash32(value: string, seed: number): string {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function entryId(source: string, quote: string, question: string): string {
  const key = `${collapse(source)}\0${collapse(quote)}\0${collapse(question)}`;
  return `${hash32(key, 0x9e3779b9)}${hash32(key, 0x85ebca6b)}`.slice(0, 16);
}

export function baseName(source: string): string {
  const parts = source.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] ?? source;
}

/** Line range and nearest Markdown heading for a quote inside the source text. */
export function computeAnchor(sourceText: string, quote: string): StudyAnchor {
  const text = sourceText.replace(/\r\n?/g, '\n');
  const wanted = quote.replace(/\r\n?/g, '\n').trim();
  if (!wanted) return { quote: quote.trim(), heading: '', lines: null };
  let start = text.indexOf(wanted);
  let matched = wanted;
  if (start < 0) {
    const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const found = text.match(new RegExp(escaped));
    if (found && found.index !== undefined) {
      start = found.index;
      matched = found[0];
    }
  }
  if (start < 0) return { quote: quote.trim(), heading: '', lines: null };
  const before = text.slice(0, start);
  const startLine = before.split('\n').length;
  const lineCount = matched.split('\n').length;
  const endLine = startLine + Math.max(0, lineCount - 1);
  const lines = text.split('\n');
  const stack: Array<{ level: number; text: string }> = [];
  let fenced = false;
  for (let index = 0; index < startLine - 1; index += 1) {
    const line = lines[index] ?? '';
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!heading) continue;
    const level = heading[1]?.length ?? 1;
    const label = collapse(heading[2] ?? '');
    if (!label) continue;
    while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= level) stack.pop();
    stack.push({ level, text: label });
  }
  const headingText = truncate(stack.map((item) => item.text).join(' > '), 400);
  return { quote: quote.trim(), heading: headingText, lines: [startLine, endLine] };
}

export function statusFromAnswer(answer: string): StudyStatus {
  const text = answer.trim();
  if (!text) return 'open';
  return /[?？]\s*$/.test(text) ? 'open' : 'resolved';
}

function entryFromJson(value: unknown): StudyEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const anchorValue =
    typeof record.anchor === 'object' && record.anchor !== null
      ? (record.anchor as Record<string, unknown>)
      : {};
  const linesValue = anchorValue.lines;
  let lines: [number, number] | null = null;
  if (Array.isArray(linesValue) && typeof linesValue[0] === 'number' && typeof linesValue[1] === 'number') {
    lines = [linesValue[0], linesValue[1]];
  }
  if (typeof record.source !== 'string' || typeof record.question !== 'string') return null;
  if (typeof record.answer !== 'string') return null;
  const id =
    typeof record.id === 'string' && record.id ? record.id : entryId(record.source, '', record.question);
  return {
    id,
    source: record.source,
    question: record.question,
    answer: record.answer,
    status: record.status === 'open' ? 'open' : 'resolved',
    created: typeof record.created === 'string' ? record.created : '',
    updated: typeof record.updated === 'string' ? record.updated : '',
    anchor: {
      quote: typeof anchorValue.quote === 'string' ? anchorValue.quote : '',
      heading: typeof anchorValue.heading === 'string' ? anchorValue.heading : '',
      lines,
    },
  };
}

function renderEntry(entry: StudyEntry): string {
  const anchor: string[] = [];
  if (entry.anchor.heading) anchor.push(`章节：${entry.anchor.heading}`);
  if (entry.anchor.lines) anchor.push(`行：L${entry.anchor.lines[0]}–L${entry.anchor.lines[1]}`);
  if (entry.anchor.quote) anchor.push(`引文：“${truncate(collapse(entry.anchor.quote), 180)}”`);
  const date = (entry.created || entry.updated || '').slice(0, 10);
  const status = entry.status === 'open' ? '未解决' : '已解决';
  return [
    `${ENTRY_PREFIX}${JSON.stringify(entry)}${ENTRY_SUFFIX}`,
    `### ${truncate(collapse(entry.question), 80)}`,
    '',
    `- 状态：${status}${date ? ` · ${date}` : ''}`,
    `- 来源：\`${entry.source}\``,
    ...(anchor.length > 0 ? [`- 锚点：${anchor.join('；')}`] : []),
    '',
    `**问**：${entry.question.trim()}`,
    '',
    `**答**：${entry.answer.trim()}`,
    '',
  ].join('\n');
}

/** Render the whole Markdown ledger. Entries are sorted newest first. */
export function serializeLedger(entries: readonly StudyEntry[]): string {
  const sorted = [...entries].sort((left, right) => {
    const dateDiff = (right.updated || right.created).localeCompare(left.updated || left.created);
    return dateDiff !== 0 ? dateDiff : left.id.localeCompare(right.id);
  });
  const head = [
    '# 研读记忆',
    '',
    '> ZCode 原文锚定的问答笔记；每条下面的注释行保存来源、引文与章节锚点，正文供搜索和阅读。',
    '',
  ].join('\n');
  return `${head}${sorted.map(renderEntry).join('\n')}`;
}

/** Parse every `study-memory:entry` line back into entries. */
export function parseLedger(text: string): StudyEntry[] {
  const entries: StudyEntry[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.startsWith(ENTRY_PREFIX) || !line.endsWith(ENTRY_SUFFIX)) continue;
    try {
      const json = line.slice(ENTRY_PREFIX.length, line.length - ENTRY_SUFFIX.length);
      const entry = entryFromJson(JSON.parse(json));
      if (entry) entries.push(entry);
    } catch {
      // Skip damaged entries; the other notes remain usable.
    }
  }
  return entries;
}

export function upsertEntry(entries: readonly StudyEntry[], entry: StudyEntry): StudyEntry[] {
  const next = entries.map((item) => ({ ...item }));
  const index = next.findIndex((item) => item.id === entry.id);
  if (index >= 0) {
    const previous = next[index]!;
    next[index] = { ...entry, created: previous.created || entry.created };
  } else {
    next.push(entry);
  }
  return next;
}

function normalizeComparePath(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
}

export function sameSource(left: string, right: string): boolean {
  const a = normalizeComparePath(left);
  const b = normalizeComparePath(right);
  if (!a || !b) return false;
  if (a === b) return true;
  return a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

function shingles(value: string): Set<string> {
  const clean = collapse(value)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  const set = new Set<string>();
  if (clean.length <= 2) {
    if (clean) set.add(clean);
    return set;
  }
  for (let index = 0; index <= clean.length - 2; index += 1) {
    set.add(clean.slice(index, index + 2));
  }
  return set;
}

function overlapScore(left: string, right: string): number {
  const a = shingles(left);
  const b = shingles(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return Math.round((shared / Math.min(a.size, b.size)) * 30);
}

export function scoreEntry(entry: StudyEntry, source: string, quote: string): number {
  let score = 0;
  if (source && sameSource(entry.source, source)) score += 100;
  const wanted = collapse(quote);
  const stored = collapse(entry.anchor.quote);
  if (wanted && stored) {
    if (wanted === stored || wanted.includes(stored) || stored.includes(wanted)) score += 40;
    else score += overlapScore(wanted, stored);
  } else if (wanted) {
    score += overlapScore(wanted, `${entry.question} ${entry.answer}`);
  }
  return score;
}

export function selectEntries(
  entries: readonly StudyEntry[],
  source: string,
  quote: string,
  limit = 4,
): StudyEntry[] {
  const ranked = entries
    .map((entry) => ({ entry, score: scoreEntry(entry, source, quote) }))
    .filter((item) => item.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      if (left.entry.status !== right.entry.status) return left.entry.status === 'open' ? -1 : 1;
      return right.entry.updated.localeCompare(left.entry.updated);
    });
  return ranked.slice(0, Math.max(1, limit)).map((item) => item.entry);
}

/** Free-text search over stored questions, answers, quotes and headings. */
export function searchEntries(entries: readonly StudyEntry[], text: string, limit = 3): StudyEntry[] {
  const wanted = collapse(text);
  if (!wanted) return [];
  const wantedLower = wanted.toLowerCase();
  const ranked = entries
    .map((entry) => {
      const haystack = `${entry.question} ${entry.answer} ${entry.anchor.quote} ${entry.anchor.heading}`;
      let score = overlapScore(wanted, haystack);
      const stem = baseName(entry.source)
        .toLowerCase()
        .replace(/\.[a-z0-9]{1,10}$/i, '');
      if (stem.length >= 2 && wantedLower.includes(stem)) score += 20;
      return { entry, score };
    })
    .filter((item) => item.score >= 6)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      if (left.entry.status !== right.entry.status) return left.entry.status === 'open' ? -1 : 1;
      return right.entry.updated.localeCompare(left.entry.updated);
    });
  return ranked.slice(0, Math.max(1, limit)).map((item) => item.entry);
}

/** All entries for one source, newest first (the study thread of that source). */
export function entriesForSource(entries: readonly StudyEntry[], source: string): StudyEntry[] {
  return entries
    .filter((entry) => sameSource(entry.source, source))
    .sort((left, right) => (right.updated || right.created).localeCompare(left.updated || left.created));
}

/** One-line study progress for a source: count, unresolved count and last anchor. */
export function formatProgress(entries: readonly StudyEntry[], source: string): string {
  const all = entriesForSource(entries, source);
  if (all.length === 0) return '';
  const open = all.filter((entry) => entry.status === 'open').length;
  const latest = all[0]!;
  const where: string[] = [];
  if (latest.anchor.heading) where.push(`章节 ${truncate(collapse(latest.anchor.heading), 120)}`);
  if (latest.anchor.lines) where.push(`L${latest.anchor.lines[0]}-${latest.anchor.lines[1]}`);
  if (where.length === 0 && latest.anchor.quote) {
    where.push(`引文“${truncate(collapse(latest.anchor.quote), 80)}”`);
  }
  const date = (latest.updated || latest.created || '').slice(0, 10);
  return `[研读进度] ${baseName(source) || source}：共 ${all.length} 条问答，${open} 条未解决；上次停在 ${where.join(' · ') || '来源开头'}${date ? `（${date}）` : ''}。`;
}

export function formatRecall(
  entries: readonly StudyEntry[],
  source: string,
  all: readonly StudyEntry[] = entries,
): string {
  const shown = entries.slice(0, 4);
  const open = shown.filter((entry) => entry.status === 'open').length;
  const progress = formatProgress(all, source);
  const lines = [
    ...(progress ? [progress] : []),
    `[研读记忆] 来源 ${source} 有 ${shown.length} 条相关旧问答${open ? `（其中 ${open} 条未解决）` : ''}。回答时可以参考这些旧结论；与当前问题无关时忽略本段。`,
  ];
  shown.forEach((entry, index) => {
    const anchor: string[] = [];
    if (entry.anchor.heading) anchor.push(`章节 ${truncate(collapse(entry.anchor.heading), 120)}`);
    if (entry.anchor.lines) anchor.push(`L${entry.anchor.lines[0]}-${entry.anchor.lines[1]}`);
    if (entry.anchor.quote) anchor.push(`引文“${truncate(collapse(entry.anchor.quote), 120)}”`);
    if (entry.created) anchor.push(entry.created.slice(0, 10));
    lines.push(
      `${index + 1}. [${entry.status === 'open' ? '未解决' : '已解决'}] 问：${truncate(collapse(entry.question), 220)}`,
    );
    lines.push(`   答：${truncate(collapse(entry.answer), 420)}`);
    if (anchor.length > 0) lines.push(`   锚点：${anchor.join(' · ')}`);
  });
  return lines.join('\n');
}

export interface HookResultLike {
  additionalContexts?: unknown;
  [key: string]: unknown;
}

/** Merge our recall strings into a hook result without dropping the runner's fields. */
export function mergeHookResults<T extends HookResultLike>(
  primary: T | undefined,
  extra: HookResultLike | null | undefined,
): T | undefined {
  const extraContexts = Array.isArray(extra?.additionalContexts)
    ? extra.additionalContexts.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
  if (extraContexts.length === 0) return primary;
  const base: HookResultLike = primary && typeof primary === 'object' ? primary : { additionalContexts: [] };
  const existing = Array.isArray(base.additionalContexts)
    ? base.additionalContexts.filter((item): item is string => typeof item === 'string')
    : [];
  return { ...base, additionalContexts: [...existing, ...extraContexts] } as T;
}

export interface PublicStudyEntry {
  id: string;
  source: string;
  question: string;
  answer: string;
  status: StudyStatus;
  created: string;
  quote: string;
  heading: string;
  lines: [number, number] | null;
}

export function toPublicEntry(entry: StudyEntry): PublicStudyEntry {
  return {
    id: entry.id,
    source: entry.source,
    question: truncate(collapse(entry.question), 300),
    answer: truncate(collapse(entry.answer), 900),
    status: entry.status,
    created: entry.created,
    quote: truncate(collapse(entry.anchor.quote), 160),
    heading: truncate(collapse(entry.anchor.heading), 160),
    lines: entry.anchor.lines,
  };
}

export { NOTE_GENERATOR as LEDGER_GENERATOR };
