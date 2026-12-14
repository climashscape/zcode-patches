import { RendererGone } from './link.js';
import type { CaptureRequest, Method, PrepareInfo, ScrollInfo } from './protocol.js';
import { RowStitcher, overlapOf, planSegments, type Bitmap, type Rect } from './stitch.js';
import type { MainStrings } from './strings.js';

export interface CaptureLimits {
  maxRows: number;
  /** A range shorter than this is refused before anything is captured. */
  minRangePx: number;
  overlap: { ratio: number; minPx: number; maxPx: number };
}

/**
 * Everything the capture needs from Electron and the file system, injected so
 * the driver runs the same against fakes in a test.
 */
export interface CaptureEnv {
  strings: MainStrings;
  limits: CaptureLimits;
  /** Device pixels per CSS pixel of the page; the capture rectangle is given in device pixels. */
  zoom: number;
  /** Ask where to save; `null` when the user backs out. */
  chooseFile(): Promise<string | null>;
  /** The visible frame of the page, or `null` when the capture came back empty. */
  capture(rect: Rect): Promise<Bitmap | null>;
  encode(image: Bitmap): Uint8Array;
  writeFile(path: string, bytes: Uint8Array): void;
  removeFile(path: string): void;
  baseName(path: string): string;
  copyToClipboard(png: Uint8Array): Promise<void>;
  call<T>(method: Method, ...args: unknown[]): Promise<T>;
  notify(method: 'progress' | 'done' | 'fail' | 'dismiss', ...args: unknown[]): void;
  log(message: string): void;
}

/** Thrown for every failure the capture reports; `canceled` tells a user cancel from a real error. */
export class CaptureAbort extends Error {
  constructor(
    message: string,
    readonly canceled: boolean,
  ) {
    super(message);
  }
}

/** Below this the page area is too small to hold a conversation worth exporting. */
const MIN_RECT_WIDTH_PX = 40;
const MIN_VIEW_HEIGHT_PX = 20;
/** The scroll position may differ from the requested one by this much before the export gives up. */
const POSITION_SLACK_PX = 2;
/** Rows within this distance of the end of the range count as reached. */
const BOUND_SLACK_PX = 0.5;

/**
 * Capture the selected range of the conversation frame by frame, stitch the
 * frames into one image and save it to a file or copy it to the clipboard.
 * Never throws: every outcome is reported to the page through `notify`.
 */
export async function runCapture(env: CaptureEnv, request: CaptureRequest): Promise<void> {
  const { strings: s } = env;
  const toClipboard = request.to === 'clipboard';
  const started = Date.now();
  env.log(`start scope=${request.scope} to=${request.to}`);
  try {
    const filePath = toClipboard ? null : await env.chooseFile();
    if (!toClipboard && filePath === null) {
      env.notify('dismiss');
      env.log('canceled at save dialog');
      return;
    }
    const png = await stitch(env, request);
    if (filePath === null) {
      await env.copyToClipboard(png);
      env.log(`clipboard ms=${Date.now() - started} bytes=${png.length}`);
      env.notify('done', s.copied);
      return;
    }
    try {
      env.writeFile(filePath, png);
    } catch (error) {
      env.removeFile(filePath);
      throw error;
    }
    env.log(`saved ${filePath} ms=${Date.now() - started} bytes=${png.length}`);
    env.notify('done', s.saved(env.baseName(filePath)));
  } catch (error) {
    const canceled = error instanceof CaptureAbort && error.canceled;
    env.log(`failed canceled=${canceled} ${error instanceof Error ? String(error.stack) : String(error)}`);
    if (canceled) env.notify('fail', s.canceled);
    else env.notify('fail', s.exportFailed(messageOf(error, s)));
  }
}

