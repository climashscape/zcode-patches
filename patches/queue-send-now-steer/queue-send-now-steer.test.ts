import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildArchive } from '../../src/engine/build.js';
import { buildFixtureArchive } from '../../src/engine/asar/fixture.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { clientFixture, withFile } from '../../test/helpers/client.js';
import { loadPayloads } from '../../test/helpers/payloads.js';
import { runtime } from '../runtime/patch.js';
import { queueSendNowSteer } from './patch.js';

const requireFixture = createRequire(import.meta.url);
const originalEnv = { ...process.env };
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zp-queue-send-now-steer-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  process.env = { ...originalEnv };
  delete (globalThis as Record<string, unknown>).__FixtureSteerTrail;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const STEER_GUARD =
  'if(!n.steerable)return await this.rejectTurnSteer("turn_not_steerable",{activeTurn:n,expectedTurnId:t.expectedTurnId,inputPreview:i,inputSize:o,traceContext:t.traceContext});';

const PUSH_ANCHOR =
  'n.pendingInputs.push(k),Phi(t)&&this.workflowBlockedReminder?.userSpoke();let T=n.pendingInputs.length,E=_f(He.TurnSteerQueued,';

const HANDLER_ANCHOR =
  'if(o.app.runtime.getPendingInputEditLock?.(n.queueItemId))throw new J$(n.queueItemId);if(a&&k("idle-only"),!await o.app.reserveQueueItem(n.queueItemId,i,l))';

function cliFixture(mode: 'normal' | 'missing' = 'normal'): string {
  const guard =
    mode === 'missing'
      ? 'if(!n.steerable)return await this.rejectTurnSteer("turn_not_steerable",{activeTurn:n});'
      : STEER_GUARD;
  return `#!/usr/bin/env node
"use strict";
function z8t(b,t){return {sourceCommandId:b.sourceCommandId,queueItemId:b.queueItemId,clientId:b.clientId||"cli",kind:b.kind,inputSyntax:"resolved",text:t,requestedDelivery:b.delivery?.requested,admittedDelivery:b.delivery?.admitted};}
function $y(e){return e==="account:zai-highspeed-card";}
function Phi(t){return !!(t&&t.inputPresentation==="user_steer");}
function _f(type,session,payload){return {type,payload};}
var He={TurnSteerQueued:"turn_steer_queued"};
class XGe extends Error{constructor(id){super("reserved "+id)}}
class J$ extends Error{constructor(id){super("locked "+id)}}
class FixtureSteer {
  constructor(pending, steerable=true){this.pendingInputs=pending;this.steerable=steerable;this.workflowBlockedReminder={userSpoke(){}};globalThis.__events=[];}
  rejectTurnSteer(reason){globalThis.__calls.push("reject:"+reason);return {kind:"rejected",reason};}
  appendEvent(e){globalThis.__events.push(e);}
  createPendingInputId(){return "new_pending";}
  async steerTurn(e){
    let t=typeof e=="string"?{input:e}:e,n={pendingInputs:this.pendingInputs,steerable:this.steerable,turnId:"turn-1",traceContext:{traceId:"tr"}},o=10,i="preview";
    ${guard}
    let a=t.queryId??t.inputId??"q",c=t.commandKind,l=t.source,p=t.delivery,h=t.automationId,_=t.toolDisallowlist,v=n.pendingInputs.length,b=t.intent?{...t.intent,admittedDelivery:t.delivery??t.intent.admittedDelivery,queuePosition:v}:void 0,k={id:t.pendingInputId??t.intent?.queueItemId??this.createPendingInputId(),input:t.input,queuedAt:new Date,traceId:"tr",queryId:a,...c?{commandKind:c}:{},...l?{source:l}:{},...t.inputPresentation?{inputPresentation:t.inputPresentation}:{},...p?{delivery:p}:{},...b?{intent:b}:{},...t.attachments?{attachments:t.attachments}:{},...h?{automationId:h}:{},..._?{toolDisallowlist:_}:{},turnId:n.turnId};
    ${PUSH_ANCHOR}this.sessionId,{inputId:t.inputId,pendingInputId:k.id,input:k.input,delivery:p,...b?{intent:b}:{},targetTurnId:n.turnId});
    this.appendEvent(E);
    return {kind:"queued",pendingInputId:k.id,queueLength:T,turnId:n.turnId,event:E};
  }
}
async function wrl(e,t){
  let n=t.payload,o={app:{sessionId:"sess-1",runtime:{getPendingInputEditLock:()=>false,getActiveTurnInfo:()=>globalThis.__activeTurn===null?void 0:(globalThis.__activeTurn??{steerable:true}),releaseForegroundPromotionLease(){}},reserveQueueItem:async()=>{globalThis.__calls.push("reserve");return true;},releaseQueueItemReservation:async()=>{globalThis.__calls.push("release");return true;},markQueueItemPromoting:async()=>true,removeQueueItem:async()=>{return true;},steerTurn:async(text,opts)=>{globalThis.__calls.push("steer");globalThis.__steerArgs={text,opts};return globalThis.__steerResult??{kind:"queued"};}},traceContext:{}};
  let i=t.commandId,a=e.__autoDrain===true,c="queue-promotion:"+i,l={traceContext:o.traceContext},p=!1,h=!1,_=!1,v=!1;
  try {
    let b=e.getQueueItem?.(o.app.sessionId,n.queueItemId)??null;
    if(b===null)throw new Error("missing");
    let k=(mode)=>({});
    ${HANDLER_ANCHOR}{throw new Error("reserved");}
    globalThis.__calls.push("normal");throw new Error("reached-normal");
  } finally { v&&!_&&o.app.runtime.releaseForegroundPromotionLease(c); if(p&&!h)await o.app.releaseQueueItemReservation(n.queueItemId,i,l); }
}
globalThis.__FixtureSteer=FixtureSteer;
globalThis.__FixtureWrl=wrl;
function __zpFixtureRefs(){if(false){z8t(null,"");$y(undefined);}}
`;
}

