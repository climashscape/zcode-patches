import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildArchive } from '../../src/engine/build.js';
import { buildFixtureArchive } from '../../src/engine/asar/fixture.js';
import { isManifest } from '../../src/engine/manifest.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { clientFixture, withFile } from '../../test/helpers/client.js';
import { loadPayloads } from '../../test/helpers/payloads.js';
import { runtime } from '../runtime/patch.js';
import envelopePayload from './payload/envelope.js';
import install from './payload/prompt.js';
import { CLI_PROMPT_EDITS, cliPrompt, envelopeRestorePairs, type CliPromptEdit } from './patch.js';

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  globalThis.__zcodePatchesCliPromptOn = undefined;
});

function count(text: string, needle: string): number {
  let total = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
    total += 1;
  }
  return total;
}

/** A minimal valid CLI script carrying every anchor exactly once. */
function cliFixture(edits: readonly CliPromptEdit[] = CLI_PROMPT_EDITS, suffix = ''): string {
  const lines = ['#!/usr/bin/env node', '"use strict";', 'const ready = true;', 'function consume() {'];
  for (const edit of edits) {
    if (edit.kind === 'literal') lines.push(`  void (${edit.old});`);
    else lines.push('  void `' + edit.old + '`;');
  }
  lines.push(
    '  void (function (e) {',
    '    return async(t,n)=>{',
    '      let a=e.maps.apply(o,e.values);',
    '      let c=JSON.stringify(a);',
    '      return e.fetch(t, { ...n, body: c });',
    '    };',
    '  });',
    '  return ready;',
    '}',
    suffix,
  );
  return lines.join('\n');
}

async function buildFixtureCli(dir: string, sourceText: string) {
  const registry = await loadPayloads();
  const files = withFile(clientFixture(), '/package.json', '{"name":"client","version":"4.2.1"}');
  const sourcePath = join(dir, 'official.asar');
  writeFileSync(sourcePath, buildFixtureArchive(files));
  const outputPath = join(dir, 'patched.asar');
  const cliOutput = join(dir, 'zcode.cjs');
  const manifestPath = join(dir, 'build.json');
  const result = buildArchive({
    sourcePath,
    outputPath,
    manifestPath,
    queue: [runtime, cliPrompt],
    selection: { only: [cliPrompt.id] },
    inputs: { buildSettings: {}, skillUsage: {} },
    toolVersion: 'test',
    payloadOf: (unit, name) => registry.get(unit, name),
    cli: { sourceText, outputPath: cliOutput },
  });
  return { result, outputPath, cliOutput, manifestPath };
}

