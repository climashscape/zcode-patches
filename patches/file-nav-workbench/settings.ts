import type { SettingDef } from '../../src/engine/unit.js';

export const SETTING_KEYS = {
  historyLimit: 'file-nav-workbench.historyLimit',
  sidePaneDefaultPercent: 'file-nav-workbench.sidePaneDefaultPercent',
  persistWorkspaceState: 'file-nav-workbench.persistWorkspaceState',
  previewLineNumbers: 'file-nav-workbench.previewLineNumbers',
  previewHighlightCurrentLine: 'file-nav-workbench.previewHighlightCurrentLine',
  previewWrapLines: 'file-nav-workbench.previewWrapLines',
  quickOpenLimit: 'file-nav-workbench.quickOpenLimit',
} as const;

/** Defaults shared by the unit definition, the runtime helpers and fixtures. */
export const SETTING_DEFAULTS = {
  historyLimit: 50,
  sidePaneDefaultPercent: 45,
  persistWorkspaceState: true,
  previewLineNumbers: true,
  previewHighlightCurrentLine: true,
  previewWrapLines: true,
  quickOpenLimit: 50,
} as const;

export const FILE_NAV_WORKBENCH_SETTINGS: SettingDef[] = [
  {
    key: SETTING_KEYS.historyLimit,
    kind: 'number',
    label: { zh: '导航历史上限', en: 'Navigation history limit' },
    description: {
      zh: '每个工作区保留的 Back/Forward 导航历史条数，最多 50 条。',
      en: 'Number of Back/Forward entries kept per workspace, capped at 50.',
    },
    default: SETTING_DEFAULTS.historyLimit,
    min: 1,
    max: 50,
  },
  {
    key: SETTING_KEYS.sidePaneDefaultPercent,
    kind: 'number',
    label: { zh: '右侧面板默认宽度', en: 'Side pane default width' },
    description: {
      zh: '没有保存过布局时，右侧面板占工作区宽度的百分比。',
      en: 'Percentage of the workspace body taken by the right side pane when no layout is saved.',
    },
    default: SETTING_DEFAULTS.sidePaneDefaultPercent,
    min: 25,
    max: 70,
  },
  {
    key: SETTING_KEYS.persistWorkspaceState,
    kind: 'toggle',
    label: { zh: '按工作区持久化状态', en: 'Persist workspace state' },
    description: {
      zh: '跨重开与重启保存打开标签、固定标签、历史和面板宽度；目录展开状态始终不保存。',
      en: 'Persist open and pinned tabs, history and panel width across reloads; directory expansion is never saved.',
    },
    default: SETTING_DEFAULTS.persistWorkspaceState,
  },
  {
    key: SETTING_KEYS.previewLineNumbers,
    kind: 'toggle',
    label: { zh: '预览显示行号', en: 'Show line numbers in preview' },
    description: {
      zh: '文件导航工作台的只读预览始终显示行号。',
      en: 'Always show line numbers in the file navigation preview.',
    },
    default: SETTING_DEFAULTS.previewLineNumbers,
  },
  {
    key: SETTING_KEYS.previewHighlightCurrentLine,
    kind: 'toggle',
    label: { zh: '预览高亮当前行', en: 'Highlight current line in preview' },
    description: {
      zh: '在代码预览中点选行时高亮当前行。',
      en: 'Highlight the active line when selecting text in the code preview.',
    },
    default: SETTING_DEFAULTS.previewHighlightCurrentLine,
  },
  {
    key: SETTING_KEYS.previewWrapLines,
    kind: 'toggle',
    label: { zh: '预览自动换行', en: 'Wrap preview lines' },
    description: {
      zh: '默认开启长行自动换行，仍可在宿主 Open 菜单中临时切换。',
      en: 'Wrap long lines by default; the host Open menu can still override it for the session.',
    },
    default: SETTING_DEFAULTS.previewWrapLines,
  },
  {
    key: SETTING_KEYS.quickOpenLimit,
    kind: 'number',
    label: { zh: 'Quick Open 结果数', en: 'Quick Open result limit' },
    description: {
      zh: 'Quick Open 列表最多展示的文件条目数。',
      en: 'Maximum number of file entries shown by Quick Open.',
    },
    default: SETTING_DEFAULTS.quickOpenLimit,
    min: 10,
    max: 200,
  },
];
