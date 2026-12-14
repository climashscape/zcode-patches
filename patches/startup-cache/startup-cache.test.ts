import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi, type RuntimeState } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { buildFixture, clientFixture, HOST, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import cachePayload, { type Logger, type StartupCacheHooks } from './payload/cache.js';
import { startupCache } from './patch.js';

const MARKER = 'zcode-patches:startup-cache';
const UNIT = 'startup-cache';
const GUARD = 'globalThis.__zcodePatches?.hooks?.["startup-cache"]';

/**
 * The two call sites with the shapes the bundle has: the workspace presentation
 * method of the agent service and the client scenes service. Both count the
 * real requests they send.
 */
const FIXTURE = String.raw`const lines=[];
const requests={presentation:0,scenes:0};
function Ne(name){return{info:(_ctx,message,fields)=>lines.push([name,"info",message,fields]),warn:(_ctx,message,fields)=>lines.push([name,"warn",message,fields])}}
var st=Ne("zcode-agent-service"),other=Ne("cua-operation-turn");
const answer=async()=>{requests.presentation++;return{mode:"build",slashCommands:[{id:"a"}],workspace:{workspacePath:"/work"}}};
const dt=async()=>({request:answer});
const De=async()=>{},JS=async()=>{};
const je={workspaceReadPresentation:"wrp"};
const Mt=y=>y,be=y=>y.workspacePath,Cee=()=>false,Ce=new Map(),Jo=()=>{},CK={};
const svc={
async readWorkspacePresentation(y){let F=Date.now();st.info(void 0,"start",{workspacePath:y.workspacePath});try{let j;for(let ie=0;ie<2;ie+=1){let ge=await dt(y);try{await De({client:ge,reason:"workspace_read_presentation",workspace:y}),await JS(ge),j=await ge.request(je.workspaceReadPresentation,{workspace:Mt(y)},CK);break}catch(Ze){if(ie>0||!Cee(Ze))throw Ze;}}if(!j)throw new Error("no result");return st.info(void 0,"ZCode Protocol workspace/readPresentation \u5B8C\u6210",{durationMs:Date.now()-F,slashCommandCount:j.slashCommands.length,workspaceKey:be(y),workspacePath:y.workspacePath}),j}catch(j){throw st.warn(void 0,"failed",{}),j}}
};
function Ar(_env,suffix){return"https://client.invalid"+suffix}
const i=(fn,name)=>fn;
const en=async(_client,_url,_options)=>{requests.scenes++;return{scenes:["chat"]}};
var ase=Ar(process.env,"/api/v1/client/scenes");
function QL(e){return{list:i(()=>en(e.apiClient,ase,{method:"GET"}),"list")}}
export{svc,QL,requests,lines};
`;

const WORKSPACE = { workspacePath: '/work' };
const ASAR_TEXT = 'official archive';

interface Client {
  presentation(): Promise<unknown>;
  scenes(): Promise<unknown>;
  requests(): { presentation: number; scenes: number };
}

let counter = 0;

/** Start a fresh "process": the patched host bundle with empty counters, sharing only the data directory. */
async function start(text: string): Promise<Client> {
  // A new process re-reads the archive stamp and starts with nothing served.
  cachePayload({ logger: silentLogger, moduleUrl: archiveUrl() });
  const source = `${text}\n// process ${counter++}\n`;
  const module = (await import(
    `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`
  )) as {
    svc: { readWorkspacePresentation(workspace: typeof WORKSPACE): Promise<unknown> };
    QL: (deps: { apiClient: unknown }) => { list(): Promise<unknown> };
    requests: { presentation: number; scenes: number };
  };
  return {
    presentation: () => module.svc.readWorkspacePresentation(WORKSPACE),
    scenes: () => module.QL({ apiClient: {} }).list(),
    requests: () => module.requests,
  };
}

const CATALOG: UnitCatalogEntry[] = [runtime, startupCache].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function state(units: Record<string, boolean>, values: Record<string, JsonValue> = {}): RuntimeState {
  return computeState(units, values, CATALOG);
}

/** The runtime object as the host process gets it, plus the cache payload attached to it. */
function boot(values: Record<string, JsonValue> = {}, enabled = true): RuntimeApi {
  const object = installRuntime('test', CATALOG, state({ [UNIT]: enabled }, values));
  cachePayload({ logger: silentLogger, moduleUrl: archiveUrl() });
  return object;
}

function archiveUrl(): string {
  return archive ? `${pathToFileURL(archive).href}/out/host/index.js` : '';
}

const silentLogger: Logger = { info: () => undefined };

function cacheHooks(): StartupCacheHooks | undefined {
  return (globalThis.__zcodePatches as { hooks?: Record<string, unknown> })?.hooks?.[UNIT] as
    StartupCacheHooks | undefined;
}

let home: string;
let archive: string;

function cacheDir(): string {
  return join(home, 'data', 'zcode-patches', 'startup-cache');
}

/**
 * Selection needs the runtime unit, but its payloads are no part of this unit.
 * The real runtime host payload takes `(data)` while `appendPayload` always
 * calls `(host, data)`, so its async body rejects with an unhandled error in
 * every fixture that evaluates it; a stand-in keeps those promises out of this
 * suite until the runtime unit owns its signature.
 */
const runtimeForBuild: typeof runtime = { ...runtime, apply: () => undefined };

describe('startup-cache build', () => {
  it('wraps the two call sites in cache guards and appends the payload', async () => {
    const build = await buildFixture([runtimeForBuild, startupCache], { only: [UNIT] }, fixture(FIXTURE));
    const text = build.files.get(HOST)!;
    expect(text.split(MARKER).length - 1).toBe(5);
    expect(text).toContain(
      `async readWorkspacePresentation(y){try{const __zpCached=await ${GUARD}?.presentation?.(y);if(__zpCached)return __zpCached}catch(error){};/*${MARKER}*/let F=Date.now();`,
    );
    expect(text).toContain(
      `try{await ${GUARD}?.putPresentation?.(y,j)}catch(error){};/*${MARKER}*/return st.info(`,
    );
    expect(text).toContain(`const __zpFresh=await en(e.apiClient,ase,{method:"GET"});`);
    expect(text).toContain(`{logger:st,moduleUrl:import.meta.url},{`);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual([UNIT]);
    expect(build.manifest.units[0]!.markers).toEqual({ [HOST]: 5 });
  });

  it('stops when an anchor matches twice, is missing, or the host bundle is absent', async () => {
    const twice = FIXTURE.replace(
      'export{',
      'function ZX(e){return{list:i(()=>en(e.apiClient,ase,{method:"GET"}),"list")}}export{',
    );
    await expect(buildFixture([runtimeForBuild, startupCache], {}, fixture(twice))).rejects.toMatchObject({
      code: 'anchor-count',
    });
    await expect(
      buildFixture([runtimeForBuild, startupCache], {}, fixture('const untouched=1;\n')),
    ).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    const files = clientFixture().filter((file) => file.path !== HOST);
    await expect(buildFixture([runtimeForBuild, startupCache], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });

  it('stops when the return or the scenes service belongs to another logger or url', async () => {
    const otherLogger = FIXTURE.replace(
      'return st.info(void 0,"ZCode Protocol workspace/readPresentation',
      'return other.info(void 0,"ZCode Protocol workspace/readPresentation',
    );
    await expect(
      buildFixture([runtimeForBuild, startupCache], {}, fixture(otherLogger)),
    ).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
    const otherUrl = FIXTURE.replace(
      'const i=(fn,name)=>fn;',
      'var otherUrl=Ar(process.env,"/other");const i=(fn,name)=>fn;',
    ).replace('en(e.apiClient,ase,', 'en(e.apiClient,otherUrl,');
    await expect(buildFixture([runtimeForBuild, startupCache], {}, fixture(otherUrl))).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
  });
});

describe('startup-cache behavior', () => {
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'zcode-patches-startup-cache-'));
    archive = join(home, 'app.asar');
    writeFileSync(archive, ASAR_TEXT);
    vi.stubEnv('ZCODE_DATA_DIR', join(home, 'data'));
    vi.stubEnv('ZCODE_APP_ASAR', archive);
    delete process.env.ZCODE_PATCHES_HOME;
    globalThis.__zcodePatches = undefined;
  });

  afterEach(() => {
    globalThis.__zcodePatches = undefined;
    vi.unstubAllEnvs();
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  });

  it('answers the first call of a process from the copy and refreshes it on the next call', async () => {
    boot();
    const text = (
      await buildFixture([runtimeForBuild, startupCache], { only: [UNIT] }, fixture(FIXTURE))
    ).files.get(HOST)!;

    const first = await start(text);
    expect(await first.presentation()).toMatchObject({ mode: 'build' });
    expect(await first.scenes()).toEqual({ scenes: ['chat'] });
    expect(first.requests()).toEqual({ presentation: 1, scenes: 1 });

    const second = await start(text);
    expect(await second.presentation()).toMatchObject({ mode: 'build' });
    expect(await second.scenes()).toEqual({ scenes: ['chat'] });
    expect(second.requests()).toEqual({ presentation: 0, scenes: 0 });
    // Only the first call of a process is served from the copy.
    await second.presentation();
    await second.scenes();
    expect(second.requests()).toEqual({ presentation: 1, scenes: 1 });
    const stored = JSON.parse(readFileSync(join(cacheDir(), 'client-scenes.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(stored).toMatchObject({ schema: 1, data: { scenes: ['chat'] } });
    expect(String(stored.version)).toMatch(/^\d+:/);
  });

  it('serves nothing and writes nothing while the unit is off', async () => {
    boot({}, false);
    const text = (
      await buildFixture([runtimeForBuild, startupCache], { only: [UNIT] }, fixture(FIXTURE))
    ).files.get(HOST)!;
    const client = await start(text);
    await client.presentation();
    await client.scenes();
    expect(client.requests()).toEqual({ presentation: 1, scenes: 1 });
    expect(existsSync(cacheDir())).toBe(false);
  });

  it('misses on a stale, foreign, damaged or zero-ttl copy', async () => {
    boot();
    const text = (
      await buildFixture([runtimeForBuild, startupCache], { only: [UNIT] }, fixture(FIXTURE))
    ).files.get(HOST)!;
    const warm = await start(text);
    await warm.presentation();
    await warm.scenes();
    const scenesFile = join(cacheDir(), 'client-scenes.json');
    const stored = JSON.parse(readFileSync(scenesFile, 'utf8')) as Record<string, unknown>;
    expect(await missAfterRestart(text)).toBe('hit');

    writeFileSync(scenesFile, JSON.stringify({ ...stored, savedAt: Date.now() - 7 * 24 * 3600 * 1000 }));
    expect(await missAfterRestart(text)).toBe('miss');
    writeFileSync(scenesFile, JSON.stringify({ ...stored, version: '0:1' }));
    expect(await missAfterRestart(text)).toBe('miss');
    writeFileSync(scenesFile, '{not json');
    expect(await missAfterRestart(text)).toBe('miss');
  });

  it('misses when the client archive changed or the ttl is zero', async () => {
    boot();
    const text = (
      await buildFixture([runtimeForBuild, startupCache], { only: [UNIT] }, fixture(FIXTURE))
    ).files.get(HOST)!;
    const warm = await start(text);
    await warm.scenes();

    writeFileSync(archive, `${ASAR_TEXT} replaced by an upgrade`);
    expect(await missAfterRestart(text)).toBe('miss');

    await (await start(text)).scenes();
    boot({ 'startup-cache.scenesTtlHours': 0 });
    expect(await missAfterRestart(text)).toBe('miss');
  });

  it('waits for the runtime object and gives up after a while without one', async () => {
    vi.useFakeTimers();
    cachePayload({
      logger: silentLogger,
      moduleUrl: 'file:///opt/ZCode/resources/app.asar/out/host/index.js',
    });
    expect(cacheHooks()).toBeUndefined();
    installRuntime('test', CATALOG, state({ [UNIT]: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(cacheHooks()).toMatchObject({ scenes: expect.any(Function) });

    globalThis.__zcodePatches = undefined;
    cachePayload({ logger: silentLogger, moduleUrl: '' });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(cacheHooks()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves the official calls untouched when no runtime object exists', async () => {
    const text = (
      await buildFixture([runtimeForBuild, startupCache], { only: [UNIT] }, fixture(FIXTURE))
    ).files.get(HOST)!;
    const client = await start(text);
    expect(await client.presentation()).toMatchObject({ mode: 'build' });
    expect(await client.scenes()).toEqual({ scenes: ['chat'] });
    expect(client.requests()).toEqual({ presentation: 1, scenes: 1 });
  });

  it('infers the archive from the host bundle location when nothing is configured', async () => {
    vi.stubEnv('ZCODE_APP_ASAR', '');
    boot();
    expect(cacheHooks()).toBeDefined();
    // The inferred archive is `<resources>/app.asar`, here the temporary file standing in for it.
    await cacheHooks()?.putScenes({ scenes: [] });
    const stored = JSON.parse(readFileSync(join(cacheDir(), 'client-scenes.json'), 'utf8')) as {
      version: string;
    };
    expect(stored.version.startsWith(`${Buffer.byteLength(ASAR_TEXT)}:`)).toBe(true);
  });

  it('does not cache when it cannot tell which client build is running', async () => {
    vi.stubEnv('ZCODE_APP_ASAR', '');
    boot();
    globalThis.__zcodePatches = installRuntime('test', CATALOG, state({ [UNIT]: true }));
    cachePayload({ logger: silentLogger, moduleUrl: 'file:///somewhere/out/host/index.js' });
    await cacheHooks()?.putScenes({ scenes: [] });
    expect(existsSync(cacheDir())).toBe(false);
  });
});

/** Whether the first scenes call of a fresh process is served from the copy. */
async function missAfterRestart(text: string): Promise<'miss' | 'hit'> {
  const client = await start(text);
  await client.scenes();
  return client.requests().scenes === 1 ? 'miss' : 'hit';
}

function fixture(host: string): ReturnType<typeof clientFixture> {
  return withFile(clientFixture(), HOST, host);
}