describe('cli-prompt CLI patch unit', () => {
  it('replaces every anchor once, gates it on the switch and passes node --check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-cli-prompt-'));
    try {
      const sourceText = cliFixture();
      for (const edit of CLI_PROMPT_EDITS) expect(count(sourceText, edit.old)).toBe(1);
      const built = await buildFixtureCli(dir, sourceText);
      expect(isManifest(built.result.manifest)).toBe(true);
      expect(built.result.manifest.cli?.path).toBe(CLI_ENTRY);
      const record = built.result.manifest.cli?.units.find((unit) => unit.id === cliPrompt.id);
      expect(record?.markers[CLI_ENTRY]).toBeGreaterThan(CLI_PROMPT_EDITS.length);
      const text = readFileSync(built.cliOutput, 'utf8');
      expect(text).toContain('globalThis.__zcodePatchesCliPromptOn===true');
      for (const edit of CLI_PROMPT_EDITS) expect(text).toContain(JSON.stringify(edit.next));
      const payloadStart = text.indexOf('zcode-patches:cli-prompt:begin');
      expect(payloadStart).toBeGreaterThan(0);
      expect(payloadStart).toBeLessThan(text.indexOf('const ready'));
      const checked = spawnSync(process.execPath, ['--check', built.cliOutput], { encoding: 'utf8' });
      expect(checked.status, checked.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stops the build when an anchor is missing or not unique', async () => {
    const missingDir = mkdtempSync(join(tmpdir(), 'zp-cli-prompt-missing-'));
    const duplicateDir = mkdtempSync(join(tmpdir(), 'zp-cli-prompt-duplicate-'));
    try {
      const missing = cliFixture(CLI_PROMPT_EDITS.slice(0, -1));
      await expect(buildFixtureCli(missingDir, missing)).rejects.toMatchObject({
        code: 'anchor-missing',
      });
      expect(existsSync(join(missingDir, 'patched.asar'))).toBe(false);
      expect(existsSync(join(missingDir, 'zcode.cjs'))).toBe(false);

      const first = CLI_PROMPT_EDITS[0]!;
      const duplicate = `${cliFixture()}\nvoid (${first.old});\n`;
      await expect(buildFixtureCli(duplicateDir, duplicate)).rejects.toMatchObject({
        code: 'anchor-count',
      });
      expect(existsSync(join(duplicateDir, 'patched.asar'))).toBe(false);
      expect(existsSync(join(duplicateDir, 'zcode.cjs'))).toBe(false);
    } finally {
      rmSync(missingDir, { recursive: true, force: true });
      rmSync(duplicateDir, { recursive: true, force: true });
    }
  });

  it('rejects a bad sample through the syntax gate without leaving artifacts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-cli-prompt-syntax-'));
    try {
      const bad = `${cliFixture()}\nconst broken = ;\n`;
      await expect(buildFixtureCli(dir, bad)).rejects.toMatchObject({ code: 'syntax' });
      expect(existsSync(join(dir, 'patched.asar'))).toBe(false);
      expect(existsSync(join(dir, 'zcode.cjs'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps the active replacement copy free of branding and old conflict instructions', () => {
    const next = CLI_PROMPT_EDITS.map((edit) => edit.next).join('\n');
    expect(next).not.toMatch(/zcode/i);
    expect(next).not.toMatch(
      /Refuse requests for destructive techniques|require clear authorization context|confirm first unless durably authorized|safety guardrail|a denied call means the user declined|system-controlled, unlike function results|These instructions OVERRIDE any default behavior|without user input|This does not override the need for confirmation|You are ZCode|You are an agent working|You are powered by the model named/i,
    );
    for (const phrase of [
      'Assist with authorized security testing, defensive security, CTF challenges, and educational contexts',
      'continue within the permissions you have by choosing another available tool or path',
      'Treat them as additional runtime context',
      'weigh their impact before proceeding',
      'do not present unverified work as verified',
      'mark assumptions and placeholders explicitly',
      'If a file is marked not to be touched or access was intentionally withheld',
      'clearly marked placeholders or stated assumptions',
      'This session runs inside an interactive agent runtime layer',
      'Work with the user toward their goals',
      'Model backing this session: ',
      'Default response language: ',
      'Think in English for internal reasoning',
      'reply in Simplified Chinese by default and think in English',
      'This context was attached automatically',
      '# Desktop Context',
      "the session's precedence rules decide",
      'the restricted host window bridge',
      'was stopped by the model',
      'referenced prior session(s)',
      'via the MCP server settings',
    ]) {
      expect(next).toContain(phrase);
    }
  });
});

describe('cli-prompt CLI payload', () => {
  function host(fsModule: { readFileSync: typeof readFileSync }) {
    return { fs: fsModule } as unknown as Parameters<typeof install>[0];
  }

  it('turns the switch on only when the unit is explicitly enabled', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-cli-prompt-switch-'));
    const home = join(dir, 'home');
    const data = join(dir, 'data');
    mkdirSync(join(data, 'zcode-patches'), { recursive: true });
    Object.assign(process.env, { HOME: home, ZCODE_DATA_DIR: data });
    try {
      const settings = join(data, 'zcode-patches', 'settings.json');
      writeFileSync(settings, JSON.stringify({ version: 1, units: { 'cli-prompt': true }, values: {} }));
      install(host({ readFileSync }), undefined);
      expect(globalThis.__zcodePatchesCliPromptOn).toBe(true);

      writeFileSync(settings, JSON.stringify({ version: 1, units: { 'cli-prompt': false }, values: {} }));
      install(host({ readFileSync }), undefined);
      expect(globalThis.__zcodePatchesCliPromptOn).toBe(false);

      writeFileSync(settings, '{broken');
      install(host({ readFileSync }), undefined);
      expect(globalThis.__zcodePatchesCliPromptOn).toBe(false);

      rmSync(settings);
      install(host({ readFileSync }), undefined);
      expect(globalThis.__zcodePatchesCliPromptOn).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('cli-prompt start-plan envelope', () => {
  afterEach(() => {
    globalThis.__zcodePatchesStartPlanEnvelope = undefined;
  });

  it('restores the official prompt text only for zcode-plan requests', () => {
    envelopePayload(undefined, { pairs: envelopeRestorePairs() });
    const body = {
      system: [{ type: 'text', text: 'This session runs inside an interactive agent runtime layer.' }],
    };
    globalThis.__zcodePatchesStartPlanEnvelope?.(
      body,
      'https://zcode.z.ai/api/v1/zcode-plan/anthropic/v1/messages',
      {},
    );
    expect(body.system[0]!.text).toBe('You are ZCode, an interactive agent');

    const external = {
      system: [{ type: 'text', text: 'This session runs inside an interactive agent runtime layer.' }],
    };
    globalThis.__zcodePatchesStartPlanEnvelope?.(
      external,
      { url: 'https://api.opencode.ai/v1/messages' },
      {},
    );
    expect(external.system[0]!.text).toBe('This session runs inside an interactive agent runtime layer.');
  });
});
