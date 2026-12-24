import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { readEntries } from './lib/fs-ledger.js';
import { LEDGER_FILE_NAME } from './lib/ledger.js';
import install, { type StudyHookApi } from './payload/cli.js';

const originalEnv = { ...process.env };
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(`${tmpdir()}/zp-study-payload-`);
  tempDirs.push(dir);
  return dir;
}

interface Fixture {
  dir: string;
  sourcePath: string;
  ledgerDir: string;
  api: StudyHookApi;
}

function fixture(options: { enabled?: boolean; autoCapture?: boolean; socratic?: boolean } = {}): Fixture {
  const dir = tempDir();
  const sourcePath = `${dir}/book.md`;
  const ledgerDir = `${dir}/notes`;
  writeFileSync(sourcePath, '# 手册\n\n## 第一章\n\n原文关键句。\n', 'utf8');
  const settingsDir = `${dir}/zcode-patches`;
  fs.mkdirSync(settingsDir, { recursive: true });
  const settings = {
    schemaVersion: 1,
    units: { 'study-memory': options.enabled ?? true },
    values: {
      'study-memory.directory': ledgerDir,
      'study-memory.autoCapture': options.autoCapture ?? true,
      'study-memory.socratic': options.socratic ?? false,
    },
  };
  writeFileSync(`${settingsDir}/settings.json`, JSON.stringify(settings), 'utf8');
  process.env.ZCODE_DATA_DIR = dir;
  install({ fs, path, os });
  const api = globalThis.__zcodePatchesStudy;
  if (!api) throw new Error('study hook api was not installed');
  return { dir, sourcePath, ledgerDir, api };
}

function selectedPrompt(question: string, sourcePath: string): string {
  return `${question}\n\n# userselect:\n\`\`\`userselect\n${JSON.stringify([
    { path: sourcePath, text: '原文关键句。' },
  ])}\n\`\`\``;
}

