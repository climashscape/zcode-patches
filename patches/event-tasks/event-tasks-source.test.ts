import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  SourceModuleDetector,
  type ExternalEventInput,
  type SourceModuleContext,
} from './lib/source-module.js';
import { normalizeTaskInput } from './lib/schema.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function makeTask(source: { code?: string; module?: string; config?: Record<string, unknown> }) {
  return normalizeTaskInput(
    {
      title: '事件源测试',
      prompt: '处理事件',
      workspacePath: '/tmp',
      source,
    },
    undefined,
    1,
  );
}

interface Harness {
  ctx: SourceModuleContext;
  events: Array<{ id: string; summary: string; data?: Record<string, unknown> }>;
  logs: string[];
  errors: Array<string | undefined>;
  state: Record<string, unknown>;
  seen: Set<string>;
  listeners: Set<(event: ExternalEventInput) => void>;
}

function harness(task: ReturnType<typeof makeTask>): Harness {
  const events: Harness['events'] = [];
  const logs: string[] = [];
  const errors: Array<string | undefined> = [];
  const state: Record<string, unknown> = {};
  const seen = new Set<string>();
  const listeners = new Set<(event: ExternalEventInput) => void>();
  const ctx: SourceModuleContext = {
    task: { id: task.id, title: task.title, prompt: task.prompt, workspacePath: task.workspacePath },
    config: task.source.config ?? {},
    now: () => Date.now(),
    log: (message) => logs.push(message),
    reportError: (message) => errors.push(message),
    emit: (event) => {
      seen.add(event.id);
      events.push({
        id: event.id,
        summary: event.summary,
        ...(event.data ? { data: event.data } : {}),
      });
      return true;
    },
    getState: () => ({ ...state }),
    setState: (next) => {
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, next);
    },
    isSeen: (id) => seen.has(id),
    markSeen: (id) => {
      seen.add(id);
    },
    onExternalEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { ctx, events, logs, errors, state, seen, listeners };
}

function detectorFor(
  task: ReturnType<typeof makeTask>,
  modulePath: string,
  h: Harness,
  options: { watchModule?: boolean; onModuleChanged?: () => void } = { watchModule: false },
) {
  return new SourceModuleDetector({
    task,
    modulePath,
    moduleUrl: `${pathToFileURL(modulePath).href}?v=1`,
    context: h.ctx,
    watchModule: options.watchModule ?? false,
    deps: {
      fs: { existsSync: () => true },
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle),
      log: (message) => h.logs.push(message),
      ...(options.onModuleChanged ? { onModuleChanged: options.onModuleChanged } : {}),
    },
  });
}

