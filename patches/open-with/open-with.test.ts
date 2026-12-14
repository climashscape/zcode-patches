import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { buildFixture, clientFixture, MAIN, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import appsPayload, { type OpenWithApi, type OpenWithHost } from './payload/apps.js';
import { isShellCommand, parseExecLine } from './payload/exec.js';
import { parseGlobs } from './payload/mime.js';
import { openWith } from './patch.js';

const UNIT = 'open-with';

/**
 * The 4.2.0 shapes: the platform editor list, the installed-filter expression,
 * the base editor list and the command branch of openInEditor.
 */
const FIXTURE = String.raw`import{createRequire as gB}from"node:module";
const host=1;
const o6=[],i6=[],s6=[];
const jo=()=>[];
function hg(){return process.platform==="darwin"?[...o6,...jo()]:process.platform==="win32"?[...i6,...s6,...jo()]:jo()}
async function h6(){if(Jl)return Jl;let e=hg().filter(r=>!("fileExtensions"in r)).map(r=>{let o=wg(r);return o?{def:r,appPath:o}:null}).filter(r=>r!==null);return Jl=(await Promise.all(e.map(async({def:r,appPath:o})=>{let n=await ni(r.id,o);return n?{id:r.id,name:r.name,iconDataUrl:n}:null}))).filter(r=>r!==null),Jl}
async function xT(e){let t=await h6(),r=jo().filter(n=>ql(n,e)),o=await Promise.all(r.map(n=>n));return[...t,...o.filter(n=>n!==null)]}
function ql(e,t){return e.fileExtensions.includes(t)}
async function m_(e,t,r){let o=hg().find(c=>c.id===e);if(!o)return{success:!1,error:"unknown editor: "+e};let n=jo().find(c=>c.id===e);if(n&&r?.pathKind==="directory")return{success:!1,error:"unsupported"};let s=o.appPath;if(o.command)try{return await wt(o.command,[t]),{success:!0}}catch(c){return{success:!1,error:String(c)}}return{success:!1,error:"no"}}
`;

const CATALOG: UnitCatalogEntry[] = [runtime, openWith].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function install(enabled: boolean, values: Record<string, JsonValue> = {}): RuntimeApi {
  return installRuntime('test', CATALOG, computeState({ [UNIT]: enabled }, values, CATALOG));
}

let home: string;
let system: string;

function api(): OpenWithApi | undefined {
  return globalThis.__zcodePatchesOpenWith;
}

function executable(name: string): string {
  const dir = join(home, 'bin');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, 0o755);
  return file;
}

function desktop(root: string, name: string, body: string): void {
  const dir = join(root, 'applications');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `[Desktop Entry]\n${body}\n`);
}

