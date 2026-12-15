/**
 * The data the main process pushes into the renderer. It contains usage
 * numbers, model names and whether a channel is configured — never a token,
 * cookie or base URL, and never a file path.
 */

export const CHANNEL_IDS = ['local', 'startPlan', 'openCode', 'commandCode'] as const;
export type ChannelId = (typeof CHANNEL_IDS)[number];

export type ResetWord = 'reset' | 'refresh' | 'expire' | 'thaw' | 'activate';

/** Labels the renderer localizes; `text` is used for data returned by an API. */
export type LabelKey =
  | 'fiveHour'
  | 'weekly'
  | 'monthly'
  | 'model'
  | 'credit'
  | 'last24h'
  | 'topModel'
  | 'periodUsage'
  | 'last7days'
  | 'pending';

export interface Label {
  key?: LabelKey;
  text?: string;
  sub?: string;
}

export type CountUnit = 'requests' | 'sessions' | 'models' | 'hours';
export type WindowKey = '5h' | 'week' | 'month';

export type Value =
  | { kind: 'percent'; value: number }
  | { kind: 'tokens'; value: number }
  | { kind: 'money'; value: number }
  | { kind: 'count'; value: number; unit: CountUnit }
  | { kind: 'window'; window: WindowKey; pct: number }
  | { kind: 'pending'; total: number | null }
  | { kind: 'text'; value: string };

export interface MeterRow {
  type: 'meter';
  label: Label;
  pct: number;
  warn: boolean;
  /** True when the percentage is an upper bound rather than a measured value. */
  est?: boolean;
  used?: number;
  total?: number;
  resetAt?: number | null;
  resetWord?: ResetWord | null;
}

export interface TextRow {
  type: 'text';
  label: Label;
  values: Value[];
  nowrap?: boolean;
  resetAt?: number | null;
  resetWord?: ResetWord | null;
}

export interface TrendRow {
  type: 'trend';
  label: Label;
  /** Oldest first; the last entry is today. */
  values: number[];
  avg: number;
  today: number;
}

export type UsageRow = MeterRow | TextRow | TrendRow;

export interface PendingQuota {
  label: Label;
  total: number | null;
  effectiveAt: number;
}

export interface MiniSummary {
  pct: number;
  parts: Value[];
  tailAt?: number | null;
  tailWord?: ResetWord | null;
}

export type ErrorCode = 'http' | 'network' | 'timeout' | 'auth' | 'shape' | 'url';

export interface ChannelError {
  code: ErrorCode;
  status?: number;
}

export type Note = { code: 'localSync'; minutes: number | null } | { code: 'console' };

export type ChannelState = 'ok' | 'warn' | 'empty' | 'pending' | 'error' | 'unconfigured';

export interface ChannelSnapshot {
  id: ChannelId;
  configured: boolean;
  state: ChannelState;
  /** With state 'error' the refresh failed and there is no data; with another state it only reports the last refresh failure while rows hold cached data. */
  error: ChannelError | null;
  headline: Value | null;
  note: Note | null;
  resetAt: number | null;
  resetWord: ResetWord | null;
  pending: PendingQuota | null;
  mini: MiniSummary | null;
  rows: UsageRow[];
  fetchedAt: number;
}

export interface UsageSnapshot {
  version: 1;
  at: number;
  channels: ChannelSnapshot[];
}
