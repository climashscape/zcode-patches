// @vitest-environment happy-dom
import * as nodeCrypto from 'node:crypto';
import * as nodePath from 'node:path';
import { runInNewContext } from 'node:vm';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import {
  buildFixture,
  clientFixture,
  MAIN,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import mainPayload from './payload/main.js';
import type { UsageRow, UsageSnapshot } from './lib/protocol.js';
import rendererPayload from './payload/renderer.js';
import { usage } from './patch.js';

const UNIT = 'usage';
const MARKER = 'zcode-patches:usage';
const FIXTURE_MAIN =
  'import{readFileSync as fB}from"node:fs";import{createRequire as gB}from"node:module";' +
  'import{dirname as hB,join as wB}from"node:path";const keep=1;\n';

const CATALOG: UnitCatalogEntry[] = [runtime, usage].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function fixture(main = FIXTURE_MAIN): ReturnType<typeof clientFixture> {
  return withFile(clientFixture(), MAIN, main);
}

function usageMarkers(build: Awaited<ReturnType<typeof buildFixture>>): Record<string, number> {
  return build.manifest.units.find((unit) => unit.id === UNIT)!.markers;
}

describe('usage build', () => {
  it('appends the main, renderer and CSS payloads with paired markers', async () => {
    const build = await buildFixture([runtime, usage], { only: [UNIT] }, fixture());
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    expect(usageMarkers(build)).toEqual({
      [MAIN]: 2,
      [RENDERER_JS]: 2,
      [RENDERER_CSS]: 2,
    });

    const main = build.files.get(MAIN)!;
    expect(main).toContain(`/*${MARKER}:begin*/`);
    expect(main).toContain(`/*${MARKER}:end*/}catch(error){}`);
    expect(main).toContain('gB(import.meta.url)');

    const renderer = build.files.get(RENDERER_JS)!;
    expect(renderer).toContain(`/*${MARKER}:begin*/`);
    expect(renderer).toContain('__zpUsagePush');

    const css = build.files.get(RENDERER_CSS)!;
    expect(css).toContain('html:not([data-zp-off~="usage"]) #zp-usage-panel');
    expect(css).toContain('html:not([data-zp-off~="usage"]) #zp-usage-capsule');
    expect(css).toContain('font-size: var(--text-ui-base);');
  });

  it('stops when the anchor is missing, matches twice, or a target is absent', async () => {
    const plain = 'import{createRequire as gB}from"node:module";const keep=1;\n';
    await expect(buildFixture([runtime, usage], {}, fixture(plain))).rejects.toMatchObject({
      code: 'anchor-missing',
    });

    const doubled =
      `${FIXTURE_MAIN}import{createRequire as Z1}from"node:module";` +
      'import{dirname as X1,join as Y1}from"node:path";\n';
    await expect(buildFixture([runtime, usage], {}, fixture(doubled))).rejects.toMatchObject({
      code: 'anchor-count',
    });

    const noMain = clientFixture().filter((file) => file.path !== MAIN);
    await expect(buildFixture([runtime, usage], {}, noMain)).rejects.toMatchObject({
      code: 'target-missing',
    });
    const noRenderer = clientFixture().filter((file) => file.path !== RENDERER_JS);
    await expect(buildFixture([runtime, usage], {}, noRenderer)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });
});

/* ------------------------------------------------------------- main payload */

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

interface FakeWindow {
  url: string;
  code: string[];
  getURL(): string;
  executeJavaScript(code: string): Promise<unknown>;
}

interface FakeElectron {
  net: { fetch(url: string, init?: RequestInit): Promise<Response> };
  session: {
    fromPartition(
      name: string,
      options?: { cache?: boolean },
    ): {
      fetch(url: string, init?: RequestInit): Promise<Response>;
      cookies: { set(details: Record<string, unknown>): Promise<void> };
    };
  };
  webContents: { getAllWebContents(): FakeWindow[] };
  app: { getVersion(): string; on(): void };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function fakeElectron(handler: Handler) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const cookies: Array<Record<string, unknown>> = [];
  const windows: FakeWindow[] = [
    {
      url: 'file:///app/out/renderer/index.html',
      code: [],
      getURL: () => 'file:///app/out/renderer/index.html',
      executeJavaScript: (code: string) => {
        windows[0]!.code.push(code);
        return Promise.resolve(undefined);
      },
    },
    {
      url: 'zcode-html://preview/index.html',
      code: [],
      getURL: () => 'zcode-html://preview/index.html',
      executeJavaScript: (code: string) => {
        windows[1]!.code.push(code);
        return Promise.resolve(undefined);
      },
    },
  ];
  const session = {
    fetch: (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      return Promise.resolve(handler(url, init ?? {}));
    },
    cookies: {
      set: (details: Record<string, unknown>) => {
        cookies.push(details);
        return Promise.resolve();
      },
    },
  };
  const electron: FakeElectron = {
    net: {
      fetch: (url: string, init?: RequestInit) => {
        calls.push({ url, init: init ?? {} });
        return Promise.resolve(handler(url, init ?? {}));
      },
    },
    session: { fromPartition: () => session },
    webContents: { getAllWebContents: () => windows },
    app: { getVersion: () => '4.2.0', on: () => undefined },
  };
  return { electron, calls, cookies, windows };
}

function boot(
  values: Record<string, JsonValue> = {},
  secrets: Record<string, string> = {},
  units: Record<string, boolean> = {},
): RuntimeApi {
  const state = computeState({ [UNIT]: true, ...units }, values, CATALOG);
  const runtimeApi = installRuntime('test', CATALOG, state);
  runtimeApi.secret = (key: string) => secrets[key];
  return runtimeApi;
}

const LOCAL_FIXTURE_KEY = ['local', 'key'].join('-');

const BASE_VALUES: Record<string, JsonValue> = {
  'usage.interval': 60,
  'usage.timeout': 5000,
  'usage.position': 'composer',
  'usage.channel.startPlan': true,
  'usage.channel.opencode': true,
  'usage.channel.local': true,
  'usage.channel.commandcode': true,
  'usage.startPlan.baseUrl': 'https://plan.test',
  'usage.opencode.baseUrl': 'https://oc.test',
  'usage.opencode.orgId': 'org_1',
  'usage.local.baseUrl': 'https://local.test',
  'usage.commandcode.baseUrl': 'https://cc.test',
};

const SECRETS: Record<string, string> = {
  'usage.opencode.cookie': '__Host-console_session=oc-session; auth=oc-auth',
  'usage.commandcode.sessionToken': 'cc-token',
};

const CREDENTIAL_FILES: Record<string, string> = {
  '/home/testuser/.zcode/v2/credentials.json': JSON.stringify({ zcodejwttoken: 'plan-token' }),
  '/home/testuser/.zcode/v2/telemetry-state.json': JSON.stringify({ deviceMid: 'plan-device' }),
  '/home/testuser/.vibe-usage/config.json': JSON.stringify({ apiKey: LOCAL_FIXTURE_KEY }),
};

const CREDENTIAL_ENV_KEYS = [
  'ZCODE_DATA_DIR',
  'ZCODE_VIBE_CONFIG',
  'ZCODE_CREDENTIAL_SECRET',
  'ZCODE_CREDENTIAL_SECRET_FILE',
];

function responses(): Handler {
  const now = Date.now();
  return (url) => {
    if (url.startsWith('https://plan.test/api/v1/zcode-plan/billing/balance')) {
      return jsonResponse({
        code: 0,
        data: {
          balances: [
            {
              total_units: 1000,
              used_units: 250,
              remaining_units: 750,
              capabilities: ['model:glm-5'],
              expires_at: Math.floor((now + 3600_000) / 1000),
            },
          ],
          plans: [],
        },
      });
    }
    if (url === 'https://oc.test/console/api/go/status') {
      return jsonResponse({
        access: {
          meters: {
            fiveHour: {
              usedMicroCents: 100,
              limitMicroCents: 400,
              resetsAt: new Date(now + 3600_000).toISOString(),
            },
            week: {
              usedMicroCents: 10,
              limitMicroCents: 100,
              resetsAt: new Date(now + 86_400_000).toISOString(),
            },
            month: {
              usedMicroCents: 50,
              limitMicroCents: 200,
              resetsAt: new Date(now + 2 * 86_400_000).toISOString(),
            },
          },
        },
      });
    }
    if (url === 'https://oc.test/console/api/go/activity') {
      return jsonResponse({
        daily: [{ totalRequests: 10, totalTokens: 1000, totalCostMicroCents: 100_000_000 }],
        models: [{ model: 'glm-5', totalRequests: 6 }],
      });
    }
    if (url.startsWith('https://local.test/api/usage?days=1')) {
      return jsonResponse({
        buckets: [{ totalTokens: 1200 }],
        sessions: [{ activeSeconds: 3600 }],
      });
    }
    if (url.startsWith('https://local.test/api/usage?days=7')) {
      return jsonResponse({
        buckets: [{ bucketStart: new Date(now).toISOString(), totalTokens: 5000, estimatedCost: 2.5 }],
      });
    }
    if (url === 'https://cc.test/internal/billing/credits') {
      return jsonResponse({
        windowLimits: {
          fiveHour: { used: 10, cap: 100, resetAt: Math.floor((now + 3600_000) / 1000) },
          weekly: { used: 20, cap: 100, resetAt: Math.floor((now + 86_400_000) / 1000) },
        },
        credits: { monthlyCredits: 50, monthlyCreditsGranted: 100 },
      });
    }
    if (url.startsWith('https://cc.test/internal/billing/subscriptions')) {
      return jsonResponse({ data: { currentPeriodEnd: new Date(now + 86_400_000).toISOString() } });
    }
    return jsonResponse({}, 404);
  };
}

function fakeFs(files: Record<string, string>) {
  return {
    readFileSync(path: string): string {
      if (Object.prototype.hasOwnProperty.call(files, path)) return files[path]!;
      const error = new Error(`ENOENT: ${path}`) as Error & { code?: string };
      error.code = 'ENOENT';
      throw error;
    },
  };
}

function mainHost(electron: FakeElectron, files: Record<string, string> = CREDENTIAL_FILES) {
  return {
    require<T>(id: string): T {
      switch (id) {
        case 'electron':
          return electron as T;
        case 'node:fs':
          return fakeFs(files) as T;
        case 'node:path':
          return nodePath as T;
        case 'node:os':
          return {
            homedir: () => '/home/testuser',
            platform: () => 'linux',
            userInfo: () => ({ username: 'testuser' }),
          } as T;
        case 'node:crypto':
          return nodeCrypto as unknown as T;
        default:
          throw new Error(`unexpected module ${id}`);
      }
    },
  };
}

function executeSnapshot(window: FakeWindow): UsageSnapshot {
  const seen: UsageSnapshot[] = [];
  const sandbox: { __zpUsagePush?: (snapshot: UsageSnapshot) => void } = {
    __zpUsagePush: (snapshot) => void seen.push(snapshot),
  };
  for (const code of window.code) runInNewContext(code, sandbox);
  expect(seen).toHaveLength(1);
  return seen[0]!;
}

function channel(snapshot: UsageSnapshot, id: string) {
  return snapshot.channels.find((item) => item.id === id)!;
}

function meterPcts(rows: UsageRow[]): number[] {
  return rows.flatMap((row) => (row.type === 'meter' ? [row.pct] : []));
}

describe('usage main payload', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    globalThis.__zcodePatches = undefined;
    for (const key of CREDENTIAL_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    globalThis.__zcodePatches = undefined;
    for (const key of CREDENTIAL_ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    vi.useRealTimers();
  });

  it('fetches every configured channel and pushes only numbers and configured flags', async () => {
    boot(BASE_VALUES, SECRETS);
    const fake = fakeElectron(responses());
    const controller = mainPayload(mainHost(fake.electron), { clientVersion: '4.2.0' });
    await controller.refresh();
    controller.stop();

    expect(fake.calls.map((call) => call.url).sort()).toEqual(
      [
        'https://cc.test/internal/billing/credits',
        'https://cc.test/internal/billing/subscriptions?withPending=true',
        'https://local.test/api/usage?days=1',
        'https://local.test/api/usage?days=7',
        'https://oc.test/console/api/go/activity',
        'https://oc.test/console/api/go/status',
        'https://plan.test/api/v1/zcode-plan/billing/balance?app_version=4.2.0',
      ].sort(),
    );
    const planCall = fake.calls.find((call) => call.url.startsWith('https://plan.test'))!;
    const planHeaders = planCall.init.headers as Record<string, string>;
    expect(planHeaders.Authorization).toBe('Bearer plan-token');
    expect(planHeaders['X-Device-Mid']).toBe('plan-device');
    const localCall = fake.calls.find((call) => call.url.startsWith('https://local.test/api/usage?days=1'))!;
    expect((localCall.init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${LOCAL_FIXTURE_KEY}`,
    );
    expect(fake.cookies.map((cookie) => cookie.name).sort()).toEqual(
      ['__Host-console_session', '__Secure-commandcode_prod_.session_token', 'auth'].sort(),
    );

    expect(fake.windows[1]!.code).toEqual([]);
    const snapshot = executeSnapshot(fake.windows[0]!);
    expect(snapshot.channels.map((item) => item.id)).toEqual([
      'local',
      'startPlan',
      'openCode',
      'commandCode',
    ]);
    expect(snapshot.channels.every((item) => item.configured)).toBe(true);

    const plan = channel(snapshot, 'startPlan');
    expect(plan.rows[0]).toMatchObject({ type: 'meter', pct: 25 });
    expect(plan.headline).toEqual({ kind: 'percent', value: 25 });

    const openCode = channel(snapshot, 'openCode');
    expect(meterPcts(openCode.rows)).toEqual([25, 10, 25]);
    expect(openCode.headline).toEqual({ kind: 'money', value: 1 });

    const local = channel(snapshot, 'local');
    expect(local.rows[0]).toMatchObject({ type: 'trend' });
    expect(local.headline).toEqual({ kind: 'money', value: 2.5 });

    const commandCode = channel(snapshot, 'commandCode');
    expect(meterPcts(commandCode.rows)).toEqual([10, 20, 50]);

    const serialized = JSON.stringify(snapshot);
    for (const secret of [...Object.values(SECRETS), 'plan-token', LOCAL_FIXTURE_KEY]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('re-injects session cookies on every refresh even when the cookie text is unchanged', async () => {
    boot(BASE_VALUES, SECRETS);
    const fake = fakeElectron(responses());
    const controller = mainPayload(mainHost(fake.electron), { clientVersion: '4.2.0' });
    await controller.refresh();
    const firstRefreshCookies = fake.cookies.length;
    expect(firstRefreshCookies).toBe(3);
    await controller.refresh();
    controller.stop();

    expect(fake.cookies).toHaveLength(firstRefreshCookies * 2);
    expect(fake.cookies.map((cookie) => cookie.name).sort()).toEqual(
      [
        '__Host-console_session',
        '__Secure-commandcode_prod_.session_token',
        'auth',
        '__Host-console_session',
        '__Secure-commandcode_prod_.session_token',
        'auth',
      ].sort(),
    );
  });

  it('does not request unconfigured or switched-off channels', async () => {
    boot({ ...BASE_VALUES, 'usage.channel.local': false }, {});
    const fake = fakeElectron(responses());
    const controller = mainPayload(mainHost(fake.electron), { clientVersion: '4.2.0' });
    await controller.refresh();
    controller.stop();

    expect(fake.calls.map((call) => call.url)).toEqual([
      'https://plan.test/api/v1/zcode-plan/billing/balance?app_version=4.2.0',
    ]);
    const snapshot = executeSnapshot(fake.windows[0]!);
    expect(snapshot.channels.map((item) => item.id)).toEqual(['startPlan', 'openCode', 'commandCode']);
    expect(channel(snapshot, 'startPlan')).toMatchObject({ configured: true, state: 'ok' });
    expect(channel(snapshot, 'openCode')).toMatchObject({ configured: false, state: 'unconfigured' });
    expect(channel(snapshot, 'commandCode')).toMatchObject({ configured: false, state: 'unconfigured' });
    expect(JSON.stringify(snapshot)).not.toContain('plan-token');
  });

  it('leaves Start Plan and VibeCafe unconfigured when their local credential files are missing', async () => {
    boot(BASE_VALUES, SECRETS);
    const fake = fakeElectron(responses());
    const controller = mainPayload(mainHost(fake.electron, {}), { clientVersion: '4.2.0' });
    await controller.refresh();
    controller.stop();

    expect(fake.calls.map((call) => call.url).sort()).toEqual(
      [
        'https://cc.test/internal/billing/credits',
        'https://cc.test/internal/billing/subscriptions?withPending=true',
        'https://oc.test/console/api/go/activity',
        'https://oc.test/console/api/go/status',
      ].sort(),
    );
    const snapshot = executeSnapshot(fake.windows[0]!);
    expect(channel(snapshot, 'startPlan')).toMatchObject({ configured: false, state: 'unconfigured' });
    expect(channel(snapshot, 'local')).toMatchObject({ configured: false, state: 'unconfigured' });
    expect(channel(snapshot, 'openCode')).toMatchObject({ configured: true });
    expect(channel(snapshot, 'commandCode')).toMatchObject({ configured: true });
  });

  it('maps auth, server errors and timeouts to renderer-safe codes', async () => {
    vi.useFakeTimers();
    boot({ ...BASE_VALUES, 'usage.timeout': 1000 }, SECRETS);
    const fake = fakeElectron((url, init) => {
      if (url.startsWith('https://plan.test')) return jsonResponse({}, 401);
      if (url.startsWith('https://oc.test')) return jsonResponse({}, 500);
      if (url.startsWith('https://local.test')) {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return responses()(url, init);
    });
    const controller = mainPayload(mainHost(fake.electron), { clientVersion: '4.2.0' });
    const done = controller.refresh();
    await vi.advanceTimersByTimeAsync(1100);
    await done;
    controller.stop();

    const snapshot = executeSnapshot(fake.windows[0]!);
    expect(channel(snapshot, 'startPlan').error).toEqual({ code: 'auth', status: 401 });
    expect(channel(snapshot, 'openCode').error).toEqual({ code: 'http', status: 500 });
    expect(channel(snapshot, 'local').error).toEqual({ code: 'timeout' });
    expect(channel(snapshot, 'commandCode').error).toBeNull();
  });

  it('keeps the last good channel data when a later refresh fails', async () => {
    boot(BASE_VALUES, SECRETS);
    let failLocal = false;
    const base = responses();
    const fake = fakeElectron((url, init) => {
      if (failLocal && url.startsWith('https://local.test')) return jsonResponse({}, 504);
      return base(url, init);
    });
    const controller = mainPayload(mainHost(fake.electron), { clientVersion: '4.2.0' });
    await controller.refresh();
    const first = channel(executeSnapshot(fake.windows[0]!), 'local');
    expect(first.state).toBe('ok');
    expect(first.error).toBeNull();

    failLocal = true;
    fake.windows[0]!.code.length = 0;
    await controller.refresh();
    controller.stop();
    const second = channel(executeSnapshot(fake.windows[0]!), 'local');
    expect(second.state).toBe('ok');
    expect(second.error).toEqual({ code: 'http', status: 504 });
    expect(second.rows).toEqual(first.rows);
    expect(second.headline).toEqual(first.headline);
    expect(second.fetchedAt).toBe(first.fetchedAt);
  });

  it('follows the unit switch at run time', async () => {
    vi.useFakeTimers();
    const runtimeApi = boot({ ...BASE_VALUES, 'usage.interval': 15 }, SECRETS, { [UNIT]: false });
    const fake = fakeElectron(responses());
    const controller = mainPayload(mainHost(fake.electron), { clientVersion: '4.2.0' });
    await controller.refresh();
    expect(fake.calls).toEqual([]);

    runtimeApi.apply(computeState({ [UNIT]: true }, { ...BASE_VALUES, 'usage.interval': 15 }, CATALOG));
    await vi.advanceTimersByTimeAsync(600);
    expect(fake.calls.length).toBeGreaterThan(0);
    controller.stop();
  });
});

/* --------------------------------------------------------- renderer payload */

const ROW = '[data-testid="composer-status-row"]';

function snapshotFixture(): UsageSnapshot {
  const now = Date.now();
  return {
    version: 1,
    at: now,
    channels: [
      {
        id: 'startPlan',
        configured: true,
        state: 'ok',
        error: null,
        headline: { kind: 'percent', value: 42 },
        note: null,
        resetAt: now + 3600_000,
        resetWord: 'expire',
        pending: null,
        mini: {
          pct: 42,
          parts: [
            { kind: 'count', value: 1, unit: 'models' },
            { kind: 'percent', value: 42 },
          ],
          tailAt: now + 3600_000,
          tailWord: 'expire',
        },
        rows: [
          {
            type: 'meter',
            label: { key: 'fiveHour' },
            pct: 42,
            warn: false,
            used: 42,
            total: 100,
            resetAt: now + 3600_000,
            resetWord: 'expire',
          },
          {
            type: 'text',
            label: { key: 'topModel' },
            values: [{ kind: 'text', value: 'glm-5' }],
            nowrap: true,
          },
        ],
        fetchedAt: now,
      },
      {
        id: 'openCode',
        configured: false,
        state: 'unconfigured',
        error: null,
        headline: null,
        note: null,
        resetAt: null,
        resetWord: null,
        pending: null,
        mini: null,
        rows: [],
        fetchedAt: now,
      },
    ],
  };
}

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('usage renderer payload', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.lang = 'zh';
    document.body.innerHTML = '<div data-testid="composer-status-row"></div>';
    Object.defineProperty(window, 'localStorage', { configurable: true, value: memoryStorage() });
    globalThis.__zcodePatches = undefined;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    window.localStorage.clear();
    globalThis.__zcodePatches = undefined;
    vi.useRealTimers();
  });

  it('renders the capsule, opens the panel, and follows switches and placement', async () => {
    const runtimeApi = boot({ 'usage.position': 'composer' });
    const controller = rendererPayload();
    controller.push(snapshotFixture());
    await vi.advanceTimersByTimeAsync(500);

    const row = document.querySelector(ROW)!;
    const capsule = row.querySelector<HTMLButtonElement>('#zp-usage-capsule')!;
    expect(capsule).not.toBeNull();
    expect(capsule.querySelector('.zp-usage-capsule-pct')?.textContent).toBe('42%');
    const panel = document.getElementById('zp-usage-panel') as HTMLDivElement;
    expect(panel.dataset.open).toBe('0');

    capsule.click();
    expect(panel.dataset.open).toBe('1');
    const sections = panel.querySelectorAll('.zp-usage-chan');
    expect(sections).toHaveLength(2);
    expect(panel.textContent).toContain('Start Plan');
    expect(panel.textContent).toContain('未配置');
    const startBody = sections[0]!.querySelector('.zp-usage-body')!;
    expect(startBody.textContent).toContain('5 小时窗口');
    expect(startBody.textContent).toContain('到期');

    const header = sections[0]!.querySelector<HTMLButtonElement>('.zp-usage-chan-hd')!;
    header.click();
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(JSON.parse(window.localStorage.getItem('zpUsageOpen')!)).toEqual({ startPlan: true });

    runtimeApi.apply(computeState({ [UNIT]: false }, { 'usage.position': 'composer' }, CATALOG));
    expect(document.getElementById('zp-usage-capsule')).toBeNull();
    expect(document.getElementById('zp-usage-panel')).toBeNull();

    runtimeApi.apply(computeState({ [UNIT]: true }, { 'usage.position': 'composer' }, CATALOG));
    expect(document.querySelector(`${ROW} #zp-usage-capsule`)).not.toBeNull();

    runtimeApi.apply(computeState({ [UNIT]: true }, { 'usage.position': 'floating' }, CATALOG));
    const floating = document.getElementById('zp-usage-capsule')!;
    expect(floating.classList.contains('zp-usage-floating')).toBe(true);
    expect(floating.parentElement).toBe(document.body);

    controller.dispose();
  });

  it('stays absent while the unit is off', async () => {
    boot({ 'usage.position': 'composer' }, {}, { [UNIT]: false });
    const controller = rendererPayload();
    controller.push(snapshotFixture());
    await vi.advanceTimersByTimeAsync(500);
    expect(document.getElementById('zp-usage-capsule')).toBeNull();
    expect(document.getElementById('zp-usage-panel')).toBeNull();
    controller.dispose();
  });

  it('keeps local usage always expanded, first and without a disclosure control', async () => {
    boot({ 'usage.position': 'composer' });
    const controller = rendererPayload();
    const now = Date.now();
    const localChannel: UsageSnapshot['channels'][number] = {
      id: 'local',
      configured: true,
      state: 'ok',
      error: null,
      headline: { kind: 'money', value: 2.5 },
      note: { code: 'localSync', minutes: 3 },
      resetAt: null,
      resetWord: null,
      pending: null,
      mini: { pct: 0, parts: [{ kind: 'money', value: 2.5 }] },
      rows: [
        {
          type: 'trend',
          label: { key: 'last7days' },
          values: [1, 2, 3, 4, 5, 6, 7],
          avg: 4,
          today: 7,
        },
      ],
      fetchedAt: now,
    };
    controller.push({
      version: 1,
      at: now,
      channels: [localChannel, snapshotFixture().channels[0]!],
    });
    await vi.advanceTimersByTimeAsync(500);
    document.querySelector<HTMLButtonElement>(`${ROW} #zp-usage-capsule`)!.click();

    const sections = document.querySelectorAll('#zp-usage-panel .zp-usage-chan');
    expect(sections[0]!.getAttribute('data-channel')).toBe('local');
    const local = sections[0]!;
    expect(local.classList.contains('zp-usage-chan-open')).toBe(true);
    const localHeader = local.querySelector('.zp-usage-chan-hd')!;
    expect(localHeader.tagName).toBe('DIV');
    expect(localHeader.querySelector('.zp-usage-chevron')).toBeNull();
    expect(localHeader.querySelector('.zp-usage-mini')).toBeNull();
    expect(local.querySelector('.zp-usage-body')!.textContent).toContain('近 7 天每日花费');

    localHeader.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(local.classList.contains('zp-usage-chan-open')).toBe(true);

    const plan = sections[1]!;
    expect(plan.classList.contains('zp-usage-chan-open')).toBe(false);
    expect(plan.querySelector('.zp-usage-chan-hd')!.tagName).toBe('BUTTON');
    controller.dispose();
  });

  it('does not blame missing config on errors and shows cached data with a stale note', async () => {
    boot({ 'usage.position': 'composer' });
    const controller = rendererPayload();
    const now = Date.now();
    const errorChannel: UsageSnapshot['channels'][number] = {
      id: 'local',
      configured: true,
      state: 'error',
      error: { code: 'http', status: 504 },
      headline: null,
      note: null,
      resetAt: null,
      resetWord: null,
      pending: null,
      mini: null,
      rows: [],
      fetchedAt: now,
    };
    controller.push({ version: 1, at: now, channels: [errorChannel] });
    await vi.advanceTimersByTimeAsync(500);
    document.querySelector<HTMLButtonElement>(`${ROW} #zp-usage-capsule`)!.click();
    let panel = document.getElementById('zp-usage-panel')!;
    expect(panel.textContent).toContain('请求失败（HTTP 504）');
    expect(panel.textContent).not.toContain('未读取到 VibeCafe 配置');

    const cachedChannel: UsageSnapshot['channels'][number] = {
      ...errorChannel,
      state: 'ok',
      headline: { kind: 'money', value: 2.5 },
      rows: [
        {
          type: 'trend',
          label: { key: 'last7days' },
          values: [1, 2, 3],
          avg: 2,
          today: 3,
        },
      ],
    };
    controller.push({ version: 1, at: now, channels: [cachedChannel] });
    panel = document.getElementById('zp-usage-panel')!;
    expect(panel.textContent).toContain('刷新失败：请求失败（HTTP 504）');
    expect(panel.textContent).toContain('近 7 天每日花费');
    controller.dispose();
  });
  it('capsule follows recently used quotas and the panel drops the settings hint', async () => {
    boot({ 'usage.position': 'composer' });
    const controller = rendererPayload();
    const now = Date.now();
    const meter = (key: 'fiveHour' | 'weekly' | 'monthly', pct: number) => ({
      type: 'meter' as const,
      label: { key },
      pct,
      warn: pct >= 80,
      used: pct,
      total: 100,
      resetAt: now + 3600_000,
      resetWord: 'reset' as const,
    });
    const channelFixture = (
      id: 'openCode' | 'commandCode',
      windows: [number, number, number],
    ): UsageSnapshot['channels'][number] => {
      const [fiveHour, weekly, monthly] = windows;
      return {
        id,
        configured: true,
        state: 'ok',
        error: null,
        headline: { kind: 'percent', value: Math.max(...windows) },
        note: null,
        resetAt: now + 3600_000,
        resetWord: 'reset',
        pending: null,
        mini: {
          pct: Math.max(...windows),
          parts: [
            { kind: 'window', window: '5h', pct: fiveHour },
            { kind: 'window', window: 'week', pct: weekly },
            { kind: 'window', window: 'month', pct: monthly },
          ],
        },
        rows: [meter('fiveHour', fiveHour), meter('weekly', weekly), meter('monthly', monthly)],
        fetchedAt: now,
      };
    };
    const openCode = channelFixture('openCode', [0, 0, 100]);
    const commandCode = channelFixture('commandCode', [6, 20, 55]);
    controller.push({ version: 1, at: now, channels: [openCode, commandCode] });
    await vi.advanceTimersByTimeAsync(500);

    const capsule = document.querySelector<HTMLButtonElement>(`${ROW} #zp-usage-capsule`)!;
    expect(capsule.querySelector('.zp-usage-capsule-pct')?.textContent).toBe('55%');
    expect(capsule.dataset.warn).toBe('0');
    expect(capsule.title).toContain('CommandCode');

    capsule.click();
    const panel = document.getElementById('zp-usage-panel')!;
    expect(panel.textContent).not.toContain('可在「设置 → 补丁 → 用量」');

    const activeOpenCode = channelFixture('openCode', [85, 20, 100]);
    controller.push({ version: 1, at: now, channels: [activeOpenCode, commandCode] });
    expect(capsule.querySelector('.zp-usage-capsule-pct')?.textContent).toBe('100%');
    expect(capsule.dataset.warn).toBe('1');
    controller.dispose();
  });
});

describe('usage settings order', () => {
  it('lists local usage first and omits manual Start Plan and VibeCafe credentials', () => {
    const keys = (usage.settings ?? []).map((setting) => setting.key);
    expect(keys.filter((key) => key.startsWith('usage.channel.'))).toEqual([
      'usage.channel.local',
      'usage.channel.startPlan',
      'usage.channel.opencode',
      'usage.channel.commandcode',
    ]);
    expect(keys).not.toContain('usage.startPlan.token');
    expect(keys).not.toContain('usage.startPlan.deviceMid');
    expect(keys).not.toContain('usage.local.apiKey');
  });
});
