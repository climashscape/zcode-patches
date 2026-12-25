/**
 * Background service runtime for env-browser capabilities. Runs a capability's
 * `background` script inside a Node vm context with a restricted global surface
 * and a permission-checked `cap` API supplied by the main payload.
 */

export const MAX_BACKGROUND_SCRIPT_BYTES = 2 * 1024 * 1024;
const BACKGROUND_INIT_TIMEOUT_MS = 5000;
const BACKGROUND_FETCH_TIMEOUT_MS = 10_000;
const BACKGROUND_REJECTION_PATCH = [
  'try {',
  '  var __envNativeThen = Promise.prototype.then;',
  '  var __envReportRejection = function (reason) {',
  '    try {',
  '      var detail = reason && (reason.stack || reason.message) ? (reason.stack || reason.message) : String(reason);',
  "      console.error('unhandled rejection: ' + detail);",
  '    } catch (_) {',
  "      console.error('unhandled rejection');",
  '    }',
  '  };',
  '  Promise.prototype.then = function (onFulfilled, onRejected) {',
  '    var derived = __envNativeThen.call(this, onFulfilled, onRejected);',
  '    if (derived && derived !== this) __envNativeThen.call(derived, undefined, __envReportRejection);',
  '    return derived;',
  '  };',
  '  var __envNativeReject = Promise.reject;',
  '  Promise.reject = function (reason) {',
  '    var rejected = __envNativeReject.call(Promise, reason);',
  '    __envNativeThen.call(rejected, undefined, __envReportRejection);',
  '    return rejected;',
  '  };',
  '} catch (_) {}',
].join('\n');

export interface NodeVmLike {
  createContext(
    sandbox: Record<string, unknown>,
    options?: { name?: string; codeGeneration?: { strings?: boolean; wasm?: boolean } },
  ): object;
  runInContext(code: string, context: object, options?: { filename?: string; timeout?: number }): unknown;
}

export interface BackgroundEntry {
  id: string;
  version: string;
  source: string;
  filename?: string;
  cap: Record<string, unknown>;
}

export interface BackgroundManagerOptions {
  vm: NodeVmLike;
  log: (message: string) => void;
}

export interface BackgroundManager {
  start(entry: BackgroundEntry): void;
  stop(id: string): void;
  stopAll(): void;
  isRunning(id: string): boolean;
}

interface RunningBackground {
  id: string;
  version: string;
  stopped: boolean;
  context: object | null;
  timers: Map<unknown, 'timeout' | 'interval'>;
}

export function describeBackgroundError(error: unknown): string {
  if (error && typeof error === 'object') {
    const record = error as { name?: unknown; message?: unknown };
    if (typeof record.message === 'string') {
      if (typeof record.name === 'string' && record.name.length > 0) {
        return `${record.name}: ${record.message}`;
      }
      return record.message;
    }
  }
  try {
    return String(error);
  } catch {
    return '[unprintable error]';
  }
}

export function formatBackgroundValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'function') return '[function]';
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'symbol') return value.toString();
  try {
    const json = JSON.stringify(value);
    if (typeof json === 'string') return json;
  } catch {
    // Fall through to a safe placeholder for circular or exotic values.
  }
  return '[unserializable]';
}

