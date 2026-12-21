/**
 * Process-group guard for isolated UI test applications.
 *
 * Temporary ZCode instances are started with `detached: true` and their own
 * Xvfb wrapper. If the test process dies early (a broken stdout pipe from
 * `| head`, a timeout, or a signal), an ordinary `finally` block
 * never runs and the whole application tree stays alive in the background.
 * Tracking a detached child here registers synchronous cleanup on every way
 * the test process can terminate, including EPIPE on stdout/stderr.
 */

const SIGNAL_NUMBERS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };

const tracked = new Set();
const cleanups = new Set();
let installed = false;

function killProcessGroup(pid, signal) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // The group already exited.
  }
}

function runCleanups() {
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch {
      // Cleanup must never mask the original exit path.
    }
  }
  cleanups.clear();
  for (const pid of tracked) killProcessGroup(pid, 'SIGKILL');
  tracked.clear();
}

function installGuard() {
  if (installed) return;
  installed = true;
  process.on('exit', runCleanups);
  for (const signal of Object.keys(SIGNAL_NUMBERS)) {
    process.on(signal, () => {
      runCleanups();
      process.exit(128 + SIGNAL_NUMBERS[signal]);
    });
  }
  const onStreamError = (error) => {
    if (error?.code !== 'EPIPE') return;
    runCleanups();
    process.exit(0);
  };
  process.stdout.on('error', onStreamError);
  process.stderr.on('error', onStreamError);
}

/**
 * Track a detached child (a process-group leader) so abnormal parent exits
 * still kill the whole group.
 */
export function trackProcessGroup(child) {
  if (!child || !Number.isInteger(child.pid) || child.pid <= 0) {
    throw new TypeError('trackProcessGroup needs a running child process');
  }
  installGuard();
  const pid = child.pid;
  tracked.add(pid);
  child.once('exit', () => tracked.delete(pid));
  child.once('error', () => tracked.delete(pid));
  return {
    pid,
    kill(signal = 'SIGKILL') {
      tracked.delete(pid);
      killProcessGroup(pid, signal);
    },
    release() {
      tracked.delete(pid);
    },
  };
}

/** Register a synchronous cleanup (temp dir, socket, file) for abnormal exits. */
export function onProcessExitCleanup(cleanup) {
  if (typeof cleanup !== 'function') throw new TypeError('cleanup must be a function');
  installGuard();
  cleanups.add(cleanup);
  return () => cleanups.delete(cleanup);
}

/** Run all registered cleanups now. Useful in tests and explicit shutdown paths. */
export function cleanupGuardedProcesses() {
  runCleanups();
}
