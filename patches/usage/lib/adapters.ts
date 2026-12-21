import type {
  ChannelError,
  ChannelId,
  ChannelSnapshot,
  ErrorCode,
  Label,
  MeterRow,
  MiniSummary,
  PendingQuota,
  UsageRow,
  Value,
  WindowKey,
} from './protocol.js';

export interface AdapterSettings {
  timeout: number;
  appVersion: string;
  platform: string;
  arch: string;
  local: { apiKey: string; baseUrl: string };
  startPlan: { token: string; baseUrl: string; deviceMid: string };
  openCode: { cookie: string; orgId: string; baseUrl: string };
  commandCode: { token: string; baseUrl: string };
}

/** What an adapter may use to reach the network; both functions run in the main process. */
export interface AdapterHost {
  fetch(url: string, init: RequestInit, timeout: number): Promise<Response>;
  cookieFetch(
    partition: string,
    origin: string,
    cookie: string,
    url: string,
    init: RequestInit,
    timeout: number,
  ): Promise<Response>;
}

/** A failure with a renderer-safe code; the message never carries a credential. */
export class UsageError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status?: number,
  ) {
    super(code);
  }
}

export async function runChannel(
  id: ChannelId,
  host: AdapterHost,
  settings: AdapterSettings,
): Promise<ChannelSnapshot> {
  switch (id) {
    case 'local':
      return runLocal(host, settings);
    case 'startPlan':
      return runStartPlan(host, settings);
    case 'openCode':
      return runOpenCode(host, settings);
    case 'commandCode':
      return runCommandCode(host, settings);
  }
}

export function failedSnapshot(id: ChannelId, error: unknown, fetchedAt: number): ChannelSnapshot {
  const channelError = toChannelError(error);
  return {
    id,
    configured: true,
    state: 'error',
    error: channelError,
    headline: null,
    note: null,
    resetAt: null,
    resetWord: null,
    pending: null,
    mini: null,
    rows: [],
    fetchedAt,
  };
}

/** Keep the last good snapshot on screen and report the failed refresh alongside it. */
export function staleSnapshot(cached: ChannelSnapshot, error: unknown): ChannelSnapshot {
  return { ...cached, error: toChannelError(error) };
}

function toChannelError(error: unknown): ChannelError {
  const failure = error instanceof UsageError ? error : new UsageError('network');
  return failure.status === undefined
    ? { code: failure.code }
    : { code: failure.code, status: failure.status };
}

function unconfigured(id: ChannelId, fetchedAt: number): ChannelSnapshot {
  return {
    id,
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
    fetchedAt,
  };
}

/* ---------------------------------------------------------------- requests */

async function requestJson(
  host: AdapterHost,
  url: string,
  init: RequestInit,
  timeout: number,
): Promise<unknown> {
  return readResponse(await host.fetch(url, init, timeout));
}

async function requestCookieJson(
  host: AdapterHost,
  partition: string,
  origin: string,
  cookie: string,
  url: string,
  init: RequestInit,
  timeout: number,
): Promise<unknown> {
  return readResponse(await host.cookieFetch(partition, origin, cookie, url, init, timeout));
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 401 || response.status === 403) throw new UsageError('auth', response.status);
  if (!response.ok) throw new UsageError('http', response.status);
  try {
    return await response.json();
  } catch {
    throw new UsageError('shape');
  }
}

function apiOrigin(baseUrl: string): { base: string; origin: string } {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new UsageError('url');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new UsageError('url');
  return { base: baseUrl.replace(/\/+$/, ''), origin: `${parsed.protocol}//${parsed.host}/` };
}

