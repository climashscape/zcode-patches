import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  captureEntry,
  readEntries,
  recallForSource,
  resolveEntries,
  resolveLedgerDir,
  writeEntry,
} from './lib/fs-ledger.js';
import {
  computeAnchor,
  entriesForSource,
  entryId,
  formatProgress,
  formatRecall,
  LEDGER_FILE_NAME,
  mergeHookResults,
  parseLedger,
  parsePrompt,
  searchEntries,
  selectEntries,
  serializeLedger,
  statusFromAnswer,
  upsertEntry,
  type StudyEntry,
} from './lib/ledger.js';
import { socraticAdvance, socraticOnPrompt, SOCRATIC_START } from './lib/socratic.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(`${tmpdir()}/zp-study-memory-`);
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sampleEntry(overrides: Partial<StudyEntry> = {}): StudyEntry {
  return {
    id: 'entry-1',
    source: '/books/algorithms.md',
    question: '为什么这里要这样排序？',
    answer: '因为要保证稳定性。',
    status: 'resolved',
    created: '2026-12-23T10:00:00.000Z',
    updated: '2026-12-23T10:00:00.000Z',
    anchor: { quote: 'stable sort', heading: '第一章 > 排序', lines: [12, 12] },
    ...overrides,
  };
}

describe('study memory prompt parsing', () => {
  it('extracts every userselect reference and leaves the question text', () => {
    const prompt = [
      '这一段为什么需要先冻结目标网络？',
      '',
      '# userselect:',
      '```userselect',
      JSON.stringify([{ path: '/books/dqn.md', text: '冻结目标网络' }, { text: '另一段' }]),
      '```',
    ].join('\n');
    const parsed = parsePrompt(prompt);
    expect(parsed.question).toBe('这一段为什么需要先冻结目标网络？');
    expect(parsed.refs).toHaveLength(2);
    expect(parsed.refs[0]).toEqual({ path: '/books/dqn.md', text: '冻结目标网络' });
    expect(parsed.refs[1]).toEqual({ text: '另一段' });
  });

  it('keeps a prompt without a selection intact', () => {
    const parsed = parsePrompt('这里是什么意思？');
    expect(parsed.question).toBe('这里是什么意思？');
    expect(parsed.refs).toEqual([]);
  });

  it('ignores malformed selection blocks', () => {
    const parsed = parsePrompt('问题？\n\n# userselect:\n```userselect\nnot json\n```');
    expect(parsed.question).toBe('问题？');
    expect(parsed.refs).toEqual([]);
  });
});