async function buildFixtureCli(dir: string, sourceText: string) {
  const registry = await loadPayloads();
  const files = withFile(clientFixture(), '/package.json', '{"name":"client","version":"4.2.3"}');
  const sourcePath = join(dir, 'official.asar');
  writeFileSync(sourcePath, buildFixtureArchive(files));
  const outputPath = join(dir, 'patched.asar');
  const cliOutput = join(dir, 'zcode.cjs');
  const manifestPath = join(dir, 'build.json');
  const result = buildArchive({
    sourcePath,
    outputPath,
    manifestPath,
    queue: [runtime, queueSendNowSteer],
    selection: { only: [queueSendNowSteer.id] },
    inputs: { buildSettings: {}, skillUsage: {} },
    toolVersion: 'test',
    payloadOf: (unit, name) => registry.get(unit, name),
    cli: { sourceText, outputPath: cliOutput },
  });
  return { result, cliOutput, outputPath, manifestPath };
}

function writeSwitch(dataDir: string, enabled: boolean): void {
  mkdirSync(join(dataDir, 'zcode-patches'), { recursive: true });
  writeFileSync(
    join(dataDir, 'zcode-patches', 'settings.json'),
    JSON.stringify({ schemaVersion: 1, units: { [queueSendNowSteer.id]: enabled }, values: {} }),
  );
}

function loadFixture(cliOutput: string, home: string, dataDir: string): void {
  process.env = { ...originalEnv, HOME: home, ZCODE_DATA_DIR: dataDir };
  delete requireFixture.cache[requireFixture.resolve(cliOutput)];
  requireFixture(cliOutput);
}

interface FixtureSteerInstance {
  pendingInputs: Array<Record<string, unknown>>;
  steerable: boolean;
  steerTurn(request: Record<string, unknown>): Promise<Record<string, unknown>>;
}
interface FixtureSteerCtor {
  new (pending: Array<Record<string, unknown>>, steerable?: boolean): FixtureSteerInstance;
}

