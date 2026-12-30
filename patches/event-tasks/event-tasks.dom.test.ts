// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import { installRuntime } from '../../src/payload-kit/flags.js';
import { computeState, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import rendererPayload from './payload/renderer.js';
import { EVENT_IPC } from './lib/ipc.js';
import { EVENT_TASKS_UNIT, type EventTask } from './lib/schema.js';

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const sampleTask: EventTask = {
  id: 'event-1',
  title: '邮件整理',
  prompt: '整理新邮件',
  workspacePath: '/ws',
  mode: 'build',
  enabled: true,
  source: { code: 'export default function () { return {}; }' },
  debounceMs: 2000,
  busyPolicy: 'merge',
  maxPerHour: 30,
  maxQueue: 20,
  createdAt: 1,
  updatedAt: 1,
  runCount: 0,
};

describe('event-tasks renderer payload', () => {
  it('adds an Event tasks tab, lists tasks and creates one from the form', async () => {
    document.documentElement.lang = 'zh-CN';
    document.body.innerHTML = `
      <main>
        <div data-automations-content data-zp-event-workspace="/ws" data-zp-event-workspace-identity="identity-1">
          <div class="header">header</div>
          <div class="tabs-wrap">
            <div data-testid="offpeak-tab">
              <button class="tab-inactive">定时任务</button>
              <button class="tab-active bg-selected">定时任务</button>
            </div>
          </div>
          <div data-testid="official-content">official</div>
        </div>
      </main>`;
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
    let tasks: EventTask[] = [sampleTask];
    const calls: Array<{ channel: string; args: unknown[] }> = [];
    const bridge = {
      list: vi.fn(() => Promise.resolve({ enabled: true, tasks })),
      create: vi.fn((input: unknown) => {
        calls.push({ channel: EVENT_IPC.create, args: [input] });
        const task = { ...sampleTask, ...(input as Partial<EventTask>), id: 'event-2' };
        tasks = [task, ...tasks];
        return Promise.resolve({ task });
      }),
      update: vi.fn((taskId: string, input: unknown) => {
        calls.push({ channel: EVENT_IPC.update, args: [taskId, input] });
        return Promise.resolve({ task: { ...sampleTask, id: taskId } });
      }),
      remove: vi.fn(() => Promise.resolve({ deleted: true })),
      setEnabled: vi.fn((taskId: string) => Promise.resolve({ task: { ...sampleTask, id: taskId } })),
      runNow: vi.fn(() => Promise.resolve({ started: true, runId: 'run-1' })),
      runs: vi.fn(() =>
        Promise.resolve({
          runs: [
            {
              id: 'run-1',
              taskId: 'event-1',
              trigger: 'event' as const,
              startedAt: 1000,
              finishedAt: 3000,
              status: 'succeeded' as const,
              events: [{ id: 'e1', summary: '文件变化：/ws/inbox.txt', at: 1000 }],
            },
          ],
        }),
      ),
      clearSeen: vi.fn(() => Promise.resolve({ ok: true })),
      models: vi.fn(() =>
        Promise.resolve({
          providers: [
            {
              providerId: 'provider-a',
              providerName: 'Provider A',
              models: [
                { modelId: 'model-a', reasoningLevels: ['low', 'high'], defaultReasoningLevel: 'high' },
              ],
            },
          ],
        }),
      ),
      status: vi.fn(() => Promise.resolve({ enabled: true, taskCount: 1, version: 1 })),
      onChanged: vi.fn(() => () => undefined),
    };
    (window as unknown as { zcodeEventTasks: typeof bridge }).zcodeEventTasks = bridge;
    rendererPayload(undefined, {});
    await wait(120);

    const root = document.querySelector<HTMLElement>('[data-automations-content]')!;
    const tab = root.querySelector<HTMLButtonElement>('[data-testid="event-tasks-tab"]');
    expect(tab).not.toBeNull();
    expect(tab!.textContent).toBe('事件任务');
    expect(tab!.className).toBe('tab-inactive');
    expect(root.querySelector('[data-zp-event-panel]')).not.toBeNull();
    expect(root.querySelector('[data-testid="event-tasks-list"]')).not.toBeNull();
    expect(root.textContent).toContain('邮件整理');
    expect(root.querySelector('[data-zp-event-actions]')).toBeNull();

    tab!.click();
    await wait(80);
    expect(root.getAttribute('data-zp-event-view')).toBe('events');
    expect(tab!.className).toBe('tab-active bg-selected');
    expect(root.querySelector('[data-testid="event-tasks-list"]')!.textContent).toContain('邮件整理');
    expect(root.querySelector('[data-testid="event-tasks-refresh"]')).not.toBeNull();
    const actions = root.querySelector<HTMLElement>('[data-zp-event-actions]');
    expect(actions?.parentElement?.className).toBe('tabs-wrap');

    const officialTab = root.querySelectorAll<HTMLButtonElement>('[data-testid="offpeak-tab"] button')[0]!;
    officialTab.click();
    await wait(80);
    expect(root.getAttribute('data-zp-event-view')).toBeNull();
    expect(root.querySelector('[data-zp-event-actions]')).toBeNull();

    tab!.click();
    await wait(80);
    root.querySelector<HTMLButtonElement>('[data-testid="event-tasks-create"]')!.click();
    await wait(80);
    const form = root.querySelector<HTMLElement>('[data-testid="event-tasks-form"]')!;
    expect(form).not.toBeNull();
    const setInput = (selector: string, value: string): void => {
      const input = form.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setInput('[data-testid="event-form-title"]', '新任务标题');
    setInput('[data-testid="event-form-prompt"]', '处理新事件');
    setInput(
      '[data-testid="event-form-source-code"]',
      'export default function (ctx) { return { stop() {} }; }',
    );
    expect(form.querySelector<HTMLInputElement>('[data-testid="event-form-workspace"]')).toBeTruthy();
    expect(root.querySelector('[data-testid="event-screen-back"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-testid="event-form-submit"]')!.click();
    await wait(120);
    expect(calls.some((call) => call.channel === EVENT_IPC.create)).toBe(true);
    const createCall = calls.find((call) => call.channel === EVENT_IPC.create)!;
    const input = createCall.args[0] as Record<string, unknown>;
    expect(input.title).toBe('新任务标题');
    expect(input.prompt).toBe('处理新事件');
    expect(input.workspacePath).toBe('/ws');
    expect(input.source).toEqual({ code: 'export default function (ctx) { return { stop() {} }; }' });
    expect(root.querySelector('[data-testid="event-tasks-list"]')!.textContent).toContain('新任务标题');
    expect(root.textContent).toContain('内联脚本');
    expect(root.querySelector('[data-testid="event-task-menu"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="event-task-run"]')).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-testid="event-task-menu"]')!.click();
    await wait(40);
    const menu = document.querySelector<HTMLElement>('.zpe-menu');
    expect(menu).not.toBeNull();
    expect(menu!.textContent).toContain('立即运行');
    expect(document.querySelector('[data-testid="event-task-toggle"]')).not.toBeNull();
    document.querySelector<HTMLButtonElement>('[data-testid="event-task-history"]')!.click();
    await wait(100);
    expect(document.querySelector('.zpe-menu')).toBeNull();
    expect(bridge.runs).toHaveBeenCalled();
    expect(root.textContent).toContain('文件变化：/ws/inbox.txt');
    expect(root.textContent).toContain('运行历史');

    runtime.apply({ flags: { [EVENT_TASKS_UNIT]: false }, values: {} });
    window.dispatchEvent(new Event('zp:change'));
    await wait(100);
    expect(root.getAttribute('data-zp-event-view')).toBeNull();
    expect(root.querySelector('[data-zp-event-panel]')).toBeNull();
    expect(root.querySelector('[data-testid="event-tasks-tab"]')).toBeNull();
  });

  it('uses a toggleable standalone tab when no official tab row exists', async () => {
    document.documentElement.lang = 'zh-CN';
    document.body.innerHTML = `
      <main>
        <div data-automations-content data-zp-event-workspace="/ws" data-zp-event-workspace-identity="identity-1">
          <div class="header">header</div>
          <div data-testid="official-content">official</div>
        </div>
      </main>`;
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
    const bridge = {
      list: vi.fn(() => Promise.resolve({ enabled: true, tasks: [] })),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      setEnabled: vi.fn(),
      runNow: vi.fn(),
      runs: vi.fn(() => Promise.resolve({ runs: [] })),
      clearSeen: vi.fn(),
      models: vi.fn(() => Promise.resolve({ providers: [] })),
      status: vi.fn(() => Promise.resolve({ enabled: true, taskCount: 0, version: 1 })),
      onChanged: vi.fn(() => () => undefined),
    };
    (window as unknown as { zcodeEventTasks: typeof bridge }).zcodeEventTasks = bridge;
    rendererPayload(undefined, {});
    await wait(120);

    const root = document.querySelector<HTMLElement>('[data-automations-content]')!;
    const standalone = root.querySelector<HTMLButtonElement>('[data-testid="event-tasks-tab-standalone"]');
    const scheduled = root.querySelector<HTMLButtonElement>('[data-testid="scheduled-tasks-tab-standalone"]');
    expect(standalone).not.toBeNull();
    expect(scheduled).not.toBeNull();
    expect(standalone!.getAttribute('aria-pressed')).toBe('false');
    expect(scheduled!.getAttribute('aria-pressed')).toBe('true');
    expect(scheduled!.className).toContain('is-active');
    standalone!.click();
    await wait(80);
    expect(root.getAttribute('data-zp-event-view')).toBe('events');
    expect(standalone!.getAttribute('aria-pressed')).toBe('true');
    expect(scheduled!.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('[data-testid="event-tasks-create"]')).not.toBeNull();
    scheduled!.click();
    await wait(80);
    expect(root.getAttribute('data-zp-event-view')).toBeNull();
    expect(standalone!.getAttribute('aria-pressed')).toBe('false');
    expect(scheduled!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-zp-event-actions]')).toBeNull();

    standalone!.click();
    await wait(80);
    expect(root.getAttribute('data-zp-event-view')).toBe('events');

    runtime.apply({ flags: { [EVENT_TASKS_UNIT]: false }, values: {} });
    window.dispatchEvent(new Event('zp:change'));
    await wait(100);
    expect(root.querySelector('[data-zp-event-tabbar]')).toBeNull();
    expect(root.querySelector('[data-zp-event-panel]')).toBeNull();
    expect(root.querySelector('[data-zp-event-actions]')).toBeNull();
  });

  it('shows source errors on cards and in the edit form', async () => {
    document.documentElement.lang = 'zh-CN';
    document.body.innerHTML = `
      <main>
        <div data-automations-content data-zp-event-workspace="/ws" data-zp-event-workspace-identity="identity-1">
          <div class="header">header</div>
          <div class="tabs-wrap">
            <div data-testid="offpeak-tab">
              <button class="tab-inactive">定时任务</button>
            </div>
          </div>
          <div data-testid="official-content">official</div>
        </div>
      </main>`;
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
    const broken: EventTask = {
      ...sampleTask,
      id: 'event-broken',
      title: '损坏的邮件整理',
      lastError: '事件源启动失败：缺少必要配置',
    };
    const bridge = {
      list: vi.fn(() => Promise.resolve({ enabled: true, tasks: [broken] })),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      setEnabled: vi.fn(),
      runNow: vi.fn(),
      runs: vi.fn(() => Promise.resolve({ runs: [] })),
      clearSeen: vi.fn(),
      models: vi.fn(() => Promise.resolve({ providers: [] })),
      status: vi.fn(() => Promise.resolve({ enabled: true, taskCount: 1, version: 1 })),
      onChanged: vi.fn(() => () => undefined),
    };
    (window as unknown as { zcodeEventTasks: typeof bridge }).zcodeEventTasks = bridge;
    rendererPayload(undefined, {});
    await wait(120);

    const root = document.querySelector<HTMLElement>('[data-automations-content]')!;
    root.querySelector<HTMLButtonElement>('[data-testid="event-tasks-tab"]')!.click();
    await wait(80);
    const card = root.querySelector<HTMLElement>('[data-testid="event-task-card"]')!;
    expect(card.textContent).toContain('异常');
    expect(card.querySelector('.zpe-card-status')!.getAttribute('title')).toContain('缺少必要配置');

    card.click();
    await wait(80);
    const form = root.querySelector<HTMLElement>('[data-testid="event-tasks-form"]')!;
    expect(form).not.toBeNull();
    expect(root.textContent).toContain('最近错误：事件源启动失败：缺少必要配置');
    const historyButton = root.querySelector<HTMLButtonElement>('[data-testid="event-form-history"]')!;
    expect(historyButton).not.toBeNull();
    historyButton.click();
    await wait(80);
    expect(root.textContent).toContain('运行历史');

    runtime.apply({ flags: { [EVENT_TASKS_UNIT]: false }, values: {} });
    window.dispatchEvent(new Event('zp:change'));
    await wait(100);
  });
});
