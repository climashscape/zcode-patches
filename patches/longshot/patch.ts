import { fail } from '../../src/engine/errors.js';
import {
  MAIN,
  PRELOAD,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
  type SettingDef,
} from '../../src/engine/unit.js';
import { checkHooks } from './hooks.js';
import { DEFAULTS } from './payload/settings.js';
import styles from './styles.css.js';

const SETTINGS: SettingDef[] = [
  {
    key: 'longshot.exportToFile',
    kind: 'toggle',
    label: { zh: '导出到文件', en: 'Export to file' },
    description: {
      zh: '选择工具条上显示「导出」，存成 PNG。',
      en: 'Shows "Export" on the toolbar and saves a PNG.',
    },
    default: DEFAULTS.exportToFile,
  },
  {
    key: 'longshot.exportToClipboard',
    kind: 'toggle',
    label: { zh: '导出至剪贴板', en: 'Export to clipboard' },
    description: {
      zh: '选择工具条上显示「导出至剪贴板」。',
      en: 'Shows "Export to clipboard" on the toolbar.',
    },
    default: DEFAULTS.exportToClipboard,
  },
  {
    key: 'longshot.saveDirectory',
    kind: 'path',
    label: { zh: '保存目录', en: 'Save directory' },
    description: {
      zh: '保存对话框打开的目录。留空用系统「图片」目录。',
      en: 'The directory the save dialog opens in. Empty means the system Pictures folder.',
    },
    default: DEFAULTS.saveDirectory,
  },
  {
    key: 'longshot.fileNamePrefix',
    kind: 'text',
    label: { zh: '文件名前缀', en: 'File name prefix' },
    default: DEFAULTS.fileNamePrefix,
  },
  {
    key: 'longshot.fileNameMaxLength',
    kind: 'number',
    label: { zh: '文件名每段最长字符', en: 'Longest part of the file name' },
    min: 8,
    max: 255,
    default: DEFAULTS.fileNameMaxLength,
  },
  {
    key: 'longshot.minRangePx',
    kind: 'number',
    label: { zh: '最短可选范围', en: 'Shortest selectable range' },
    description: {
      zh: '低于这个高度（像素）的选区不予导出。',
      en: 'Ranges shorter than this many pixels are refused.',
    },
    min: 1,
    max: 2000,
    default: DEFAULTS.minRangePx,
  },
  {
    key: 'longshot.maxRows',
    kind: 'number',
    label: { zh: '单张图行数上限', en: 'Row limit of one image' },
    description: {
      zh: '所选范围渲染出的像素行数超过它就中止，避免占满内存。',
      en: 'The export stops when the range renders to more pixel rows than this, so memory stays bounded.',
    },
    min: 1000,
    max: 200000,
    default: DEFAULTS.maxRows,
  },
  {
    key: 'longshot.overlapRatio',
    kind: 'number',
    label: { zh: '相邻截图重叠比例', en: 'Overlap between frames' },
    description: {
      zh: '每段截图与下一段重叠的行数，按可视高度的 proportion 计，再受上下限约束。',
      en: 'Rows shared by neighbouring frames, as a share of the visible height, bounded by the two limits below.',
    },
    min: 0,
    max: 0.5,
    default: DEFAULTS.overlapRatio,
  },
  {
    key: 'longshot.overlapMinPx',
    kind: 'number',
    label: { zh: '重叠下限', en: 'Overlap lower bound' },
    min: 0,
    max: 256,
    default: DEFAULTS.overlapMinPx,
  },
  {
    key: 'longshot.overlapMaxPx',
    kind: 'number',
    label: { zh: '重叠上限', en: 'Overlap upper bound' },
    min: 0,
    max: 1024,
    default: DEFAULTS.overlapMaxPx,
  },
  {
    key: 'longshot.settleTimeoutMs',
    kind: 'number',
    label: { zh: '等待布局稳定', en: 'Layout settle timeout' },
    description: {
      zh: '每段截图前等内容高度不再变化的最长时间。',
      en: 'How long each frame waits for the content height to stop changing.',
    },
    min: 200,
    max: 30000,
    default: DEFAULTS.settleTimeoutMs,
  },
  {
    key: 'longshot.rescanMs',
    kind: 'number',
    label: { zh: '界面巡检间隔', en: 'Interface rescan interval' },
    description: {
      zh: '隔多久再找一次会话标题栏并补上导出按钮。',
      en: 'How often the page is searched again for conversation headers missing the export button.',
    },
    min: 1000,
    max: 300000,
    default: DEFAULTS.rescanMs,
  },
  {
    key: 'longshot.doneToastMs',
    kind: 'number',
    label: { zh: '完成提示停留', en: 'Done notice' },
    min: 500,
    max: 60000,
    default: DEFAULTS.doneToastMs,
  },
  {
    key: 'longshot.failToastMs',
    kind: 'number',
    label: { zh: '失败提示停留', en: 'Failure notice' },
    min: 500,
    max: 60000,
    default: DEFAULTS.failToastMs,
  },
  {
    key: 'longshot.infoToastMs',
    kind: 'number',
    label: { zh: '普通提示停留', en: 'Short notice' },
    min: 500,
    max: 60000,
    default: DEFAULTS.infoToastMs,
  },
  {
    key: 'longshot.callTimeoutMs',
    kind: 'number',
    label: { zh: '页面响应超时', en: 'Page response timeout' },
    description: {
      zh: '主进程等页面完成一步的最长时间，超过即按导出失败处理。',
      en: 'How long the main process waits for the page to finish a step before the export fails.',
    },
    min: 1000,
    max: 300000,
    default: DEFAULTS.callTimeoutMs,
  },
];

