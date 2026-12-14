/** Setting keys and declared defaults; payloads must read each default from here so the two never drift. */

export const KEYS = {
  exportToFile: 'longshot.exportToFile',
  exportToClipboard: 'longshot.exportToClipboard',
  saveDirectory: 'longshot.saveDirectory',
  fileNamePrefix: 'longshot.fileNamePrefix',
  fileNameMaxLength: 'longshot.fileNameMaxLength',
  minRangePx: 'longshot.minRangePx',
  maxRows: 'longshot.maxRows',
  overlapRatio: 'longshot.overlapRatio',
  overlapMinPx: 'longshot.overlapMinPx',
  overlapMaxPx: 'longshot.overlapMaxPx',
  settleTimeoutMs: 'longshot.settleTimeoutMs',
  rescanMs: 'longshot.rescanMs',
  doneToastMs: 'longshot.doneToastMs',
  failToastMs: 'longshot.failToastMs',
  infoToastMs: 'longshot.infoToastMs',
  callTimeoutMs: 'longshot.callTimeoutMs',
} as const;

export const DEFAULTS = {
  exportToFile: true,
  exportToClipboard: true,
  saveDirectory: '',
  fileNamePrefix: 'ZCode-',
  fileNameMaxLength: 80,
  minRangePx: 16,
  maxRows: 30000,
  overlapRatio: 0.06,
  overlapMinPx: 8,
  overlapMaxPx: 32,
  settleTimeoutMs: 3000,
  rescanMs: 10000,
  doneToastMs: 4500,
  failToastMs: 8000,
  infoToastMs: 2500,
  callTimeoutMs: 30000,
} as const;
