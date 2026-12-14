/**
 * Minimal PNG codec and resampler with no environment dependency. Inflation
 * and deflation are injected, so the same code runs in the main process via
 * node:zlib and in tests via any implementation.
 */
export interface Raster {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, row-major. */
  data: Uint8ClampedArray;
}

export interface Zlib {
  inflate(bytes: Uint8Array): Uint8Array;
  deflate(bytes: Uint8Array, level: number): Uint8Array;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function decodePng(bytes: Uint8Array, zlib: Zlib): Raster {
  for (let index = 0; index < SIGNATURE.length; index += 1) {
    if (bytes[index] !== SIGNATURE[index]) throw new Error('not a PNG: bad signature');
  }
  let width = 0;
  let height = 0;
  let channels = 0;
  let started = false;
  const idat: Uint8Array[] = [];
  let palette: Uint8Array | undefined;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 12);
    const length = view.getUint32(0);
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!,
    );
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (offset + 12 + length > bytes.length)
      throw new Error(`PNG chunk ${type} runs past the end of the file`);
    if (!started && type !== 'IHDR') throw new Error('PNG does not start with IHDR');
    if (type === 'IHDR') {
      started = true;
      const header = new DataView(bytes.buffer, bytes.byteOffset + offset + 8, body.length);
      width = header.getUint32(0);
      height = header.getUint32(4);
      const depth = header.getUint8(8);
      const colorType = header.getUint8(9);
      if (depth !== 8) throw new Error(`unsupported PNG bit depth ${depth}`);
      if (header.getUint8(12) !== 0) throw new Error('interlaced PNG is not supported');
      const count = CHANNELS[colorType];
      if (!count) throw new Error(`unsupported PNG color type ${colorType}`);
      channels = count;
    } else if (type === 'PLTE') {
      palette = body;
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (!started || idat.length === 0) throw new Error('PNG has no image data');
  const raw = zlib.inflate(concat(idat));
  const stride = width * channels;
  const lines = new Uint8Array((stride + 1) * height);
  lines.set(raw.subarray(0, lines.length));
  unfilter(lines, stride, channels, height);
  const data = new Uint8ClampedArray(width * height * 4);
  const line = stride + 1;
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * line + 1;
    for (let x = 0; x < width; x += 1) {
      const at = rowStart + x * channels;
      const target = (y * width + x) * 4;
      switch (channels) {
        case 1:
          data[target] = data[target + 1] = data[target + 2] = lines[at]!;
          data[target + 3] = 255;
          break;
        case 2:
          data[target] = data[target + 1] = data[target + 2] = lines[at]!;
          data[target + 3] = lines[at + 1]!;
          break;
        case 3:
          data[target] = lines[at]!;
          data[target + 1] = lines[at + 1]!;
          data[target + 2] = lines[at + 2]!;
          data[target + 3] = 255;
          break;
        case 4:
          data[target] = lines[at]!;
          data[target + 1] = lines[at + 1]!;
          data[target + 2] = lines[at + 2]!;
          data[target + 3] = lines[at + 3]!;
          break;
        default: {
          const index = lines[at]! * 3;
          data[target] = palette![index]!;
          data[target + 1] = palette![index + 1]!;
          data[target + 2] = palette![index + 2]!;
          data[target + 3] = 255;
        }
      }
    }
  }
  return { width, height, data };
}

