import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildArchive } from '../../src/engine/build.js';
import { buildFixtureArchive } from '../../src/engine/asar/fixture.js';
import type { PatchUnit } from '../../src/engine/unit.js';
import {
  buildFixture,
  clientFixture,
  HOST,
  MAIN,
  PRELOAD,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { loadPayloads } from '../../test/helpers/payloads.js';
import { runtime } from '../runtime/patch.js';
import { envKernel } from '../env-kernel/patch.js';
import { envSession } from '../env-session/patch.js';
import { eventTasks } from './patch.js';
import { EventTaskStore, type EventStoreFs } from './lib/store.js';
import { EventTaskEngine } from './lib/engine.js';
import {
  EVENT_TASKS_UNIT,
  hashString,
  normalizeSource,
  normalizeTaskInput,
  summarizeSource,
  type EventTask,
  type StoredStateFile,
} from './lib/schema.js';

const UNIT = EVENT_TASKS_UNIT;
const MARKER = `zcode-patches:${UNIT}`;

const MAIN_FIXTURE =
  'import{createRequire as gB}from"node:module";import{dirname as hB,join as wB}from"node:path";const keep=1;\n' +
  'var yt=new Map;\n' +
  'function qZ(){let e=yt.values().next();return e.done?null:e.value}\n' +
  'function nx(){let m=1;d.once("exit",m),d.on("message",x=>{let C=Kr.safeParse(x);if(C.success){return}})}\n';

const HOST_FIXTURE =
  'const St={on(){},postMessage(){}};\n' +
  'St.on("message",async e=>{if(e.data?.type===Qt.CredentialCipherResult){return}});\n' +
  'function ktt(e){let t=1;if(e.workspaceIdentity&&Fs(e.workspaceIdentity))throw 1;if(!Yt)throw new Error("Local Host services are not initialized.");return Yt}\n' +
  'async function Zye(e){let t=ktt(e),n=t.getOptional(er);if(!n)throw new Error("ZCode task service is not initialized.");let r=t.getOptional(Ki);return zye(r)}\n';

const RENDERER_FIXTURE =
  'function kHn({workspacePath:e,workspaceIdentity:t,onCreateViaChat:n,openAutomationId:r,openAutomationTab:i,onOpenAutomationConsumed:a,onNavigateToLaunchedRun:o,onOpenWorkflowRun:s,onOpenWorkflowArtifact:c,openWorkflow:l,onOpenWorkflowConsumed:u,onOpenSession:d}){' +
  'return (0,$.jsxs)(`div`,{"data-automations-content":!0,className:Z(iB,`flex flex-col`),children:[]})}\n' +
  'const a=1;\nexport{a};\n';

const CLI_FIXTURE =
  '#!/usr/bin/env node\n"use strict";\n' +
  'async function f3t(e){if(!e?.providerRegistry)throw new Error("createZCodeApp requires a Provider Registry");' +
  'let t=n3(),n=e.version??"0.0.0",o=e.sessionId??xg();' +
  'let Ie=YBi({pluginOutcome:Y,workingDirectory:a});' +
  'let O=await Abi({options:e,configResult:l,runtimeFeatures:Ce,pluginOutcome:Y,builtInMcpServers:Ie,cliStorageRoot:z,workingDirectory:a,logger:h});' +
  'return O}\n';

function fixture(options: { renderer?: string; main?: string; host?: string } = {}) {
  return withFile(
    withFile(
      withFile(
        withFile(
          withFile(
            withFile(clientFixture(), MAIN, options.main ?? MAIN_FIXTURE),
            HOST,
            options.host ?? HOST_FIXTURE,
          ),
          RENDERER_JS,
          options.renderer ?? RENDERER_FIXTURE,
        ),
        '/package.json',
        '{"name":"client","version":"4.2.4"}',
      ),
      RENDERER_CSS,
      '.a{color:red}\n',
    ),
    PRELOAD,
    '"use strict";const r=require("electron");\n',
  );
}

async function buildWithCli(units: PatchUnit[], files = fixture(), cliText = CLI_FIXTURE) {
  const registry = await loadPayloads();
  const dir = mkdtempSync(join(tmpdir(), 'zp-event-tasks-fixture-'));
  const source = join(dir, 'official.asar');
  writeFileSync(source, buildFixtureArchive(files));
  try {
    const build = buildArchive({
      sourcePath: source,
      outputPath: join(dir, 'patched.asar'),
      manifestPath: join(dir, 'build.json'),
      queue: units,
      selection: { only: units.map((unit) => unit.id).filter((id) => id !== 'runtime') },
      inputs: { buildSettings: {}, skillUsage: {} },
      toolVersion: 'test',
      payloadOf: (unit, name) => registry.get(unit, name),
      cli: { sourceText: cliText, outputPath: join(dir, 'zcode.cjs') },
    });
    const cliOut = readFileSync(join(dir, 'zcode.cjs'), 'utf8');
    const filesOut = new Map<string, string>();
    for (const entry of build.result.entries) filesOut.set(entry.entry, entry.after);
    filesOut.set('glm/zcode.cjs', cliOut);
    return { ...build, filesOut };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('event-tasks patch build', () => {
  it('patches renderer/main/host/preload/CLI anchors and appends payloads', async () => {
    const build = await buildWithCli([runtime, eventTasks]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    const renderer = build.filesOut.get(RENDERER_JS)!;
    expect(renderer).toContain('"data-zp-event-workspace":e??""');
    expect(renderer).toContain('"data-zp-event-workspace-identity":t??""');
    expect(renderer).toContain(MARKER);
    const main = build.filesOut.get(MAIN)!;
    expect(main).toContain('globalThis.__zcodeEventTasksHostPorts');
    expect(main).toContain('zpt:event-');
    expect(main).toContain(MARKER);
    const host = build.filesOut.get(HOST)!;
    expect(host).toContain('globalThis.__zcodeEventTasksHost');
    expect(host).toContain('taskToken:er');
    expect(host).toContain('modelToken:Ki');
    expect(host).toContain('getLocal:()=>Yt');
    expect(host).toContain(MARKER);
    const preload = build.filesOut.get(PRELOAD)!;
    expect(preload).toContain('zcodeEventTasks');
    expect(preload).toContain(MARKER);
    const cli = build.filesOut.get('glm/zcode.cjs')!;
    expect(cli).toContain('__zcodeEventTasksCli');
    expect(cli).toContain('builtInMcpServers:{...Ie,...');
    expect(cli).toContain('event-tasks-mcp-');
    expect(cli).toContain(MARKER);
    const css = build.filesOut.get(RENDERER_CSS)!;
    expect(css).toContain('[data-zp-event-panel]');
    expect(css).toContain('data-zp-on~="event-tasks"');
    expect(css).toContain('> :has(> [data-testid="offpeak-tab"])');
    expect(css).toContain('> :not([data-testid="offpeak-tab"]):not([data-zp-event-actions])');
    expect(css).not.toContain('> :not(:has([data-testid="offpeak-tab"]))');
    // Stacked form fields keep natural height; only inline rows use a shared basis.
    expect(css).not.toContain('flex: 1 1 200px');
    expect(css).toContain('.zpe-inline-fields');
  });

  it('composes with env-session on the CLI built-in MCP table', async () => {
    const build = await buildWithCli([runtime, envKernel, envSession, eventTasks]);
    const cli = build.filesOut.get('glm/zcode.cjs')!;
    expect(cli).toContain('__zcodeEnvSession');
    expect(cli).toContain('__zcodeEventTasksCli');
    expect(cli).toContain('builtInMcpServers:{...Ie,...');
    expect(cli).toContain('Ie={...YBi({pluginOutcome:Y,workingDirectory:a})');
  });

  it('fails when required anchors are missing or duplicated', async () => {
    await expect(
      buildWithCli([runtime, eventTasks], fixture({ renderer: 'const a=1;\n' })),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    await expect(
      buildWithCli([runtime, eventTasks], fixture({ renderer: `${RENDERER_FIXTURE}${RENDERER_FIXTURE}` })),
    ).rejects.toMatchObject({ code: 'anchor-count' });
    await expect(
      buildWithCli(
        [runtime, eventTasks],
        fixture({ main: 'import{createRequire as gB}from"node:module";const main=1;\n' }),
      ),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    await expect(
      buildWithCli([runtime, eventTasks], fixture({ host: 'const host=1;\n' })),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('builds through the standard fixture helper without CLI when targeting only non-CLI entries', async () => {
    await expect(buildFixture([runtime, eventTasks], { only: [UNIT] }, fixture())).rejects.toMatchObject({
      code: 'target-missing',
    });
  });
});

describe('event-tasks schema validation', () => {
  const source = { code: 'export default function () { return {}; }' };
  const base = {
    title: '测试任务',
    prompt: '收到邮件后整理待办',
    workspacePath: '/workspace/demo',
    source,
  };

  it('normalizes defaults and arbitrary source definitions', () => {
    const task = normalizeTaskInput(base, undefined, 1000);
    expect(task.id).toMatch(/^event-/);
    expect(task.mode).toBe('build');
    expect(task.enabled).toBe(true);
    expect(task.debounceMs).toBe(2000);
    expect(task.busyPolicy).toBe('merge');
    expect(task.maxPerHour).toBe(30);
    expect(task.maxQueue).toBe(20);
    expect(task.source).toEqual(source);
    expect(
      normalizeSource({
        module: '/tmp/source.mjs',
        config: { path: '/tmp/inbox', intervalMs: 5000 },
      }),
    ).toEqual({
      module: '/tmp/source.mjs',
      config: { path: '/tmp/inbox', intervalMs: 5000 },
    });
    expect(summarizeSource(task.source)).toContain('内联脚本');
    expect(summarizeSource({ module: '/tmp/source.mjs', config: { path: '/x' } })).toContain(
      '模块：source.mjs',
    );
  });

  it('rejects malformed paths, sources and model selections', () => {
    expect(() => normalizeTaskInput({ ...base, workspacePath: 'relative' }, undefined, 1)).toThrow(
      /绝对路径/,
    );
    expect(() => normalizeTaskInput({ ...base, prompt: '   ' }, undefined, 1)).toThrow(/prompt/);
    expect(() => normalizeSource({})).toThrow(/code/);
    expect(() => normalizeSource({ code: 'x', module: '/tmp/source.mjs' })).toThrow(/只能填写一个/);
    expect(() => normalizeSource({ module: 'relative.mjs' })).toThrow(/绝对路径/);
    expect(() => normalizeSource({ code: 'x', config: [] })).toThrow(/JSON 对象/);
    expect(
      normalizeTaskInput(
        { ...base, modelSelection: { providerId: 'p', modelId: 'm', options: { reasoningLevel: 'high' } } },
        undefined,
        1,
      ).modelSelection,
    ).toEqual({ providerId: 'p', modelId: 'm', options: { reasoningLevel: 'high' } });
    expect(() => normalizeTaskInput({ ...base, modelSelection: { providerId: 'p' } }, undefined, 1)).toThrow(
      /providerId/,
    );
  });
});

function makeTask(engine: EventTaskEngine, overrides: Partial<EventTask> = {}): EventTask {
  const input: Record<string, unknown> = {
    title: '引擎测试',
    prompt: '处理事件',
    workspacePath: '/workspace/demo',
    source: { code: 'export default function () { return {}; }' },
    debounceMs: 1000,
    busyPolicy: 'merge',
    maxPerHour: 5,
    ...overrides,
  };
  return engine.createTask(input);
}

describe('event-tasks engine', () => {
  it('deduplicates seen events, debounces bursts and merges event details', () => {
    vi.useFakeTimers();
    const dispatched: Array<{ runId: string; prompt: string; events: number }> = [];
    const engine = new EventTaskEngine({
      now: () => Date.now(),
      dispatch: (_task, run, prompt) => {
        dispatched.push({ runId: run.id, prompt, events: run.events.length });
      },
    });
    const task = makeTask(engine);
    const t0 = Date.now();
    expect(engine.ingestEvent(task.id, { id: 'e1', summary: '文件变化：a', at: t0 })).toBe(true);
    expect(engine.ingestEvent(task.id, { id: 'e1', summary: '文件变化：a', at: t0 })).toBe(false);
    vi.advanceTimersByTime(500);
    expect(engine.ingestEvent(task.id, { id: 'e2', summary: '文件变化：b', at: t0 + 500 })).toBe(true);
    expect(dispatched).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]!.events).toBe(2);
    expect(dispatched[0]!.prompt).toContain('文件变化：a');
    expect(dispatched[0]!.prompt).toContain('文件变化：b');
    expect(engine.getTask(task.id)!.runCount).toBe(1);
    vi.useRealTimers();
  });

  it('merges queued or drops events according to the busy policy', () => {
    vi.useFakeTimers();
    const dispatched: Array<{ runId: string; events: number }> = [];
    const engine = new EventTaskEngine({
      dispatch: (_task, run) => {
        dispatched.push({ runId: run.id, events: run.events.length });
      },
    });
    const mergeTask = makeTask(engine, { busyPolicy: 'merge', debounceMs: 0 });
    const run1 = engine.runNow(mergeTask.id);
    expect(run1.started).toBe(true);
    vi.advanceTimersByTime(10);
    engine.ingestEvent(mergeTask.id, { id: 'm1', summary: '事件一' });
    vi.advanceTimersByTime(10);
    engine.ingestEvent(mergeTask.id, { id: 'm2', summary: '事件二' });
    vi.advanceTimersByTime(10);
    expect(dispatched).toHaveLength(1);
    engine.runFinished(run1.runId!, 'succeeded');
    expect(dispatched).toHaveLength(2);
    expect(dispatched[1]!.events).toBe(2);
    expect(engine.getRuns(mergeTask.id)[0]!.status).toBe('starting');

    const dropTask = makeTask(engine, { busyPolicy: 'drop', debounceMs: 0 });
    const dropRun = engine.runNow(dropTask.id);
    engine.ingestEvent(dropTask.id, { id: 'd1', summary: '忙时事件' });
    vi.advanceTimersByTime(10);
    const skipped = engine.getRuns(dropTask.id).find((run) => run.status === 'skipped');
    expect(skipped?.skipReason).toBe('忙时丢弃');
    engine.runFinished(dropRun.runId!, 'succeeded');

    const queueTask = makeTask(engine, { busyPolicy: 'queue', debounceMs: 0, maxQueue: 2 });
    const queueRun = engine.runNow(queueTask.id);
    engine.ingestEvent(queueTask.id, { id: 'q1', summary: '排队一' });
    vi.advanceTimersByTime(10);
    engine.ingestEvent(queueTask.id, { id: 'q2', summary: '排队二' });
    vi.advanceTimersByTime(10);
    engine.ingestEvent(queueTask.id, { id: 'q3', summary: '排队三' });
    vi.advanceTimersByTime(10);
    expect(engine.getRuns(queueTask.id).filter((run) => run.status === 'skipped')).toHaveLength(1);
    engine.runFinished(queueRun.runId!, 'succeeded');
    expect(engine.getRuns(queueTask.id).filter((run) => run.status === 'starting')).toHaveLength(1);
    vi.useRealTimers();
  });

  it('enforces the hourly cap and allows manual runs', () => {
    vi.useFakeTimers();
    const engine = new EventTaskEngine({ dispatch: () => undefined, now: () => Date.now() });
    const task = makeTask(engine, { maxPerHour: 2, debounceMs: 0 });
    for (const id of ['e1', 'e2']) {
      engine.ingestEvent(task.id, { id, summary: id });
      vi.advanceTimersByTime(10);
      const run = engine.getRuns(task.id).find((item) => item.status === 'starting');
      expect(run).toBeDefined();
      engine.runFinished(run!.id, 'succeeded');
      vi.advanceTimersByTime(1000);
    }
    engine.ingestEvent(task.id, { id: 'e3', summary: '超过上限' });
    vi.advanceTimersByTime(10);
    expect(engine.getTask(task.id)!.runCount).toBe(2);
    const skipped = engine.getRuns(task.id).find((run) => run.status === 'skipped');
    expect(skipped?.skipReason).toBe('每小时上限');
    expect(engine.getTask(task.id)!.lastError).toBeUndefined();
    // Manual runs bypass the hourly cap.
    const manual = engine.runNow(task.id);
    expect(manual.started).toBe(true);
    engine.runFinished(manual.runId!, 'succeeded');
    expect(engine.getTask(task.id)!.runCount).toBe(3);
    engine.setEnabled(task.id, false);
    expect(() => engine.runNow(task.id)).toThrow(/停用/);
    vi.useRealTimers();
  });

  it('sanitizes event data and detector state so persistence cannot break', () => {
    vi.useFakeTimers();
    const logs: string[] = [];
    const engine = new EventTaskEngine({
      dispatch: () => undefined,
      onLog: (message) => logs.push(message),
    });
    const task = makeTask(engine, { debounceMs: 0 });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(engine.ingestEvent(task.id, { id: 'bad-data', summary: '坏数据', data: circular })).toBe(true);
    expect(
      engine.ingestEvent(task.id, { id: 'big-data', summary: '大数据', data: { text: 'x'.repeat(20_000) } }),
    ).toBe(true);
    vi.advanceTimersByTime(10);
    const tooLong = 'x'.repeat(600);
    expect(engine.ingestEvent(task.id, { id: tooLong, summary: 'id 过长' })).toBe(false);
    const runs = engine.getRuns(task.id);
    expect(runs).toHaveLength(1);
    for (const run of runs) {
      for (const event of run.events) {
        expect(event.data).toBeUndefined();
      }
    }
    expect(() => JSON.stringify(engine.snapshotState())).not.toThrow();
    expect(logs.some((line) => line.includes('event data dropped'))).toBe(true);

    expect(engine.setDetectorState(task.id, { ok: 1 })).toBe(true);
    const state = engine.getDetectorState(task.id);
    state.changed = true;
    expect(engine.getDetectorState(task.id)).toEqual({ ok: 1 });
    expect(engine.setDetectorState(task.id, circular)).toBe(false);
    expect(engine.setDetectorState(task.id, { blob: 'x'.repeat(140_000) })).toBe(false);
    expect(engine.getDetectorState(task.id)).toEqual({ ok: 1 });
    vi.useRealTimers();
  });

  it('clears pending debounce events when the source changes', () => {
    vi.useFakeTimers();
    const dispatched: number[] = [];
    const engine = new EventTaskEngine({
      dispatch: (_task, run) => dispatched.push(run.events.length),
      now: () => Date.now(),
    });
    const task = makeTask(engine, { debounceMs: 5000 });
    engine.ingestEvent(task.id, { id: 'pending-1', summary: '待发事件' });
    engine.updateTask(task.id, { source: { code: 'export default () => ({ stop() {} });' } });
    vi.advanceTimersByTime(6000);
    expect(dispatched).toEqual([]);
    vi.useRealTimers();
  });

  it('marks a stuck active run as failed after the run timeout', () => {
    vi.useFakeTimers();
    const engine = new EventTaskEngine({ dispatch: () => undefined, now: () => Date.now() });
    const task = makeTask(engine, { debounceMs: 0 });
    const started = engine.runNow(task.id);
    expect(started.started).toBe(true);
    vi.advanceTimersByTime(6 * 60 * 60 * 1000 + 1);
    expect(engine.getTask(task.id)!.lastStatus).toBe('failed');
    expect(engine.getRuns(task.id)[0]!.status).toBe('failed');
    expect(engine.getRuns(task.id)[0]!.error).toContain('超时');
    vi.useRealTimers();
  });

  it('survives a restart and marks interrupted runs as failed', () => {
    const engine = new EventTaskEngine({ dispatch: () => undefined, now: () => 5000 });
    const task = makeTask(engine, { debounceMs: 0 });
    engine.ingestEvent(task.id, { id: 'seen-1', summary: '旧事件' });
    engine.runNow(task.id);
    const state: StoredStateFile = engine.snapshotState();
    const next = new EventTaskEngine({ dispatch: () => undefined, now: () => 9000 });
    next.load([task], state);
    const runs = next.getRuns(task.id);
    expect(runs[0]!.status).toBe('failed');
    expect(runs[0]!.error).toContain('重启');
    expect(next.getTask(task.id)!.lastStatus).toBe('failed');
    expect(next.getTask(task.id)!.lastError).toContain('重启');
    expect(next.hasSeen(task.id, 'seen-1')).toBe(true);
  });
});

describe('event-tasks store', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.useRealTimers();
  });

  it('round-trips tasks and state and remembers the control socket path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-event-tasks-store-'));
    dirs.push(dir);
    const fs = await import('node:fs');
    const path = await import('node:path');
    const store = new EventTaskStore(
      fs as unknown as EventStoreFs,
      path,
      path.join(dir, 'zcode-patches'),
      path.join(dir, 'logs'),
    );
    store.ensureDirs();
    expect(store.loadTasks().tasks).toEqual([]);
    const task = normalizeTaskInput(
      {
        prompt: '任务',
        workspacePath: '/workspace/a',
        source: { code: 'export default function () { return {}; }' },
      },
      undefined,
      123,
    );
    store.saveTasks([task]);
    store.saveState({
      schemaVersion: 1,
      tasks: {
        [task.id]: { seen: ['e1'], detector: { snapshot: {} }, hourlyStarts: [], runs: [] },
      },
    });
    store.writeControl({ socketPath: '/tmp/a.sock', pid: 42, updatedAt: 1 });
    const loaded = store.loadTasks();
    expect(loaded.problems).toEqual([]);
    expect(loaded.tasks).toHaveLength(1);
    expect(loaded.tasks[0]!.id).toBe(task.id);
    expect(store.loadState().tasks[task.id]!.seen).toEqual(['e1']);
    expect(store.readControl()).toEqual({ socketPath: '/tmp/a.sock', pid: 42 });
    const file = readFileSync(store.tasksFile, 'utf8');
    expect(file).toContain('"schemaVersion": 1');
    store.clearControl();
    expect(store.readControl()).toBeNull();
    mkdirSync(path.join(dir, 'extra'), { recursive: true });
  });

  it('refuses a newer task schema instead of overwriting it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-event-tasks-store-newer-'));
    dirs.push(dir);
    const fs = await import('node:fs');
    const path = await import('node:path');
    const store = new EventTaskStore(
      fs as unknown as EventStoreFs,
      path,
      path.join(dir, 'zcode-patches'),
      path.join(dir, 'logs'),
    );
    store.ensureDirs();
    writeFileSync(store.tasksFile, JSON.stringify({ schemaVersion: 99, tasks: [] }));
    expect(() => store.loadTasks()).toThrow(/schemaVersion/);
    writeFileSync(store.stateFile, JSON.stringify({ schemaVersion: 99, tasks: {} }));
    expect(() => store.loadState()).toThrow(/schemaVersion/);
  });

  it('keeps a backup of an unparseable tasks.json before overwriting it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-event-tasks-store-corrupt-'));
    dirs.push(dir);
    const fs = await import('node:fs');
    const path = await import('node:path');
    const store = new EventTaskStore(
      fs as unknown as EventStoreFs,
      path,
      path.join(dir, 'zcode-patches'),
      path.join(dir, 'logs'),
    );
    store.ensureDirs();
    writeFileSync(store.tasksFile, '{not json');
    const loaded = store.loadTasks();
    expect(loaded.problems.length).toBeGreaterThan(0);
    store.saveTasks([]);
    expect(readFileSync(`${store.tasksFile}.corrupt.bak`, 'utf8')).toBe('{not json');
  });

  it('hashes event identities stably', () => {
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
  });
});
