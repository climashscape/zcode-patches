import type { LocalizedText } from '../../src/engine/unit.js';

export const USAGE_ID = 'usage';

/** Every setting key this unit reads; the secret keys are read only through `RuntimeApi.secret`. */
export const KEYS = {
  interval: 'usage.interval',
  timeout: 'usage.timeout',
  position: 'usage.position',
  channelStartPlan: 'usage.channel.startPlan',
  channelOpenCode: 'usage.channel.opencode',
  channelLocal: 'usage.channel.local',
  channelCommandCode: 'usage.channel.commandcode',
  startPlanSecret: 'usage.startPlan.token',
  startPlanBaseUrl: 'usage.startPlan.baseUrl',
  startPlanDeviceMid: 'usage.startPlan.deviceMid',
  openCodeSecret: 'usage.opencode.cookie',
  openCodeOrgId: 'usage.opencode.orgId',
  openCodeBaseUrl: 'usage.opencode.baseUrl',
  localSecret: 'usage.local.apiKey',
  localBaseUrl: 'usage.local.baseUrl',
  commandCodeSecret: 'usage.commandcode.sessionToken',
  commandCodeBaseUrl: 'usage.commandcode.baseUrl',
} as const;

export type Position = 'composer' | 'floating';

export const POSITION_OPTIONS: ReadonlyArray<{ value: Position; label: LocalizedText }> = [
  { value: 'composer', label: { zh: '输入栏上方（状态胶囊）', en: 'Above the composer (status capsule)' } },
  { value: 'floating', label: { zh: '右下角悬浮按钮', en: 'Floating button (bottom right)' } },
];

/** Defaults doubled as the fallbacks payloads use when no runtime is installed. */
export const DEFAULTS = {
  interval: 60,
  timeout: 15000,
  position: 'composer' as Position,
  channel: {
    startPlan: true,
    openCode: true,
    local: true,
    commandCode: true,
  },
  url: {
    startPlan: 'https://zcode.z.ai',
    openCode: 'https://opencode.ai',
    local: 'https://vibecafe.ai',
    commandCode: 'https://api.commandcode.ai',
  },
} as const;

export const LIMITS = {
  interval: { min: 15, max: 3600 },
  timeout: { min: 1000, max: 120000 },
} as const;
