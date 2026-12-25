import type { SettingDef } from '../../src/engine/unit.js';

import { QUICK_ACTION_OFFSETS } from './offsets.js';

const LABELS = [
  { zh: '快捷按钮距顶', en: 'Quick actions: top' },
  { zh: '新建任务距左', en: 'New task: left' },
  { zh: '新建任务宽度', en: 'New task: width' },
  { zh: '自动化距左', en: 'Automations: left' },
  { zh: '插件市场距左', en: 'Plugin store: left' },
  { zh: '启动台距左', en: 'Launchpad: left' },
] as const;

const MAXIMA = [96, 400, 200, 500, 600, 700] as const;

/** One pixel setting per quick-action offset; the fallback is the shipped value. */
export const SIDEBAR_SETTINGS: SettingDef[] = QUICK_ACTION_OFFSETS.map(({ key, fallback }, index) => ({
  key,
  kind: 'number',
  label: LABELS[index]!,
  default: fallback,
  min: 0,
  max: MAXIMA[index]!,
}));
