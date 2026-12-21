import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

import {
  alphaBounds,
  crop,
  decodePng,
  encodePng,
  fillFrame,
  resize,
  type Zlib,
} from '../src/payload-kit/png.js';
import {
  computeFlags,
  coerceValue,
  parseSecrets,
  parseSettings,
  type SettingDef,
} from '../src/payload-kit/settings.js';
import { writeJsonAtomic, type StoreFs } from '../src/payload-kit/store.js';
import { flag, reflectFlags } from '../src/payload-kit/flags.js';
import { watchDirectory, type WatchableFs } from '../src/payload-kit/paths.js';

const zlib: Zlib = {
  inflate: (bytes) => inflateSync(bytes),
  deflate: (bytes, level) => deflateSync(bytes, { level }),
};

function solid(width: number, height: number, rgba: [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) data.set(rgba, index * 4);
  return { width, height, data };
}

describe('png codec', () => {
  it('round-trips an RGBA image through encode and decode', () => {
    const source = solid(7, 5, [12, 200, 34, 255]);
    const decoded = decodePng(encodePng(source, zlib), zlib);
    expect(decoded.width).toBe(7);
    expect(decoded.height).toBe(5);
    expect([...decoded.data]).toEqual([...source.data]);
  });

  it('decodes the output of the system PNG encoder with all filter types', () => {
    const bytes = readFileSync(new URL('./fixtures/gradient.png', import.meta.url));
    const decoded = decodePng(new Uint8Array(bytes), zlib);
    expect([decoded.width, decoded.height]).toEqual([64, 48]);
    expect(decoded.data[3]).toBe(0);
    const inner = (24 * 64 + 32) * 4;
    expect([...decoded.data.slice(inner, inner + 4)]).toEqual([130, 130, 128, 255]);
    expect(decoded.data[(47 * 64 + 63) * 4 + 3]).toBe(0);
  });

  it('finds the visible glyph and scales it to fill the canvas', () => {
    const source = solid(64, 64, [0, 0, 0, 0]);
    for (let y = 16; y < 48; y += 1) {
      for (let x = 8; x < 56; x += 1) source.data.set([255, 80, 0, 255], (y * 64 + x) * 4);
    }
    expect(alphaBounds(source)).toEqual({ x0: 8, y0: 16, x1: 56, y1: 48 });
    const filled = decodePng(fillFrame(encodePng(source, zlib), zlib), zlib);
    const bounds = alphaBounds(filled);
    expect(bounds!.x0).toBe(0);
    expect(bounds!.y0).toBe(0);
    expect(bounds!.x1).toBe(64);
    expect(bounds!.y1).toBe(64);
    const centre = (32 * 64 + 32) * 4;
    expect([...filled.data.slice(centre, centre + 3)]).toEqual([255, 80, 0]);
  });

  it('resizes without dark fringes around transparent margins', () => {
    const source = solid(32, 32, [0, 0, 0, 0]);
    for (let y = 8; y < 24; y += 1)
      for (let x = 8; x < 24; x += 1) source.data.set([255, 255, 255, 255], (y * 32 + x) * 4);
    const small = resize(crop(source, { x0: 8, y0: 8, x1: 24, y1: 24 }), 4, 4);
    expect([...small.data.slice(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  it('rejects a file that is not a PNG', () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), zlib)).toThrow(/bad signature/);
  });
});

describe('settings files', () => {
  it('writes settings through Node fs options objects, not a numeric mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zcode-patches-store-'));
    const path = join(dir, 'settings.json');
    try {
      writeJsonAtomic(nodeFs as unknown as StoreFs, path, { schemaVersion: 1, units: {}, values: {} });
      expect(statSync(path).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('degrades a damaged file to defaults and keeps valid neighbours', () => {
    const parsed = parseSettings('{"version":1,"units":{"a":true,"b":"x"},"values":{"k":1}}');
    expect(parsed.file).toEqual({ schemaVersion: 1, units: { a: true }, values: { k: 1 } });
    expect(parsed.problems).toEqual(['units.b is not a boolean; ignored']);
    expect(parseSettings('{').problems[0]).toMatch(/not valid JSON/);
    expect(parseSecrets('{"secrets":{"t":"abc","u":""}}').file.secrets).toEqual({ t: 'abc' });
  });

  it('falls back to each unit default and coerces values to their declared type', () => {
    const catalog = [
      {
        id: 'on',
        title: { zh: '', en: '' },
        description: { zh: '', en: '' },
        defaultEnabled: true,
        experimental: false,
        settings: [],
      },
      {
        id: 'off',
        title: { zh: '', en: '' },
        description: { zh: '', en: '' },
        defaultEnabled: false,
        experimental: true,
        settings: [],
      },
    ];
    expect(computeFlags({ on: false }, catalog)).toEqual({ on: false, off: false });
    const number: SettingDef = {
      key: 'n',
      kind: 'number',
      label: { zh: '', en: '' },
      min: 1,
      max: 9,
      default: 4,
    };
    expect(coerceValue(number, '7')).toBe(7);
    expect(coerceValue(number, 40)).toBe(9);
    expect(coerceValue(number, 'x')).toBe(4);
  });
});

describe('runtime flags', () => {
  const catalog = [
    {
      id: 'default-on',
      title: { zh: '', en: '' },
      description: { zh: '', en: '' },
      defaultEnabled: true,
      experimental: false,
      settings: [],
    },
    {
      id: 'default-off',
      title: { zh: '', en: '' },
      description: { zh: '', en: '' },
      defaultEnabled: false,
      experimental: true,
      settings: [],
    },
  ];

  it('returns the default when no runtime is installed', () => {
    globalThis.__zcodePatches = undefined;
    expect(flag('default-on', true)).toBe(true);
    expect(flag('default-off', false)).toBe(false);
  });

  it('reflects switches into the two html attributes used by CSS guards', () => {
    const attributes: Record<string, string> = {};
    const previous = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: { setAttribute: (name: string, value: string) => void (attributes[name] = value) },
      },
    });
    try {
      reflectFlags({ 'default-on': false, 'default-off': true }, catalog);
    } finally {
      Object.defineProperty(globalThis, 'document', { configurable: true, value: previous });
    }
    expect(attributes).toEqual({ 'data-zp-off': 'default-on', 'data-zp-on': 'default-off' });
  });
});

describe('watchDirectory', () => {
  interface Handle {
    fail?: (error: Error) => void;
    closed: boolean;
    on(event: 'error', listener: (error: Error) => void): Handle;
    close(): void;
  }

  it('retries while the directory is missing and reattaches after an error', () => {
    vi.useFakeTimers();
    try {
      let exists = false;
      const handles: Handle[] = [];
      const fs: WatchableFs = {
        existsSync: () => exists,
        watch: () => {
          const handle: Handle = {
            closed: false,
            on: (event, listener) => {
              if (event === 'error') handle.fail = listener;
              return handle;
            },
            close: () => {
              handle.closed = true;
            },
          };
          handles.push(handle);
          return handle;
        },
      };
      watchDirectory(fs, '/missing', () => undefined);
      expect(handles).toHaveLength(0);
      vi.advanceTimersByTime(10_000);
      expect(handles).toHaveLength(0);
      exists = true;
      vi.advanceTimersByTime(5_000);
      expect(handles).toHaveLength(1);
      handles[0]!.fail?.(new Error('gone'));
      expect(handles[0]!.closed).toBe(true);
      vi.advanceTimersByTime(5_000);
      expect(handles).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