export function encodePng(raster: Raster, zlib: Zlib): Uint8Array {
  const stride = raster.width * 4;
  const lines = new Uint8Array((stride + 1) * raster.height);
  for (let y = 0; y < raster.height; y += 1) {
    lines[y * (stride + 1)] = 0;
    lines.set(raster.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, raster.width);
  view.setUint32(4, raster.height);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return concat([
    Uint8Array.from(SIGNATURE),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflate(lines, 9)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** Bounding box of pixels with visible alpha; `undefined` for a fully transparent image. */
export function alphaBounds(raster: Raster, threshold = 8): Box | undefined {
  let x0 = raster.width;
  let y0 = raster.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) {
      if (raster.data[(y * raster.width + x) * 4 + 3]! > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? undefined : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

export function crop(raster: Raster, box: Box): Raster {
  const width = box.x1 - box.x0;
  const height = box.y1 - box.y0;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const from = ((box.y0 + y) * raster.width + box.x0) * 4;
    data.set(raster.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, data };
}

/**
 * Lanczos-3 resampling on premultiplied alpha, so transparent margins do not
 * bleed their colour into the glyph edge.
 */
export function resize(raster: Raster, width: number, height: number): Raster {
  if (width === raster.width && height === raster.height) return raster;
  const horizontal = pass(raster, width, true);
  return pass(horizontal, height, false);
}

/** Scale the visible glyph up to fill the original canvas; returns the input when nothing to trim. */
export function fillFrame(bytes: Uint8Array, zlib: Zlib): Uint8Array {
  const raster = decodePng(bytes, zlib);
  const bounds = alphaBounds(raster);
  if (!bounds) throw new Error('icon is fully transparent');
  if (bounds.x0 === 0 && bounds.y0 === 0 && bounds.x1 === raster.width && bounds.y1 === raster.height)
    return bytes;
  return encodePng(resize(crop(raster, bounds), raster.width, raster.height), zlib);
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function pass(source: Raster, target: number, alongX: boolean): Raster {
  const srcLen = alongX ? source.width : source.height;
  const dstLen = target;
  const other = alongX ? source.height : source.width;
  const { start, weights, taps } = kernel(srcLen, dstLen);
  const width = alongX ? dstLen : source.width;
  const height = alongX ? source.height : dstLen;
  const data = new Uint8ClampedArray(width * height * 4);
  const out = new Float64Array(4);
  for (let line = 0; line < other; line += 1) {
    for (let index = 0; index < dstLen; index += 1) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      const first = start[index]!;
      for (let tap = 0; tap < taps; tap += 1) {
        const at = first + tap;
        if (at < 0 || at >= srcLen) continue;
        const weight = weights[index * taps + tap]!;
        const pixel = alongX ? line * srcLen + at : at * source.width + line;
        const alpha = source.data[pixel * 4 + 3]! / 255;
        out[0] += source.data[pixel * 4]! * alpha * weight;
        out[1] += source.data[pixel * 4 + 1]! * alpha * weight;
        out[2] += source.data[pixel * 4 + 2]! * alpha * weight;
        out[3] += alpha * weight;
      }
      const targetPixel = alongX ? line * width + index : index * width + line;
      const alpha = out[3];
      data[targetPixel * 4 + 3] = Math.round(alpha * 255);
      for (let channel = 0; channel < 3; channel += 1) {
        data[targetPixel * 4 + channel] = alpha > 0 ? Math.round(out[channel]! / alpha) : 0;
      }
    }
  }
  return { width, height, data };
}

function kernel(srcLen: number, dstLen: number): { start: Int32Array; weights: Float32Array; taps: number } {
  const scale = srcLen / dstLen;
  const support = Math.max(1, Math.ceil(3 * scale));
  const taps = support * 2 + 1;
  const start = new Int32Array(dstLen);
  const weights = new Float32Array(dstLen * taps);
  for (let index = 0; index < dstLen; index += 1) {
    const center = (index + 0.5) * scale - 0.5;
    const first = Math.floor(center) - support + 1;
    let sum = 0;
    for (let tap = 0; tap < taps; tap += 1) {
      // Taps outside the image get no weight, so the window shrinks instead of fading at the edges.
      const inRange = first + tap >= 0 && first + tap < srcLen;
      const distance = (first + tap - center) / scale;
      const value =
        !inRange || Math.abs(distance) >= 3
          ? 0
          : Math.abs(distance) < 1e-8
            ? 1
            : (3 * Math.sin(Math.PI * distance) * Math.sin((Math.PI * distance) / 3)) /
              (Math.PI * Math.PI * distance * distance);
      weights[index * taps + tap] = value;
      sum += value;
    }
    start[index] = first;
    for (let tap = 0; tap < taps; tap += 1) weights[index * taps + tap] = weights[index * taps + tap]! / sum;
  }
  return { start, weights, taps };
}

function unfilter(lines: Uint8Array, stride: number, channels: number, height: number): void {
  for (let y = 0; y < height; y += 1) {
    const row = y * (stride + 1);
    const filter = lines[row]!;
    const at = row + 1;
    const above = at - stride - 1;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? lines[at + x - channels]! : 0;
      const up = y > 0 ? lines[above + x]! : 0;
      const corner = y > 0 && x >= channels ? lines[above + x - channels]! : 0;
      let value = lines[at + x]!;
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) value += paeth(left, up, corner);
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      lines[at + x] = value & 0xff;
    }
  }
}

function paeth(left: number, up: number, corner: number): number {
  const estimate = left + up - corner;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dc = Math.abs(estimate - corner);
  return dl <= du && dl <= dc ? left : du <= dc ? up : corner;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
