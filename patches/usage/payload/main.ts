import { flag, value } from '../../../src/payload-kit/flags.js';
import { isAppWindow } from '../../../src/payload-kit/bridge.js';

import { DEFAULTS, KEYS, LIMITS, USAGE_ID } from '../options.js';
import {
  failedSnapshot,
  runChannel,
  staleSnapshot,
  UsageError,
  type AdapterHost,
  type AdapterSettings,
} from '../lib/adapters.js';
import { resolveAutoCredentials, type AutoCredentials } from '../lib/credentials.js';
import { CHANNEL_IDS, type ChannelId, type ChannelSnapshot, type UsageSnapshot } from '../lib/protocol.js';

interface WebContentsLike {
  getURL?(): string;
  executeJavaScript?(code: string, userGesture?: boolean): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
}

interface SessionLike {
  fetch(url: string, init?: RequestInit): Promise<Response>;
  cookies: {
    set(details: {
      url: string;
      name: string;
      value: string;
      path?: string;
      secure?: boolean;
    }): Promise<void> | void;
  };
}

interface ElectronLike {
  app?: {
    getVersion?(): string;
    on?(event: string, listener: (...args: unknown[]) => void): void;
  };
  net: { fetch(url: string, init?: RequestInit): Promise<Response> };
  session?: { fromPartition(name: string, options?: { cache?: boolean }): SessionLike };
  webContents: { getAllWebContents(): WebContentsLike[] };
}

export interface UsageMainHost {
  require<T>(id: string): T;
}

export interface UsageMainData {
  /** Version of the client the unit was built into, used when app.getVersion is unavailable. */
  clientVersion: string;
}

export interface UsageMainController {
  /** Fetch every enabled channel now and push the result into the app windows. */
  refresh(): Promise<void>;
  stop(): void;
}

interface ResolvedSettings {
  intervalSeconds: number;
  adapter: AdapterSettings;
  enabled: Record<ChannelId, boolean>;
}

/**
 * The only place that talks to the usage APIs. OpenCode and CommandCode
 * credentials come from `globalThis.__zcodePatches.secret(key)`; Start Plan
 * and VibeCafe credentials are read from their local files on every refresh.
 * The renderer receives snapshots through executeJavaScript and nothing else.
 */