async function stitch(env: CaptureEnv, request: CaptureRequest): Promise<Uint8Array> {
  const { strings: s, limits } = env;
  const info = await env.call<PrepareInfo>('prepare', request.scope);
  if (!info || !info.rect || info.rect.width < MIN_RECT_WIDTH_PX || info.clientHeight < MIN_VIEW_HEIGHT_PX) {
    throw new CaptureAbort(s.noExportableArea, false);
  }
  const cap = scaleRect(info.rect, env.zoom);
  const viewCss = Math.max(1, info.clientHeight);
  const totalCss = Math.max(0, info.scrollHeight);
  const rangeStart = clamp(Number(info.rangeStart) || 0, 0, totalCss);
  const rangeEnd = clamp(Number(info.rangeEnd) || 0, rangeStart, totalCss);
  const span = Math.max(0, rangeEnd - rangeStart);
  if (span < limits.minRangePx) throw new CaptureAbort(s.rangeTooShort, false);
  // An absolute or fixed composer covers the last strip of content, so the end
  // of the range may be unreachable. prepare() reports the measured maximum.
  const maxScrollTop = Math.max(
    0,
    Number.isFinite(info.maxScrollTop)
      ? info.maxScrollTop
      : totalCss + info.dockHeight - viewCss - info.dockOverlay,
  );
  const { targets } = planSegments({
    view: viewCss,
    rangeStart,
    rangeEnd,
    maxScrollTop,
    overlap: limits.overlap,
  });
  env.log(
    `metrics range=${Math.round(rangeStart)}..${Math.round(rangeEnd)} span=${Math.round(span)} view=${Math.round(viewCss)} dock=${info.dockHeight}/${info.dockOverlay} maxTop=${Math.round(maxScrollTop)} overlap=${overlapOf(limits.overlap, viewCss)} segs=${targets.length} rect=${cap.width}x${cap.height}`,
  );

  let frameBytes = 0;
  let pixelsPerCss = 1;
  let stitcher: RowStitcher | undefined;
  let writtenCss = rangeStart;
  for (const [index, target] of targets.entries()) {
    if (await env.call<boolean>('isCanceled')) throw new CaptureAbort(s.canceled, true);
    const scrolled = await env.call<ScrollInfo>('scrollTo', target);
    if (!scrolled || typeof scrolled.scrollTop !== 'number') {
      throw new CaptureAbort(s.positionFailed(target, scrolled?.scrollTop ?? 0), false);
    }
    const frame = await env.capture(cap);
    if (!frame) throw new CaptureAbort(s.emptyCapture, false);
    if (!stitcher) {
      frameBytes = frame.data.length;
      pixelsPerCss = frame.height / viewCss;
      const rows = Math.round(span * pixelsPerCss);
      if (rows > limits.maxRows) throw new CaptureAbort(s.tooTall(rows, limits.maxRows), false);
      stitcher = new RowStitcher(frame.width, limits.maxRows);
    } else if (frame.data.length !== frameBytes || frame.width !== stitcher.width) {
      throw new CaptureAbort(s.sizeChanged, false);
    }
    const actual = Math.max(0, Number(scrolled.scrollTop) || 0);
    // The expected position is the request clamped to what the timeline could
    // reach, measured after the scroll settled.
    const reachable = Number.isFinite(scrolled.maxScrollTop) ? scrolled.maxScrollTop : maxScrollTop;
    const expected = Math.min(Math.max(target, 0), Math.max(0, reachable));
    if (Math.abs(actual - expected) > POSITION_SLACK_PX) {
      // Continuing would splice the wrong content into the selected bounds.
      throw new CaptureAbort(s.positionFailed(target, actual), false);
    }
    if (actual > writtenCss + BOUND_SLACK_PX) {
      // The skipped strip is not in this frame and cannot be recovered.
      throw new CaptureAbort(s.positionJumped, false);
    }
    const contentNow = Math.max(0, Number(scrolled.scrollHeight) || 0) - (Number(info.dockHeight) || 0);
    const endCss = Math.min(rangeEnd, contentNow);
    const fromCss = Math.max(0, writtenCss - actual);
    const untilCss = Math.min(viewCss, endCss - actual);
    if (untilCss > fromCss + 0.01) {
      const added = stitcher.append(
        frame,
        Math.round(fromCss * pixelsPerCss),
        Math.round(untilCss * pixelsPerCss),
      );
      // The range grew taller while it was captured and passed the single-image limit.
      if (added < 0) throw new CaptureAbort(s.grewTooTall, false);
      writtenCss = actual + untilCss;
      const percent = span > 0 ? Math.min(100, Math.round(((writtenCss - rangeStart) / span) * 100)) : 100;
      env.notify('progress', s.progress(percent), percent);
      env.log(
        `seg ${index + 1}/${targets.length} req=${Math.round(target)} actual=${round2(actual)} written=${round2(writtenCss)}`,
      );
    }
    if (actual + viewCss >= endCss - BOUND_SLACK_PX) break;
  }
  // The image has to reach the selected bottom bound; otherwise the bottom was
  // unreachable or the content changed height mid-export.
  if (writtenCss < rangeEnd - 1) {
    throw new CaptureAbort(s.incomplete(round2(writtenCss), rangeEnd), false);
  }
  if (!stitcher || stitcher.rowCount === 0) throw new CaptureAbort(s.nothingCaptured, false);
  return env.encode(stitcher.image());
}

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const round2 = (value: number): number => Math.round(value * 100) / 100;

function scaleRect(rect: Rect, zoom: number): Rect {
  return {
    x: Math.max(0, Math.round(rect.x * zoom)),
    y: Math.max(0, Math.round(rect.y * zoom)),
    width: Math.max(1, Math.round(rect.width * zoom)),
    height: Math.max(1, Math.round(rect.height * zoom)),
  };
}

/** Keep the wording of errors that were made for the user; the page's own errors already carry it. */
function messageOf(error: unknown, s: MainStrings): string {
  if (error instanceof RendererGone) return s.rendererGone;
  return error instanceof Error && error.message ? error.message : String(error);
}