describe('study memory anchors and ledger', () => {
  it('computes heading path and line range from a quote', () => {
    const source = [
      '# 手册',
      '',
      '## 第一章 基础',
      '',
      '普通段落。',
      '',
      '```text',
      '# 不是标题',
      '```',
      '',
      '## 第二章 方法',
      '',
      '这里是关键的一句话。',
      '第二行。',
    ].join('\n');
    const anchor = computeAnchor(source, '这里是关键的一句话。\n第二行。');
    expect(anchor.heading).toBe('手册 > 第二章 方法');
    expect(anchor.lines).toEqual([13, 14]);
    expect(anchor.quote).toContain('关键的一句话');
  });

  it('round-trips entries through the Markdown ledger', () => {
    const entry = sampleEntry({
      question: '为什么这里要这样排序？\n还有第二问',
      answer: '因为要保证**稳定性**。\n\n第二段回答。',
    });
    const text = serializeLedger([entry]);
    expect(text).toContain('# 研读记忆');
    expect(text).toContain('<!-- study-memory:entry:v1 ');
    const parsed = parseLedger(text);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.question).toBe(entry.question);
    expect(parsed[0]?.answer).toBe(entry.answer);
    expect(parsed[0]?.anchor.lines).toEqual([12, 12]);
    expect(parsed[0]?.source).toBe(entry.source);
  });

  it('upserts by id and keeps the original created time', () => {
    const first = sampleEntry();
    const next = upsertEntry(
      [first],
      sampleEntry({
        status: 'open',
        answer: '新的回答？',
        created: '2026-12-24T00:00:00.000Z',
        updated: '2026-12-24T00:00:00.000Z',
      }),
    );
    expect(next).toHaveLength(1);
    expect(next[0]?.answer).toBe('新的回答？');
    expect(next[0]?.created).toBe('2026-12-23T10:00:00.000Z');
  });

  it('ranks entries by source, quote match and open state', () => {
    const same = sampleEntry({ id: 'same', status: 'resolved' });
    const other = sampleEntry({ id: 'other', source: '/books/other.md' });
    const openMatch = sampleEntry({
      id: 'open',
      question: '同一个来源的追问？',
      status: 'open',
      updated: '2026-12-25T00:00:00.000Z',
    });
    const selected = selectEntries([other, same, openMatch], '/books/algorithms.md', 'stable sort', 2);
    expect(selected.map((entry) => entry.id)).toEqual(['open', 'same']);
    const recalled = formatRecall(selected, '/books/algorithms.md');
    expect(recalled).toContain('[研读记忆]');
    expect(recalled).toContain('未解决');
    expect(recalled).toContain('问：');
  });

  it('merges additionalContexts into a hook result', () => {
    const merged = mergeHookResults(
      { additionalContexts: ['hook'], other: true },
      { additionalContexts: ['study'] },
    );
    expect(merged).toEqual({ additionalContexts: ['hook', 'study'], other: true });
    expect(mergeHookResults({ additionalContexts: ['hook'] }, null)).toEqual({
      additionalContexts: ['hook'],
    });
  });

  it('maps a trailing question to an open status', () => {
    expect(statusFromAnswer('这样就完成了。')).toBe('resolved');
    expect(statusFromAnswer('你觉得下一步该做什么？')).toBe('open');
  });

  it('searches stored questions, answers and filenames', () => {
    const entry = sampleEntry({
      question: '为什么这里要这样排序？',
      answer: '因为要保证稳定性。',
      anchor: { quote: 'stable sort', heading: '第一章 > 排序', lines: [12, 12] },
    });
    const other = sampleEntry({
      id: 'other',
      source: '/books/other.md',
      question: '神经网络怎么训练？',
      answer: '反向传播。',
      anchor: { quote: '', heading: '', lines: null },
    });
    expect(searchEntries([other, entry], '之前问过排序稳定性吗', 3).map((item) => item.id)).toEqual([
      'entry-1',
    ]);
    expect(searchEntries([other, entry], '排序', 3)).toHaveLength(1);
    expect(searchEntries([other, entry], '完全不相关的内容', 3)).toEqual([]);
  });

  it('summarises source progress and the last anchor', () => {
    const older = sampleEntry({
      id: 'older',
      question: '旧问题？',
      status: 'open',
      created: '2026-12-22T10:00:00.000Z',
      updated: '2026-12-22T10:00:00.000Z',
    });
    const newer = sampleEntry({
      id: 'newer',
      question: '新问题？',
      created: '2026-12-23T10:00:00.000Z',
      updated: '2026-12-23T10:00:00.000Z',
      anchor: { quote: 'new quote', heading: '第二章 方法', lines: [30, 32] },
    });
    const all = [older, newer];
    const progress = formatProgress(all, newer.source);
    expect(progress).toContain('共 2 条问答');
    expect(progress).toContain('1 条未解决');
    expect(progress).toContain('第二章 方法');
    expect(progress).toContain('L30-32');
    expect(entriesForSource(all, newer.source).map((entry) => entry.id)).toEqual(['newer', 'older']);
    expect(formatRecall([newer], newer.source, all)).toContain('[研读进度]');
  });
});

