import type { SettingDef } from '../../src/engine/unit.js';

export const SETTING_KEYS = {
  persistWorkspaceState: 'file-nav-workbench.persistWorkspaceState',
  previewLineNumbers: 'file-nav-workbench.previewLineNumbers',
  previewHighlightCurrentLine: 'file-nav-workbench.previewHighlightCurrentLine',
  previewWrapLines: 'file-nav-workbench.previewWrapLines',
  quickOpenLimit: 'file-nav-workbench.quickOpenLimit',
} as const;

/** Defaults shared by the unit definition, the runtime helpers and fixtures. */
export const SETTING_DEFAULTS = {
  persistWorkspaceState: true,
  previewLineNumbers: true,
  previewHighlightCurrentLine: true,
  previewWrapLines: true,
  quickOpenLimit: 50,
} as const;

export const FILE_NAV_WORKBENCH_SETTINGS: SettingDef[] = [
  {
    key: SETTING_KEYS.persistWorkspaceState,
    kind: 'toggle',
    label: { zh: '按工作区持久化状态', en: 'Persist workspace state' },
    description: {
      zh: '跨重开与重启保存打开标签与固定标签；目录展开状态与宽度始终不保存。',
      en: 'Persist open and pinned tabs across reloads; directory expansion state and width are never saved.',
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