describe('open-with build', () => {
  it('replaces the Linux list, filters by path and appends the payload', async () => {
    const build = await buildFixture([runtime, openWith], { only: [UNIT] }, fixture());
    const text = build.files.get(MAIN)!;
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    expect(build.manifest.units[1]!.markers).toEqual({ [MAIN]: 8 });
    expect(text).toContain(':[...jo(),...(globalThis.__zcodePatchesOpenWith?.apps?.()??[])]}');
    expect(text).toContain('.concat(await globalThis.__zcodePatchesOpenWith?.matching?.(e)??[])');
    expect(text).toContain('.concat(globalThis.__zcodePatchesOpenWith?.baseApps?.()??[])');
    expect(text).toContain(
      'let t=globalThis.__zcodePatches?.flags?.["open-with"]!==false&&e?[]:await h6(),/*zcode-patches:open-with*/r=jo().filter',
    );
    expect(text).toContain(
      'globalThis.__zcodePatches?.flags?.["open-with"]!==false&&Array.isArray(o.launchArgs)',
    );
    expect(text).toContain(
      'async function h6(){if(Jl&&(!globalThis.__zcodePatches?.flags?.["open-with"]!==false||Jl.length))return Jl;',
    );
    expect(text).toContain('Array.isArray(o.launchArgs)?o.launchArgs:[]),t])');
    expect(text).toContain('({staticApps:jo},{})');
  });

  it('keeps the official Linux editors when the run-time scan is absent, empty or ready', async () => {
    const build = await buildFixture([runtime, openWith], { only: [UNIT] }, fixture());
    const text = build.files.get(MAIN)!;
    const declaration = text.match(/function hg\(\)\{[^}]*\}/)?.[0];
    expect(declaration).toBeTruthy();
    const official = [{ id: 'code', fileExtensions: ['ts'] }];
    const scanned = [{ id: 'xdg:code.desktop', fileExtensions: [] }];
    const read = (apps: () => unknown): unknown[] => {
      const previous = globalThis.__zcodePatchesOpenWith;
      globalThis.__zcodePatchesOpenWith = { apps } as unknown as OpenWithApi;
      try {
        const factory = runInThisContext(`(function(process,o6,i6,s6,jo){${declaration};return hg;})`) as (
          process: unknown,
          o6: unknown,
          i6: unknown,
          s6: unknown,
          jo: () => unknown,
        ) => () => unknown[];
        return factory({ platform: 'linux' }, [], [], [], () => official)();
      } finally {
        globalThis.__zcodePatchesOpenWith = previous;
      }
    };
    expect(read(() => undefined)).toEqual(official);
    expect(read(() => [])).toEqual(official);
    expect(read(() => scanned)).toEqual([...official, ...scanned]);
  });

  it('stops when an anchor matches twice, is missing, or the main bundle is absent', async () => {
    await expect(
      buildFixture([runtime, openWith], {}, fixture(`${FIXTURE}${FIXTURE}`)),
    ).rejects.toMatchObject({ code: 'anchor-count' });
    await expect(
      buildFixture(
        [runtime, openWith],
        {},
        fixture('import{createRequire as gB}from"node:module";const untouched=1;\n'),
      ),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    const files = clientFixture().filter((file) => file.path !== MAIN);
    await expect(buildFixture([runtime, openWith], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });

  it('stops when the installed filter no longer uses the editor list', async () => {
    const broken = FIXTURE.replace('hg().filter(r=>!("fileExtensions"', 'kg().filter(r=>!("fileExtensions"');
    await expect(buildFixture([runtime, openWith], {}, fixture(broken))).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
  });
});

describe('open-with payload', () => {
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'zcode-patches-open-with-home-'));
    system = mkdtempSync(join(tmpdir(), 'zcode-patches-open-with-system-'));
    vi.stubEnv('XDG_DATA_HOME', home);
    vi.stubEnv('XDG_DATA_DIRS', system);
    globalThis.__zcodePatches = undefined;
  });

  afterEach(() => {
    globalThis.__zcodePatches = undefined;
    globalThis.__zcodePatchesOpenWith = undefined;
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
    rmSync(system, { recursive: true, force: true });
  });

  function seed(): { alpha: string; beta: string; systemApp: string } {
    const alpha = executable('alpha-bin');
    const beta = executable('beta-bin');
    const systemApp = executable('system-bin');
    desktop(
      home,
      'alpha.desktop',
      `Type=Application\nName=Alpha\nExec=${alpha} --new-window %U\nMimeType=text/x-alpha;inode/directory;`,
    );
    desktop(
      home,
      'beta.desktop',
      `Type=Application\nName=Alpha Reader\nExec=${beta} %F\nMimeType=image/png;`,
    );
    desktop(
      home,
      'gamma.desktop',
      `Type=Application\nName=Hidden Alpha\nExec=${alpha} %U\nNoDisplay=true\nMimeType=text/x-alpha;`,
    );
    desktop(
      home,
      'delta.desktop',
      'Type=Application\nName=Shell\nExec=sh -c "echo %U"\nMimeType=text/x-alpha;',
    );
    desktop(
      home,
      'epsilon.desktop',
      'Type=Application\nName=Missing\nExec=/no/such/program %U\nMimeType=text/x-alpha;',
    );
    desktop(
      system,
      'system.desktop',
      `Type=Application\nName=System Alpha\nExec=${systemApp} %U\nMimeType=text/x-alpha;`,
    );
    mkdirSync(join(home, 'mime'), { recursive: true });
    writeFileSync(
      join(home, 'mime', 'globs2'),
      'text/x-alpha:60:*.alpha\ntext/x-alpha:50:*.alpha2\nimage/png:60:*.png\n',
    );
    return { alpha, beta, systemApp };
  }

  function boot(): OpenWithApi {
    // Keep the payload on its own MIME database: a host `xdg-mime` may classify
    // the fixture files differently, which made this test depend on the machine.
    install(true, { 'open-with.mimeCommand': '' });
    const host: OpenWithHost = { staticApps: () => [] };
    appsPayload(host);
    return api()!;
  }

  it('discovers desktop entries at run time and filters them by the file MIME type', async () => {
    seed();
    const subject = boot();
    const apps = await subject.scan();
    expect(apps.map((app) => app.id).sort()).toEqual([
      'xdg:alpha.desktop',
      'xdg:beta.desktop',
      'xdg:system.desktop',
    ]);
    expect(apps.every((app) => app.id.startsWith('xdg:'))).toBe(true);
    expect(apps.find((app) => app.id === 'xdg:alpha.desktop')).toMatchObject({
      name: 'Alpha',
      executableNames: ['alpha-bin'],
      launchArgs: ['--new-window'],
    });

    const alphaFile = join(home, 'sample.alpha');
    writeFileSync(alphaFile, 'alpha');
    const alphaMatches = (await subject.matching(alphaFile))!.map((app) => app.id).sort();
    expect(alphaMatches).toEqual(['xdg:alpha.desktop', 'xdg:system.desktop']);

    const pngFile = join(home, 'sample.png');
    writeFileSync(pngFile, 'png');
    expect((await subject.matching(pngFile))!.map((app) => app.id)).toEqual(['xdg:beta.desktop']);

    const unknown = join(home, 'sample.unknown');
    writeFileSync(unknown, 'unknown');
    expect(await subject.matching(unknown)).toEqual([]);
  });

  it('lists directory-capable applications for folders', async () => {
    seed();
    const subject = boot();
    await subject.scan();
    const directory = join(home, 'folder');
    mkdirSync(directory);
    expect((await subject.matching(directory))!.map((app) => app.id)).toEqual(['xdg:alpha.desktop']);
    expect(subject.baseApps()).toEqual([
      {
        id: 'xdg:alpha.desktop',
        name: 'Alpha',
        appPath: expect.any(String),
        command: expect.any(String),
        executableNames: ['alpha-bin'],
        launchArgs: ['--new-window'],
      },
    ]);
  });

  it('does nothing while the unit is off', () => {
    seed();
    install(false);
    appsPayload({ staticApps: () => [] });
    expect(api()).toBeUndefined();
  });

  it('returns no matches when the MIME cannot be determined', async () => {
    seed();
    const subject = boot();
    await subject.scan();
    const unknown = join(home, 'no-extension');
    writeFileSync(unknown, 'x');
    expect(await subject.matching(unknown)).toEqual([]);
  });
});

