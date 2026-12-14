import { createRequire } from 'node:module';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AsarReader } from '../../src/engine/asar/archive.js';
import { buildFixtureArchive } from '../../src/engine/asar/fixture.js';
import { type Located } from '../../src/engine/locate.js';
import { Symbols } from '../../src/engine/symbols.js';
import type { PatchContext } from '../../src/engine/unit.js';
import type { RuntimeApi } from '../../src/payload-kit/flags.js';
import type { JsonValue } from '../../src/payload-kit/settings.js';
import { alphaBounds, decodePng, type Zlib } from '../../src/payload-kit/png.js';
import { buildFixture, clientFixture, CLIENT_VERSION, MAIN, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { buildIcon, ICON_DIR, scaleToFrame } from './icon.js';
import cachePayload from './payload/cache.js';
import { iconFill } from './patch.js';

const ID = 'icon-fill';
const MARKER = `zcode-patches:${ID}`;
const ZLIB: Zlib = {
  inflate: (bytes) => new Uint8Array(inflateSync(bytes)),
  deflate: (bytes, level) => new Uint8Array(deflateSync(bytes, { level })),
};
const GRADIENT = fileURLToPath(new URL('../../test/fixtures/gradient.png', import.meta.url));
/** The official icon path the fixture's packaged branches compute. */
const OFFICIAL = '/opt/ZCode/resources/icon.png';

/** The five packaged icon lookups plus the Windows-only branch the unit must leave alone. */
const MAIN_FIXTURE = String.raw`import{createRequire as gB}from"node:module";
const Q={isPackaged:!0};
function gl(...p){return p.join("/")}function Hl(...p){return p.join("/")}function Zo(...p){return p.join("/")}function xt(...p){return p.join("/")}
function BG(e){return e?gl(process.resourcesPath,"icon.png"):gl(import.meta.dirname,"../../build/icon.png")}
function fq(e=process.platform){return e==="linux"?Q.isPackaged?Hl(process.resourcesPath,"icon.png"):Hl(import.meta.dirname,"../../build/icon.png"):Q.isPackaged?Hl(process.resourcesPath,"tray_icon.ico"):Hl(import.meta.dirname,"../../build/icon.ico")}
function W_(){let e=Q.isPackaged?Zo(process.resourcesPath,"icon.png"):Zo(import.meta.dirname,"..","..","build","icon.png");return e}
var rn=process.platform==="win32"?Q.isPackaged?xt(process.resourcesPath,"icon_windows.png"):xt(import.meta.dirname,"../../build/icon_windows.png"):Q.isPackaged?xt(process.resourcesPath,"icon.png"):xt(import.meta.dirname,"../../build/icon.png"),DZ=process.platform==="linux"?Q.isPackaged?xt(process.resourcesPath,"icon_512x512.png"):xt(import.meta.dirname,"../../build/icons/512x512.png"):rn;
const keep=1;
`;

interface Recorded {
  start: number;
  end: number;
  replacement: string;
}

function fixtureFiles(main = MAIN_FIXTURE) {
  return withFile(clientFixture(), MAIN, main);
}

/** A context that records edits instead of applying them, on a real fixture archive. */
function recordingContext(resourcesDir: string | undefined) {
  const dir = mkdtempSync(join(tmpdir(), 'zcode-patches-icon-fill-archive-'));
  const path = join(dir, 'client.asar');
  writeFileSync(
    path,
    buildFixtureArchive([
      { path: '/package.json', content: JSON.stringify({ name: 'client', version: CLIENT_VERSION }) },
      { path: MAIN, content: MAIN_FIXTURE },
    ]),
  );
  const archive = AsarReader.open(path);
  const edits: Recorded[] = [];
  const payloads: Array<{ name: string; args: unknown }> = [];
  const ctx = {
    unit: iconFill,
    archive,
    inputs: { clientVersion: CLIENT_VERSION, buildSettings: {}, skillUsage: {}, resourcesDir },
    selected: [iconFill],
    text: (entry: string) => archive.read(entry).toString('utf8'),
    symbols: (entry: string) => new Symbols(archive.read(entry).toString('utf8')),
    replace: (_entry: string, located: Located, replacement: string) =>
      void edits.push({
        start: located.start,
        end: located.end,
        replacement: `${replacement}/*${MARKER}*/`,
      }),
    appendPayload: (_entry: string, name: string, args: unknown) => void payloads.push({ name, args }),
  } as unknown as PatchContext;
  return { ctx, edits, payloads, archive };
}

function applyEdits(text: string, edits: Recorded[]): string {
  let out = '';
  let cursor = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    out += text.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  return out + text.slice(cursor);
}

function resourcesWithIcon(): string {
  const resources = join(home, 'resources');
  mkdirSync(resources, { recursive: true });
  copyFileSync(GRADIENT, join(resources, 'icon.png'));
  return resources;
}

function runtimeState(flags: Record<string, boolean>, values: Record<string, JsonValue>): RuntimeApi {
  return {
    version: 'test',
    catalog: [],
    flags,
    values,
    apply: () => undefined,
    subscribe: () => () => undefined,
  };
}

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'zcode-patches-icon-fill-'));
  process.env.ZCODE_PATCHES_HOME = join(home, 'cache');
  Object.defineProperty(process, 'resourcesPath', {
    value: '/opt/ZCode/resources',
    configurable: true,
  });
});

afterEach(() => {
  delete process.env.ZCODE_PATCHES_HOME;
  delete (process as { resourcesPath?: string }).resourcesPath;
  globalThis.__zcodePatches = undefined;
  rmSync(home, { recursive: true, force: true });
});