function queueItem(overrides: Record<string, unknown> = {}) {
  return {
    queueItemId: 'queue-1',
    sourceCommandId: 'cmd-1',
    clientId: 'desktop',
    kind: 'sendText',
    text: 'continue with tests',
    attachments: [],
    delivery: { requested: 'queue', admitted: 'queue' },
    order: { admissionSeq: 1, queuePosition: 0 },
    modelSelection: { providerId: 'p', modelId: 'm' },
    ...overrides,
  };
}

describe('queue-send-now-steer CLI patch unit', () => {
  it('builds with all anchors, passes node --check and keeps markers', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, cliFixture());
    expect(built.result.manifest.units.map((unit) => unit.id)).toEqual(['runtime', queueSendNowSteer.id]);
    const record = built.result.manifest.cli?.units.find((unit) => unit.id === queueSendNowSteer.id);
    expect(record?.markers[CLI_ENTRY]).toBeGreaterThan(0);
    const text = readFileSync(built.cliOutput, 'utf8');
    expect(text.slice(0, 400)).toContain('zcode-patches:queue-send-now-steer:begin');
    expect(text).toContain('__zcodePatchesQueueSendNowSteer?.enabled?.()===!0');
    expect(text).toContain('__zpIntent.requestedDelivery="guide"');
    expect(text).toContain('let __zpOld=globalThis.__zcodePatchesQueueSendNowSteer');
    expect(text).toContain('...(b.attachments?.length?{attachments:b.attachments}:{})');
    const checked = spawnSync(process.execPath, ['--check', built.cliOutput], { encoding: 'utf8' });
    expect(checked.status, checked.stderr).toBe(0);
  });

  it('converts a queued text item to guide in place and leaves the official path when off', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, cliFixture());
    const home = join(dir, 'home');
    const dataDir = join(dir, 'data');

    writeSwitch(dataDir, true);
    loadFixture(built.cliOutput, home, dataDir);
    const Steer = (globalThis as { __FixtureSteer?: FixtureSteerCtor }).__FixtureSteer!;
    const runtime = new Steer([
      { id: 'queue-1', delivery: 'queue', input: 'old', intent: { queueItemId: 'queue-1' } },
    ]);
    (globalThis as { __calls?: string[] }).__calls = [];
    const result = await runtime.steerTurn({
      input: 'continue with tests',
      pendingInputId: undefined,
      delivery: 'guide',
      inputId: 'cmd-1',
      inputPresentation: 'user_steer',
      intent: {
        queueItemId: 'queue-1',
        sourceCommandId: 'cmd-1',
        requestedDelivery: 'guide',
        admittedDelivery: 'queue',
      },
    });
    expect(result.kind).toBe('queued');
    expect(runtime.pendingInputs).toHaveLength(1);
    expect(runtime.pendingInputs[0]).toMatchObject({
      id: 'queue-1',
      input: 'continue with tests',
      delivery: 'guide',
    });
    const intent = runtime.pendingInputs[0]!.intent as Record<string, unknown>;
    expect(intent.admittedDelivery).toBe('guide');
    expect(intent.queuePosition).toBe(0);
    const events = (globalThis as { __events?: Array<Record<string, unknown>> }).__events ?? [];
    expect(events[0]).toMatchObject({ payload: { pendingInputId: 'queue-1', delivery: 'guide' } });

    const Wrl = (globalThis as { __FixtureWrl?: (host: unknown, envelope: unknown) => Promise<unknown> })
      .__FixtureWrl!;
    (globalThis as { __calls?: string[] }).__calls = [];
    (globalThis as { __activeTurn?: unknown }).__activeTurn = { steerable: false };
    (globalThis as { __steerResult?: unknown }).__steerResult = { kind: 'queued' };
    const host = { getQueueItem: () => queueItem() };
    const envelope = { payload: { queueItemId: 'queue-1' }, commandId: 'command-1' };
    await expect(Wrl(host, envelope)).resolves.toBeUndefined();
    const calls = (globalThis as { __calls?: string[] }).__calls ?? [];
    expect(calls).toContain('reserve');
    expect(calls).toContain('steer');
    expect(calls).toContain('release');
    expect(calls).not.toContain('normal');
    const steerArgs = (globalThis as { __steerArgs?: { text: string; opts: Record<string, unknown> } })
      .__steerArgs;
    expect(steerArgs?.text).toBe('continue with tests');
    expect(steerArgs?.opts.delivery).toBe('guide');
    expect(steerArgs?.opts.inputId).toBe('cmd-1');
    const intents = steerArgs?.opts.intent as Record<string, unknown>;
    expect(intents).toMatchObject({ queueItemId: 'queue-1', requestedDelivery: 'guide' });
    expect('admittedDelivery' in intents).toBe(false);

    writeSwitch(dataDir, false);
    delete (globalThis as Record<string, unknown>).__steerArgs;
    const disabledCalls: string[] = [];
    (globalThis as { __calls?: string[] }).__calls = disabledCalls;
    await expect(Wrl(host, envelope)).rejects.toThrow('reached-normal');
    expect(disabledCalls).toEqual(['reserve', 'normal']);
  });

  it('converts a queued attachment item to guide with its attachment refs', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, cliFixture());
    const home = join(dir, 'home');
    const dataDir = join(dir, 'data');
    writeSwitch(dataDir, true);
    loadFixture(built.cliOutput, home, dataDir);
    const Wrl = (globalThis as { __FixtureWrl?: (host: unknown, envelope: unknown) => Promise<unknown> })
      .__FixtureWrl!;
    const envelope = { payload: { queueItemId: 'queue-1' }, commandId: 'command-1' };
    const attachments = [
      { ref: 'artifact://image-1', fileName: 'screen.png', mime: 'image/png', bytes: 1024 },
    ];
    (globalThis as { __activeTurn?: unknown }).__activeTurn = { steerable: true };
    const calls: string[] = [];
    (globalThis as { __calls?: string[] }).__calls = calls;
    (globalThis as { __steerResult?: unknown }).__steerResult = { kind: 'queued' };
    await expect(Wrl({ getQueueItem: () => queueItem({ attachments }) }, envelope)).resolves.toBeUndefined();
    expect(calls).toEqual(['reserve', 'steer', 'release']);
    const steerArgs = (globalThis as { __steerArgs?: { text: string; opts: Record<string, unknown> } })
      .__steerArgs;
    expect(steerArgs?.opts.delivery).toBe('guide');
    expect(steerArgs?.opts.attachments).toEqual(attachments);
  });

  it('keeps compact/goal items, highspeed items and idle sessions on the official path', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, cliFixture());
    const home = join(dir, 'home');
    const dataDir = join(dir, 'data');
    writeSwitch(dataDir, true);
    loadFixture(built.cliOutput, home, dataDir);
    const Wrl = (globalThis as { __FixtureWrl?: (host: unknown, envelope: unknown) => Promise<unknown> })
      .__FixtureWrl!;
    const envelope = { payload: { queueItemId: 'queue-1' }, commandId: 'command-1' };

    for (const item of [
      queueItem({ kind: 'compact' }),
      queueItem({ kind: 'sendGoalCommand' }),
      queueItem({ highspeed: { cardId: 'card' } }),
      queueItem({ modelSelection: { providerId: 'account:zai-highspeed-card', modelId: 'x' } }),
    ]) {
      (globalThis as { __activeTurn?: unknown }).__activeTurn = { steerable: true };
      const calls: string[] = [];
      (globalThis as { __calls?: string[] }).__calls = calls;
      await expect(Wrl({ getQueueItem: () => item }, envelope)).rejects.toThrow('reached-normal');
      expect(calls).toEqual(['reserve', 'normal']);
    }

    (globalThis as { __activeTurn?: unknown }).__activeTurn = null;
    const idleCalls: string[] = [];
    (globalThis as { __calls?: string[] }).__calls = idleCalls;
    await expect(Wrl({ getQueueItem: () => queueItem() }, envelope)).rejects.toThrow('reached-normal');
    expect(idleCalls).toEqual(['reserve', 'normal']);
  });

  it('stops the build when an anchor is missing', async () => {
    const dir = tempDir();
    await expect(buildFixtureCli(dir, cliFixture('missing'))).rejects.toMatchObject({
      code: 'anchor-missing',
    });
  });
});