/**
 * Long screenshot export of a conversation. A camera button appears in the
 * conversation header; it opens a toolbar to mark a start and an end bound,
 * and the main process then scrolls the timeline frame by frame, captures it
 * and stitches the frames into one PNG for a file or the clipboard.
 */
export const longshot: PatchUnit = {
  id: 'longshot',
  title: { zh: '会话导出长截图', en: 'Long screenshot of a conversation' },
  description: {
    zh: '会话标题栏（含独立小窗标题栏）多一个相机按钮：选好起点和终点后，把这段对话滚动截取并拼成一张长图，存成 PNG 或复制到剪贴板。输入区、轮次导航和滚动条不会出现在图里。',
    en: 'Adds a camera button to the conversation header and the detached window titlebar. After marking a start and an end bound, that part of the conversation is captured frame by frame and stitched into one PNG, saved to a file or copied to the clipboard. The composer, the turn navigator and the scrollbar are left out of the image.',
  },
  targets: [MAIN, PRELOAD, RENDERER_JS],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: SETTINGS,
  apply(ctx: PatchContext): void {
    ctx.appendCss(styles);
    // The payload finds the timeline through test ids and data attributes; stop
    // here, before anything is injected, when the client no longer carries them.
    checkHooks(ctx.text(ctx.findEntry(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/)));
    ctx.appendPayload(ctx.findEntry(/^\/out\/renderer\/assets\/styles-[\w-]+\.js$/), 'renderer');
    const preload = ctx.findEntry(/^\/out\/preload\/index\.(?:cjs|js)$/);
    if (/\b(?:const|let|var|function)\s+require\b/.test(ctx.text(preload))) {
      return fail('symbol-ambiguous', 'the preload bundle shadows require; the bridge cannot load electron');
    }
    ctx.appendPayload(preload, 'preload', { host: { electron: 'require("electron")' } });
    const main = ctx.findEntry(/^\/out\/main\/index\.js$/);
    const createRequire = ctx.symbols(main).importedLocals('createRequire')[0];
    if (!createRequire) return fail('symbol-missing', 'the main bundle does not import createRequire');
    ctx.appendPayload(main, 'main', { host: { require: `${createRequire}(import.meta.url)` } });
  },
};
