import type { ChannelId, CountUnit, ErrorCode, LabelKey, ResetWord, WindowKey } from './protocol.js';

export interface RendererStrings {
  title: string;
  ariaLabel: string;
  updated(time: string): string;
  channel: Record<ChannelId, string>;
  configure: Record<ChannelId, string>;
  loading: string;
  empty: string;
  unconfigured: string;
  pending: string;
  error: Record<ErrorCode, (status?: number) => string>;
  label: Record<LabelKey, string>;
  windowShort: Record<WindowKey, string>;
  reset: Record<ResetWord, string>;
  count: Record<CountUnit, (value: string) => string>;
  average(value: string): string;
  noteConsole: string;
  noteLocal(minutes: number | null): string;
  pendingAt(time: string, duration: string): string;
  stale(error: string, time: string): string;
}

const ZH: RendererStrings = {
  title: '用量',
  ariaLabel: '渠道用量与配额',
  updated: (time) => `更新于 ${time}`,
  channel: {
    startPlan: 'Start Plan',
    openCode: 'OpenCode Go',
    local: '本机用量',
    commandCode: 'CommandCode',
  },
  configure: {
    startPlan: '未读取到本机 ZCode 凭据，请确认 ZCode 已登录。',
    openCode: '在「设置 → 补丁 → 用量」填写 OpenCode 控制台 Cookie（含 __Host-console_session 与 auth）。',
    local: '未读取到 VibeCafe 配置（~/.vibe-usage/config.json）。',
    commandCode: '在「设置 → 补丁 → 用量」填写 CommandCode 会话 Token 或整段 Cookie。',
  },
  loading: '正在获取…',
  empty: '暂无用量数据',
  unconfigured: '未配置',
  pending: '待发放',
  error: {
    http: (status) => `请求失败${status === undefined ? '' : `（HTTP ${status}）`}`,
    network: () => '网络错误',
    timeout: () => '请求超时',
    auth: () => '凭据无效或已过期',
    shape: () => '响应格式无法识别',
    url: () => '地址无效',
  },
  label: {
    fiveHour: '5 小时窗口',
    weekly: '每周窗口',
    monthly: '每月窗口',
    model: '模型',
    credit: '积分',
    last24h: '近 24 小时',
    topModel: '最常用模型',
    periodUsage: '本期用量',
    last7days: '近 7 天每日花费',
    pending: '待发放',
  },
  windowShort: { '5h': '5h', week: '周', month: '月' },
  reset: { reset: '重置', refresh: '刷新', expire: '到期', thaw: '解冻', activate: '生效' },
  count: {
    requests: (value) => `${value} 请求`,
    sessions: (value) => `${value} 会话`,
    models: (value) => `${value} 个模型`,
    hours: (value) => `${value} 小时`,
  },
  average: (value) => `日均 ${value}`,
  noteConsole: 'OpenCode 控制台',
  noteLocal: (minutes) =>
    minutes === null ? 'VibeCafe 本机汇总' : `${minutes} 分钟前同步 VibeCafe 本机汇总`,
  pendingAt: (time, duration) => `${time} 生效 · 还有 ${duration}`,
  stale: (error, time) => `刷新失败：${error} · 显示 ${time} 的数据`,
};

const EN: RendererStrings = {
  title: 'Usage',
  ariaLabel: 'Channel usage and quotas',
  updated: (time) => `Updated ${time}`,
  channel: {
    startPlan: 'Start Plan',
    openCode: 'OpenCode Go',
    local: 'Local usage',
    commandCode: 'CommandCode',
  },
  configure: {
    startPlan: 'Local ZCode credentials were not found; make sure ZCode is signed in.',
    openCode: 'Enter the OpenCode console cookie (it must include __Host-console_session and auth).',
    local: 'VibeCafe config (~/.vibe-usage/config.json) was not found.',
    commandCode: 'Enter the CommandCode session token or the whole cookie header.',
  },
  loading: 'Fetching…',
  empty: 'No usage data yet',
  unconfigured: 'Not configured',
  pending: 'Pending',
  error: {
    http: (status) => `Request failed${status === undefined ? '' : ` (HTTP ${status})`}`,
    network: () => 'Network error',
    timeout: () => 'Request timed out',
    auth: () => 'Credentials invalid or expired',
    shape: () => 'Unrecognized response',
    url: () => 'Invalid URL',
  },
  label: {
    fiveHour: '5-hour window',
    weekly: 'Weekly window',
    monthly: 'Monthly window',
    model: 'Model',
    credit: 'Credits',
    last24h: 'Last 24 hours',
    topModel: 'Top model',
    periodUsage: 'This period',
    last7days: 'Daily spend, last 7 days',
    pending: 'Pending',
  },
  windowShort: { '5h': '5h', week: 'W', month: 'M' },
  reset: { reset: 'reset', refresh: 'refresh', expire: 'expires', thaw: 'thaws', activate: 'activates' },
  count: {
    requests: (value) => `${value} requests`,
    sessions: (value) => `${value} sessions`,
    models: (value) => `${value} models`,
    hours: (value) => `${value}h`,
  },
  average: (value) => `avg ${value}`,
  noteConsole: 'OpenCode console',
  noteLocal: (minutes) =>
    minutes === null ? 'VibeCafe local summary' : `VibeCafe summary synced ${minutes}m ago`,
  pendingAt: (time, duration) => `activates at ${time} · ${duration} left`,
  stale: (error, time) => `Refresh failed: ${error} · showing data from ${time}`,
};

export function stringsFor(locale: 'zh' | 'en'): RendererStrings {
  return locale === 'zh' ? ZH : EN;
}