describe('study memory filesystem ledger', () => {
  it('writes and reads one Markdown ledger file', () => {
    const dir = tempDir();
    const ledgerDir = `${dir}/notes`;
    const source = `${dir}/book.md`;
    writeFileSync(source, '# 书\n\n## 章节\n\n一段关键原文。\n', 'utf8');
    const entry = captureEntry({
      fs,
      path,
      dir: ledgerDir,
      source,
      quote: '一段关键原文。',
      question: '为什么这段关键？',
      answer: '因为它定义了约束。',
      now: '2026-12-23T12:00:00.000Z',
    });
    expect(entry?.id).toBe(entryId(source, '一段关键原文。', '为什么这段关键？'));
    expect(existsSync(`${ledgerDir}/${LEDGER_FILE_NAME}`)).toBe(true);
    const entries = readEntries(fs, path, ledgerDir);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.anchor.lines).toEqual([5, 5]);
    expect(entries[0]?.anchor.heading).toBe('书 > 章节');
    expect(recallForSource(fs, path, ledgerDir, source, '一段关键原文。', 4)).toHaveLength(1);
  });

  it('updates a repeated question instead of writing duplicates', () => {
    const dir = tempDir();
    const ledgerDir = `${dir}/notes`;
    const source = `${dir}/book.md`;
    writeFileSync(source, '段落。\n', 'utf8');
    const base = { fs, path, dir: ledgerDir, source, quote: '段落。', question: '为什么？' };
    captureEntry({ ...base, answer: '第一版答案。', now: '2026-12-23T10:00:00.000Z' });
    captureEntry({ ...base, answer: '第二版答案。', now: '2026-12-24T10:00:00.000Z' });
    const entries = readEntries(fs, path, ledgerDir);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.answer).toBe('第二版答案。');
    expect(entries[0]?.created).toBe('2026-12-23T10:00:00.000Z');
  });

  it('rejects a ledger directory escaping the configured root shape', () => {
    const dir = tempDir();
    const ledgerDir = `${dir}/notes`;
    expect(() => writeEntry(fs, path, ledgerDir, sampleEntry())).not.toThrow();
    expect(() => writeEntry(fs, path, 'relative/notes', sampleEntry())).toThrow();
    expect(resolveLedgerDir(fs, path, os, `${dir}/x`)).toBe(`${dir}/x`);
    expect(resolveLedgerDir(fs, path, os, '')).toContain('ZCodeStudy');
  });

  it('resolves open entries for one source and quote on study close', () => {
    const dir = tempDir();
    const ledgerDir = `${dir}/notes`;
    const source = `${dir}/book.md`;
    writeFileSync(source, '# 书\n\n一段关键原文。\n', 'utf8');
    captureEntry({
      fs,
      path,
      dir: ledgerDir,
      source,
      quote: '一段关键原文。',
      question: '这里为什么关键？',
      answer: '那它解决了什么问题？',
      now: '2026-12-23T10:00:00.000Z',
    });
    expect(readEntries(fs, path, ledgerDir)[0]?.status).toBe('open');
    const changed = resolveEntries(fs, path, ledgerDir, source, '一段关键原文。', '2026-12-24T10:00:00.000Z');
    expect(changed).toBe(1);
    const resolved = readEntries(fs, path, ledgerDir)[0];
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.created).toBe('2026-12-23T10:00:00.000Z');
    expect(resolveEntries(fs, path, ledgerDir, source, '一段关键原文。', '2026-12-25T10:00:00.000Z')).toBe(0);
  });
});

describe('socratic state machine', () => {
  it('moves ask -> attempt -> close and gates explanations on phase', () => {
    const opened = socraticOnPrompt(undefined, '为什么这样？');
    expect(opened.state.phase).toBe('ask');
    expect(opened.instruction).toContain('阶段 ASK');

    const stillAsk = socraticAdvance(opened.state, '这是一个陈述，没有提问。');
    expect(stillAsk.phase).toBe('ask');

    const attempt = socraticAdvance(opened.state, '那你觉得它和朴素排序有什么区别？');
    expect(attempt.phase).toBe('attempt');

    const closed = socraticAdvance({ phase: 'attempt', rounds: 3 }, '继续');
    expect(closed.phase).toBe('close');
  });

  it('lets an explicit explanation request close the phase', () => {
    const opened = socraticOnPrompt(SOCRATIC_START, '直接告诉我答案');
    expect(opened.state.phase).toBe('close');
    expect(opened.instruction).toContain('阶段 CLOSE');
  });
});