/* ------------------------------------------------------------------ values */

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function num(value: unknown): number | null {
  const n =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Epoch seconds or milliseconds, whichever the endpoint uses, as milliseconds. */
function millis(value: unknown): number | null {
  const n = num(value);
  if (n === null || n <= 0) return null;
  return n < 1e12 ? n * 1000 : n;
}

function isoMillis(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function pctOf(used: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((used / total) * 1000) / 10);
}

function futureMin(current: number | null, candidate: number | null): number | null {
  if (candidate === null || candidate <= Date.now()) return current;
  return current === null || candidate < current ? candidate : current;
}

function labelOf(name: string): Label {
  return name ? { text: name } : { key: 'model' };
}

function capabilityName(value: unknown): string {
  for (const item of list(value)) {
    if (typeof item === 'string' && /^model:/i.test(item)) {
      const name = item.slice('model:'.length).trim();
      if (name) return name;
    }
  }
  return '';
}

/* --------------------------------------------------------------- Start Plan */

async function runStartPlan(host: AdapterHost, settings: AdapterSettings): Promise<ChannelSnapshot> {
  const fetchedAt = Date.now();
  const token = settings.startPlan.token.trim();
  if (!token) return unconfigured('startPlan', fetchedAt);
  const { base } = apiOrigin(settings.startPlan.baseUrl);
  const url = `${base}/api/v1/zcode-plan/billing/balance?app_version=${encodeURIComponent(settings.appVersion)}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'HTTP-Referer': base,
    'User-Agent': `ZCode/${settings.appVersion}`,
    'X-ZCode-App-Version': settings.appVersion,
    'X-Title': 'Z Code@electron',
    'X-Platform': `${settings.platform}-${settings.arch}`,
    'X-Os-Category':
      settings.platform === 'darwin' ? 'macos' : settings.platform === 'win32' ? 'windows' : 'linux',
  };
  const deviceMid = settings.startPlan.deviceMid.trim();
  if (deviceMid) headers['X-Device-Mid'] = deviceMid;

  const payload = await requestJson(host, url, { headers }, settings.timeout);
  const root = record(payload);
  if (!root) throw new UsageError('shape');
  const code = num(root.code);
  if (code !== null && code !== 0 && code !== 200 && root.success !== true) {
    throw new UsageError('http');
  }
  const data = record(root.data) ?? {};
  const rows: MeterRow[] = [];
  for (const item of list(data.balances)) {
    const balance = record(item);
    if (!balance) continue;
    const used = num(balance.used_units);
    const total = num(balance.total_units);
    const remaining = num(balance.remaining_units);
    if (used === null && total === null && remaining === null) continue;
    const usedUnits = used ?? 0;
    const totalUnits = total ?? (remaining === null ? usedUnits : remaining + usedUnits);
    if (totalUnits <= 0) continue;
    const name = capabilityName(balance.capabilities) || text(balance.show_name);
    const pct = pctOf(usedUnits, totalUnits);
    rows.push({
      type: 'meter',
      label: labelOf(name),
      pct,
      warn: pct >= 80,
      used: usedUnits,
      total: totalUnits,
      resetAt: millis(balance.expires_at),
      resetWord: 'expire',
    });
  }

  const now = Date.now();
  const pending = pendingQuota(data, now);
  const maxPct = rows.reduce((max, row) => Math.max(max, row.pct), 0);
  const resetAt = rows.reduce<number | null>((min, row) => futureMin(min, row.resetAt ?? null), null);
  const mini = startPlanMini(rows, pending);
  return {
    id: 'startPlan',
    configured: true,
    state: rows.length ? (maxPct >= 90 ? 'warn' : 'ok') : pending ? 'pending' : 'empty',
    error: null,
    headline: rows.length ? { kind: 'percent', value: maxPct } : null,
    note: null,
    resetAt,
    resetWord: resetAt === null ? null : 'expire',
    pending,
    mini,
    rows,
    fetchedAt,
  };
}

function pendingQuota(data: Record<string, unknown>, now: number): PendingQuota | null {
  let best: PendingQuota | null = null;
  for (const plan of list(data.plans)) {
    const planRecord = record(plan);
    if (!planRecord) continue;
    for (const entitlement of list(planRecord.entitlements)) {
      const item = record(entitlement);
      if (!item) continue;
      const effectiveAt = millis(item.effective_at);
      if (effectiveAt === null || effectiveAt <= now) continue;
      const name = capabilityName(item.capabilities) || text(item.show_name);
      const total = num(item.grant_units);
      if (!best || effectiveAt < best.effectiveAt) {
        best = { label: labelOf(name), total, effectiveAt };
      }
    }
  }
  return best;
}

function startPlanMini(rows: MeterRow[], pending: PendingQuota | null): MiniSummary {
  if (!rows.length) {
    if (!pending) return { pct: 0, parts: [] };
    return {
      pct: 0,
      parts: [{ kind: 'pending', total: pending.total }],
      tailAt: pending.effectiveAt,
      tailWord: 'activate',
    };
  }
  const hottest = rows.reduce((best, row) => (row.pct > best.pct ? row : best), rows[0]!);
  const parts: Value[] =
    rows.length > 1
      ? [
          { kind: 'count', value: rows.length, unit: 'models' },
          { kind: 'percent', value: hottest.pct },
        ]
      : [{ kind: 'tokens', value: hottest.total ?? 0 }];
  const tailAt = rows.reduce<number | null>((min, row) => futureMin(min, row.resetAt ?? null), null);
  return { pct: hottest.pct, parts, tailAt, tailWord: tailAt === null ? null : 'expire' };
}

/* ---------------------------------------------------------------- OpenCode */

async function runOpenCode(host: AdapterHost, settings: AdapterSettings): Promise<ChannelSnapshot> {
  const fetchedAt = Date.now();
  const cookie = normalizeCookieHeader(settings.openCode.cookie);
  if (!cookie) return unconfigured('openCode', fetchedAt);
  const { base, origin } = apiOrigin(settings.openCode.baseUrl);
  const headers: Record<string, string> = { Accept: 'application/json' };
  const orgId = settings.openCode.orgId.trim();
  if (orgId) headers['x-org-id'] = orgId;
  const partition = 'zcode-patches-usage-opencode';

  const [statusResult, activityResult] = await Promise.allSettled([
    requestCookieJson(
      host,
      partition,
      origin,
      cookie,
      `${base}/console/api/go/status`,
      { headers, credentials: 'include', redirect: 'error' },
      settings.timeout,
    ),
    requestCookieJson(
      host,
      partition,
      origin,
      cookie,
      `${base}/console/api/go/activity`,
      { headers, credentials: 'include', redirect: 'error' },
      settings.timeout,
    ),
  ]);
  if (statusResult.status === 'rejected') throw statusResult.reason;
  const status = statusResult.value;
  const activity = activityResult.status === 'fulfilled' ? activityResult.value : null;

  const meters = record(record(status)?.access)?.meters;
  const definitions: Array<[WindowKey, unknown]> = [
    ['5h', record(meters)?.fiveHour],
    ['week', record(meters)?.week],
    ['month', record(meters)?.month],
  ];
  const rows: UsageRow[] = [];
  const windowParts: Value[] = [];
  let maxPct = 0;
  let resetAt: number | null = null;
  for (const [window, raw] of definitions) {
    const meter = record(raw);
    if (!meter) continue;
    const used = num(meter.usedMicroCents);
    const limit = num(meter.limitMicroCents);
    if (used === null || limit === null || limit <= 0) continue;
    const pct = pctOf(used, limit);
    const at = isoMillis(meter.resetsAt);
    const row: MeterRow = {
      type: 'meter',
      label: { key: window === '5h' ? 'fiveHour' : window === 'week' ? 'weekly' : 'monthly' },
      pct,
      warn: pct >= 80,
      used,
      total: limit,
      resetAt: at,
      resetWord: 'reset',
    };
    rows.push(row);
    windowParts.push({ kind: 'window', window, pct });
    maxPct = Math.max(maxPct, pct);
    resetAt = futureMin(resetAt, at);
  }

  const activityRoot = record(activity) ?? {};
  let requests = 0;
  let tokens = 0;
  let cost = 0;
  for (const item of list(activityRoot.daily)) {
    const day = record(item);
    if (!day) continue;
    requests += num(day.totalRequests) ?? 0;
    tokens += num(day.totalTokens) ?? 0;
    cost += num(day.totalCostMicroCents) ?? 0;
  }
  const models = list(activityRoot.models)
    .map((item) => record(item))
    .filter((item): item is Record<string, unknown> => item !== null)
    .sort((a, b) => (num(b.totalRequests) ?? 0) - (num(a.totalRequests) ?? 0));
  const top = models[0];
  if (top && typeof top.model === 'string' && top.model) {
    const topRequests = num(top.totalRequests) ?? 0;
    const share = requests > 0 ? Math.round((topRequests / requests) * 1000) / 10 : 0;
    rows.push({
      type: 'text',
      label: { key: 'topModel' },
      values: [
        { kind: 'text', value: top.model },
        { kind: 'percent', value: share },
      ],
      nowrap: true,
    });
  }
  if (requests > 0 || tokens > 0 || cost > 0) {
    rows.push({
      type: 'text',
      label: { key: 'periodUsage' },
      values: [
        { kind: 'count', value: requests, unit: 'requests' },
        { kind: 'tokens', value: tokens },
        { kind: 'money', value: cost / 1e8 },
      ],
      nowrap: true,
    });
  }

  return {
    id: 'openCode',
    configured: true,
    state: rows.length ? (maxPct >= 90 ? 'warn' : 'ok') : 'empty',
    error: null,
    headline: { kind: 'money', value: cost / 1e8 },
    note: { code: 'console' },
    resetAt,
    resetWord: resetAt === null ? null : 'reset',
    pending: null,
    mini: { pct: maxPct, parts: windowParts, tailAt: resetAt, tailWord: resetAt === null ? null : 'reset' },
    rows,
    fetchedAt,
  };
}

/* ------------------------------------------------------------ local usage */

async function runLocal(host: AdapterHost, settings: AdapterSettings): Promise<ChannelSnapshot> {
  const fetchedAt = Date.now();
  const apiKey = settings.local.apiKey.trim();
  if (!apiKey) return unconfigured('local', fetchedAt);
  const { base } = apiOrigin(settings.local.baseUrl);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };
  const [day, week] = await Promise.all([
    requestJson(host, `${base}/api/usage?days=1`, { headers }, settings.timeout),
    requestJson(host, `${base}/api/usage?days=7`, { headers }, settings.timeout),
  ]);
  const dayRoot = record(day) ?? {};
  const weekRoot = record(week) ?? {};

  let tokens24h = 0;
  for (const item of list(dayRoot.buckets)) tokens24h += num(record(item)?.totalTokens) ?? 0;
  let activeSeconds = 0;
  const sessions = list(dayRoot.sessions).length;
  for (const item of list(dayRoot.sessions)) activeSeconds += num(record(item)?.activeSeconds) ?? 0;

  let cost7 = 0;
  const byDay = new Map<string, number>();
  for (const item of list(weekRoot.buckets)) {
    const bucket = record(item);
    if (!bucket) continue;
    const cost = num(bucket.estimatedCost) ?? 0;
    cost7 += cost;
    const at = isoMillis(bucket.bucketStart);
    if (at !== null) {
      const key = dateKey(new Date(at));
      byDay.set(key, (byDay.get(key) ?? 0) + cost);
    }
  }
  const now = Date.now();
  const series: number[] = [];
  for (let index = 6; index >= 0; index -= 1) {
    const key = dateKey(new Date(now - index * 86_400_000));
    series.push(Math.round((byDay.get(key) ?? 0) * 100) / 100);
  }
  const today = byDay.get(dateKey(new Date(now))) ?? 0;
  const average = cost7 / 7;

  const rows: UsageRow[] = [
    { type: 'trend', label: { key: 'last7days' }, values: series, avg: average, today },
    {
      type: 'text',
      label: { key: 'last24h' },
      values: [
        { kind: 'tokens', value: tokens24h },
        { kind: 'count', value: sessions, unit: 'sessions' },
        { kind: 'count', value: Math.round((activeSeconds / 3600) * 10) / 10, unit: 'hours' },
      ],
    },
  ];
  return {
    id: 'local',
    configured: true,
    state: rows.length ? 'ok' : 'empty',
    error: null,
    headline: { kind: 'money', value: today },
    note: { code: 'localSync', minutes: null },
    resetAt: null,
    resetWord: null,
    pending: null,
    mini: { pct: 0, parts: [{ kind: 'money', value: today }] },
    rows,
    fetchedAt,
  };
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

/* ------------------------------------------------------------- CommandCode */

async function runCommandCode(host: AdapterHost, settings: AdapterSettings): Promise<ChannelSnapshot> {
  const fetchedAt = Date.now();
  const token = settings.commandCode.token.trim();
  if (!token) return unconfigured('commandCode', fetchedAt);
  const { base, origin } = apiOrigin(settings.commandCode.baseUrl);
  const cookie = commandCodeCookie(token);
  const partition = 'zcode-patches-usage-commandcode';
  const headers: Record<string, string> = { Accept: 'application/json' };
  const credits = await requestCookieJson(
    host,
    partition,
    origin,
    cookie,
    `${base}/internal/billing/credits`,
    { headers, credentials: 'include', redirect: 'error' },
    settings.timeout,
  );
  let subscription: unknown = null;
  try {
    subscription = await requestCookieJson(
      host,
      partition,
      origin,
      cookie,
      `${base}/internal/billing/subscriptions?withPending=true`,
      { headers, credentials: 'include', redirect: 'error' },
      settings.timeout,
    );
  } catch {
    // The monthly reset date is decoration; the credit window is still useful.
  }

  const root = record(credits) ?? {};
  const limits = record(root.windowLimits) ?? {};
  const rows: MeterRow[] = [];
  const parts: Value[] = [];
  let maxPct = 0;
  let resetAt: number | null = null;
  const windows: Array<[WindowKey, unknown]> = [
    ['5h', limits.fiveHour],
    ['week', limits.weekly],
  ];
  for (const [window, raw] of windows) {
    const meter = record(raw);
    if (!meter) continue;
    const used = num(meter.used);
    const cap = num(meter.cap);
    if (used === null || cap === null || cap <= 0) continue;
    const exceeded = meter.exceeded === true;
    const pct = exceeded ? 100 : pctOf(used, cap);
    const at = millis(meter.resetAt);
    rows.push({
      type: 'meter',
      label: { key: window === '5h' ? 'fiveHour' : 'weekly' },
      pct,
      warn: exceeded || pct >= 80,
      used,
      total: cap,
      resetAt: at,
      resetWord: 'reset',
    });
    parts.push({ kind: 'window', window, pct });
    maxPct = Math.max(maxPct, pct);
    resetAt = futureMin(resetAt, at);
  }

  const credit = record(root.credits);
  const granted = credit ? num(credit.monthlyCreditsGranted) : null;
  const remaining = credit ? num(credit.monthlyCredits) : null;
  if (granted !== null && remaining !== null && granted > 0) {
    const used = Math.max(0, granted - remaining);
    const pct = pctOf(used, granted);
    const periodEnd = isoMillis(record(record(subscription)?.data)?.currentPeriodEnd);
    rows.push({
      type: 'meter',
      label: { key: 'monthly' },
      pct,
      warn: pct >= 80,
      used,
      total: granted,
      resetAt: periodEnd,
      resetWord: 'reset',
    });
    parts.push({ kind: 'window', window: 'month', pct });
    maxPct = Math.max(maxPct, pct);
    resetAt = futureMin(resetAt, periodEnd);
  }

  return {
    id: 'commandCode',
    configured: true,
    state: rows.length ? (maxPct >= 90 ? 'warn' : 'ok') : 'empty',
    error: null,
    headline: rows.length ? { kind: 'percent', value: maxPct } : null,
    note: null,
    resetAt,
    resetWord: resetAt === null ? null : 'reset',
    pending: null,
    mini: { pct: maxPct, parts, tailAt: resetAt, tailWord: resetAt === null ? null : 'reset' },
    rows,
    fetchedAt,
  };
}

function normalizeCookieHeader(value: string): string {
  return value.replace(/^cookie:\s*/i, '').trim();
}

function commandCodeCookie(token: string): string {
  const value = normalizeCookieHeader(token);
  if (value.includes(';') || /^[^=\s]+=[^=]/.test(value)) return value;
  return `__Secure-commandcode_prod_.session_token=${value}`;
}
