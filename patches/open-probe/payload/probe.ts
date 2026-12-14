import { flag, value, type RuntimeApi } from '../../../src/payload-kit/flags.js';

import { OPEN_PROBE_OPTIONS as OPTIONS } from '../options.js';

export interface Logger {
  info(context: unknown, message: string, fields?: Record<string, unknown>): void;
  warn(context: unknown, message: string, fields?: Record<string, unknown>): void;
}

export interface ProbeHost {
  logger: Logger;
}

/** The subscribe target: the same object is handed to `defer` and `after`, so identity keys the state. */
export interface Params {
  sessionId?: string;
  workspacePath?: string;
}

/** The `openTiming` object the host builds for every conversation subscribe. */
export interface Timing {
  [field: string]: unknown;
}

/** What the inline guards in the host bundle call. Off, every method leaves the official path alone. */
export interface ProbeHooks {
  /** Account snapshot read, just before it is delivered to the agent. */
  read(durationMs: number, reason: string): void;
  /** Returns true when it took over the provider registry refresh; false means the caller sends it. */
  refresh(client: unknown, send: () => Promise<unknown>): Promise<boolean>;
  /** True when the subscription should go out before the account config, hint and directories are ready. */
  defer(params: Params): boolean;
  /** Called right before the subscribe returns: logs the breakdown and runs the deferred work. */
  after(timing: Timing, params: Params, ensure: () => Promise<void>): void;
}

type Hooked = RuntimeApi & { hooks?: Record<string, unknown> };

/** The runtime object, as the place unit hooks are installed. */
function hookSlot(runtime: RuntimeApi): Record<string, unknown> {
  return (runtime as unknown as Hooked).hooks ?? ((runtime as unknown as Hooked).hooks = {});
}

/**
 * Observes how long opening a conversation takes and, when the user asked
 * for it, starts the account config delivery right after the subscription is
 * acknowledged instead of waiting for it before the subscription is sent.
 */
export default (host: ProbeHost): void => {
  const refreshedAt = new WeakMap<object, number>();
  const waiting = new WeakSet<object>();
  const hooks: ProbeHooks = {
    read: (durationMs, reason) => {
      if (!log()) return;
      try {
        host.logger.info(undefined, 'account provider read timing', { durationMs, reason });
      } catch {
        // Logging is the whole point of the probe, but it must not break delivery.
      }
    },
    refresh: async (client, send) => {
      if (!on() || !value(OPTIONS.registryDedup.key, OPTIONS.registryDedup.value)) return false;
      const last = refreshedAt.get(client as object) ?? 0;
      const windowMs = value(OPTIONS.dedupWindowSeconds.key, OPTIONS.dedupWindowSeconds.value) * 1000;
      if (windowMs > 0 && Date.now() - last <= windowMs) return true;
      await send();
      refreshedAt.set(client as object, Date.now());
      return true;
    },
    defer: (params) => {
      if (!on() || value(OPTIONS.prepare.key, OPTIONS.prepare.value) === 'inline') return false;
      if (params) waiting.add(params);
      return true;
    },
    after: (timing, params, ensure) => {
      if (log()) {
        try {
          host.logger.info(undefined, 'conversation open timing', { ...timing });
        } catch {
          // As above.
        }
      }
      if (!params || !waiting.has(params)) return;
      waiting.delete(params);
      const started = Date.now();
      ensure()
        .then(() => {
          if (!log()) return;
          host.logger.info(undefined, 'conversation open prep timing', {
            sessionId: params.sessionId,
            durationMs: Date.now() - started,
          });
        })
        .catch((error: unknown) => {
          try {
            host.logger.warn(undefined, 'conversation open prep failed', {
              sessionId: params.sessionId,
              error: error instanceof Error ? error.message : String(error),
            });
          } catch {
            // Nothing left to report to.
          }
        });
    },
  };
  whenRuntime((runtime) => {
    hookSlot(runtime)['open-probe'] = hooks;
  });
};

function on(): boolean {
  return flag('open-probe', true);
}

function log(): boolean {
  return on() && value(OPTIONS.timingLog.key, OPTIONS.timingLog.value);
}

/** The runtime unit installs its object a few ticks after the bundle evaluated; wait for it, but not forever. */
function whenRuntime(listener: (runtime: RuntimeApi) => void): void {
  const current = (): Hooked | undefined => globalThis.__zcodePatches;
  const runtime = current();
  if (runtime) return void listener(runtime);
  const started = Date.now();
  const timer = setInterval(() => {
    const found = current();
    if (!found) {
      if (Date.now() - started >= 30_000) clearInterval(timer);
      return;
    }
    clearInterval(timer);
    listener(found);
  }, 50);
  timer.unref?.();
}
