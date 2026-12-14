import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';

/** True when this user may create files in `directory` without help. */
export function canWrite(directory: string): boolean {
  try {
    accessSync(directory, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** True when the install path can escalate through pkexec or sudo on this machine. */
export function hasEscalation(env: Record<string, string | undefined> = process.env): boolean {
  const executable = (path: string): boolean => {
    try {
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  return (env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .some((dir) => executable(join(dir, 'pkexec')) || executable(join(dir, 'sudo')));
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

const capture = (result: SpawnSyncReturns<string>): RunResult => ({
  status: result.status,
  stdout: String(result.stdout ?? ''),
  stderr: String(result.stderr ?? result.error?.message ?? ''),
});

/**
 * Run `argv` with administrator rights. `pkexec` is preferred because it works
 * from a desktop session; `sudo -n` covers installs that already authorize the
 * command in sudoers. Both receive the command as an argument list; no shell
 * is involved. The caller has already decided that escalation is needed.
 */
export function runPrivileged(argv: string[]): RunResult {
  const viaPkexec = capture(
    spawnSync('pkexec', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
  );
  if (viaPkexec.status === 0) return viaPkexec;
  const missingPkexec = /ENOENT|not found/i.test(viaPkexec.stderr);
  const dismissed = /dismissed|not authorized|cancel|canceled|cancelled/i.test(viaPkexec.stderr);
  if (!missingPkexec && dismissed) return viaPkexec;
  const viaSudo = capture(
    spawnSync('sudo', ['-n', ...argv], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
  );
  return viaSudo.status === 0 || viaSudo.status !== null ? viaSudo : viaPkexec;
}

/** Shown in the install failure so the user knows which prompt to expect. */
export function privilegeHint(): string {
  return 'pkexec (or sudo -n when pkexec is unavailable)';
}