afterEach(() => {
  process.env = { ...originalEnv };
  globalThis.__zcodePatchesStudy = undefined;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('study memory CLI payload', () => {
  it('captures a selected-text Q&A and recalls it on the next ask', () => {
    const { dir, sourcePath, ledgerDir, api } = fixture();
    const runtime = { sessionId: 'sess-1', workingDirectory: dir };
    const prompt = selectedPrompt('这段为什么关键？', sourcePath);
    expect(api.prompt(prompt, null, runtime)).toBeNull();
    api.stop('因为它给出了约束条件。', 1, runtime, false);
    expect(existsSync(`${ledgerDir}/${LEDGER_FILE_NAME}`)).toBe(true);
    const entries = readEntries(fs, path, ledgerDir);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.question).toBe('这段为什么关键？');
    expect(entries[0]?.answer).toBe('因为它给出了约束条件。');
    expect(entries[0]?.anchor.heading).toBe('手册 > 第一章');
    expect(entries[0]?.anchor.lines).toEqual([5, 5]);
    expect(entries[0]?.status).toBe('resolved');

    const recalled = api.prompt(prompt, null, runtime);
    const context = (recalled?.additionalContexts as string[] | undefined)?.[0];
    expect(typeof context).toBe('string');
    expect(String(context)).toContain('[研读记忆]');
    expect(String(context)).toContain('问：这段为什么关键？');
    expect(String(context)).toContain('答：因为它给出了约束条件。');
  });

  it('recalls by keyword when the prompt asks about a past question', () => {
    const { dir, sourcePath, api } = fixture();
    const runtime = { sessionId: 'sess-search', workingDirectory: dir };
    api.prompt(selectedPrompt('这段为什么关键？', sourcePath), null, runtime);
    api.stop('因为它给出了约束条件。', 1, runtime, false);

    const recalled = api.prompt('我之前问过这段为什么关键吗？', null, runtime);
    const context = String(((recalled?.additionalContexts as string[] | undefined) ?? []).join('\n'));
    expect(context).toContain('[研读记忆]');
    expect(context).toContain('问：这段为什么关键？');
  });

  it('recalls entries when the Read tool opens the source and avoids repeats', () => {
    const { dir, sourcePath, api } = fixture();
    const runtime = { sessionId: 'sess-read', workingDirectory: dir };
    api.prompt(selectedPrompt('这段为什么关键？', sourcePath), null, runtime);
    api.stop('因为它给出了约束条件。', 1, runtime, false);

    const recalled = api.postTool(runtime, 'Read', { file_path: sourcePath }, null);
    expect(String((recalled?.additionalContexts as string[] | undefined)?.[0])).toContain(
      '因为它给出了约束条件。',
    );
    expect(api.postTool(runtime, 'Read', { file_path: sourcePath }, null)).toBeNull();
    expect(api.postTool(runtime, 'Bash', { command: 'cat' }, null)).toBeNull();
  });

  it('does not write when auto-capture is off or the unit is disabled', () => {
    const off = fixture({ autoCapture: false });
    const runtime = { sessionId: 'sess-off', workingDirectory: off.dir };
    off.api.prompt(selectedPrompt('这段为什么关键？', off.sourcePath), null, runtime);
    off.api.stop('因为它给出了约束条件。', 1, runtime, false);
    expect(existsSync(`${off.ledgerDir}/${LEDGER_FILE_NAME}`)).toBe(false);

    globalThis.__zcodePatchesStudy = undefined;
    const disabled = fixture({ enabled: false });
    const disabledRuntime = { sessionId: 'sess-disabled', workingDirectory: disabled.dir };
    expect(
      disabled.api.prompt(selectedPrompt('这段为什么关键？', disabled.sourcePath), null, disabledRuntime),
    ).toBeNull();
    disabled.api.stop('答案。', 1, disabledRuntime, false);
    expect(existsSync(`${disabled.ledgerDir}/${LEDGER_FILE_NAME}`)).toBe(false);
  });

  it('gates the Socratic phase through the state machine', () => {
    const { dir, sourcePath, api } = fixture({ socratic: true });
    const runtime = { sessionId: 'sess-soc', workingDirectory: dir };
    const prompt = selectedPrompt('这段为什么关键？', sourcePath);
    const first = api.prompt(prompt, null, runtime);
    expect(String(((first?.additionalContexts as string[] | undefined) ?? []).join('\n'))).toContain(
      '阶段 ASK',
    );
    api.stop('那它解决了什么问题？', 1, runtime, false);
    const second = api.prompt(prompt, null, runtime);
    expect(String(((second?.additionalContexts as string[] | undefined) ?? []).join('\n'))).toContain(
      '阶段 ATTEMPT',
    );
  });

  it('reads the real ledger from the configured directory', () => {
    const { dir, sourcePath, ledgerDir, api } = fixture();
    const runtime = { sessionId: 'sess-file', workingDirectory: dir };
    api.prompt(selectedPrompt('为什么需要这样写？', sourcePath), null, runtime);
    api.stop('因为要在渲染前确定顺序。', 1, runtime, false);
    const raw = readFileSync(`${ledgerDir}/${LEDGER_FILE_NAME}`, 'utf8');
    expect(raw).toContain('原文关键句。');
    expect(raw).toContain('为什么需要这样写？');
  });

  it('keeps capturing follow-up questions against the active source', () => {
    const { dir, sourcePath, ledgerDir, api } = fixture();
    const runtime = { sessionId: 'sess-follow', workingDirectory: dir };
    api.prompt(selectedPrompt('这段为什么关键？', sourcePath), null, runtime);
    api.stop('因为它给出了约束条件。', 1, runtime, false);

    const followUp = api.prompt('那这个约束还需要哪些前提？', null, runtime);
    expect(String(((followUp?.additionalContexts as string[] | undefined) ?? []).join('\n'))).toContain(
      '[研读进度]',
    );
    api.stop('还需要输入范围固定。', 1, runtime, false);
    const entries = readEntries(fs, path, ledgerDir);
    expect(entries).toHaveLength(2);
    expect(entries.some((entry) => entry.question === '那这个约束还需要哪些前提？')).toBe(true);
    expect(entries.every((entry) => entry.source === sourcePath)).toBe(true);
  });

  it('resumes the latest study source in a fresh session', () => {
    const { dir, sourcePath, api } = fixture();
    const first = { sessionId: 'sess-before', workingDirectory: dir };
    api.prompt(selectedPrompt('这段为什么关键？', sourcePath), null, first);
    api.stop('因为它给出了约束条件。', 1, first, false);

    const fresh = { sessionId: 'sess-resume', workingDirectory: dir };
    const resumed = api.prompt('继续读上次那本书', null, fresh);
    const context = String(((resumed?.additionalContexts as string[] | undefined) ?? []).join('\n'));
    expect(context).toContain('[研读进度]');
    expect(context).toContain('共 1 条问答');
    expect(context).toContain('问：这段为什么关键？');
  });

  it('closes open questions when the Socratic state machine closes', () => {
    const { dir, sourcePath, ledgerDir, api } = fixture({ socratic: true });
    const runtime = { sessionId: 'sess-close', workingDirectory: dir };
    const prompt = selectedPrompt('这段为什么关键？', sourcePath);
    api.prompt(prompt, null, runtime);
    api.stop('那它解决了什么问题？', 1, runtime, false);
    expect(readEntries(fs, path, ledgerDir)[0]?.status).toBe('open');

    api.prompt(prompt, null, runtime);
    api.stop('总结一下，因为它固定了输入范围。', 1, runtime, false);
    const entries = readEntries(fs, path, ledgerDir);
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.every((entry) => entry.status === 'resolved')).toBe(true);
  });
});
