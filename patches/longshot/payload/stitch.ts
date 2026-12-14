/**
 * Turning captured frames into one tall image. Pure code over numbers and byte
 * arrays, so it runs the same in the main process and in a test.
 */

/** A raw bitmap as Electron's `toBitmap` returns it: BGRA, 4 bytes per pixel, row-major. */
export interface Bitmap {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The scroll positions to capture, in CSS pixels from the top of the content. */
export interface SegmentPlan {
  targets: number[];
}

export interface PlanInput {
  /** Height of the visible content area, CSS pixels. */
  view: number;
  rangeStart: number;
  rangeEnd: number;
  /** The largest scrollTop the timeline can actually reach. */
  maxScrollTop: number;
  overlap: { ratio: number; minPx: number; maxPx: number };
}

/** How many neighbouring frames overlap so that no row falls between two captures. */
export const overlapOf = (input: PlanInput['overlap'], view: number): number =>
  Math.min(input.maxPx, Math.max(input.minPx, Math.round(view * input.ratio)));

/**
 * Walk the range top-down in viewport-sized steps. The last position is pulled
 * back to the one that still shows the end of the range, because an absolutely
 * positioned composer can keep the last strip of content out of reach.
 */
export function planSegments(input: PlanInput): SegmentPlan {
  const span = Math.max(0, input.rangeEnd - input.rangeStart);
  const step = Math.max(1, input.view - overlapOf(input.overlap, input.view));
  const lastStart = Math.min(Math.max(input.rangeStart, input.rangeEnd - input.view), input.maxScrollTop);
  if (span <= input.view) return { targets: [Math.min(input.rangeStart, input.maxScrollTop)] };
  const targets: number[] = [];
  for (let y = input.rangeStart; y < input.rangeEnd; y += step) {
    const target = Math.min(y, lastStart);
    if (targets.length > 0 && target <= targets[targets.length - 1]!) break;
    targets.push(target);
    if (target >= lastStart) break;
  }
  return { targets };
}

/**
 * `capturePage` returns a bitmap of the requested rectangle but not its pixel
 * size, so the width is recovered from the byte count and the aspect ratio.
 */
export function pixelSize(byteLength: number, rect: Rect): { width: number; height: number } {
  const pixels = byteLength / 4;
  const ratio = rect.width / rect.height;
  const guess = Math.max(1, Math.round(Math.sqrt(pixels * ratio)));
  for (let distance = 0; distance <= 3; distance += 1) {
    for (const width of distance > 0 ? [guess - distance, guess + distance] : [guess]) {
      if (width > 0 && pixels % width === 0) {
        const height = pixels / width;
        if (Math.abs(width / height - ratio) < 0.05) return { width, height };
      }
    }
  }
  return { width: guess, height: Math.round(pixels / guess) };
}

/** Stack the usable rows of successive frames into one tall bitmap. */
export class RowStitcher {
  private rows = 0;
  private readonly buffer: Uint8Array;

  constructor(
    readonly width: number,
    readonly maxRows: number,
  ) {
    this.buffer = new Uint8Array(width * maxRows * 4);
  }

  get rowCount(): number {
    return this.rows;
  }

  /** Add rows `top` (inclusive) to `bottom` (exclusive) of `frame`. */
  append(frame: Bitmap, top: number, bottom: number): number {
    const first = Math.max(0, top);
    const last = Math.min(frame.height, bottom);
    const count = Math.max(0, last - first);
    if (this.rows + count > this.maxRows) return -1;
    this.buffer.set(
      frame.data.subarray(first * this.width * 4, last * this.width * 4),
      this.rows * this.width * 4,
    );
    this.rows += count;
    return count;
  }

  /** Everything appended so far. */
  image(): Bitmap {
    return {
      width: this.width,
      height: this.rows,
      data: this.buffer.subarray(0, this.rows * this.width * 4),
    };
  }
}
