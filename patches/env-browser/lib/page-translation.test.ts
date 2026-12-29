// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installTranslation, type TranslationChannels, type TranslationIpcLike } from './page-translation.js';

const CHANNELS: TranslationChannels = {
  request: 'zp:test:translate',
  event: 'zp:test:event',
  page: 'zp:test:page',
};

interface Harness {
  ipc: TranslationIpcLike;
  invokes: Array<{ channel: string; payload: unknown }>;
  sends: Array<{ channel: string; payload: unknown }>;
  pageListeners: Array<(event: unknown, payload: unknown) => void>;
}

function createHarness(handler: (payload: Record<string, unknown>) => unknown): Harness {
  const invokes: Harness['invokes'] = [];
  const sends: Harness['sends'] = [];
  const pageListeners: Harness['pageListeners'] = [];
  const ipc: TranslationIpcLike = {
    invoke(channel, ...args) {
      const payload = (args[0] ?? {}) as Record<string, unknown>;
      invokes.push({ channel, payload });
      return Promise.resolve(handler(payload));
    },
    send(channel, payload) {
      sends.push({ channel, payload });
    },
    on(channel, listener) {
      if (channel === CHANNELS.page) {
        pageListeners.push((event, payload) => listener(event, payload));
      }
    },
  };
  return { ipc, invokes, sends, pageListeners };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const originalMatchMedia = window.matchMedia.bind(window);
const originalSelection = window.getSelection.bind(window);

beforeEach(() => {
  document.body.innerHTML = '';
  document.querySelectorAll('[data-zcode-translate]').forEach((node) => node.remove());
  window.matchMedia = (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  });
});

afterEach(() => {
  const cleanup = (globalThis as { __testTranslationDispose?: () => void }).__testTranslationDispose;
  cleanup?.();
  (globalThis as { __testTranslationDispose?: () => void }).__testTranslationDispose = undefined;
  document.querySelectorAll('[data-zcode-translate]').forEach((node) => node.remove());
  document.body.innerHTML = '';
  window.matchMedia = originalMatchMedia;
  Object.defineProperty(window, 'getSelection', {
    configurable: true,
    value: originalSelection,
  });
});

function install(ipc: TranslationIpcLike): ReturnType<typeof installTranslation> | undefined {
  const controller = installTranslation(ipc, { channels: CHANNELS, topFrame: true });
  (globalThis as { __testTranslationDispose?: () => void }).__testTranslationDispose = () =>
    controller.dispose();
  return controller;
}

function mockSelectionFor(text: string): void {
  const match = document.getElementById('p')?.firstChild;
  const range = document.createRange();
  if (match) {
    range.setStart(match, 0);
    range.setEnd(match, (match as Text).length);
  }
  Object.defineProperty(window, 'getSelection', {
    configurable: true,
    value: () => ({
      rangeCount: 1,
      toString: () => text,
      getRangeAt: () => range,
    }),
  });
}

describe('guest selection translation in place', () => {
  it('translates the selected text at its own position and restores the original on the second press', async () => {
    document.body.innerHTML = '<p id="p">Hello world</p>';
    mockSelectionFor('Hello world');
    const harness = createHarness((payload) => ({
      ok: true,
      text: payload.text === 'Hello world' ? '你好，世界' : '?',
    }));
    install(harness.ipc);

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true, cancelable: true }),
    );
    await wait(20);
    expect(harness.invokes).toHaveLength(1);
    expect(harness.invokes[0]).toEqual({
      channel: CHANNELS.request,
      payload: { kind: 'selection', text: 'Hello world' },
    });
    const paragraph = document.getElementById('p')!;
    expect(paragraph.textContent).toBe('你好，世界');
    expect(paragraph.querySelector('[data-zcode-translation="inline"]')).toBeTruthy();
    expect(document.querySelector('[data-zcode-translate="selection"]')).toBeNull();

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true, cancelable: true }),
    );
    await wait(20);
    expect(paragraph.textContent).toBe('Hello world');
    expect(paragraph.querySelector('[data-zcode-translation]')).toBeNull();
  });

  it('restores instead of retranslating when the translated text is still selected', async () => {
    document.body.innerHTML = '<p id="p">Hello world</p>';
    mockSelectionFor('Hello world');
    const harness = createHarness((payload) => ({
      ok: true,
      text: payload.text === 'Hello world' ? '你好，世界' : '?',
    }));
    install(harness.ipc);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true, cancelable: true }),
    );
    await wait(20);
    const paragraph = document.getElementById('p')!;
    expect(paragraph.textContent).toBe('你好，世界');
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    Object.defineProperty(window, 'getSelection', {
      configurable: true,
      value: () => ({
        rangeCount: 1,
        toString: () => paragraph.textContent ?? '',
        getRangeAt: () => range,
      }),
    });
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true, cancelable: true }),
    );
    await wait(20);
    expect(paragraph.textContent).toBe('Hello world');
    expect(harness.invokes).toHaveLength(1);
  });

  it('ignores the shortcut while an editable field is focused', async () => {
    document.body.innerHTML = '<input id="field" value="hello">';
    const input = document.getElementById('field') as HTMLInputElement;
    const harness = createHarness(() => ({ ok: true, text: 'x' }));
    install(harness.ipc);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true, cancelable: true }),
    );
    await wait(10);
    expect(harness.invokes).toHaveLength(0);
    expect(document.querySelector('[data-zcode-translation]')).toBeNull();
  });

  it('leaves the selection untouched when the model returns an error', async () => {
    document.body.innerHTML = '<p id="p">Failure case</p>';
    mockSelectionFor('Failure case');
    const harness = createHarness(() => ({
      ok: false,
      error: { code: 'not-configured', message: '请先选择翻译模型' },
    }));
    install(harness.ipc);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true, cancelable: true }),
    );
    await wait(20);
    expect(document.getElementById('p')?.textContent).toBe('Failure case');
    expect(document.querySelector('[data-zcode-translation]')).toBeNull();
  });

  it('shows a pending pill while waiting and surfaces the failure message', async () => {
    document.body.innerHTML = '<p id="p">Pending case</p>';
    mockSelectionFor('Pending case');
    const deferred: { resolve?: (value: unknown) => void } = {};
    const harness = createHarness(
      () =>
        new Promise((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    install(harness.ipc);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true, cancelable: true }),
    );
    await wait(5);
    const pending = document.querySelector('[data-zcode-translate="selection-status"]');
    expect(pending?.shadowRoot?.textContent).toContain('翻译中');
    deferred.resolve?.({ ok: false, error: { code: 'upstream-error', message: '翻译服务返回 HTTP 500' } });
    await wait(20);
    expect(document.getElementById('p')?.textContent).toBe('Pending case');
    const failed = document.querySelector('[data-zcode-translate="selection-status"]');
    expect(failed?.shadowRoot?.textContent).toContain('翻译服务返回 HTTP 500');
  });
});