function createRestrictedFetch(
  endpoint: (input: string, init?: RequestInit) => Promise<unknown>,
): (input: unknown, init?: unknown) => Promise<unknown> {
  return async (input: unknown, init?: unknown): Promise<unknown> => {
    let rawUrl = '';
    if (typeof input === 'string') {
      rawUrl = input;
    } else if (input && typeof input === 'object') {
      const record = input as { href?: unknown; url?: unknown };
      if (typeof record.href === 'string') rawUrl = record.href;
      else if (typeof record.url === 'string') rawUrl = record.url;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error('background fetch requires an absolute URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('background fetch only allows http and https URLs');
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (controller) timer = setTimeout(() => controller.abort(), BACKGROUND_FETCH_TIMEOUT_MS);
    try {
      const options: Record<string, unknown> =
        typeof init === 'object' && init !== null && !Array.isArray(init)
          ? { ...(init as Record<string, unknown>) }
          : {};
      if (controller) options.signal = controller.signal;
      return await endpoint(rawUrl, options);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  };
}

export function createBackgroundManager(options: BackgroundManagerOptions): BackgroundManager {
  const instances = new Map<string, RunningBackground>();

  const stop = (id: string): void => {
    const instance = instances.get(id);
    if (!instance) return;
    instances.delete(id);
    instance.stopped = true;
    for (const [handle, kind] of [...instance.timers]) {
      try {
        if (kind === 'timeout') clearTimeout(handle as ReturnType<typeof setTimeout>);
        else clearInterval(handle as ReturnType<typeof setInterval>);
      } catch {
        // Best-effort timer cleanup.
      }
    }
    instance.timers.clear();
    instance.context = null;
  };

  const start = (entry: BackgroundEntry): void => {
    stop(entry.id);
    if (typeof entry.source !== 'string') {
      options.log(
        `background capability=${entry.id} version=${entry.version} skipped: script source is invalid`,
      );
      return;
    }
    if (entry.source.length > MAX_BACKGROUND_SCRIPT_BYTES) {
      options.log(`background capability=${entry.id} version=${entry.version} skipped: script too large`);
      return;
    }
    const instance: RunningBackground = {
      id: entry.id,
      version: entry.version,
      stopped: false,
      context: null,
      timers: new Map(),
    };

    const report = (phase: string, error: unknown): void => {
      if (instance.stopped) return;
      options.log(
        `background capability=${entry.id} version=${entry.version} ${phase}: ${describeBackgroundError(error)}`,
      );
    };

    const clearTracked = (handle: unknown): void => {
      const kind = instance.timers.get(handle);
      if (kind === undefined) return;
      instance.timers.delete(handle);
      try {
        if (kind === 'timeout') clearTimeout(handle as ReturnType<typeof setTimeout>);
        else clearInterval(handle as ReturnType<typeof setInterval>);
      } catch {
        // Best-effort timer cleanup.
      }
    };

    const schedule = (
      kind: 'timeout' | 'interval',
      fn: unknown,
      delayRaw: unknown,
      args: unknown[],
    ): unknown => {
      if (instance.stopped) return undefined;
      if (typeof fn !== 'function') throw new Error(`background ${kind} callback must be a function`);
      const delay = typeof delayRaw === 'number' && Number.isFinite(delayRaw) && delayRaw > 0 ? delayRaw : 0;
      const timerState: { handle: unknown } = { handle: undefined };
      const wrapped = (): void => {
        if (instance.stopped) return;
        if (kind === 'timeout' && timerState.handle !== undefined) instance.timers.delete(timerState.handle);
        try {
          const result = (fn as (...callbackArgs: unknown[]) => unknown)(...args);
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            void Promise.resolve(result).catch((error: unknown) =>
              report(`${kind} callback rejection`, error),
            );
          }
        } catch (error) {
          report(`${kind} callback`, error);
        }
      };
      const handle = kind === 'timeout' ? setTimeout(wrapped, delay) : setInterval(wrapped, delay);
      timerState.handle = handle;
      instance.timers.set(handle, kind);
      const unref = (handle as { unref?: () => void }).unref;
      if (typeof unref === 'function') {
        try {
          unref.call(handle);
        } catch {
          // Timer unref is best-effort (browser-like runtimes may not support it).
        }
      }
      return handle;
    };

    const safeQueueMicrotask = (fn: unknown): void => {
      if (instance.stopped) return;
      if (typeof fn !== 'function') throw new Error('background queueMicrotask callback must be a function');
      queueMicrotask(() => {
        if (instance.stopped) return;
        try {
          const result = (fn as () => unknown)();
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            void Promise.resolve(result).catch((error: unknown) => report('microtask rejection', error));
          }
        } catch (error) {
          report('microtask', error);
        }
      });
    };

    const consoleMethods: Record<string, (...args: unknown[]) => void> = {};
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
      consoleMethods[level] = (...args: unknown[]): void => {
        options.log(
          `background capability=${entry.id} version=${entry.version} console.${level}: [background:${entry.id}] ${args.map(formatBackgroundValue).join(' ')}`,
        );
      };
    }
    const consoleProxy = Object.freeze(consoleMethods);

    const sandbox: Record<string, unknown> = {
      console: consoleProxy,
      setTimeout: (fn: unknown, delay?: unknown, ...args: unknown[]) => schedule('timeout', fn, delay, args),
      clearTimeout: (handle: unknown) => {
        clearTracked(handle);
      },
      setInterval: (fn: unknown, delay?: unknown, ...args: unknown[]) =>
        schedule('interval', fn, delay, args),
      clearInterval: (handle: unknown) => {
        clearTracked(handle);
      },
      queueMicrotask: safeQueueMicrotask,
      cap: entry.cap,
    };
    const hostGlobals = globalThis as unknown as Record<string, unknown>;
    for (const name of ['URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder']) {
      const value = hostGlobals[name];
      if (typeof value === 'function') sandbox[name] = value;
    }
    const hostFetch = hostGlobals.fetch;
    if (typeof hostFetch === 'function') {
      sandbox.fetch = createRestrictedFetch(
        hostFetch as (input: string, init?: RequestInit) => Promise<unknown>,
      );
    }

    let context: object;
    try {
      context = options.vm.createContext(sandbox, {
        name: `env-browser-background:${entry.id}`,
        codeGeneration: { strings: false, wasm: false },
      });
    } catch (error) {
      options.log(
        `background capability=${entry.id} version=${entry.version} context failed: ${describeBackgroundError(error)}`,
      );
      return;
    }
    instance.context = context;
    instances.set(entry.id, instance);

    const wrapped = `(function (cap, console) {\n${BACKGROUND_REJECTION_PATCH}\n${entry.source}\n})(cap, console);`;
    try {
      const result = options.vm.runInContext(wrapped, context, {
        filename: entry.filename ?? `env-browser-background-${entry.id}.js`,
        timeout: BACKGROUND_INIT_TIMEOUT_MS,
      });
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch((error: unknown) => report('startup rejection', error));
      }
      options.log(`background started capability=${entry.id} version=${entry.version}`);
    } catch (error) {
      stop(entry.id);
      options.log(
        `background capability=${entry.id} version=${entry.version} start failed: ${describeBackgroundError(error)}`,
      );
    }
  };

  return {
    start,
    stop,
    stopAll(): void {
      for (const id of [...instances.keys()]) stop(id);
    },
    isRunning(id: string): boolean {
      return instances.has(id);
    },
  };
}
