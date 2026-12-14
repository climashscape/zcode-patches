import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

import {
  alphaBounds,
  crop,
  decodePng,
  encodePng,
  fillFrame,
  resize,
  type Box,
  type Raster,
  type Zlib,
} from '../../src/payload-kit/png.js';

const NODE_ZLIB: Zlib = {
  inflate: (bytes) => new Uint8Array(inflateSync(bytes)),
  deflate: (bytes, level) => new Uint8Array(deflateSync(bytes, { level })),
};

/** Where the payload writes the generated icon, below the tool's cache directory. */
export const ICON_DIR = 'icon-fill';

export interface GeneratedIcon {
  /** File name inside the cache directory; stable for the exact PNG bytes. */
  file: string;
  png: Uint8Array;
  /** The same PNG as base64, baked into the main-process payload. */
  base64: string;
  width: number;
  height: number;
}

/**
 * Scale the visible glyph up to `strength` of the original canvas. 1 is
 * `fillFrame`; lower values move the crop box linearly back toward the whole
 * canvas, so 0 means "keep the official image" pixel for pixel.
 */
export function scaleToFrame(bytes: Uint8Array, strength: number, zlib: Zlib = NODE_ZLIB): Uint8Array {
  const level = Math.min(1, Math.max(0, strength));
  if (level >= 1) return fillFrame(bytes, zlib);
  const raster = decodePng(bytes, zlib);
  const bounds = alphaBounds(raster);
  if (!bounds) throw new Error('icon is fully transparent');
  const box = expand(bounds, raster, level);
  return encodePng(resize(crop(raster, box), raster.width, raster.height), zlib);
}

function expand(bounds: Box, raster: Raster, strength: number): Box {
  const open = 1 - strength;
  return {
    x0: Math.floor(bounds.x0 * open),
    y0: Math.floor(bounds.y0 * open),
    x1: Math.ceil(raster.width - (raster.width - bounds.x1) * open),
    y1: Math.ceil(raster.height - (raster.height - bounds.y1) * open),
  };
}

/**
 * Read `<resourcesDir>/icon.png` and produce the full-frame variant. A missing
 * resource directory (fixture builds) or an unreadable icon is skipped, not an
 * error: the unit then leaves every call site on the official icon.
 */
export function buildIcon(
  resourcesDir: string | undefined,
  strength: number,
  zlib: Zlib = NODE_ZLIB,
): GeneratedIcon | undefined {
  if (!resourcesDir) return undefined;
  let source: Buffer;
  try {
    source = readFileSync(`${resourcesDir.replace(/\/+$/, '')}/icon.png`);
  } catch {
    return undefined;
  }
  let png: Uint8Array;
  try {
    png = scaleToFrame(source, strength, zlib);
  } catch {
    return undefined;
  }
  const raster = decodePng(png, zlib);
  const digest = createHash('sha256').update(png).digest('hex').slice(0, 12);
  return {
    file: `icon-fill-${digest}.png`,
    png,
    base64: Buffer.from(png).toString('base64'),
    width: raster.width,
    height: raster.height,
  };
}