describe('full-page translation', () => {
  it('translates dynamic pages, skips code/forms and restores originals', async () => {
    document.body.innerHTML = [
      '<p id="a">Hello page</p>',
      '<p id="b">Second paragraph</p>',
      '<pre id="code">const value = 1;</pre>',
      '<input id="input" value="Input text">',
      '<form id="pay"><label>Card number</label><input autocomplete="cc-number"><p id="paynote">Payment note</p></form>',
      '<textarea id="notes">Notes text</textarea>',
      '<script>window.__notTranslated = "Script text";</script>',
    ].join('');
    const harness = createHarness((payload) => {
      if (payload.kind !== 'page') return { ok: false, error: { code: 'unexpected', message: 'unexpected' } };
      const segments = Array.isArray(payload.segments) ? payload.segments : [];
      return {
        ok: true,
        translations: segments.map((segment) => {
          const item = segment as { id: string; text: string };
          return { id: item.id, text: '译:' + item.text };
        }),
      };
    });
    install(harness.ipc);
    expect(harness.pageListeners).toHaveLength(1);
    harness.pageListeners[0]!({}, { enabled: true });
    await wait(120);

    expect(document.getElementById('a')?.textContent).toBe('译:Hello page');
    expect(document.getElementById('b')?.textContent).toBe('译:Second paragraph');
    expect(document.getElementById('code')?.textContent).toBe('const value = 1;');
    expect((document.getElementById('input') as HTMLInputElement).value).toBe('Input text');
    expect(document.getElementById('paynote')?.textContent).toBe('Payment note');
    expect((document.getElementById('notes') as HTMLTextAreaElement).value).toBe('Notes text');
    expect(document.getElementById('pay')?.textContent).not.toContain('译:');
    expect(harness.sends.some((entry) => entry.channel === CHANNELS.event)).toBe(true);

    const added = document.createElement('p');
    added.id = 'c';
    added.textContent = 'Added later';
    document.body.appendChild(added);
    await wait(160);
    expect(document.getElementById('c')?.textContent).toBe('译:Added later');

    const paragraph = document.getElementById('a')!;
    paragraph.textContent = 'Updated source';
    await wait(160);
    expect(paragraph.textContent).toBe('译:Updated source');

    harness.pageListeners[0]!({}, { enabled: false });
    await wait(20);
    expect(document.getElementById('a')?.textContent).toBe('Updated source');
    expect(document.getElementById('b')?.textContent).toBe('Second paragraph');
    expect(document.getElementById('c')?.textContent).toBe('Added later');
    const idle = harness.sends.filter((entry) => entry.channel === CHANNELS.event).at(-1);
    expect(idle?.payload).toMatchObject({ state: 'idle' });
  });

  it('skips text already in the target language and batches larger pages', async () => {
    document.body.innerHTML = [
      '<p id="zh">这是中文段落，不需要再次翻译。</p>',
      ...Array.from({ length: 45 }, (_, index) => `<p id="n${index}">Paragraph ${index}</p>`),
    ].join('');
    const harness = createHarness((payload) => {
      const segments = Array.isArray(payload.segments) ? payload.segments : [];
      return {
        ok: true,
        translations: (segments as Array<{ id: string; text: string }>).map((segment) => ({
          id: segment.id,
          text: '译:' + segment.text,
        })),
      };
    });
    install(harness.ipc);
    harness.pageListeners[0]!({}, { enabled: true, targetLanguage: 'zh-CN' });
    await wait(200);
    expect(document.getElementById('zh')?.textContent).toBe('这是中文段落，不需要再次翻译。');
    expect(document.getElementById('n0')?.textContent).toBe('译:Paragraph 0');
    expect(document.getElementById('n44')?.textContent).toBe('译:Paragraph 44');
    const sentTexts = harness.invokes.flatMap((entry) => {
      const segments = (entry.payload as { segments?: Array<{ text: string }> }).segments ?? [];
      return segments.map((segment) => segment.text);
    });
    expect(sentTexts).not.toContain('这是中文段落，不需要再次翻译。');
    expect(harness.invokes.length).toBeGreaterThanOrEqual(2);
  });
});
