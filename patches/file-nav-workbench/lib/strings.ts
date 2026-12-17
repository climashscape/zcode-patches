export type WorkbenchLocale = 'zh' | 'en';

const ZH = {
  back: '后退',
  forward: '前进',
  history: '导航历史',
  historyCount: '导航历史（{count}）',
  historyEmpty: '暂无导航历史',
  reveal: '定位当前文件',
  collapseAll: '折叠全部目录',
  quickOpen: '快速打开文件',
  quickOpenPlaceholder: '输入文件名或路径搜索',
  recent: '最近打开',
  allFiles: '全部文件',
  loadingFiles: '正在加载工作区文件…',
  loadFailed: '读取工作区文件索引失败',
  noFiles: '没有匹配的文件',
  openPreview: '预览打开',
  openPinned: '固定打开',
  close: '关闭',
  pin: '固定标签',
  unpin: '取消固定',
  closeTab: '关闭标签',
  openFiles: '打开的文件',
  previewTab: '临时预览',
  pinnedTab: '已固定标签',
  readOnly: '只读',
  plainText: '纯文本',
  historyHint: '完整导航历史',
  quickOpenHint: '↑↓ 选择 · Enter 预览打开 · Ctrl/Cmd+Enter 固定打开 · Esc 关闭',
  directoryResize: '调整目录宽度',
} as const;

const EN: Record<keyof typeof ZH, string> = {
  back: 'Back',
  forward: 'Forward',
  history: 'Navigation history',
  historyCount: 'Navigation history ({count})',
  historyEmpty: 'No navigation history',
  reveal: 'Reveal active file',
  collapseAll: 'Collapse all directories',
  quickOpen: 'Quick open file',
  quickOpenPlaceholder: 'Search by file name or path',
  recent: 'Recent',
  allFiles: 'All files',
  loadingFiles: 'Loading workspace files…',
  loadFailed: 'Failed to load the workspace file index',
  noFiles: 'No matching files',
  openPreview: 'Open preview',
  openPinned: 'Open pinned',
  close: 'Close',
  pin: 'Pin tab',
  unpin: 'Unpin tab',
  closeTab: 'Close tab',
  openFiles: 'Open files',
  previewTab: 'Preview tab',
  pinnedTab: 'Pinned tab',
  readOnly: 'Read only',
  plainText: 'Plain Text',
  historyHint: 'Full navigation history',
  quickOpenHint: '↑↓ Select · Enter preview · Ctrl/Cmd+Enter pinned · Esc close',
  directoryResize: 'Resize directory',
};

export interface WorkbenchStrings {
  back: string;
  forward: string;
  history: string;
  historyCount: (count: number) => string;
  historyEmpty: string;
  reveal: string;
  collapseAll: string;
  quickOpen: string;
  quickOpenPlaceholder: string;
  recent: string;
  allFiles: string;
  loadingFiles: string;
  loadFailed: string;
  noFiles: string;
  openPreview: string;
  openPinned: string;
  close: string;
  pin: string;
  unpin: string;
  closeTab: string;
  openFiles: string;
  previewTab: string;
  pinnedTab: string;
  readOnly: string;
  plainText: string;
  historyHint: string;
  quickOpenHint: string;
  directoryResize: string;
}

export function pickLocale(localeHint?: string | null): WorkbenchLocale {
  let hint = localeHint?.trim();
  if (!hint && typeof document !== 'undefined') hint = document.documentElement.lang;
  if (!hint && typeof navigator !== 'undefined') hint = navigator.language;
  return hint?.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

const LANGUAGE_BY_CODE: Record<string, keyof typeof ZH> = {
  'Plain Text': 'plainText',
};

export function stringsFor(locale: WorkbenchLocale): WorkbenchStrings {
  const source = locale === 'zh' ? ZH : EN;
  return {
    ...source,
    historyCount: (count) => source.historyCount.replace('{count}', String(count)),
  };
}

export function localizedLanguage(language: string, strings: WorkbenchStrings): string {
  const key = LANGUAGE_BY_CODE[language];
  if (!key) return language;
  const value = strings[key];
  return typeof value === 'string' ? value : language;
}
