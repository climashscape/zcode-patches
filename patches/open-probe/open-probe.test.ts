import { afterEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { buildFixture, clientFixture, HOST, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import probePayload, { type Logger, type ProbeHooks } from './payload/probe.js';
import { openProbe } from './patch.js';

const MARKER = 'zcode-patches:open-probe';
const UNIT = 'open-probe';
const GUARD = 'globalThis.__zcodePatches?.hooks?.["open-probe"]';

/**
 * The account sync chain and the conversation subscribe with the shapes the
 * bundle has. `order` records when the account snapshot, the registry refresh
 * and the conversation request happen.
 */
const FIXTURE = String.raw`const lines=[];
const order=[];
const calls={read:0,refresh:0};
function Ne(name){return{info:(_c,m,f)=>lines.push([name,"info",m,f]),warn:(_c,m,f)=>lines.push([name,"warn",m,f])}}
var st=Ne("zcode-agent-service");
const source={read:async()=>{calls.read++;order.push("read");return{revision:1}}};
const at=new Map(),Jt=new Map();
const je={providerUpdateAccountConfig:"account/update",providerRefreshRegistry:"provider/refresh"},EK={},TK={};
const client={request:async(method,params)=>{
  if(method===je.providerRefreshRegistry){calls.refresh++;order.push("refresh");return{ok:1}}
  if(method==="conversationSubscribe"){order.push("subscribe");return{ack:{subscriptionId:"s1",openTiming:{cliSessionRestoreMs:5}}}}
  return{receivedRevision:params.revision,providerCount:1,status:"ok"}}};
async function Se(y){if(!source)return;let j=(at.get(y.client)??Promise.resolve()).catch(()=>{}).then(async()=>{let ie=await source.read();if(Jt.get(y.client)!==ie.revision){let ge=await y.client.request(je.providerUpdateAccountConfig,{revision:ie.revision},TK);if(ge.receivedRevision!==ie.revision)throw new Error("revision");Jt.set(y.client,ge.receivedRevision)}y.refreshRegistry&&await y.client.request(je.providerRefreshRegistry,{reason:y.reason},EK)});at.set(y.client,j);try{await j}finally{at.get(y.client)===j&&at.delete(y.client)}}
async function De(y){await Se({client:y.client,reason:y.reason,refreshRegistry:y.refreshRegistry})}
const i=(fn,name)=>fn;i(Se,"syncAccountProviderConfigToClient");i(De,"ensureAccountProviderConfigSynced");
const svc={async subscribeConversationV4(y){let F=performance.now(),Ze=client,Gt=performance.now();let mt=performance.now();await De({client:Ze,reason:"conversation_subscribe",workspace:y,refreshRegistry:!0});let ae=Math.max(0,Math.round(performance.now()-mt));const _n=await Ze.request("conversationSubscribe",{});const Un=Math.max(0,Math.round(performance.now()-Gt)),uo=Math.max(0,Math.round(Gt-F));const pi={..._n.ack.openTiming?_n.ack.openTiming:{},version:1,hostPrepareMs:uo,...{},cliProcessState:"reused",providerRegistrySyncMs:ae,taskMetaReadMs:0,cliRequestMs:Un};return Je(y,_n.ack.subscriptionId),{..._n,ack:{..._n.ack,openTiming:pi}}}};
function Je(){}
export{svc,calls,order,lines};
`;

interface LogEntry {
  message: string;
  fields: Record<string, unknown>;
}

interface Session {
  subscribe(): Promise<unknown>;
  calls(): { read: number; refresh: number };
  order(): string[];
}

let counter = 0;
let entries: LogEntry[] = [];
const logger: Logger = {
  info: (_context, message, fields) => entries.push({ message, fields: fields ?? {} }),
  warn: (_context, message, fields) => entries.push({ message, fields: fields ?? {} }),
};

/** Start a fresh "process": the patched host bundle with empty counters, a new payload install. */
async function start(text: string): Promise<Session> {
  const source = `${text}\n// process ${counter++}\n`;
  const module = (await import(
    `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`
  )) as {
    svc: { subscribeConversationV4(target: { sessionId: string; workspacePath: string }): Promise<unknown> };
    calls: { read: number; refresh: number };
    order: string[];
  };
  // The payload the bundle carries logs through the fixture's own logger; install one the test can
  // read instead. The inline guards look the hooks up on every call, so the install order is free.
  probePayload({ logger });
  return {
    subscribe: () => module.svc.subscribeConversationV4({ sessionId: 's1', workspacePath: '/work' }),
    calls: () => module.calls,
    order: () => module.order,
  };
}

const CATALOG: UnitCatalogEntry[] = [runtime, openProbe].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function install(values: Record<string, JsonValue> = {}, enabled = true): RuntimeApi {
  const api = installRuntime('test', CATALOG, computeState({ [UNIT]: enabled }, values, CATALOG));
  probePayload({ logger });
  return api;
}

function hooks(): ProbeHooks | undefined {
  return (globalThis.__zcodePatches as { hooks?: Record<string, unknown> })?.hooks?.[UNIT] as
    ProbeHooks | undefined;
}

/**
 * Selection needs the runtime unit, but its payloads are no part of this unit.
 * The real runtime host payload takes `(data)` while `appendPayload` always
 * calls `(host, data)`, so its async body rejects with an unhandled error in
 * every fixture that evaluates it; a stand-in keeps those promises out of this
 * suite until the runtime unit owns its signature.
 */
const runtimeForBuild: typeof runtime = { ...runtime, apply: () => undefined };

async function build(): Promise<string> {
  return (await buildFixture([runtimeForBuild, openProbe], { only: [UNIT] }, fixture(FIXTURE))).files.get(
    HOST,
  )!;
}

function fixture(host: string): ReturnType<typeof clientFixture> {
  return withFile(clientFixture(), HOST, host);
}

describe('open-probe build', () => {
  it('adds the read timing, the refresh dedup and the deferred prep around the official calls', async () => {
    const text = await build();
    expect(text.split(MARKER).length - 1).toBe(6);
    expect(text).toContain(
      `let __zpReadAt=performance.now(),ie=await source.read(),__zpReadMs=Math.round(performance.now()-__zpReadAt);${GUARD}?.read?.(__zpReadMs,y.reason);`,
    );
    expect(text).toContain(
      `y.refreshRegistry&&(await ${GUARD}?.refresh?.(y.client,()=>y.client.request(je.providerRefreshRegistry,{reason:y.reason},EK)))!==!0&&await y.client.request(je.providerRefreshRegistry,{reason:y.reason},EK)`,
    );
    expect(text).toContain(
      `(await ${GUARD}?.defer?.(y))!==!0&&await De({client:Ze,reason:"conversation_subscribe",workspace:y,refreshRegistry:!0});`,
    );
    expect(text).toContain(
      `,cliRequestMs:Un};${GUARD}?.after?.({sessionId:y.sessionId,workspacePath:y.workspacePath,...pi},y,()=>De({client:Ze,reason:"conversation_subscribe",workspace:y,refreshRegistry:!0}));return Je(`,
    );
    expect(text).toContain('{logger:st},{');
  });

  it('stops on a duplicated or missing anchor and on a missing host bundle', async () => {
    const duplicate =
      'async function Se2(x){if(!source2)return;let j=(at2.get(x.client)??Promise.resolve()).catch(()=>{}).then(async()=>{let ie=await source2.read();});';
    await expect(
      buildFixture([runtimeForBuild, openProbe], {}, fixture(`${FIXTURE}${duplicate}`)),
    ).rejects.toMatchObject({
      code: 'anchor-count',
    });
    await expect(
      buildFixture([runtimeForBuild, openProbe], {}, fixture('const untouched=1;\n')),
    ).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    const files = clientFixture().filter((file) => file.path !== HOST);
    await expect(buildFixture([runtimeForBuild, openProbe], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });

  it('stops when an anchor belongs to another function or sits out of order', async () => {
    const otherSync = FIXTURE.replace(
      'await De({client:Ze,reason:"conversation_subscribe",workspace:y,refreshRegistry:!0})',
      'await De2({client:Ze,reason:"conversation_subscribe",workspace:y,refreshRegistry:!0})',
    ).replace('async function De(y)', 'async function De2(y)');
    await expect(buildFixture([runtimeForBuild, openProbe], {}, fixture(otherSync))).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
    const otherParam = FIXTURE.replace(
      'y.refreshRegistry&&await y.client.request(je.providerRefreshRegistry,{reason:y.reason},EK)',
      'w.refreshRegistry&&await w.client.request(je.providerRefreshRegistry,{reason:w.reason},EK)',
    );
    await expect(buildFixture([runtimeForBuild, openProbe], {}, fixture(otherParam))).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
    // The subscribe prep now sits outside the subscribe method, which the call never has.
    const prep = 'await De({client:Ze,reason:"conversation_subscribe",workspace:y,refreshRegistry:!0});';
    const swapped = FIXTURE.replace(prep, '').replace('const svc=', `${prep}const svc=`);
    await expect(buildFixture([runtimeForBuild, openProbe], {}, fixture(swapped))).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
  });
});

describe('open-probe behavior', () => {
  afterEach(() => {
    globalThis.__zcodePatches = undefined;
    entries = [];
    vi.useRealTimers();
  });

  it('sends the subscription before the account config when the prep is deferred', async () => {
    install();
    const session = await start(await build());
    await session.subscribe();
    expect(session.order()).toEqual(['subscribe']);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(session.order()).toEqual(['subscribe', 'read', 'refresh']);
    expect(session.calls()).toEqual({ read: 1, refresh: 1 });
  });

  it('keeps the official order when the prep is inline', async () => {
    install({ 'open-probe.prepare': 'inline' });
    const session = await start(await build());
    await session.subscribe();
    expect(session.order()).toEqual(['read', 'refresh', 'subscribe']);
  });

  it('skips the registry refresh that just happened and honours the switch', async () => {
    install({ 'open-probe.registryDedup': true, 'open-probe.dedupWindowSeconds': 600 });
    const session = await start(await build());
    await session.subscribe();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await session.subscribe();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(session.calls()).toEqual({ read: 2, refresh: 1 });

    install({ 'open-probe.registryDedup': false });
    const dedupOff = await start(await build());
    await dedupOff.subscribe();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await dedupOff.subscribe();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dedupOff.calls().refresh).toBe(2);
  });

  it('logs the open breakdown and the account read', async () => {
    install();
    const session = await start(await build());
    await session.subscribe();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(entries.map((entry) => entry.message)).toEqual([
      'conversation open timing',
      'account provider read timing',
      'conversation open prep timing',
    ]);
    expect(entries[0]!.fields).toMatchObject({
      sessionId: 's1',
      workspacePath: '/work',
      version: 1,
      cliSessionRestoreMs: 5,
    });
    expect(entries[2]!.fields).toMatchObject({ sessionId: 's1', durationMs: expect.any(Number) });
  });

  it('leaves every hook inert while the unit is off', async () => {
    install({}, false);
    const session = await start(await build());
    await session.subscribe();
    expect(session.order()).toEqual(['read', 'refresh', 'subscribe']);
    expect(entries).toEqual([]);
  });

  it('leaves only the timing log alone when it is switched off', async () => {
    install({ 'open-probe.timingLog': false });
    const session = await start(await build());
    await session.subscribe();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(entries).toEqual([]);
    expect(session.order()).toEqual(['subscribe', 'read', 'refresh']);
  });

  it('waits for the runtime object before installing its hooks', async () => {
    vi.useFakeTimers();
    probePayload({ logger });
    expect(hooks()).toBeUndefined();
    installRuntime('test', CATALOG, computeState({ [UNIT]: true }, {}, CATALOG));
    await vi.advanceTimersByTimeAsync(120);
    expect(hooks()).toMatchObject({ after: expect.any(Function) });

    globalThis.__zcodePatches = undefined;
    probePayload({ logger });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(hooks()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
