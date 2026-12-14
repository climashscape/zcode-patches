import type { SettingDef } from '../../src/engine/unit.js';

import { DEFAULTS, KEYS, LIMITS, POSITION_OPTIONS } from './options.js';

const SECRET_HINT = {
  zh: '只保存在本机 secrets.json（权限 0600），只在主进程读取，界面与日志都看不到原值。',
  en: 'Stored only in the local secrets.json (mode 0600), read only by the main process; the UI and logs never see it.',
};

/**
 * Everything the user can tune. Credentials are plain settings of kind
 * `secret`: the user enters them on the settings page and no code ever reads
 * a credential file or a browser cookie database.
 */
export const USAGE_SETTINGS: SettingDef[] = [
  {
    key: KEYS.interval,
    kind: 'number',
    label: { zh: '刷新间隔（秒）', en: 'Refresh interval (seconds)' },
    description: {
      zh: '各渠道用量每隔这么久重新获取一次。',
      en: 'How often every enabled channel is fetched again.',
    },
    default: DEFAULTS.interval,
    min: LIMITS.interval.min,
    max: LIMITS.interval.max,
  },
  {
    key: KEYS.timeout,
    kind: 'number',
    label: { zh: '请求超时（毫秒）', en: 'Request timeout (ms)' },
    description: {
      zh: '单次请求超过这个时间即放弃；不会留下悬挂的连接。',
      en: 'A request taking longer than this is abandoned; no connection is left hanging.',
    },
    default: DEFAULTS.timeout,
    min: LIMITS.timeout.min,
    max: LIMITS.timeout.max,
  },
  {
    key: KEYS.position,
    kind: 'select',
    label: { zh: '显示位置', en: 'Placement' },
    description: {
      zh: '用量入口显示在聊天输入栏上方，或作为右下角悬浮按钮。',
      en: 'Show the usage entry above the composer, or as a floating button in the bottom-right corner.',
    },
    default: DEFAULTS.position,
    options: POSITION_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
  },
  {
    key: KEYS.channelStartPlan,
    kind: 'toggle',
    label: { zh: '渠道：Start Plan', en: 'Channel: Start Plan' },
    description: {
      zh: '显示 Start Plan 各模型的额度与到期时间。',
      en: 'Show the Start Plan quota and expiry of every model.',
    },
    default: DEFAULTS.channel.startPlan,
  },
  {
    key: KEYS.channelOpenCode,
    kind: 'toggle',
    label: { zh: '渠道：OpenCode Go', en: 'Channel: OpenCode Go' },
    description: {
      zh: '显示 OpenCode Go 的 5 小时、每周、每月窗口与本期用量。',
      en: 'Show the OpenCode Go 5-hour, weekly and monthly windows plus this period usage.',
    },
    default: DEFAULTS.channel.openCode,
  },
  {
    key: KEYS.channelLocal,
    kind: 'toggle',
    label: { zh: '渠道：本机用量', en: 'Channel: local usage' },
    description: {
      zh: '显示 VibeCafe 汇总接口给出的本机用量与近 7 天花费。',
      en: 'Show local usage and the last seven days of spend from the VibeCafe summary API.',
    },
    default: DEFAULTS.channel.local,
  },
  {
    key: KEYS.channelCommandCode,
    kind: 'toggle',
    label: { zh: '渠道：CommandCode', en: 'Channel: CommandCode' },
    description: {
      zh: '显示 CommandCode 的 5 小时、每周、每月额度。',
      en: 'Show the CommandCode 5-hour, weekly and monthly limits.',
    },
    default: DEFAULTS.channel.commandCode,
  },
  {
    key: KEYS.startPlanSecret,
    kind: 'secret',
    label: { zh: 'Start Plan Token', en: 'Start Plan token' },
    description: {
      zh: '后台返回的 zcode JWT（Billing 接口的 Bearer Token）。' + SECRET_HINT.zh,
      en: 'The zcode JWT the backend issued (Bearer token for the billing endpoint). ' + SECRET_HINT.en,
    },
    placeholder: 'eyJ…',
  },
  {
    key: KEYS.startPlanBaseUrl,
    kind: 'text',
    label: { zh: 'Start Plan 基地址', en: 'Start Plan base URL' },
    description: {
      zh: 'Billing 接口所在的源，默认官方地址；自建网关时改成自己的。',
      en: 'Origin of the billing endpoint; the official one by default, change it for a self-hosted gateway.',
    },
    default: DEFAULTS.url.startPlan,
    placeholder: DEFAULTS.url.startPlan,
  },
  {
    key: KEYS.startPlanDeviceMid,
    kind: 'text',
    label: { zh: '设备标识（X-Device-Mid）', en: 'Device id (X-Device-Mid)' },
    description: {
      zh: '可选。服务端要求时填写本机的设备标识 deviceMid。',
      en: 'Optional deviceMid; fill it in when the server asks for it.',
    },
    placeholder: 'device-mid',
  },
  {
    key: KEYS.openCodeSecret,
    kind: 'secret',
    label: { zh: 'OpenCode 控制台 Cookie', en: 'OpenCode console cookie' },
    description: {
      zh: '登录 opencode.ai 后的控制台 Cookie（至少包含 __Host-console_session 与 auth）。' + SECRET_HINT.zh,
      en:
        'The console cookie after signing in to opencode.ai (at least __Host-console_session and auth). ' +
        SECRET_HINT.en,
    },
    placeholder: '__Host-console_session=…; auth=…',
  },
  {
    key: KEYS.openCodeOrgId,
    kind: 'text',
    label: { zh: 'OpenCode 组织 ID', en: 'OpenCode organization id' },
    description: {
      zh: '可选。控制台请求的 x-org-id 头；留空则不发送。',
      en: 'Optional x-org-id sent with console requests; leave empty to omit it.',
    },
    placeholder: 'wrk_…',
  },
  {
    key: KEYS.openCodeBaseUrl,
    kind: 'text',
    label: { zh: 'OpenCode 基地址', en: 'OpenCode base URL' },
    description: {
      zh: 'OpenCode 控制台所在的源。',
      en: 'Origin of the OpenCode console.',
    },
    default: DEFAULTS.url.openCode,
    placeholder: DEFAULTS.url.openCode,
  },
  {
    key: KEYS.localSecret,
    kind: 'secret',
    label: { zh: 'VibeCafe API Key', en: 'VibeCafe API key' },
    description: {
      zh: 'VibeCafe 汇总接口的 Bearer Key。' + SECRET_HINT.zh,
      en: 'Bearer key of the VibeCafe summary API. ' + SECRET_HINT.en,
    },
    placeholder: 'sk-…',
  },
  {
    key: KEYS.localBaseUrl,
    kind: 'text',
    label: { zh: 'VibeCafe 基地址', en: 'VibeCafe base URL' },
    description: {
      zh: '汇总接口所在的源，默认官方地址；自建实例时改成自己的。',
      en: 'Origin of the summary API; the official one by default, change it for a self-hosted instance.',
    },
    default: DEFAULTS.url.local,
    placeholder: DEFAULTS.url.local,
  },
  {
    key: KEYS.commandCodeSecret,
    kind: 'secret',
    label: { zh: 'CommandCode 会话 Token', en: 'CommandCode session token' },
    description: {
      zh:
        'better-auth 会话 token；也可以粘贴整段 Cookie 头（形如 name=value，中间用分号分隔）。' +
        SECRET_HINT.zh,
      en:
        'The better-auth session token; a whole Cookie header (name=value pairs separated by semicolons) also works. ' +
        SECRET_HINT.en,
    },
    placeholder: 'session token',
  },
  {
    key: KEYS.commandCodeBaseUrl,
    kind: 'text',
    label: { zh: 'CommandCode 基地址', en: 'CommandCode base URL' },
    description: {
      zh: 'CommandCode 内部 Billing 接口所在的源。',
      en: 'Origin of the CommandCode internal billing endpoints.',
    },
    default: DEFAULTS.url.commandCode,
    placeholder: DEFAULTS.url.commandCode,
  },
];
