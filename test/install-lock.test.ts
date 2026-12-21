import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { acquireInstallLock, installLockPath } from '../src/install-lock.js';

const dirs: string[] = [];

function paths(): { patchesDir: string } {
  const patchesDir = mkdtempSync(join(tmpdir(), 'zcode-patches-lock-'));
  dirs.push(patchesDir);
  return { patchesDir };
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('install lock', () => {
  it('refuses a second holder while the recorded pid is alive', () => {
    const store = paths();
    const first = acquireInstallLock(store, 'reinstall', {
      pid: 424242,
      now: () => Date.UTC(2026, 11, 21),
    });
    expect(JSON.parse(readFileSync(installLockPath(store), 'utf8'))).toMatchObject({
      pid: 424242,
      command: 'reinstall',
      startedAt: '2026-12-21T00:00:00.000Z',
    });
    expect(() =>
      acquireInstallLock(store, 'install', {
        pid: 555555,
        isAlive: (pid) => pid === 424242,
      }),
    ).toThrowError(/reinstall \(pid 424242\)/);
    first.release();
    expect(existsSync(installLockPath(store))).toBe(false);
    const next = acquireInstallLock(store, 'rollback', { pid: 555555, isAlive: () => false });
    expect(existsSync(installLockPath(store))).toBe(true);
    next.release();
  });

  it('replaces a stale lock left by a dead process or a damaged file', () => {
    const store = paths();
    writeFileSync(
      installLockPath(store),
      JSON.stringify({
        pid: 1234,
        command: 'reinstall',
        startedAt: '2026-12-20T00:00:00.000Z',
        token: 'stale',
      }),
    );
    const stale = acquireInstallLock(store, 'install', { pid: 999, isAlive: () => false });
    expect(JSON.parse(readFileSync(installLockPath(store), 'utf8'))).toMatchObject({ pid: 999 });
    stale.release();

    writeFileSync(installLockPath(store), 'not json');
    const damaged = acquireInstallLock(store, 'install', { pid: 1000 });
    expect(JSON.parse(readFileSync(installLockPath(store), 'utf8'))).toMatchObject({ pid: 1000 });
    damaged.release();
  });

  it('releases only its own lock record', () => {
    const store = paths();
    const first = acquireInstallLock(store, 'install', { pid: 100 });
    writeFileSync(
      installLockPath(store),
      JSON.stringify({
        pid: 200,
        command: 'reinstall',
        startedAt: '2026-12-21T00:00:00.000Z',
        token: 'other',
      }),
    );
    first.release();
    expect(existsSync(installLockPath(store))).toBe(true);
    first.release();
  });
});