describe('open-with parsing', () => {
  it('keeps non-placeholder arguments and drops field codes', () => {
    expect(parseExecLine('/usr/bin/app --flag %U')).toEqual({
      command: '/usr/bin/app',
      args: ['--flag'],
    });
    expect(parseExecLine('flatpak run org.example.App %F')).toEqual({
      command: 'flatpak',
      args: ['run', 'org.example.App'],
    });
    expect(parseExecLine('env FOO=1 /usr/bin/app %f')).toEqual({
      command: 'env',
      args: ['FOO=1', '/usr/bin/app'],
    });
    expect(parseExecLine('/usr/bin/app %i --new-window %U')).toEqual({
      command: '/usr/bin/app',
      args: ['--new-window'],
    });
    expect(parseExecLine('sh -c "echo %U"')?.command).toBe('sh');
    expect(isShellCommand('/bin/bash')).toBe(true);
  });

  it('honours case-sensitive globs and falls back to the highest weight', () => {
    const rules = parseGlobs('text/x-alpha:40:*.alpha\ntext/x-alpha:70:*.Alpha:cs\ntext/plain:80:*.txt\n');
    expect(rules).toHaveLength(3);
    expect(rules[0]!.pattern.test('File.ALPHA')).toBe(true);
    expect(rules[1]!.pattern.test('File.ALPHA')).toBe(false);
    expect(rules[1]!.pattern.test('File.Alpha')).toBe(true);
  });
});

function fixture(main: string = FIXTURE): ReturnType<typeof clientFixture> {
  return withFile(clientFixture(), MAIN, main);
}
