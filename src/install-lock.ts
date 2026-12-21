import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { fail } from './output.js';
import type { ToolPaths } from './payload-kit/store.js';

/** One mutating install/rollback at a time, including deferred waits. */
export interface InstallLock {
  path: string;
  release(): void;
}

export interface InstallLockHost {
  /** PID stored in the lock; tests override it to simulate another process. */
  pid?: number;
  isAlive?: (pid: number) => boolean;
  now?: () => number;
}

interface LockRecord {
  pid: number;
  startedAt: string;
  command: string;
  token: string;
}

export function installLockPath(paths: Pick<ToolPaths, 'patchesDir'>): string {
  return join(paths.patchesDir, 'install.lock');
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readLock(path: string): LockRecord | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
  try {
    const raw = JSON.parse(text) as Partial<LockRecord>;
    if (
      typeof raw.pid !== 'number' ||
      !Number.isInteger(raw.pid) ||
      raw.pid <= 0 ||
      typeof raw.startedAt !== 'string' ||
      typeof raw.command !== 'string' ||
      typeof raw.token !== 'string'
    ) {
      return undefined;
    }
    return raw as LockRecord;
  } catch {
    return undefined;
  }
}

/**
 * Acquire the install lock before waiting for ZCode to quit. A second
 * `install` / `reinstall` / `rollback` sees the live holder and stops instead
 * of racing for the live archive and the shared install record. A lock left
 * by a dead process is stale and gets replaced.
 */
export function acquireInstallLock(
  paths: Pick<ToolPaths, 'patchesDir'>,
  command: string,
  host: InstallLockHost = {},
): InstallLock {
  const path = installLockPath(paths);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const pid = host.pid ?? process.pid;
  const isAlive = host.isAlive ?? pidAlive;
  const token = randomUUID();
  const record: LockRecord = {
    pid,
    startedAt: new Date(host.now?.() ?? Date.now()).toISOString(),
    command,
    token,
  };
  const payload = `${JSON.stringify(record, null, 2)}\n`;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = openSync(path, 'wx', 0o600);
      try {
        writeSync(fd, payload);
      } finally {
        closeSync(fd);
      }
      let released = false;
      return {
        path,
        release() {
          if (released) return;
          released = true;
          if (readLock(path)?.token === token) rmSync(path, { force: true });
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const holder = readLock(path);
      if (holder && isAlive(holder.pid)) {
        return fail(
          'install-busy',
          `${holder.command} (pid ${holder.pid}) has held the install lock since ${holder.startedAt}; stop it before starting another install, reinstall or rollback`,
          { pid: holder.pid, command: holder.command, startedAt: holder.startedAt },
        );
      }
      // The holder is gone or the file is damaged: drop it and try once more.
      rmSync(path, { force: true });
    }
  }

  return fail('install-busy', `could not acquire ${path}; another install is starting concurrently`);
}
