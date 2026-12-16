import type { ChildProcess } from 'node:child_process';

export interface TrackedProcessGroup {
  readonly pid: number;
  kill(signal?: NodeJS.Signals): void;
  release(): void;
}

export function trackProcessGroup(child: ChildProcess): TrackedProcessGroup;
export function onProcessExitCleanup(cleanup: () => void): () => void;
export function cleanupGuardedProcesses(): void;
