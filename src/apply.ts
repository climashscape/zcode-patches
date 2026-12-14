import {
  chmodSync,
  chownSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { AsarReader } from './engine/asar/archive.js';
import { sha256FileStreaming } from './engine/asar/rebuild.js';
import { readClientVersion } from './engine/build.js';
import { fail } from './output.js';
import { canWrite, runPrivileged } from './privilege.js';

/**
 * What an unprivileged process asks a privileged one to do. Everything the
 * privileged side needs is in this file and every fact is re-checked there,
 * so a plan that does not match the disk is refused instead of applied.
 */
export interface ApplyPlan {
  action: 'install' | 'rollback';
  resourcesDir: string;
  /** install: the staged archive built by `zcode-patches build`. */
  staged?: string;
  /** install: sha256 of the file currently in place, i.e. the pristine official archive. */
  currentSha256?: string;
  /** install: sha256 of `staged`. */
  artifactSha256?: string;
  /** rollback: restore even when the kept official copy belongs to another client version. */
  force?: boolean;
  /**
   * install: move a stale official copy out of the way before the install, so
   * the new live archive becomes the official copy. The privileged side checks
   * both paths and the hash before touching anything.
   */
  archiveBackup?: { path: string; sha256: string };
}

export const PLAN_FILE = 'apply-plan.json';

export const planPath = (dir: string): string => join(dir, PLAN_FILE);

export function writePlan(dir: string, plan: ApplyPlan): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = planPath(dir);
  writeFileSync(`${path}.new`, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.new`, path);
  return path;
}

/** Run one plan with the rights it needs: directly when possible, else through pkexec/sudo. */
export function applyPlan(plan: ApplyPlan, self: string, planFile: string): { privileged: boolean } {
  const live = join(plan.resourcesDir, 'app.asar');
  if (!existsSync(live)) return fail('not-found', `${plan.resourcesDir} has no app.asar`);
  if (canWrite(plan.resourcesDir)) {
    performPlan(plan);
    return { privileged: false };
  }
  const result = runPrivileged([process.execPath, self, '_apply', planFile]);
  if (result.status !== 0) {
    return fail(
      'privilege',
      `administrator help failed (${result.status ?? 'no exit code'}): ${(result.stderr || result.stdout).trim().slice(0, 600)}`,
      [
        'install needs write access to the application directory',
        'use --defer to install after the app quits',
      ],
    );
  }
  return { privileged: true };
}

/** The privileged entry point: re-verify the plan against the disk, then do one file operation. */
export function performPlan(plan: ApplyPlan): void {
  const live = join(plan.resourcesDir, 'app.asar');
  const backup = join(plan.resourcesDir, 'app.asar.orig');
  if (!isAppArchive(live))
    return fail('not-a-client', `${live} has no package.json version; refusing to touch it`);
  if (plan.action === 'rollback') {
    if (!existsSync(backup))
      return fail('no-backup', `no official copy at ${backup}; reinstall the app to restore it`);
    const liveVersion = clientVersion(live);
    const backupVersion = clientVersion(backup);
    if (liveVersion !== backupVersion && !plan.force) {
      return fail(
        'stale-backup',
        `the official copy is version ${backupVersion} but the installed client is ${liveVersion}; rolling back would downgrade it`,
        [
          'delete app.asar.orig if the official archive is no longer needed',
          'or pass --force to restore that version anyway',
        ],
      );
    }
    swapArchive(backup, live, sha256FileStreaming(backup));
    return;
  }
  if (!plan.staged || !existsSync(plan.staged)) {
    return fail('no-staged', `staged archive missing: ${plan.staged ?? '(none)'}`);
  }
  const current = sha256FileStreaming(live);
  if (plan.currentSha256 && current !== plan.currentSha256) {
    return fail('stale-plan', 'app.asar changed since the build; rebuild before installing');
  }
  const artifact = sha256FileStreaming(plan.staged);
  if (plan.artifactSha256 && artifact !== plan.artifactSha256) {
    return fail('stale-plan', 'the staged archive changed since it was verified; rebuild before installing');
  }
  if (plan.archiveBackup) {
    const target = plan.archiveBackup.path;
    if (dirname(target) !== plan.resourcesDir) {
      return fail('bad-plan', `the archived backup must stay beside app.asar: ${target}`);
    }
    if (!existsSync(backup)) {
      return fail('no-backup', `no official copy at ${backup}; nothing to archive`);
    }
    if (sha256FileStreaming(backup) !== plan.archiveBackup.sha256) {
      return fail('stale-plan', 'the official copy changed since the build; rebuild before installing');
    }
    if (existsSync(target)) {
      return fail('archive-exists', `refusing to overwrite ${target}`);
    }
    renameSync(backup, target);
  }
  if (existsSync(backup) && clientVersion(backup) !== clientVersion(live) && !plan.force) {
    return fail(
      'stale-backup',
      `the official copy is version ${clientVersion(backup)} but the installed client is ${clientVersion(live)}; it does not match`,
      ['delete app.asar.orig so the current official archive is kept as the new copy'],
    );
  }
  if (!existsSync(backup)) keepOriginal(live, backup);
  swapArchive(plan.staged, live, artifact);
}

/** Read the client version out of an archive; used to refuse old backups after an app update. */
function clientVersion(path: string): string {
  const archive = AsarReader.open(path);
  try {
    return readClientVersion(archive);
  } finally {
    archive.close();
  }
}

function isAppArchive(path: string): boolean {
  try {
    return Boolean(clientVersion(path));
  } catch {
    return false;
  }
}

/** Keep the official archive once: a hard link when possible, a copy otherwise. */
function keepOriginal(live: string, backup: string): void {
  try {
    linkSync(live, backup);
  } catch {
    copyFileSync(live, backup);
  }
}

/** Copy `from` beside `to` and rename over it, so a crash never leaves a half-written archive. */
function swapArchive(from: string, to: string, expectedSha256: string): void {
  const temp = `${to}.new`;
  // A leftover from an interrupted run would keep its old owner and mode through
  // copyFileSync; remove it so the replacement is created fresh.
  rmSync(temp, { force: true });
  copyFileSync(from, temp);
  // The archive lives in an administrator-owned directory. Keep it readable by
  // the app and writable only by its owner, regardless of what created the temp.
  if (typeof process.getuid === 'function' && process.getuid() === 0) chownSync(temp, 0, 0);
  chmodSync(temp, 0o644);
  if (sha256FileStreaming(temp) !== expectedSha256) {
    rmSync(temp, { force: true });
    return fail('copy-mismatch', `the copy of ${from} does not match its hash`);
  }
  renameSync(temp, to);
  if (statSync(to).size === 0) return fail('copy-empty', `${to} is empty after the copy`);
}

/** Read a plan the privileged side was asked to run. */
export function readPlan(path: string): ApplyPlan {
  if (!existsSync(path)) return fail('no-plan', `no install plan at ${path}`);
  const plan = JSON.parse(readFileSync(path, 'utf8')) as Partial<ApplyPlan>;
  if (
    (plan.action !== 'install' && plan.action !== 'rollback') ||
    typeof plan.resourcesDir !== 'string' ||
    !plan.resourcesDir
  ) {
    return fail('bad-plan', `${path} is not an install plan written by this tool`);
  }
  return plan as ApplyPlan;
}
