// Regenerates the binary fixtures under test/fixtures/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');
mkdirSync(fixtures, { recursive: true });
writeFileSync(join(fixtures, 'gradient.png'), gradientPng(64, 48));
console.log('fixtures written');

/** An RGBA gradient with a transparent border; each row uses a different PNG filter. */
function gradientPng(width, height) {
  const channels = 4;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  const pixel = (x, y) => {
    const border = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
    return border
      ? [0, 0, 0, 0]
      : [Math.round((x * 255) / (width - 1)), Math.round((y * 255) / (height - 1)), 128, 255];
  };
  for (let y = 0; y < height; y += 1) {
    const filter = y % 5;
    const row = y * (stride + 1);
    raw[row] = filter;
    for (let x = 0; x < width; x += 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        const index = row + 1 + x * channels + channel;
        const value = pixel(x, y)[channel];
        const left = x > 0 ? pixel(x - 1, y)[channel] : 0;
        const up = y > 0 ? pixel(x, y - 1)[channel] : 0;
        const corner = x > 0 && y > 0 ? pixel(x - 1, y - 1)[channel] : 0;
        const predictor =
          filter === 1
            ? left
            : filter === 2
              ? up
              : filter === 3
                ? (left + up) >> 1
                : filter === 4
                  ? paeth(left, up, corner)
                  : 0;
        raw[index] = (value - predictor) & 0xff;
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.from([0, 0, 0, width, 0, 0, 0, height, 8, 6, 0, 0, 0])),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function paeth(left, up, corner) {
  const estimate = left + up - corner;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dc = Math.abs(estimate - corner);
  return dl <= du && dl <= dc ? left : du <= dc ? up : corner;
}

function chunk(type, body) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed) >>> 0);
  return Buffer.concat([length, typed, crc]);
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc;
}