describe('event-tasks generic source module', () => {
  it('invokes the default export, passes ctx and calls stop', async () => {
    const dir = tempDir('zp-event-source-');
    const modulePath = join(dir, 'source.mjs');
    writeFileSync(
      modulePath,
      `export default function (ctx) {
        const count = (ctx.getState().count ?? 0) + 1;
        ctx.setState({ count });
        ctx.emit({ id: 'evt-' + ctx.config.tag + '-' + count, summary: 'hello ' + ctx.config.tag, data: { count } });
        return { start() { ctx.log('started'); }, stop() { ctx.log('stopped'); } };
      }\n`,
    );
    const task = makeTask({ code: 'placeholder', config: { tag: 'demo' } });
    const h = harness(task);
    const detector = detectorFor(task, modulePath, h);
    detector.start();
    await waitFor(() => h.events.length === 1 && h.logs.includes('started'));
    expect(h.events[0]).toEqual({ id: 'evt-demo-1', summary: 'hello demo', data: { count: 1 } });
    expect(h.state).toEqual({ count: 1 });
    expect(h.errors.at(-1)).toBeUndefined();
    detector.stop();
    expect(h.logs).toContain('stopped');
  });

  it('delivers external events through ctx.onExternalEvent', async () => {
    const dir = tempDir('zp-event-source-external-');
    const modulePath = join(dir, 'source.mjs');
    writeFileSync(
      modulePath,
      `export default function (ctx) {
        const off = ctx.onExternalEvent((event) => {
          ctx.emit({ id: event.id ?? 'ext', summary: event.summary ?? 'external', data: event.data });
        });
        return { stop() { off(); } };
      }\n`,
    );
    const task = makeTask({ code: 'placeholder' });
    const h = harness(task);
    const detector = detectorFor(task, modulePath, h);
    detector.start();
    await waitFor(() => h.listeners.size === 1);
    for (const listener of h.listeners)
      listener({ id: 'deploy-1', summary: '部署完成', data: { branch: 'main' } });
    expect(h.events).toEqual([{ id: 'deploy-1', summary: '部署完成', data: { branch: 'main' } }]);
    detector.stop();
    expect(h.listeners.size).toBe(0);
  });

  it('reports load failures and retries later', async () => {
    const dir = tempDir('zp-event-source-error-');
    const modulePath = join(dir, 'broken.mjs');
    writeFileSync(modulePath, 'export default function () { throw new Error("boom"); }\n');
    const task = makeTask({ code: 'placeholder' });
    const h = harness(task);
    const detector = detectorFor(task, modulePath, h);
    detector.start();
    await waitFor(() => h.errors.some((message) => message?.includes('事件源启动失败')));
    expect(h.errors.at(-1)).toContain('boom');
    detector.stop();
  });

  it('watches the module directory and only reacts to the module file name', async () => {
    const dir = tempDir('zp-event-source-watch-');
    const modulePath = join(dir, 'source.mjs');
    writeFileSync(modulePath, 'export default function () { return {}; }\n');
    const task = makeTask({ code: 'placeholder' });
    const h = harness(task);
    let watcherListener: ((...args: unknown[]) => void) | undefined;
    let closed = false;
    let changed = 0;
    let scheduled: (() => void) | undefined;
    const detector = new SourceModuleDetector({
      task,
      modulePath,
      moduleUrl: `${pathToFileURL(modulePath).href}?v=1`,
      context: h.ctx,
      watchModule: true,
      watchDir: dir,
      deps: {
        fs: {
          existsSync: () => true,
          watch: (_path, listener) => {
            watcherListener = listener;
            return {
              on: () => undefined,
              close: () => {
                closed = true;
              },
            };
          },
        },
        setTimer: (fn) => {
          scheduled = fn;
          return setTimeout(() => undefined, 0);
        },
        clearTimer: () => undefined,
        log: () => undefined,
        onModuleChanged: () => {
          changed += 1;
        },
      },
    });
    detector.start();
    await waitFor(() => watcherListener !== undefined);
    watcherListener?.('rename', 'other.mjs');
    expect(scheduled).toBeUndefined();
    watcherListener?.('rename', 'source.mjs');
    expect(scheduled).toBeDefined();
    scheduled?.();
    expect(changed).toBe(1);
    detector.stop();
    expect(closed).toBe(true);
  });

  it('supports arbitrary event logic written as ordinary modules (file watch and polling examples)', async () => {
    const dir = tempDir('zp-event-source-examples-');
    const watchedDir = join(dir, 'watch');
    const fs = await import('node:fs');
    fs.mkdirSync(watchedDir);
    const fileModule = join(dir, 'file-source.mjs');
    writeFileSync(
      fileModule,
      `import fs from 'node:fs';
      import path from 'node:path';
      export default function (ctx) {
        const watcher = fs.watch(ctx.config.path, (_event, filename) => {
          if (!filename) return;
          const full = path.join(ctx.config.path, String(filename));
          let stat;
          try { stat = fs.statSync(full); } catch { return; }
          ctx.emit({ id: 'file:' + full + ':' + stat.size, summary: '文件变化：' + full });
        });
        return { stop() { watcher.close(); } };
      }\n`,
    );
    const fileTask = makeTask({ code: 'placeholder', config: { path: watchedDir } });
    const fileHarness = harness(fileTask);
    const fileDetector = detectorFor(fileTask, fileModule, fileHarness);
    fileDetector.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    writeFileSync(join(watchedDir, 'a.txt'), 'changed');
    await waitFor(() => fileHarness.events.length >= 1);
    expect(fileHarness.events[0]!.summary).toContain('文件变化');
    fileDetector.stop();

    const pollModule = join(dir, 'poll-source.mjs');
    writeFileSync(
      pollModule,
      `export default function (ctx) {
        let last;
        let timer;
        async function poll() {
          try {
            const res = await fetch(ctx.config.url);
            const text = await res.text();
            if (last !== undefined && text !== last) {
              ctx.emit({ id: 'poll:' + ctx.now(), summary: '轮询变化：' + text });
            }
            last = text;
          } catch (error) {
            ctx.reportError(String(error));
          }
        }
        return {
          start() { void poll(); timer = setInterval(() => void poll(), ctx.config.intervalMs); },
          stop() { clearInterval(timer); },
        };
      }\n`,
    );
    let body = 'one';
    const server = await import('node:http').then(
      (http) =>
        new Promise<{ close: () => void; url: string }>((resolve) => {
          const instance = http.createServer((_request, response) => {
            response.writeHead(200, { 'content-type': 'text/plain' });
            response.end(body);
          });
          instance.listen(0, '127.0.0.1', () => {
            const address = instance.address();
            const port = typeof address === 'object' && address ? address.port : 0;
            resolve({ close: () => instance.close(), url: `http://127.0.0.1:${port}/` });
          });
        }),
    );
    cleanups.push(() => server.close());
    const pollTask = makeTask({
      code: 'placeholder',
      config: { url: server.url, intervalMs: 50 },
    });
    const pollHarness = harness(pollTask);
    const pollDetector = detectorFor(pollTask, pollModule, pollHarness);
    pollDetector.start();
    await new Promise((resolve) => setTimeout(resolve, 80));
    body = 'two';
    await waitFor(() => pollHarness.events.length >= 1);
    expect(pollHarness.events[0]!.summary).toContain('轮询变化');
    pollDetector.stop();
  });
});
