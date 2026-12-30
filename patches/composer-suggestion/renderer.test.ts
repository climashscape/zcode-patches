// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PatchBridge } from '../../src/payload-kit/bridge.js';
import { installRuntime } from '../../src/payload-kit/flags.js';
import { computeState, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { runtime } from '../runtime/patch.js';
import { composerSuggestion } from './patch.js';
import { DEFAULTS, KEYS } from './options.js';
import rendererPayload, { type RendererHost } from './payload/renderer.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const memoryStorage = new Map<string, string>();
const testStorage = {
  getItem: (key: string) => memoryStorage.get(key) ?? null,
  setItem: (key: string, value: string) => void memoryStorage.set(key, value),
  removeItem: (key: string) => void memoryStorage.delete(key),
  clear: () => memoryStorage.clear(),
};
Object.defineProperty(globalThis, 'localStorage', { value: testStorage, configurable: true });

const UNIT = 'composer-suggestion';
const CATALOG: UnitCatalogEntry[] = [runtime, composerSuggestion].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

const SNAPSHOT = (assistantText = '已完成，测试通过', assistantRowId = 2) => ({
  meta: { title: '会话' },
  config: { mode: 'build', provider: 'opencode-go-chat', model: 'deepseek-v4.1-flash' },
  control: { canStop: false, stopState: 'idle', phase: 'completedSuccess' },
  pendingInteractions: [],
  rows: {
    window: [
      { kind: 'userInput', text: '帮我跑测试', rowId: 1, visibility: 'visible' },
      {
        kind: 'assistantText',
        text: assistantText,
        rowId: assistantRowId,
        visibility: 'visible',
        state: 'complete',
      },
    ],
    totalCount: 2,
  },
});

type ResultListener = Parameters<PatchBridge['onSuggestionResult']>[0];

interface SetupOptions {
  enabled?: boolean;
  initialProps?: Record<string, unknown>;
}

function setup(options: SetupOptions = {}) {
  const results: ResultListener[] = [];
  const requests: Array<Record<string, unknown>> = [];
  const cancelSuggestion = vi.fn(() => Promise.resolve(true));
  const bridge = {
    requestSuggestion: vi.fn((input: Record<string, unknown>) => {
      requests.push(input);
      return Promise.resolve({ accepted: true, requestId: input.requestId });
    }),
    cancelSuggestion,
    onSuggestionResult: (listener: ResultListener) => {
      results.push(listener);
      return () => {
        const index = results.indexOf(listener);
        if (index >= 0) results.splice(index, 1);
      };
    },
  };
  (globalThis as { zcodePatches?: unknown }).zcodePatches = bridge;

  installRuntime(
    'test',
    CATALOG,
    computeState(
      { [UNIT]: true },
      {
        [KEYS.enabled]: options.enabled !== false,
        [KEYS.habitPrompt]: DEFAULTS.habitPrompt,
        [KEYS.maxChars]: 24,
        [KEYS.timeoutMs]: 2000,
        [KEYS.debounceMs]: 100,
      },
      CATALOG,
    ),
  );

  const handlers = new Map<unknown, Array<(event?: Record<string, unknown>) => boolean>>();
  const updates: Array<() => void> = [];
  const rootElement = document.createElement('div');
  rootElement.setAttribute('contenteditable', 'true');
  document.body.appendChild(rootElement);
  const editor = {
    registerCommand(command: unknown, listener: (event?: Record<string, unknown>) => boolean) {
      const list = handlers.get(command) ?? [];
      list.push(listener);
      handlers.set(command, list);
      return () => {
        const index = list.indexOf(listener);
        if (index >= 0) list.splice(index, 1);
      };
    },
    registerUpdateListener(listener: () => void) {
      updates.push(listener);
      return () => {
        const index = updates.indexOf(listener);
        if (index >= 0) updates.splice(index, 1);
      };
    },
    getRootElement: () => rootElement,
  };

  rendererPayload({
    React: React as unknown as RendererHost['React'],
    useLexicalComposerContext: () => [editor],
    KEY_TAB_COMMAND: 'TAB',
    KEY_ESCAPE_COMMAND: 'ESC',
  } satisfies RendererHost);
  const api = (
    globalThis as {
      __zpSuggestion?: {
        usePlaceholder(props: unknown): string | null;
        LexicalPlugin: (props: { inputApiRef: unknown }) => unknown;
        placeholderProps(text: string): Record<string, unknown>;
      };
    }
  ).__zpSuggestion!;

  const input = {
    text: '',
    focused: false,
    getText() {
      return this.text;
    },
    setText(value: string) {
      this.text = value;
    },
    focus() {
      this.focused = true;
    },
  };
  const inputRef = { current: input };
  void inputRef;
  const initial = {
    sessionId: 'sess-1',
    snapshot: SNAPSHOT(),
    inputRef,
    workspacePath: '/tmp/ws',
    workspaceIdentity: '',
    remoteSessionId: '',
    isWebRemoteControl: false,
    draftMode: false,
    draftConfig: undefined,
    layout: 'stacked',
    disabled: false,
    blockingRequestId: null,
    inputPending: false,
    pending: false,
    canStop: false,
    fallbackPlaceholder: '提出后续修改要求',
    modelSelectionView: null,
    ...(options.initialProps ?? {}),
  };
  let setProps: ((props: Record<string, unknown>) => void) | undefined;
  function App() {
    const [props, update] = React.useState<Record<string, unknown>>(initial);
    setProps = update;
    const suggestion = api.usePlaceholder(props);
    const Plugin = api.LexicalPlugin as never;
    return React.createElement(
      'div',
      null,
      React.createElement(
        'div',
        { id: 'ph', 'data-zp-suggestion': suggestion ? '1' : undefined },
        suggestion ?? 'fallback',
      ),
      React.createElement(Plugin, { inputApiRef: inputRef }),
    );
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  async function render() {
    await act(async () => {
      root.render(React.createElement(App));
      await Promise.resolve();
    });
  }
  async function wait(ms = 140) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  }
  async function updateProps(next: Record<string, unknown>) {
    await act(async () => {
      setProps?.({ ...initial, ...next });
      await Promise.resolve();
    });
  }
  async function emit(result: Record<string, unknown>) {
    await act(async () => {
      for (const listener of [...results]) listener(result as never);
      await Promise.resolve();
    });
  }
  function dispatch(command: unknown): { handled: boolean; prevented: boolean; stopped: boolean } {
    const event = {
      prevented: false,
      stopped: false,
      preventDefault() {
        this.prevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
    };
    let handled = false;
    for (const listener of handlers.get(command) ?? []) {
      if (listener(event)) handled = true;
    }
    return { handled, prevented: event.prevented, stopped: event.stopped };
  }

  async function cleanup() {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    container.remove();
    rootElement.remove();
    delete (globalThis as { __zpSuggestion?: unknown }).__zpSuggestion;
    delete (globalThis as { zcodePatches?: unknown }).zcodePatches;
    delete (globalThis as { __zcodePatches?: unknown }).__zcodePatches;
    localStorage.removeItem('zp-composer-suggestion-stats');
  }

  return {
    api,
    bridge,
    requests,
    results,
    input,
    inputRef,
    render,
    wait,
    updateProps,
    emit,
    dispatch,
    cleanup,
    editor: {
      update: async () => {
        await act(async () => {
          for (const listener of [...updates]) listener();
          await Promise.resolve();
        });
      },
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
  localStorage.removeItem('zp-composer-suggestion-stats');
  vi.restoreAllMocks();
});

describe('composer suggestion renderer', () => {
  it('shows an idle assistant suggestion, fills on click and records metrics', async () => {
    const test = setup();
    try {
      await test.render();
      await test.wait();
      expect(test.requests).toHaveLength(1);
      const request = test.requests[0]!;
      expect(request.providerId).toBe('opencode-go-chat');
      expect(request.modelId).toBe('deepseek-v4.1-flash');
      expect(request.fallbackPlaceholder).toBe('提出后续修改要求');
      expect((request.context as { messages: unknown[] }).messages).toHaveLength(2);
      expect(document.querySelector('#ph')?.textContent).toBe('fallback');

      await test.emit({
        requestId: request.requestId,
        sessionId: request.sessionId,
        contextHash: request.contextHash,
        status: 'ok',
        suggestion: '继续',
        latencyMs: 120,
      });
      expect(document.querySelector('#ph')?.textContent).toBe('继续');
      const props = test.api.placeholderProps('继续');
      expect(props['data-zp-suggestion']).toBe('1');
      expect(props.title).toBe('Tab 填入');
      const onClick = props.onClick as (event: Record<string, unknown>) => void;
      await act(async () => {
        onClick({ preventDefault() {}, stopPropagation() {} });
        await Promise.resolve();
      });
      expect(test.input.text).toBe('继续');
      expect(test.input.focused).toBe(true);
      const stats = JSON.parse(localStorage.getItem('zp-composer-suggestion-stats') ?? '{}');
      expect(stats.shown).toBe(1);
      expect(stats.accepted_click).toBe(1);
      expect(stats.latency.last).toBe(120);
    } finally {
      await test.cleanup();
    }
  });

  it('fills on Tab, hides on Esc and suppresses the same context', async () => {
    const tabTest = setup();
    try {
      await tabTest.render();
      await tabTest.wait();
      const request = tabTest.requests[0]!;
      await tabTest.emit({
        requestId: request.requestId,
        sessionId: request.sessionId,
        contextHash: request.contextHash,
        status: 'ok',
        suggestion: '看下结果',
        latencyMs: 80,
      });
      expect(document.querySelector('#ph')?.textContent).toBe('看下结果');
      let outcome: ReturnType<typeof tabTest.dispatch> | undefined;
      await act(async () => {
        outcome = tabTest.dispatch('TAB');
        await Promise.resolve();
      });
      expect(outcome).toMatchObject({ handled: true, prevented: true, stopped: true });
      expect(tabTest.input.text).toBe('看下结果');
      const stats = JSON.parse(localStorage.getItem('zp-composer-suggestion-stats') ?? '{}');
      expect(stats.accepted_tab).toBe(1);
    } finally {
      await tabTest.cleanup();
    }

    const escTest = setup();
    try {
      await escTest.render();
      await escTest.wait();
      const request = escTest.requests[0]!;
      await escTest.emit({
        requestId: request.requestId,
        sessionId: request.sessionId,
        contextHash: request.contextHash,
        status: 'ok',
        suggestion: '继续',
        latencyMs: 80,
      });
      let outcome: ReturnType<typeof escTest.dispatch> | undefined;
      await act(async () => {
        outcome = escTest.dispatch('ESC');
        await Promise.resolve();
      });
      expect(outcome).toMatchObject({ handled: true, prevented: true });
      expect(document.querySelector('#ph')?.textContent).toBe('fallback');
      await escTest.wait();
      expect(escTest.requests).toHaveLength(1);
      const stats = JSON.parse(localStorage.getItem('zp-composer-suggestion-stats') ?? '{}');
      expect(stats.dismissed).toBe(1);
    } finally {
      await escTest.cleanup();
    }
  });

  it('hides and cancels when typing starts, and ignores late results after session switch', async () => {
    const typing = setup();
    try {
      await typing.render();
      await typing.wait();
      const request = typing.requests[0]!;
      await typing.emit({
        requestId: request.requestId,
        sessionId: request.sessionId,
        contextHash: request.contextHash,
        status: 'ok',
        suggestion: '继续',
        latencyMs: 60,
      });
      expect(document.querySelector('#ph')?.textContent).toBe('继续');
      typing.input.text = '新';
      await typing.editor.update();
      expect(document.querySelector('#ph')?.textContent).toBe('fallback');
      const stats = JSON.parse(localStorage.getItem('zp-composer-suggestion-stats') ?? '{}');
      expect(stats.typed_through).toBe(1);
      typing.input.text = '';
      await typing.editor.update();
      await typing.wait();
      expect(typing.requests).toHaveLength(1);
    } finally {
      await typing.cleanup();
    }

    const switching = setup();
    try {
      await switching.render();
      await switching.wait();
      const first = switching.requests[0]!;
      await switching.updateProps({
        sessionId: 'sess-2',
        snapshot: SNAPSHOT('新的汇报', 9),
      });
      expect(switching.bridge.cancelSuggestion).toHaveBeenCalledWith(first.requestId);
      await switching.wait();
      expect(switching.requests).toHaveLength(2);
      const second = switching.requests[1]!;
      await switching.emit({
        requestId: first.requestId,
        sessionId: first.sessionId,
        contextHash: first.contextHash,
        status: 'ok',
        suggestion: '旧响应',
        latencyMs: 10,
      });
      expect(document.querySelector('#ph')?.textContent).toBe('fallback');
      await switching.emit({
        requestId: second.requestId,
        sessionId: second.sessionId,
        contextHash: second.contextHash,
        status: 'ok',
        suggestion: '新建议',
        latencyMs: 10,
      });
      expect(document.querySelector('#ph')?.textContent).toBe('新建议');
    } finally {
      await switching.cleanup();
    }
  });

  it('falls back to the original placeholder on timeout, error and empty results without a toast', async () => {
    for (const status of ['timeout', 'error', 'rejected'] as const) {
      const test = setup();
      try {
        await test.render();
        await test.wait();
        const request = test.requests[0]!;
        const beforeHtml = document.body.innerHTML;
        await test.emit({
          requestId: request.requestId,
          sessionId: request.sessionId,
          contextHash: request.contextHash,
          status,
          ...(status === 'rejected' ? { reason: 'none' } : {}),
          latencyMs: 40,
        });
        expect(document.querySelector('#ph')?.textContent).toBe('fallback');
        expect(document.querySelector('[data-zp-suggestion]')).toBeNull();
        const stats = JSON.parse(localStorage.getItem('zp-composer-suggestion-stats') ?? '{}');
        if (status === 'timeout') expect(stats.timeout).toBe(1);
        if (status === 'error') expect(stats.error).toBe(1);
        expect(document.body.innerHTML).toBe(beforeHtml);
      } finally {
        await test.cleanup();
      }
    }
  });

  it('makes zero requests when disabled and supports draft contexts', async () => {
    const disabled = setup({ enabled: false });
    try {
      await disabled.render();
      await disabled.wait();
      expect(disabled.requests).toHaveLength(0);
      expect(document.querySelector('#ph')?.textContent).toBe('fallback');
    } finally {
      await disabled.cleanup();
    }

    const draft = setup({
      initialProps: {
        sessionId: null,
        snapshot: null,
        draftMode: true,
        draftConfig: { mode: 'build', provider: 'p', model: 'm' },
      },
    });
    try {
      await draft.render();
      await draft.wait();
      expect(draft.requests).toHaveLength(1);
      expect(draft.requests[0]?.sessionId).toBe('draft:ws');
      expect(draft.requests[0]?.lastMessageId).toBe('draft');
    } finally {
      await draft.cleanup();
    }
  });
});
