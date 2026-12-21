import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import install from './payload/context.js';

const originalEnv = { ...process.env };

function host(fsModule: { readFileSync: typeof readFileSync; statSync: typeof statSync }) {
  return { fs: fsModule } as unknown as Parameters<typeof install>[0];
}

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('worktree-context CLI payload', () => {
  it('redirects worktree instruction loading to the global + home workspace files and adds the reminder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-worktree-cli-'));
    const home = join(dir, 'home');
    const data = join(dir, 'data');
    const homeWorkspace = join(dir, 'workspace');
    const worktreeRoot = join(home, '.zcode', 'worktrees', 'abcd', 'repo');
    mkdirSync(join(data, 'zcode-patches'), { recursive: true });
    mkdirSync(homeWorkspace, { recursive: true });
    mkdirSync(join(worktreeRoot, 'src'), { recursive: true });
    writeFileSync(join(homeWorkspace, 'AGENTS.md'), '# Home instructions\n');
    writeFileSync(join(worktreeRoot, '.git'), 'gitdir: /somewhere/.git/worktrees/repo\n');
    writeFileSync(join(worktreeRoot, 'AGENTS.md'), '# Repo own instructions\n');
    writeFileSync(
      join(data, 'zcode-patches', 'settings.json'),
      JSON.stringify({ version: 1, units: { 'worktree-context': true }, values: {} }),
    );
    const oldEnv = { ...process.env };
    Object.assign(process.env, {
      HOME: home,
      ZCODE_DATA_BASE_DIR: home,
      ZCODE_DATA_DIR: data,
    });
    try {
      install(host({ readFileSync, statSync }), undefined);
      const api = globalThis.__zcodePatchesCli!;
      expect(api).toBeTruthy();

      const base = { workingDirectory: worktreeRoot, extra: 1 };
      const result = api.userInstructions(worktreeRoot, [homeWorkspace], base);
      expect(result.workingDirectory).toBe(homeWorkspace);
      expect(result.projectRoot).toBe(homeWorkspace);
      expect(result.extra).toBe(1);

      const subdir = api.userInstructions(join(worktreeRoot, 'src'), [homeWorkspace], base);
      expect(subdir.workingDirectory).toBe(homeWorkspace);

      const reminder = api.worktreeReminder(worktreeRoot, [homeWorkspace]);
      expect(reminder).toContain('Primary working directory');
      expect(reminder).toContain('home workspace path');

      const normal = api.userInstructions(homeWorkspace, [homeWorkspace], base);
      expect(normal.workingDirectory).toBe(worktreeRoot);
      expect(api.worktreeReminder(homeWorkspace, [])).toBe('');
    } finally {
      process.env = oldEnv;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stays inert when the unit is switched off or the path is not a managed worktree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-worktree-cli-off-'));
    const home = join(dir, 'home');
    const data = join(dir, 'data');
    const worktreeRoot = join(home, '.zcode', 'worktrees', 'abcd', 'repo');
    mkdirSync(join(data, 'zcode-patches'), { recursive: true });
    mkdirSync(worktreeRoot, { recursive: true });
    writeFileSync(join(worktreeRoot, '.git'), 'gitdir: /somewhere/.git/worktrees/repo\n');
    writeFileSync(
      join(data, 'zcode-patches', 'settings.json'),
      JSON.stringify({ version: 1, units: { 'worktree-context': false }, values: {} }),
    );
    const oldEnv = { ...process.env };
    Object.assign(process.env, { HOME: home, ZCODE_DATA_BASE_DIR: home, ZCODE_DATA_DIR: data });
    try {
      install(host({ readFileSync, statSync }), undefined);
      const api = globalThis.__zcodePatchesCli!;
      const base = { workingDirectory: worktreeRoot };
      expect(api.userInstructions(worktreeRoot, [home], base).workingDirectory).toBe(worktreeRoot);
      expect(api.worktreeReminder(worktreeRoot, [])).toBe('');

      writeFileSync(
        join(data, 'zcode-patches', 'settings.json'),
        JSON.stringify({ version: 1, units: { 'worktree-context': true }, values: {} }),
      );
      expect(api.userInstructions(home, [home], base).workingDirectory).toBe(worktreeRoot);
      expect(api.worktreeReminder(join(home, 'plain'), [])).toBe('');
      rmSync(join(worktreeRoot, '.git'));
      expect(api.userInstructions(worktreeRoot, [home], base).workingDirectory).toBe(worktreeRoot);
      expect(api.worktreeReminder(worktreeRoot, [])).toBe('');
    } finally {
      process.env = oldEnv;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