describe(`${ID} build`, () => {
  it('replaces the five packaged icon paths and appends the icon payload', () => {
    const resources = resourcesWithIcon();
    const { ctx, edits, payloads, archive } = recordingContext(resources);
    try {
      iconFill.apply(ctx);
      expect(edits).toHaveLength(5);
      expect(payloads).toHaveLength(1);
      expect(payloads[0]!.name).toBe('cache');
      const text = applyEdits(MAIN_FIXTURE, edits);
      expect(text.split(MARKER).length - 1).toBe(5);
      expect(text).toContain('xt(process.resourcesPath,"icon_windows.png")');
      expect(text.match(/icon-fill-[0-9a-f]{12}\.png/g)).toHaveLength(5);
      expect(text).toContain('values?.["icon-fill.tray"]!==false');
    } finally {
      archive.close();
    }
  });

  it('generates a full-frame icon from resources/icon.png', () => {
    const resources = resourcesWithIcon();
    const icon = buildIcon(resources, 1);
    expect(icon).toBeDefined();
    const raster = decodePng(icon!.png, ZLIB);
    expect(alphaBounds(raster)).toEqual({ x0: 0, y0: 0, x1: raster.width, y1: raster.height });
    expect(icon!.base64).toBe(Buffer.from(icon!.png).toString('base64'));
    const half = scaleToFrame(new Uint8Array(readFileSync(join(resources, 'icon.png'))), 0.75);
    const bounds = alphaBounds(decodePng(half, ZLIB))!;
    expect(bounds.x0).toBeGreaterThan(0);
    expect(bounds.x0).toBeLessThan(4);
  });

  it('skips the icon data and keeps the official paths when resources are absent', async () => {
    const build = await buildFixture([runtime, iconFill], { only: [ID] }, fixtureFiles());
    expect(build.manifest.clientVersion).toBe(CLIENT_VERSION);
    expect(build.manifest.units.find((unit) => unit.id === ID)?.markers).toEqual({ [MAIN]: 5 });
    const text = build.files.get(MAIN)!;
    expect(text.split(MARKER).length - 1).toBe(5);
    expect(text).not.toMatch(/icon-fill-[0-9a-f]{12}\.png/);
    expect(text).toContain('xt(process.resourcesPath,"icon_windows.png")');
  });

  it('stops when an anchor is missing, doubled, or the main bundle is absent', async () => {
    await expect(
      buildFixture(
        [runtime, iconFill],
        {},
        fixtureFiles('import{createRequire as gB}from"node:module";const keep=1;\n'),
      ),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    const four = MAIN_FIXTURE.replace(
      'function BG(e){return e?gl(process.resourcesPath,"icon.png"):gl(import.meta.dirname,"../../build/icon.png")}',
      'function BG(e){return e?gl(import.meta.dirname,"../../build/icon.png"):gl(import.meta.dirname,"../../build/icon.png")}',
    );
    await expect(buildFixture([runtime, iconFill], {}, fixtureFiles(four))).rejects.toMatchObject({
      code: 'anchor-count',
    });
    const doubled = `${MAIN_FIXTURE}function extra(){return gl(process.resourcesPath,"icon.png")}\n`;
    await expect(buildFixture([runtime, iconFill], {}, fixtureFiles(doubled))).rejects.toMatchObject({
      code: 'anchor-count',
    });
    const files = fixtureFiles().filter((file) => file.path !== MAIN);
    await expect(buildFixture([runtime, iconFill], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });
});

describe(`${ID} inlined paths and payload`, () => {
  it('writes the icon to the cache and every inlined lookup finds it', async () => {
    const resources = resourcesWithIcon();
    const { ctx, edits, payloads, archive } = recordingContext(resources);
    try {
      iconFill.apply(ctx);
      const text = applyEdits(MAIN_FIXTURE, edits);
      const modulePath = join(home, 'patched.mjs');
      writeFileSync(modulePath, `${text}\nexport{BG,fq,W_,rn,DZ};\n`);
      const data = (payloads[0]!.args as { data: { file: string; png: string } }).data;
      cachePayload({ require: createRequire(import.meta.url) }, data);
      const cached = join(process.env.ZCODE_PATCHES_HOME!, ICON_DIR, data.file);
      expect(existsSync(cached)).toBe(true);

      const loaded = await import(pathToFileURL(modulePath).href);
      expect(loaded.BG(true)).toBe(cached);
      expect(loaded.fq('linux')).toBe(cached);
      expect(loaded.W_()).toBe(cached);
      expect(loaded.rn).toBe(cached);
      expect(loaded.DZ).toBe(cached);

      globalThis.__zcodePatches = runtimeState({ [ID]: false }, {});
      const off = await import(`${pathToFileURL(modulePath).href}?off`);
      expect(off.BG(true)).toBe(OFFICIAL);
      expect(off.fq('linux')).toBe(OFFICIAL);

      globalThis.__zcodePatches = runtimeState({ [ID]: true }, { [`${ID}.tray`]: false });
      const noTray = await import(`${pathToFileURL(modulePath).href}?no-tray`);
      expect(noTray.fq('linux')).toBe(OFFICIAL);
      expect(noTray.BG(true)).toBe(cached);

      rmSync(cached);
      const missing = await import(`${pathToFileURL(modulePath).href}?missing`);
      expect(missing.BG(true)).toBe(OFFICIAL);
      expect(missing.rn).toBe(OFFICIAL);
    } finally {
      archive.close();
    }
  });
});
