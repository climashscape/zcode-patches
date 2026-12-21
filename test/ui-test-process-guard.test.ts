import EventEmitter from 'node:events';
import type { ChildProcess } from 'node:child_process';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  cleanupGuardedProcesses,
  onProcessExitCleanup,
  trackProcessGroup,
} from '../scripts/ui-test-process-guard.mjs';

class FakeChild extends EventEmitter {
  pid: number;

  constructor(pid: number) {
    super();
    this.pid = pid;
  }
}

afterEach(() => {
  cleanupGuardedProcesses();
  vi.restoreAllMocks();
});

describe('ui-test-process-guard', () => {
  it('kills tracked groups only once and runs cleanup callbacks', () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      return true;
    });
    const cleanup = vi.fn();
    onProcessExitCleanup(cleanup);
    trackProcessGroup(new FakeChild(424242) as unknown as ChildProcess);

    cleanupGuardedProcesses();

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledWith(-424242, 'SIGKILL');
  });

  it('forgets a group after the child exits', () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      return true;
    });
    const child = new FakeChild(434343);
    trackProcessGroup(child as unknown as ChildProcess);
    child.emit('exit', 0);
    cleanupGuardedProcesses();
    expect(kill).not.toHaveBeenCalled();
  });
});
