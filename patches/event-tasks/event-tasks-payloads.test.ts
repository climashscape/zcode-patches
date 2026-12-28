import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import * as os from 'node:os';
import * as path from 'node:path';
import * as realFs from 'node:fs';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { installRuntime } from '../../src/payload-kit/flags.js';
import { computeState, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { loadPayloads } from '../../test/helpers/payloads.js';
import cliPayload, { type CliHost } from './payload/cli.js';
import hostPayload, {
  type HostModelService,
  type HostPort,
  type HostServiceRegistry,
  type HostTaskService,
} from './payload/host.js';
import mainPayload, { type MainHost } from './payload/main.js';
import { EVENT_IPC } from './lib/ipc.js';
import { EVENT_TASKS_UNIT } from './lib/schema.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  vi.useRealTimers();
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const tempDataDir = (): string => {
  const previous = process.env.ZCODE_DATA_DIR;
  const dir = tempDir('zp-event-data-');
  process.env.ZCODE_DATA_DIR = dir;
  cleanups.push(() => {
    if (previous === undefined) delete process.env.ZCODE_DATA_DIR;
    else process.env.ZCODE_DATA_DIR = previous;
  });
  return dir;
};

function installHostForTest(options: { modelService?: HostModelService; failSendPrompt?: boolean } = {}) {
  const port: HostPort & { messages: unknown[] } = {
    messages: [],
    postMessage(message) {
      this.messages.push(message);
    },
  };
  const taskInputs: Array<Record<string, unknown>> = [];
  const prompts: Array<Record<string, unknown>> = [];
  const unread: Array<Record<string, unknown>> = [];
  const deleted: Array<Record<string, unknown>> = [];
  let terminalListener: ((event: { taskId: string; inputId?: string; outcome?: string }) => void) | undefined;
  let disposed = false;
  const taskService: HostTaskService = {
    createTask(input) {
      taskInputs.push(input);
      return Promise.resolve({ taskId: `task-${taskInputs.length}`, traceId: 'trace-1' });
    },
    sendPrompt(input) {
      prompts.push(input);
      if (options.failSendPrompt) return Promise.reject(new Error('send failed'));
      return Promise.resolve({});
    },
    onDynamicTaskTerminalOutcome() {
      return (listener) => {
        terminalListener = listener;
        return {
          dispose() {
            disposed = true;
          },
        };
      };
    },
    setTaskUnread(input) {
      unread.push(input);
      return Promise.resolve({});
    },
    deleteTask(input) {
      deleted.push(input);
      return Promise.resolve({});
    },
  };
  const providersFixture = [
    {
      providerId: 'provider-a',
      providerName: 'Provider A',
      models: [
        {
          modelId: 'model-a',
          config: {
            optionSpecs: {
              reasoningLevel: { values: ['low', 'medium', 'high'], default: 'high' },
            },
          },
        },
      ],
    },
  ];
  const modelService: HostModelService = options.modelService ?? {
    getView(viewOptions) {
      if (viewOptions && 'selection' in viewOptions) {
        return Promise.resolve({
          selectionIssue: 'reasoning-level-missing',
          effectiveSelection: { providerId: 'provider-a', modelId: 'model-a' },
          providers: providersFixture,
        });
      }
      return Promise.resolve({
        providers: providersFixture,
        preferredSelection: {
          providerId: 'provider-a',
          modelId: 'model-a',
          options: { reasoningLevel: 'high' },
        },
      });
    },
  };
  const services: HostServiceRegistry = {
    getOptional<T>(token: unknown): T | undefined {
      if (token === 'TASK') return taskService as T;
      if (token === 'MODEL') return modelService as T;
      return undefined;
    },
  };
  installHostForTestBindings({
    port,
    taskToken: 'TASK',
    modelToken: 'MODEL',
    getLocal: () => services,
  });
  return {
    port,
    taskInputs,
    prompts,
    unread,
    deleted,
    fireTerminal(event: { taskId: string; inputId?: string; outcome?: string }) {
      terminalListener?.(event);
    },
    wasDisposed: () => disposed,
  };
}

function installHostForTestBindings(bindings: {
  port: HostPort;
  taskToken: unknown;
  modelToken: unknown;
  getLocal(): HostServiceRegistry | null;
}) {
  hostPayload(bindings, {});
}

async function hostHandle(message: unknown): Promise<void> {
  const hook = (globalThis as { __zcodeEventTasksHost?: { handle(message: unknown): Promise<void> } })
    .__zcodeEventTasksHost;
  await hook?.handle(message);
}

describe('event-tasks host payload', () => {
  it('lists providers and preferred selection via the model selection service', async () => {
    const harness = installHostForTest();
    await hostHandle({ type: 'zpt:event-models', requestId: 'req-1' });
    expect(harness.port.messages).toHaveLength(1);
    expect(harness.port.messages[0]).toEqual({
      type: 'zpt:event-models-result',
      requestId: 'req-1',
      ok: true,
      providers: [
        {
          providerId: 'provider-a',
          providerName: 'Provider A',
          models: [
            {
              modelId: 'model-a',
              reasoningLevels: ['low', 'medium', 'high'],
              defaultReasoningLevel: 'high',
            },
          ],
        },
      ],
      preferredSelection: {
        providerId: 'provider-a',
        modelId: 'model-a',
        options: { reasoningLevel: 'high' },
      },
    });
  });

  it('creates a task, sends the prompt and reports its terminal outcome', async () => {
    const harness = installHostForTest();
    await hostHandle({
      type: 'zpt:event-run',
      runId: 'run-1',
      prompt: '处理事件',
      task: {
        id: 'event-1',
        title: '监听文件',
        workspacePath: '/workspace/demo',
        workspaceIdentity: 'identity-1',
        modelSelection: { providerId: 'provider-a', modelId: 'model-a' },
        mode: 'build',
      },
    });
    expect(harness.taskInputs).toEqual([
      {
        workspacePath: '/workspace/demo',
        workspaceIdentity: 'identity-1',
        modelSelection: {
          providerId: 'provider-a',
          modelId: 'model-a',
          options: { reasoningLevel: 'high' },
        },
        mode: 'build',
      },
    ]);
    expect(harness.prompts).toEqual([
      {
        taskId: 'task-1',
        traceId: 'run-1',
        content: '处理事件',
        clientMode: 'desktop-continuous',
      },
    ]);
    expect(harness.port.messages[0]).toEqual({
      type: 'zpt:event-run-result',
      runId: 'run-1',
      ok: true,
      taskId: 'task-1',
      sessionId: 'task-1',
    });
    harness.fireTerminal({ taskId: 'task-1', inputId: 'run-1', outcome: 'succeeded' });
    expect(harness.port.messages.at(-1)).toEqual({
      type: 'zpt:event-run-finished',
      runId: 'run-1',
      taskId: 'task-1',
      outcome: 'succeeded',
    });
    expect(harness.unread).toEqual([
      { taskId: 'task-1', workspacePath: '/workspace/demo', workspaceIdentity: 'identity-1', unread: true },
    ]);
    expect(harness.wasDisposed()).toBe(true);
  });

  it('rejects a run when local services are unavailable', async () => {
    installHostForTestBindings({
      port: { postMessage: () => undefined },
      taskToken: 'TASK',
      modelToken: 'MODEL',
      getLocal: () => null,
    });
    await expect(
      hostHandle({
        type: 'zpt:event-run',
        runId: 'run-2',
        prompt: 'x',
        task: { workspacePath: '/ws' },
      }),
    ).rejects.toThrow(/not initialized/);
  });

  it('defaults a missing reasoning level to the last supported level and rejects unsupported ones', async () => {
    const providers = [
      {
        providerId: 'provider-a',
        models: [
          {
            modelId: 'model-a',
            config: { optionSpecs: { reasoningLevel: { values: ['low', 'high'] } } },
          },
        ],
      },
    ];
    const harness = installHostForTest({
      modelService: {
        getView(options) {
          if (options && 'selection' in options) {
            return Promise.resolve({
              selectionIssue: 'reasoning-level-missing',
              effectiveSelection: { providerId: 'provider-a', modelId: 'model-a' },
              providers,
            });
          }
          return Promise.resolve({ providers });
        },
      },
    });
    await hostHandle({
      type: 'zpt:event-run',
      runId: 'run-default-level',
      prompt: '处理事件',
      task: {
        workspacePath: '/ws',
        modelSelection: { providerId: 'provider-a', modelId: 'model-a' },
      },
    });
    expect(harness.taskInputs[0]!.modelSelection).toEqual({
      providerId: 'provider-a',
      modelId: 'model-a',
      options: { reasoningLevel: 'high' },
    });

    const badHarness = installHostForTest({
      modelService: {
        getView() {
          return Promise.resolve({
            selectionIssue: 'reasoning-level-not-supported',
            effectiveSelection: { providerId: 'provider-a', modelId: 'model-a' },
            providers,
          });
        },
      },
    });
    await expect(
      hostHandle({
        type: 'zpt:event-run',
        runId: 'run-bad-level',
        prompt: '处理事件',
        task: {
          workspacePath: '/ws',
          modelSelection: {
            providerId: 'provider-a',
            modelId: 'model-a',
            options: { reasoningLevel: 'ultra' },
          },
        },
      }),
    ).rejects.toThrow(/不支持思考档位/);
    expect(badHarness.taskInputs).toHaveLength(0);
  });

  it('treats a retried runId as the same run instead of creating a duplicate task', async () => {
    const harness = installHostForTest();
    const message = {
      type: 'zpt:event-run',
      runId: 'run-retry',
      prompt: '处理事件',
      task: { workspacePath: '/ws' },
    };
    await Promise.all([hostHandle(message), hostHandle(message)]);
    expect(harness.taskInputs).toHaveLength(1);
    expect(harness.prompts).toHaveLength(1);
    const results = harness.port.messages.filter(
      (entry) => (entry as { type?: string }).type === 'zpt:event-run-result',
    );
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect((results[0] as { ok?: boolean; taskId?: string }).taskId).toBe('task-1');
  });

  it('removes a half-created task when sending the prompt fails', async () => {
    const harness = installHostForTest({ failSendPrompt: true });
    await expect(
      hostHandle({
        type: 'zpt:event-run',
        runId: 'run-send-fail',
        prompt: '处理事件',
        task: { workspacePath: '/ws', workspaceIdentity: 'id-1' },
      }),
    ).rejects.toThrow(/send failed/);
    expect(harness.deleted).toEqual([{ taskId: 'task-1', workspacePath: '/ws', workspaceIdentity: 'id-1' }]);
  });
});

describe('event-tasks CLI payload', () => {
  it('materializes the MCP script only when the unit is enabled', () => {
    const home = tempDir('zp-event-cli-');
    const previous = process.env.ZCODE_DATA_DIR;
    delete process.env.ZCODE_DATA_DIR;
    cleanups.push(() => {
      if (previous === undefined) delete process.env.ZCODE_DATA_DIR;
      else process.env.ZCODE_DATA_DIR = previous;
      delete (globalThis as { __zcodeEventTasksCli?: unknown }).__zcodeEventTasksCli;
    });
    const host: CliHost = {
      fs: realFs,
      path: {
        join: (...parts: string[]) => path.join(...parts),
      },
      os: { homedir: () => home },
    };
    cliPayload(host, {
      serverCode: '((host,data)=>{globalThis.__mcpRan=true;})',
      serverHash: 'abcdef123456',
      clientVersion: '4.2.1',
    });
    const api = (
      globalThis as { __zcodeEventTasksCli?: { serverConfig: (sid?: string, ws?: string) => unknown } }
    ).__zcodeEventTasksCli;
    expect(api?.serverConfig('sess', '/ws')).toBeNull();
    const settingsFile = path.join(home, '.zcode', 'zcode-patches', 'settings.json');
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, JSON.stringify({ units: { 'event-tasks': true } }));
    const config = api?.serverConfig('sess', '/ws') as Record<
      string,
      { type: string; args: string[]; env: Record<string, string>; source: { kind: string } }
    > | null;
    expect(config).not.toBeNull();
    const server = config!.event_tasks!;
    expect(server.type).toBe('stdio');
    expect(server.args[1]).toContain('event-tasks-mcp-abcdef123456.cjs');
    expect(server.env.ZCODE_EVENT_TASKS_DIR).toContain(path.join('zcode-patches', 'event-tasks'));
    expect(server.env.ZCODE_EVENT_TASKS_WORKSPACE).toBe('/ws');
    expect(server.env.ZCODE_SESSION_ID).toBe('sess');
    const script = readFileSync(server.args[1]!, 'utf8');
    expect(script).toContain("'use strict'");
    expect(script).toContain('__mcpRan');
  });

  it('serves MCP tools over stdio and forwards calls to the control socket', async () => {
    const dir = tempDir('zp-event-mcp-');
    const registry = await loadPayloads();
    const code = registry.get('event-tasks', 'mcp-server');
    const scriptPath = path.join(dir, 'server.cjs');
    writeFileSync(scriptPath, `'use strict';\n(${code})({loadModule: require}, {version:'1.0.0'});\n`);
    const eventDir = path.join(dir, 'event-tasks');
    mkdirSync(eventDir, { recursive: true });
    const socketPath = path.join(dir, 'control.sock');
    const requests: Array<Record<string, unknown>> = [];
    const server = createServer((socket) => {
      let buffer = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        const newline = buffer.indexOf('\n');
        if (newline < 0) return;
        const request = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>;
        requests.push(request);
        const result =
          request.op === 'list'
            ? { tasks: [{ id: 'event-1', title: 'demo' }] }
            : { enabled: true, taskCount: 1 };
        socket.write(`${JSON.stringify({ id: request.id, ok: true, result })}\n`);
      });
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    cleanups.push(() => server.close());
    writeFileSync(
      path.join(eventDir, 'control.json'),
      JSON.stringify({ socketPath, pid: process.pid, updatedAt: Date.now() }),
    );
    const child = spawn(process.execPath, ['--no-warnings', scriptPath], {
      env: { ...process.env, ZCODE_EVENT_TASKS_DIR: eventDir, ZCODE_EVENT_TASKS_WORKSPACE: '/ws' },
    });
    cleanups.push(() => child.kill());
    const lines: string[] = [];
    let buffer = '';
    const waitForLines = (count: number): Promise<void> =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`MCP timeout; got ${lines.length} lines`)), 5000);
        const onData = (chunk: Buffer): void => {
          buffer += chunk.toString('utf8');
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line) lines.push(line);
            newline = buffer.indexOf('\n');
          }
          if (lines.length >= count) {
            clearTimeout(timer);
            child.stdout.off('data', onData);
            resolve();
          }
        };
        child.stdout.on('data', onData);
      });
    const output = waitForLines(3);
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05' },
      })}\n`,
    );
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'event_task_list', arguments: {} },
      })}\n`,
    );
    await output;
    const responses = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect((responses[0]!.result as { serverInfo: { name: string } }).serverInfo.name).toBe('event-tasks');
    const tools = (responses[1]!.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name);
    expect(tools).toContain('event_task_create');
    expect(tools).toContain('event_task_update');
    expect(tools).toContain('event_task_source_guide');
    expect(tools).toContain('event_task_emit');
    const content = (responses[2]!.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(content)).toEqual({ tasks: [{ id: 'event-1', title: 'demo' }] });
    expect(requests.some((request) => request.op === 'list')).toBe(true);
  });
});