export default (host: UsageMainHost, data: UsageMainData): UsageMainController => {
  const electron = host.require<ElectronLike>('electron');
  const sessions = new Map<string, SessionLike>();
  const armed = new Map<string, string>();
  const arming = new Map<string, Promise<void>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let initial: ReturnType<typeof setTimeout> | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;
  let running: Promise<void> | undefined;
  let last: UsageSnapshot | undefined;
  /** Last successful snapshot per channel, so a transient failure does not blank the panel. */
  const lastGood = new Map<ChannelId, ChannelSnapshot>();
  let stopped = false;

  const runtime = () => globalThis.__zcodePatches;

  function secret(key: string): string {
    try {
      return runtime()?.secret?.(key) ?? '';
    } catch {
      return '';
    }
  }

  function textValue(key: string, fallback: string): string {
    const raw = value(key, fallback);
    return typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
  }

  function numberValue(key: string, fallback: number, min: number, max: number): number {
    const raw = value(key, fallback);
    const number = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
    return Math.min(max, Math.max(min, number));
  }

  function readSettings(auto: AutoCredentials): ResolvedSettings {
    const adapter: AdapterSettings = {
      timeout: numberValue(KEYS.timeout, DEFAULTS.timeout, LIMITS.timeout.min, LIMITS.timeout.max),
      appVersion: clientVersion(),
      platform: typeof process === 'undefined' ? 'linux' : process.platform,
      arch: typeof process === 'undefined' ? 'x64' : process.arch,
      local: {
        apiKey: auto.local.apiKey,
        baseUrl: textValue(KEYS.localBaseUrl, DEFAULTS.url.local),
      },
      startPlan: {
        token: auto.startPlan.token,
        baseUrl: textValue(KEYS.startPlanBaseUrl, DEFAULTS.url.startPlan),
        deviceMid: auto.startPlan.deviceMid,
      },
      openCode: {
        cookie: secret(KEYS.openCodeSecret),
        orgId: textValue(KEYS.openCodeOrgId, ''),
        baseUrl: textValue(KEYS.openCodeBaseUrl, DEFAULTS.url.openCode),
      },
      commandCode: {
        token: secret(KEYS.commandCodeSecret),
        baseUrl: textValue(KEYS.commandCodeBaseUrl, DEFAULTS.url.commandCode),
      },
    };
    const enabled: Record<ChannelId, boolean> = {
      local: value(KEYS.channelLocal, DEFAULTS.channel.local) !== false,
      startPlan: value(KEYS.channelStartPlan, DEFAULTS.channel.startPlan) !== false,
      openCode: value(KEYS.channelOpenCode, DEFAULTS.channel.openCode) !== false,
      commandCode: value(KEYS.channelCommandCode, DEFAULTS.channel.commandCode) !== false,
    };
    return {
      intervalSeconds: intervalSeconds(),
      adapter,
      enabled,
    };
  }

  function intervalSeconds(): number {
    return numberValue(KEYS.interval, DEFAULTS.interval, LIMITS.interval.min, LIMITS.interval.max);
  }

  function clientVersion(): string {
    try {
      const version = electron.app?.getVersion?.();
      return typeof version === 'string' && version ? version : data.clientVersion;
    } catch {
      return data.clientVersion;
    }
  }

  /** The renderer only ever sees what is pushed here; no secret is included. */
  function pushTo(contents: WebContentsLike, snapshot: UsageSnapshot): void {
    let url = '';
    try {
      url = contents.getURL?.() ?? '';
    } catch {
      return;
    }
    if (!isAppWindow(url)) return;
    const serialized = JSON.stringify(snapshot)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const code = `globalThis.__zpUsagePush&&globalThis.__zpUsagePush(${serialized})`;
    try {
      const result = contents.executeJavaScript?.(code, false);
      if (result && typeof result.catch === 'function') void result.catch(() => undefined);
    } catch {
      // A window that went away mid-push is not an error.
    }
  }

  function push(snapshot: UsageSnapshot): void {
    let contents: WebContentsLike[] = [];
    try {
      contents = electron.webContents.getAllWebContents();
    } catch {
      return;
    }
    for (const window of contents) pushTo(window, snapshot);
  }

  function schedule(): void {
    if (stopped || !flag(USAGE_ID, true)) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void refresh();
    }, intervalSeconds() * 1000);
    unref(timer);
  }

  function watchRuntime(): void {
    if (unsubscribe) return;
    const current = runtime();
    if (!current) return;
    try {
      unsubscribe = current.subscribe(onRuntimeChange);
    } catch {
      unsubscribe = undefined;
    }
  }

  function onRuntimeChange(): void {
    if (debounce !== undefined) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = undefined;
      if (stopped) return;
      if (!flag(USAGE_ID, true)) {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        return;
      }
      void refresh();
    }, 400);
    unref(debounce);
  }

  async function doRefresh(): Promise<void> {
    const auto = await resolveAutoCredentials(host);
    if (stopped) return;
    const settings = readSettings(auto);
    // Electron's network service can restart and drop in-memory session cookies.
    // Re-arm every channel each refresh so stale armed state cannot suppress injection.
    armed.clear();
    const selected = CHANNEL_IDS.filter((id) => settings.enabled[id]);
    for (const id of [...lastGood.keys()]) {
      if (!selected.includes(id)) lastGood.delete(id);
    }
    const results = await Promise.all(
      selected.map(async (id): Promise<ChannelSnapshot> => {
        const fetchedAt = Date.now();
        try {
          const snapshot = await runChannel(id, adapterHost(), settings.adapter);
          if (snapshot.state === 'unconfigured') lastGood.delete(id);
          else lastGood.set(id, snapshot);
          return snapshot;
        } catch (error) {
          const cached = lastGood.get(id);
          return cached ? staleSnapshot(cached, error) : failedSnapshot(id, error, fetchedAt);
        }
      }),
    );
    if (stopped) return;
    last = { version: 1, at: Date.now(), channels: results };
    try {
      push(last);
    } finally {
      // A failed push must not stop the polling chain.
      schedule();
    }
  }

  async function refresh(): Promise<void> {
    if (stopped || !flag(USAGE_ID, true)) return;
    watchRuntime();
    if (running) return running;
    running = doRefresh();
    try {
      await running;
    } finally {
      running = undefined;
    }
  }

  function adapterHost(): AdapterHost {
    return {
      fetch: (url, init, limit) => timedFetch(electron.net.fetch.bind(electron.net), url, init, limit),
      cookieFetch: async (partition, origin, cookie, url, init, limit) => {
        const session = sessionFor(partition);
        await arm(session, partition, origin, cookie);
        return timedFetch(session.fetch.bind(session), url, init, limit);
      },
    };
  }

  function sessionFor(partition: string): SessionLike {
    const cached = sessions.get(partition);
    if (cached) return cached;
    if (!electron.session) throw new UsageError('network');
    const session = electron.session.fromPartition(partition, { cache: false });
    sessions.set(partition, session);
    return session;
  }

  async function arm(session: SessionLike, partition: string, origin: string, cookie: string): Promise<void> {
    const key = `${partition}\n${origin}\n${cookie}`;
    if (armed.get(partition) === key) return;
    const inFlight = arming.get(key);
    if (inFlight) return inFlight;
    const task = (async () => {
      const parts = parseCookie(cookie);
      if (parts.length === 0) throw new UsageError('auth');
      for (const part of parts) {
        try {
          await session.cookies.set({
            url: origin,
            name: part.name,
            value: part.value,
            path: '/',
            secure: origin.startsWith('https:'),
          });
        } catch {
          throw new UsageError('auth');
        }
      }
      armed.set(partition, key);
    })().finally(() => {
      arming.delete(key);
    });
    arming.set(key, task);
    return task;
  }

  function stop(): void {
    stopped = true;
    for (const handle of [timer, initial, debounce]) {
      if (handle !== undefined) clearTimeout(handle);
    }
    timer = undefined;
    initial = undefined;
    debounce = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
  }

  try {
    electron.app?.on?.('web-contents-created', (_event, contents) => {
      const window = contents as WebContentsLike;
      window.on?.('did-finish-load', () => {
        if (last) pushTo(window, last);
      });
    });
  } catch {
    // The app object is optional in tests and embedders.
  }

  initial = setTimeout(() => {
    initial = undefined;
    void refresh();
  }, 1200);
  unref(initial);
  watchRuntime();

  return { refresh, stop };
};

function timedFetch(
  call: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
  init: RequestInit,
  timeout: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new UsageError('timeout'));
    }, timeout);
  });
  const request = Promise.resolve().then(() => call(url, { ...init, signal: controller.signal }));
  return Promise.race([request, expired])
    .catch((error: unknown) => {
      if (error instanceof UsageError) throw error;
      throw controller.signal.aborted ? new UsageError('timeout') : error;
    })
    .finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
}

function parseCookie(header: string): Array<{ name: string; value: string }> {
  const parts: Array<{ name: string; value: string }> = [];
  for (const piece of header.split(';')) {
    const at = piece.indexOf('=');
    if (at <= 0) continue;
    const name = piece.slice(0, at).trim();
    if (!name) continue;
    parts.push({ name, value: piece.slice(at + 1).trim() });
  }
  return parts;
}

function unref(handle: ReturnType<typeof setTimeout>): void {
  try {
    (handle as unknown as { unref?: () => void }).unref?.();
  } catch {
    // Browser timers have no unref.
  }
}
