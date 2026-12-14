import type { SettingDef } from '../../src/engine/unit.js';

import { OPEN_PROBE_OPTIONS as OPTIONS } from './options.js';

export const OPEN_PROBE_SETTINGS: SettingDef[] = [
  {
    key: OPTIONS.prepare.key,
    kind: 'select',
    label: { zh: '打开会话前的准备', en: 'Work before a conversation opens' },
    description: {
      zh: 'deferred：先把会话订阅发出去，账号配置同步、任务提示与目录读取在后台补齐（旧工具的行为，打开更快）；inline：按官方顺序等这些都完成后再订阅（首帧数据更完整）。',
      en: 'deferred: send the subscription first and catch up on the account config sync, task hint and directory reads in the background (what the previous tool did, opens faster); inline: finish them before subscribing, as the client does (a more complete first frame).',
    },
    options: [
      {
        value: 'deferred',
        label: { zh: '后台补齐（打开更快）', en: 'Catch up in the background (faster)' },
      },
      {
        value: 'inline',
        label: { zh: '按官方顺序（首帧完整）', en: 'Official order (complete first frame)' },
      },
    ],
    default: OPTIONS.prepare.value,
  },
  {
    key: OPTIONS.registryDedup.key,
    kind: 'toggle',
    label: { zh: '跳过重复的注册表刷新', en: 'Skip repeated registry refreshes' },
    description: {
      zh: '同一个会话进程在时间窗内已经刷新过注册表时，不再重复刷新。启动后打开第一个会话通常能省下几秒。',
      en: 'Do not refresh the provider registry again when the same client refreshed it within the window. Opening the first conversation after startup usually saves several seconds.',
    },
    default: OPTIONS.registryDedup.value,
  },
  {
    key: OPTIONS.dedupWindowSeconds.key,
    kind: 'number',
    label: { zh: '去重时间窗（秒）', en: 'Refresh window (seconds)' },
    description: {
      zh: '同一个会话进程在这个时长内刷新过就算“刚刷过”。',
      en: 'A refresh of the same client this recent counts as just done.',
    },
    default: OPTIONS.dedupWindowSeconds.value,
    min: 0,
    max: OPTIONS.dedupWindowSeconds.max,
  },
  {
    key: OPTIONS.timingLog.key,
    kind: 'toggle',
    label: { zh: '记录打开耗时', en: 'Log open timings' },
    description: {
      zh: '把账号快照读取与会话打开的耗时分解写进应用日志（宿主进程日志），不落盘到别处。',
      en: 'Write the account snapshot read and the conversation open breakdown to the app log (host process log), nowhere else.',
    },
    default: OPTIONS.timingLog.value,
  },
];
