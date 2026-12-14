import type { Locale } from './protocol.js';

/** Every string the renderer shows. */
export interface Strings {
  buttonLabel: string;
  noTimeline: string;
  setStart: string;
  setEnd: string;
  exportFile: string;
  exportClipboard: string;
  cancel: string;
  startTag: string;
  endTag: string;
  rangeTooShort: string;
  preparing: string;
  cannotStart: string;
  canceling: string;
  exportFailed: (reason: string) => string;
  canceled: string;
  pickBounds: string;
  targetMissing: string;
}

/** Every string the main process shows or writes. */
export interface MainStrings {
  dialogTitle: string;
  pngFilter: string;
  untitled: string;
  noExportableArea: string;
  rangeTooShort: string;
  positionFailed: (requested: number, actual: number) => string;
  positionJumped: string;
  incomplete: (written: number, end: number) => string;
  tooTall: (rows: number, limit: number) => string;
  grewTooTall: string;
  nothingCaptured: string;
  emptyCapture: string;
  bitmapUnavailable: string;
  sizeChanged: string;
  encodeFailed: string;
  rendererGone: string;
  busy: string;
  disabled: string;
  /** Worded for the status pill, which the main process feeds during the capture. */
  exportFailed: (reason: string) => string;
  canceled: string;
  progress: (percent: number) => string;
  copied: string;
  saved: (name: string) => string;
}

const RENDERER: Record<Locale, Strings> = {
  zh: {
    buttonLabel: '导出长截图',
    noTimeline: '当前没有会话区域',
    setStart: '设起点',
    setEnd: '设终点',
    exportFile: '导出',
    exportClipboard: '导出至剪贴板',
    cancel: '取消',
    startTag: '起点',
    endTag: '终点',
    rangeTooShort: '选择范围太短',
    preparing: '正在准备长截图…',
    cannotStart: '无法启动导出',
    canceling: '正在取消…',
    exportFailed: (reason) => `导出失败：${reason}`,
    canceled: '已取消导出',
    pickBounds: '请先选择上下界',
    targetMissing: '没有可导出的会话区域',
  },
  en: {
    buttonLabel: 'Export long screenshot',
    noTimeline: 'There is no conversation to export here',
    setStart: 'Set start',
    setEnd: 'Set end',
    exportFile: 'Export',
    exportClipboard: 'Export to clipboard',
    cancel: 'Cancel',
    startTag: 'Start',
    endTag: 'End',
    rangeTooShort: 'The selected range is too short',
    preparing: 'Preparing the long screenshot…',
    cannotStart: 'Could not start the export',
    canceling: 'Canceling…',
    exportFailed: (reason) => `Export failed: ${reason}`,
    canceled: 'Export canceled',
    pickBounds: 'Set the top and bottom bound first',
    targetMissing: 'There is no conversation area to export',
  },
};

const MAIN: Record<Locale, MainStrings> = {
  zh: {
    dialogTitle: '导出长截图',
    pngFilter: 'PNG 图片',
    untitled: '会话',
    noExportableArea: '当前会话没有可导出的对话区域',
    rangeTooShort: '选择范围太短',
    positionFailed: (requested, actual) =>
      `滚动定位失败：请求 ${Math.round(requested)}，实际 ${Math.round(actual)}（导出中断）`,
    positionJumped: '滚动位置跳动，导出会缺失内容，请重试',
    incomplete: (written, end) =>
      `所选范围底部未能完整截取（已截到 ${Math.round(written * 100) / 100}/${Math.round(end)}），请重试或缩小选择范围`,
    tooTall: (rows, limit) => `所选范围渲染出 ${rows} 行（上限 ${limit}），请缩小选择范围`,
    grewTooTall: '所选范围在导出中变高，超出单张上限，请缩小选择范围',
    nothingCaptured: '没有截取到任何内容',
    emptyCapture: '截图为空',
    bitmapUnavailable: '截图位图不可用',
    sizeChanged: '窗口尺寸在导出过程中发生变化，已中止',
    encodeFailed: '图片编码失败',
    rendererGone: '页面在导出过程中没有响应',
    busy: '已有导出正在进行',
    disabled: '长截图导出已被关闭',
    exportFailed: (reason) => `导出失败：${reason}`,
    canceled: '已取消导出',
    progress: (percent) => `正在截取长截图… ${percent}%`,
    copied: '已复制到剪贴板',
    saved: (name) => `已保存 ${name}`,
  },
  en: {
    dialogTitle: 'Export long screenshot',
    pngFilter: 'PNG image',
    untitled: 'conversation',
    noExportableArea: 'This conversation has no area to export',
    rangeTooShort: 'The selected range is too short',
    positionFailed: (requested, actual) =>
      `could not scroll to the requested position (${Math.round(requested)} requested, ${Math.round(actual)} reached); export stopped`,
    positionJumped: 'The scroll position jumped; the export would miss content. Try again',
    incomplete: (written, end) =>
      `the bottom of the range could not be captured (${Math.round(written * 100) / 100}/${Math.round(end)}). Try again or select a smaller range`,
    tooTall: (rows, limit) => `the range renders to ${rows} rows (limit ${limit}); select a smaller range`,
    grewTooTall:
      'The range grew taller during the export and passed the single-image limit; select a smaller range',
    nothingCaptured: 'Nothing was captured',
    emptyCapture: 'The capture came back empty',
    bitmapUnavailable: 'The capture has no usable bitmap',
    sizeChanged: 'The window changed size during the export; stopped',
    encodeFailed: 'The image could not be encoded',
    rendererGone: 'The page stopped answering during the export',
    busy: 'An export is already running',
    disabled: 'The long screenshot export is switched off',
    exportFailed: (reason) => `Export failed: ${reason}`,
    canceled: 'Export canceled',
    progress: (percent) => `Capturing the long screenshot… ${percent}%`,
    copied: 'Copied to the clipboard',
    saved: (name) => `Saved ${name}`,
  },
};

export function stringsFor(locale: Locale): Strings {
  return RENDERER[locale];
}

export function mainStringsFor(locale: Locale): MainStrings {
  return MAIN[locale];
}