describe('event-tasks main payload', () => {
  it('registers IPC handlers, persists tasks and stops with the runtime switch', async () => {
    const dataDir = tempDataDir();
    const catalog: UnitCatalogEntry[] = [
      {
        id: EVENT_TASKS_UNIT,
        title: { zh: '事件任务', en: 'Event tasks' },
        description: { zh: '', en: '' },
        defaultEnabled: false,
        experimental: true,
        settings: [],
      },
    ];
    const runtime = installRuntime('test', catalog, computeState({ [EVENT_TASKS_UNIT]: true }, {}, catalog));
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const listenPaths: string[] = [];
    const electron = {
      ipcMain: {
        handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) {
          handlers.set(channel, listener);
        },
        removeHandler() {
          return undefined;
        },
      },
      webContents: { getAllWebContents: () => [] },
    };
    const net = {
      createServer(listener: (socket: unknown) => void) {
        void listener;
        return {
          listen(socketPath: string, callback?: () => void) {
            listenPaths.push(socketPath);
            callback?.();
          },
          close() {
            return undefined;
          },
          on() {
            return undefined;
          },
        };
      },
    };
    const modules: Record<string, unknown> = {
      'node:fs': realFs,
      'node:path': path,
      'node:os': os,
      'node:net': net,
      'node:url': { pathToFileURL },
      electron,
    };
    const host: MainHost = {
      require<T>(id: string): T {
        return modules[id] as T;
      },
    };
    mainPayload(host);
    cleanups.push(() => {
      runtime.apply({ flags: { [EVENT_TASKS_UNIT]: false }, values: {} });
      delete (globalThis as { __zcodeEventTasksMain?: unknown }).__zcodeEventTasksMain;
      delete (globalThis as { __zcodeEventTasksHostPorts?: unknown }).__zcodeEventTasksHostPorts;
    });
    const appEvent = {
      sender: {
        getURL: () => 'file:///opt/ZCode/resources/app.asar/out/renderer/index.html',
        isDestroyed: () => false,
      },
    };
    const call = (channel: string, ...args: unknown[]): unknown => {
      const handler = handlers.get(channel);
      expect(handler).toBeDefined();
      return handler!(appEvent, ...args);
    };
    expect(handlers.has(EVENT_IPC.list)).toBe(true);
    const initial = call(EVENT_IPC.list) as { enabled: boolean; tasks: unknown[] };
    expect(initial.enabled).toBe(true);
    expect(initial.tasks).toEqual([]);
    const created = call(EVENT_IPC.create, {
      title: '事件源测试',
      prompt: '处理事件',
      workspacePath: dataDir,
      source: {
        code: 'export default function (ctx) { ctx.onExternalEvent((e) => ctx.emit(e)); return { stop() {} }; }',
        config: { tag: 'demo' },
      },
      debounceMs: 100,
      maxPerHour: 5,
    }) as { task: { id: string; title: string; source: { code?: string } } };
    expect(created.task.id).toMatch(/^event-/);
    expect(created.task.source.code).toContain('onExternalEvent');
    const tasksFile = path.join(dataDir, 'zcode-patches', 'event-tasks', 'tasks.json');
    expect(existsSync(tasksFile)).toBe(true);
    const sourcesDir = path.join(dataDir, 'zcode-patches', 'event-tasks', 'sources');
    expect(existsSync(sourcesDir)).toBe(true);
    expect(realFs.readdirSync(sourcesDir).some((name) => name.startsWith(`${created.task.id}-`))).toBe(true);
    const listed = call(EVENT_IPC.list) as { tasks: Array<{ id: string }> };
    expect(listed.tasks.map((task) => task.id)).toEqual([created.task.id]);
    const status = call(EVENT_IPC.status) as { enabled: boolean; taskCount: number; socketPath?: string };
    expect(status.enabled).toBe(true);
    expect(status.taskCount).toBe(1);
    expect(status.socketPath).toBeDefined();
    expect(listenPaths.length).toBe(1);
    const runs = call(EVENT_IPC.runs, created.task.id) as { runs: unknown[] };
    expect(runs.runs).toEqual([]);
    const updated = call(EVENT_IPC.update, created.task.id, { title: '改名事件' }) as {
      task: { title: string };
    };
    expect(updated.task.title).toBe('改名事件');
    const counterKey = '__zpEventTaskStartCounts';
    const counterGlobal = globalThis as Record<string, unknown>;
    counterGlobal[counterKey] = {};
    const starts = counterGlobal[counterKey] as Record<string, number>;
    const counterSource =
      'export default function (ctx) { globalThis.__zpEventTaskStartCounts[ctx.task.id] = (globalThis.__zpEventTaskStartCounts[ctx.task.id] ?? 0) + 1; return { stop() {} }; }';
    const second = call(EVENT_IPC.create, {
      title: '第二个任务',
      prompt: '处理事件',
      workspacePath: dataDir,
      source: { code: counterSource },
    }) as { task: { id: string } };
    const firstCounter = call(EVENT_IPC.update, created.task.id, { source: { code: counterSource } }) as {
      task: { id: string };
    };
    const waitForCount = async (taskId: string, value: number): Promise<void> => {
      const started = Date.now();
      while ((starts[taskId] ?? 0) < value) {
        if (Date.now() - started > 2000) throw new Error(`task start timeout ${taskId}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    await Promise.all([waitForCount(firstCounter.task.id, 1), waitForCount(second.task.id, 1)]);
    const cleared = call(EVENT_IPC.clearSeen, firstCounter.task.id) as { ok: boolean };
    expect(cleared.ok).toBe(true);
    await waitForCount(firstCounter.task.id, 2);
    expect(starts[second.task.id]).toBe(1);
    delete counterGlobal[counterKey];
    runtime.apply({ flags: { [EVENT_TASKS_UNIT]: false }, values: {} });
    const afterStop = call(EVENT_IPC.status) as { enabled: boolean };
    expect(afterStop.enabled).toBe(false);
    expect(() => call(EVENT_IPC.list)).toThrow(/未开启/);
  });
});
