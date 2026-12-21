// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi } from '../../src/payload-kit/flags.js';
import type { JsonValue, UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import {
  buildFixture,
  clientFixture,
  MAIN,
  PRELOAD,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { longshot } from './patch.js';
import { runCapture, type CaptureEnv } from './payload/driver.js';
import { installCapture } from './payload/main.js';
import preloadPayload from './payload/preload.js';
import { CALL_EVENT, type LongshotBridge, type Method } from './payload/protocol.js';
import { startLongshot } from './payload/renderer.js';
import { planSegments, pixelSize, RowStitcher, type Bitmap } from './payload/stitch.js';
import { mainStringsFor } from './payload/strings.js';

const MARKER = 'zcode-patches:longshot';

/** The test ids and data attributes the unit checks for in the official bundle. */
const HOOKS_SOURCE = [
  'var tWe=`workspace-header`,iWe=`workspace-more-button`,SGe=`v4-session-title`,',
  'TGe=`v4-timeline`,UNe=`v4-turn-navigator`,CSe=`conversation-share-trigger`;',
  'var dock="data-v4-composer-dock",frame="data-workspace-conversation-frame",',
  'variant="data-workspace-header-variant",rows="data-row-count",title="data-title";',
  // The official renderer bundle references these; a fixture without them would
  // make the scope gate reject injected code that legitimately uses them.
  'var wheel=WheelEvent,cancel=cancelAnimationFrame,style=getComputedStyle;',
  'export{};\n',
].join('\n');

const CATALOG: UnitCatalogEntry[] = [
  {
    id: 'longshot',
    title: { zh: '', en: '' },
    description: { zh: '', en: '' },
    defaultEnabled: true,
    experimental: false,
    settings: longshot.settings ?? [],
  },
];

const fixture = (renderer: string = HOOKS_SOURCE) =>
  withFile(
    withFile(clientFixture(), RENDERER_JS, renderer),
    // The official main bundle references Uint8Array; the smallest fixture has to as well,
    // because injected code may only use names the host file already knows.
    MAIN,
    'import{createRequire as gB}from"node:module";const keep=new Uint8Array(1);\n',
  );

const build = () => buildFixture([runtime, longshot], { only: ['longshot'] }, fixture());

const PAGE = `
<section data-workspace-conversation-frame="true">
  <header data-testid="workspace-header" data-workspace-header-variant="conversation">
    <div><button data-testid="workspace-more-button" type="button">more</button></div>
  </header>
  <div data-testid="v4-timeline" data-row-count="12">
    <div data-v4-composer-dock="true"></div>
    <span data-testid="v4-session-title" data-title="Design notes"></span>
  </div>
</section>`;

/** Detached conversation window: no workspace header, only its own titlebar. */
const SMALL_PAGE = `
<div id="zp-conversation-titlebar">
  <div class="zp-detached-title">Design notes</div>
  <button data-zp-titlebar-pin="" type="button">pin</button>
  <button data-zp-titlebar-close="" type="button">close</button>
</div>
<section data-workspace-conversation-frame="true">
  <div data-testid="v4-timeline" data-row-count="12">
    <div data-v4-composer-dock="true"></div>
    <span data-testid="v4-session-title" data-title="Design notes"></span>
  </div>
</section>`;

function geometry(top: number, left: number, width: number, height: number): DOMRect {
  return {
    top,
    left,
    width,
    height,
    bottom: top + height,
    right: left + width,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

/** The timeline with the sizes and the scroll position the payload measures. */
function mountPage(html: string = PAGE): { timeline: HTMLElement; scrollTop: () => number } {
  document.documentElement.lang = 'en';
  document.body.innerHTML = html;
  const timeline = document.querySelector<HTMLElement>('[data-testid="v4-timeline"]')!;
  timeline.getBoundingClientRect = () => geometry(100, 10, 600, 800);
  const dock = timeline.querySelector<HTMLElement>('[data-v4-composer-dock]')!;
  dock.getBoundingClientRect = () => geometry(850, 10, 600, 50);
  Object.defineProperty(timeline, 'clientHeight', { value: 800, configurable: true });
  Object.defineProperty(timeline, 'scrollHeight', { value: 4000, configurable: true });
  let top = 0;
  Object.defineProperty(timeline, 'scrollTop', {
    get: () => top,
    set: (next: number) => {
      top = next;
    },
    configurable: true,
  });
  return { timeline, scrollTop: () => top };
}

/** Let the requestAnimationFrame callbacks the payload schedules run. */
const frames = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

const click = (element: Element | null): void => {
  element?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
};

const once = async (predicate: () => boolean, label: string, rounds = 200): Promise<void> => {
  for (let round = 0; round < rounds; round += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
};

const bar = (): HTMLElement | null => document.getElementById('zp-longshot-bar');
const barButton = (act: string): HTMLButtonElement | null =>
  document.querySelector<HTMLButtonElement>(`#zp-longshot-bar [data-act="${act}"]`);
const toastText = (): string | null =>
  document.getElementById('zp-longshot-toast')?.querySelector('.zp-ls-text')?.textContent ?? null;
const headerButton = (): HTMLButtonElement | null =>
  document.querySelector<HTMLButtonElement>('[data-zp-longshot-button]');

interface Harness {
  bridge: LongshotBridge & { start: ReturnType<typeof vi.fn<LongshotBridge['start']>> };
  start: ReturnType<typeof vi.fn<LongshotBridge['start']>>;
  reply: ReturnType<typeof vi.fn<LongshotBridge['reply']>>;
  runtime: RuntimeApi;
  stop: () => void;
  timeline: HTMLElement;
  scrollTop: () => number;
  /** Deliver one main-process call and wait for its answer, when it has one. */
  call: (
    method: string,
    args?: unknown[],
  ) => Promise<{ id: number; ok: boolean; value?: unknown; error?: string } | null>;
}

const harnesses: Harness[] = [];

function mount(
  flags: Record<string, boolean> = { longshot: true },
  values: Record<string, JsonValue> = {},
  html: string = PAGE,
): Harness {
  const page = mountPage(html);
  const state = { flags: { ...flags }, values: {} as Record<string, JsonValue> };
  const runtimeApi = installRuntime('test', CATALOG, state);
  for (const [key, value] of Object.entries(values)) runtimeApi.values[key] = value;
  const start = vi.fn<LongshotBridge['start']>(() => Promise.resolve({ ok: true }));
  const reply = vi.fn<LongshotBridge['reply']>();
  const bridge = { start, reply } as Harness['bridge'];
  const stop = startLongshot(bridge, runtimeApi);
  let nextId = 1;
  const call = async (
    method: string,
    args: unknown[] = [],
  ): Promise<{ id: number; ok: boolean; value?: unknown; error?: string } | null> => {
    const id = nextId++;
    window.dispatchEvent(new CustomEvent(CALL_EVENT, { detail: JSON.stringify({ id, method, args }) }));
    if (['progress', 'done', 'fail', 'dismiss', 'finish'].includes(method)) return null;
    await once(() => reply.mock.calls.some(([result]) => result.id === id), `reply to ${method}`);
    const result = reply.mock.calls.find(([item]) => item.id === id)![0];
    return { id: result.id, ok: result.ok, value: result.value, error: result.error };
  };
  const harness = { bridge, start, reply, runtime: runtimeApi, stop, call, ...page };
  harnesses.push(harness);
  return harness;
}

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.stop();
  globalThis.__zcodePatches = undefined;
  delete (globalThis as { zcodeLongshot?: LongshotBridge }).zcodeLongshot;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('data-zp-conversation-window');
});

describe('longshot build', () => {
  it('appends the guarded stylesheet and one payload to the renderer, the preload and the main process', async () => {
    const result = await build();
    expect(result.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'longshot']);
    expect(result.manifest.units[1]!.markers).toEqual({
      [RENDERER_JS]: 2,
      [RENDERER_CSS]: 2,
      [PRELOAD]: 2,
      [MAIN]: 2,
    });
    const css = result.files.get(RENDERER_CSS)!;
    expect(css).toContain(`/*${MARKER}:begin*/`);
    expect(css).toContain(`/*${MARKER}:end*/`);
    expect(css).toContain('html:not([data-zp-off~="longshot"]) [data-zp-longshot-button]');
    expect(css).toContain(
      'html:not([data-zp-off~="longshot"]) body[data-zp-capture] [data-v4-composer-dock]',
    );
    expect(css).toContain(
      'html:not([data-zp-off~="longshot"])[data-zp-conversation-window] #zp-conversation-titlebar [data-zp-longshot-button]',
    );
    expect(css).toMatch(
      /html:not\(\[data-zp-off~="longshot"\]\)\[data-zp-conversation-window\] #zp-longshot-bar\{\s*top: 48px;/,
    );
    expect(css).toMatch(
      /html:not\(\[data-zp-off~="longshot"\]\)\[data-zp-conversation-window\] #zp-longshot-toast\{\s*top: 4px;\s*z-index: 2147483647;/,
    );
    const renderer = result.files.get(RENDERER_JS)!;
    expect(renderer).toContain(`/*${MARKER}:begin*/`);
    expect(renderer).toContain('zcodeLongshot');
    expect(renderer).toContain('zp-longshot-bar');
    const preload = result.files.get(PRELOAD)!;
    expect(preload).toContain('require("electron")');
    expect(preload).toContain('zp:longshot-capture');
    const main = result.files.get(MAIN)!;
    expect(main).toContain('gB(import.meta.url)');
  }, 60_000);

  it('changes exactly the four entries it declares', async () => {
    const result = await build();
    const own = result.result.entries.filter((entry) => entry.units.includes('longshot'));
    expect(own.map((entry) => entry.entry).sort()).toEqual([MAIN, PRELOAD, RENDERER_CSS, RENDERER_JS].sort());
  }, 60_000);

  it('stops when a hook appears twice or has gone missing', async () => {
    const doubled = `${HOOKS_SOURCE}\nvar xWe=\`v4-session-title\`;\n`;
    await expect(
      buildFixture([runtime, longshot], { only: ['longshot'] }, fixture(doubled)),
    ).rejects.toMatchObject({ code: 'anchor-count' });
    const missing = HOOKS_SOURCE.replace('rows="data-row-count",', '');
    await expect(
      buildFixture([runtime, longshot], { only: ['longshot'] }, fixture(missing)),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
  }, 60_000);

  it('stops when a target bundle is missing or a symbol cannot be resolved', async () => {
    const noPreload = clientFixture().filter((file) => file.path !== PRELOAD);
    await expect(
      buildFixture(
        [runtime, longshot],
        { only: ['longshot'] },
        withFile(noPreload, RENDERER_JS, HOOKS_SOURCE),
      ),
    ).rejects.toMatchObject({ code: 'target-missing' });

    const shadowed = withFile(
      withFile(clientFixture(), RENDERER_JS, HOOKS_SOURCE),
      PRELOAD,
      '"use strict";const require=1;\n',
    );
    await expect(buildFixture([runtime, longshot], { only: ['longshot'] }, shadowed)).rejects.toMatchObject({
      code: 'symbol-ambiguous',
    });

    const noCreateRequire = withFile(
      withFile(clientFixture(), RENDERER_JS, HOOKS_SOURCE),
      MAIN,
      'const keep=1;\n',
    );
    await expect(
      buildFixture([runtime, longshot], { only: ['longshot'] }, noCreateRequire),
    ).rejects.toMatchObject({ code: 'symbol-missing' });
  }, 60_000);
});

describe('longshot renderer payload', () => {
  it('adds a header button, marks a range and starts an export', async () => {
    const { start, timeline, scrollTop } = mount();
    await frames();
    const button = headerButton();
    expect(button).not.toBeNull();
    expect(button!.getAttribute('aria-label')).toBe('Export long screenshot');
    click(button);
    expect(bar()).not.toBeNull();
    expect(document.querySelectorAll('#zp-longshot-sel-layer .zp-ls-shade')).toHaveLength(2);
    expect(barButton('export')!.disabled).toBe(true);

    click(barButton('start'));
    click(barButton('end'));
    await frames();
    expect(barButton('start')!.classList.contains('is-set')).toBe(true);
    expect(barButton('end')!.classList.contains('is-set')).toBe(true);
    expect(barButton('export')!.disabled).toBe(false);
    expect(scrollTop()).toBe(0);
    expect(timeline.isConnected).toBe(true);

    click(barButton('export'));
    expect(start).toHaveBeenCalledWith({ scope: 'range', to: 'file', locale: 'en' });
    expect(toastText()).toBe('Preparing the long screenshot…');
  }, 60_000);

  it('shows the export button in the detached conversation titlebar', async () => {
    document.documentElement.setAttribute('data-zp-conversation-window', '');
    const { start, timeline } = mount({ longshot: true }, {}, SMALL_PAGE);
    await frames();
    const titlebar = document.getElementById('zp-conversation-titlebar')!;
    const button = titlebar.querySelector<HTMLButtonElement>('[data-zp-longshot-button]');
    expect(button).not.toBeNull();
    expect(button!.nextElementSibling).toBe(titlebar.querySelector('[data-zp-titlebar-pin]'));
    expect(timeline.isConnected).toBe(true);

    click(button);
    expect(bar()).not.toBeNull();
    click(barButton('start'));
    click(barButton('end'));
    await frames();
    click(barButton('export'));
    expect(start).toHaveBeenCalledWith({ scope: 'range', to: 'file', locale: 'en' });
  }, 60_000);

  it('leaves the titlebar button out when the conversation has no rows', async () => {
    document.documentElement.setAttribute('data-zp-conversation-window', '');
    mount({ longshot: true }, {}, SMALL_PAGE.replace('data-row-count="12"', 'data-row-count="0"'));
    await frames();
    expect(document.querySelector('[data-zp-longshot-button]')).toBeNull();
  }, 60_000);

  it('answers the main-process calls and leaves the capture state when told to', async () => {
    const harness = mount();
    click(headerButton());
    click(barButton('start'));
    click(barButton('end'));
    await frames();

    const prepared = await harness.call('prepare', ['range']);
    expect(prepared?.ok).toBe(true);
    const info = prepared!.value as {
      rect: { width: number; height: number };
      clientHeight: number;
      scrollHeight: number;
      rangeStart: number;
      rangeEnd: number;
      title: string;
    };
    expect(info.rect).toEqual({ x: 10, y: 100, width: 600, height: 750 });
    expect(info.clientHeight).toBe(750);
    expect(info.scrollHeight).toBe(4000);
    expect(info.rangeStart).toBe(0);
    expect(info.rangeEnd).toBe(750);
    expect(info.title).toBe('Design notes');
    expect(document.body.getAttribute('data-zp-capture')).toBe('true');

    const scrolled = await harness.call('scrollTo', [1000]);
    expect((scrolled!.value as { scrollTop: number }).scrollTop).toBe(1000);
    expect(harness.timeline.style.pointerEvents).toBe('none');
    const blocked = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
    harness.timeline.dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);

    await harness.call('finish');
    expect(document.body.hasAttribute('data-zp-capture')).toBe(false);
    expect(bar()!.style.display).toBe('flex');
    // The capture state must hand the timeline back: no leftover pointer or wheel block.
    expect(harness.timeline.style.pointerEvents).toBe('');
    const allowed = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
    harness.timeline.dispatchEvent(allowed);
    expect(allowed.defaultPrevented).toBe(false);
  }, 120_000);

  it('closes the range toolbar and overlay after a successful export', async () => {
    const harness = mount();
    click(headerButton());
    click(barButton('start'));
    click(barButton('end'));
    await frames();
    expect((await harness.call('prepare', ['range']))?.ok).toBe(true);
    expect(document.body.getAttribute('data-zp-capture')).toBe('true');

    await harness.call('done', ['Saved shot.png']);
    await once(() => bar() === null, 'range toolbar removed');
    expect(document.getElementById('zp-longshot-sel-layer')).toBeNull();
    await harness.call('finish');
    expect(bar()).toBeNull();
    expect(document.getElementById('zp-longshot-sel-layer')).toBeNull();
    expect(document.body.hasAttribute('data-zp-capture')).toBe(false);
    expect(toastText()).toBe('Saved shot.png');
  }, 120_000);

  it('keeps the range toolbar when an export fails', async () => {
    const harness = mount();
    click(headerButton());
    click(barButton('start'));
    click(barButton('end'));
    await frames();
    expect((await harness.call('prepare', ['range']))?.ok).toBe(true);

    await harness.call('fail', ['导出失败：导出中断']);
    await frames();
    await harness.call('finish');
    expect(bar()).not.toBeNull();
    expect(document.getElementById('zp-longshot-sel-layer')).not.toBeNull();
  }, 120_000);

  it('reports progress, cancellation and failure through the toast', async () => {
    const harness = mount();
    click(headerButton());
    click(barButton('start'));
    click(barButton('end'));
    await frames();
    click(barButton('export'));

    await harness.call('progress', ['Capturing the long screenshot… 50%', 50]);
    expect(toastText()).toBe('Capturing the long screenshot… 50%');
    expect(document.querySelector<HTMLElement>('#zp-longshot-toast .zp-ls-bar')!.style.display).toBe('');
    expect(await harness.call('isCanceled')).toMatchObject({ ok: true, value: false });

    click(document.querySelector('#zp-longshot-toast .zp-ls-cancel'));
    expect(toastText()).toBe('Canceling…');
    expect(await harness.call('isCanceled')).toMatchObject({ ok: true, value: true });

    await harness.call('fail', ['导出失败：导出中断']);
    expect(toastText()).toBe('导出失败：导出中断');
    expect(document.getElementById('zp-longshot-toast')!.dataset.state).toBe('error');

    await harness.call('dismiss');
    expect(document.getElementById('zp-longshot-toast')).toBeNull();
  }, 120_000);

  it('offers only the export actions the settings allow', () => {
    mount({ longshot: true }, { 'longshot.exportToClipboard': false });
    click(headerButton());
    expect(barButton('export')).not.toBeNull();
    expect(barButton('export-clip')).toBeNull();
  }, 60_000);

  it('does nothing while switched off and tears the button down when switched off', async () => {
    const harness = mount({ longshot: false });
    expect(headerButton()).toBeNull();
    click(barButton('start'));
    expect(bar()).toBeNull();

    harness.runtime.apply({ flags: { longshot: true }, values: {} });
    expect(headerButton()).not.toBeNull();
    click(headerButton());
    expect(bar()).not.toBeNull();

    harness.runtime.apply({ flags: { longshot: false }, values: {} });
    expect(headerButton()).toBeNull();
    expect(bar()).toBeNull();
    const refused = await harness.call('prepare', ['range']);
    expect(refused).toMatchObject({ ok: false, error: 'unit disabled' });
  }, 60_000);

  it('leaves a page without the bridge alone', async () => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = PAGE;
    const payload = (await import('./payload/renderer.js')).default;
    installRuntime('test', CATALOG, { flags: { longshot: true }, values: {} });
    payload();
    expect(headerButton()).toBeNull();
  }, 60_000);
});

describe('longshot preload payload', () => {
  it('exposes the bridge and re-raises main-process calls as a window event', async () => {
    const invoke = vi.fn(() => Promise.resolve({ ok: true }));
    const send = vi.fn();
    const on = vi.fn();
    const expose = vi.fn();
    preloadPayload({
      electron: {
        contextBridge: { exposeInMainWorld: expose },
        ipcRenderer: { invoke, send, on, removeListener: vi.fn() },
      },
    });
    expect(expose).toHaveBeenCalledWith(
      'zcodeLongshot',
      expect.objectContaining({ start: expect.any(Function) }),
    );
    const bridge = expose.mock.calls[0]![1] as LongshotBridge;

    const seen: string[] = [];
    const listener = (event: Event): void => void seen.push((event as CustomEvent<string>).detail);
    window.addEventListener(CALL_EVENT, listener);
    const deliver = on.mock.calls[0]![1] as (event: unknown, call: unknown) => void;
    deliver(null, { id: 4, method: 'title', args: [] });
    window.removeEventListener(CALL_EVENT, listener);
    expect(seen).toEqual(['{"id":4,"method":"title","args":[]}']);

    bridge.reply({ id: 4, ok: true, value: 'x' });
    expect(send).toHaveBeenCalledWith('zp:longshot-result', { id: 4, ok: true, value: 'x' });
    await expect(bridge.start({ scope: 'range', to: 'clipboard', locale: 'zh' })).resolves.toEqual({
      ok: true,
    });
    expect(invoke).toHaveBeenCalledWith('zp:longshot-capture', {
      scope: 'range',
      to: 'clipboard',
      locale: 'zh',
    });
  });

  it('refuses to start an export from another page or while switched off', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const enabled = { value: true };
    const stop = installCapture({
      electron: {
        ipcMain: {
          on: vi.fn(),
          removeListener: vi.fn(),
          handle: (channel, listener) => void handlers.set(channel, listener as never),
          removeHandler: vi.fn(),
        },
        app: { getPath: () => '/pictures' },
        dialog: { showSaveDialog: () => Promise.resolve({ canceled: true }) },
        clipboard: { write: () => Promise.resolve(), writeImage: () => undefined },
        nativeImage: {
          createFromBitmap: () => ({ toPNG: () => new Uint8Array() }),
          createFromBuffer: () => ({}),
        },
      },
      fs: {
        appendFileSync: vi.fn(),
        readFileSync: () => '',
        writeFileSync: vi.fn(),
        mkdirSync: vi.fn(),
        unlinkSync: vi.fn(),
      },
      path: {
        join: (...parts: string[]) => parts.join('/'),
        extname: () => '.png',
        basename: (file) => file,
      },
      os: { tmpdir: () => '/tmp' },
      log: () => undefined,
      isEnabled: () => enabled.value,
    });
    const handler = handlers.get('zp:longshot-capture')!;
    const page = (url: string) => ({
      getURL: () => url,
      isDestroyed: () => false,
      getType: () => 'window',
      send: vi.fn(),
      capturePage: vi.fn(),
    });
    const request = { scope: 'range', to: 'clipboard', locale: 'en' };

    await expect(handler({ sender: page('zcode-html://tab') }, request)).resolves.toMatchObject({
      ok: false,
      error: 'untrusted sender',
    });
    await expect(
      handler({ sender: page('file:///app/out/renderer/index.html') }, { scope: 'nope' }),
    ).resolves.toMatchObject({
      ok: false,
      error: 'malformed request',
    });
    enabled.value = false;
    await expect(
      handler({ sender: page('file:///app/out/renderer/index.html') }, request),
    ).resolves.toMatchObject({ ok: false, error: 'The long screenshot export is switched off' });
    stop();
  });
});

describe('longshot stitching', () => {
  it('walks a range in viewport steps that end at the reachable bottom', () => {
    const plan = planSegments({
      view: 800,
      rangeStart: 0,
      rangeEnd: 2000,
      maxScrollTop: 2000,
      overlap: { ratio: 0.06, minPx: 8, maxPx: 32 },
    });
    expect(plan.targets).toEqual([0, 768, 1200]);
    expect(
      planSegments({
        view: 800,
        rangeStart: 100,
        rangeEnd: 500,
        maxScrollTop: 2000,
        overlap: { ratio: 0.06, minPx: 8, maxPx: 32 },
      }).targets,
    ).toEqual([100]);
  });

  it('recovers the pixel size of a capture and refuses to overflow the row limit', () => {
    expect(pixelSize(600 * 750 * 4, { x: 0, y: 0, width: 600, height: 750 })).toEqual({
      width: 600,
      height: 750,
    });
    const stitcher = new RowStitcher(2, 3);
    const frame: Bitmap = { width: 2, height: 2, data: new Uint8Array(2 * 2 * 4) };
    expect(stitcher.append(frame, 0, 2)).toBe(2);
    expect(stitcher.append(frame, 0, 2)).toBe(-1);
    expect(stitcher.rowCount).toBe(2);
  });
});

interface DriverFakes {
  env: CaptureEnv;
  notices: Array<[string, ...unknown[]]>;
  files: Map<string, Uint8Array>;
  encoded?: Bitmap;
}

/** A driver environment whose page scrolls exactly where it is told to. */
function driver(options: { range?: [number, number]; maxRows?: number; sticky?: boolean } = {}): DriverFakes {
  const strings = mainStringsFor('en');
  const [start, end] = options.range ?? [0, 2000];
  const notices: Array<[string, ...unknown[]]> = [];
  const files = new Map<string, Uint8Array>();
  const fake: DriverFakes = { env: undefined as unknown as CaptureEnv, notices, files };
  let scrolled = start;
  fake.env = {
    strings,
    limits: {
      maxRows: options.maxRows ?? 30000,
      minRangePx: 16,
      overlap: { ratio: 0.06, minPx: 8, maxPx: 32 },
    },
    zoom: 1,
    chooseFile: () => Promise.resolve('/pictures/shot.png'),
    call: ((method: string, ...args: unknown[]) => {
      if (method === 'prepare') {
        return Promise.resolve({
          rect: { x: 0, y: 0, width: 600, height: 750 },
          clientHeight: 800,
          scrollHeight: 2800,
          maxScrollTop: 2000,
          dockHeight: 0,
          dockOverlay: 0,
          scrollTop: start,
          rangeStart: start,
          rangeEnd: end,
          title: 'Design notes',
          dpr: 1,
        });
      }
      if (method === 'scrollTo') {
        scrolled = options.sticky ? start : (args[0] as number);
        return Promise.resolve({
          scrollTop: scrolled,
          scrollHeight: 2800,
          clientHeight: 800,
          maxScrollTop: 2000,
        });
      }
      if (method === 'isCanceled') return Promise.resolve(false);
      return Promise.resolve(undefined);
    }) as CaptureEnv['call'],
    capture: () => Promise.resolve({ width: 600, height: 750, data: new Uint8Array(600 * 750 * 4) }),
    encode: (image) => {
      fake.encoded = image;
      return new Uint8Array([1, 2, 3]);
    },
    writeFile: (file, bytes) => void files.set(file, bytes),
    removeFile: (file) => void files.delete(file),
    baseName: (file) => file.slice(file.lastIndexOf('/') + 1),
    copyToClipboard: () => Promise.resolve(),
    notify: (method, ...args) => void notices.push([method, ...args]),
    log: () => undefined,
  };
  return fake;
}

describe('longshot capture driver', () => {
  it('captures the range frame by frame into one image and saves it', async () => {
    const fake = driver();
    await runCapture(fake.env, { scope: 'range', to: 'file', locale: 'en' });
    expect(fake.encoded?.height).toBe(1875);
    expect(fake.encoded?.width).toBe(600);
    expect([...fake.files.keys()]).toEqual(['/pictures/shot.png']);
    expect(fake.notices.filter(([method]) => method === 'progress')).toHaveLength(3);
    expect(fake.notices.at(-1)).toEqual(['done', 'Saved shot.png']);
  });

  it('stops with a failure when the page cannot reach a requested position', async () => {
    const fake = driver({ sticky: true });
    await runCapture(fake.env, { scope: 'range', to: 'file', locale: 'en' });
    expect(fake.files.size).toBe(0);
    expect(fake.notices.at(-1)?.[0]).toBe('fail');
    expect(String(fake.notices.at(-1)?.[1])).toContain('Export failed:');
    expect(String(fake.notices.at(-1)?.[1])).toContain('could not scroll');
  });

  it('refuses a range that renders past the row limit', async () => {
    const fake = driver({ maxRows: 100 });
    await runCapture(fake.env, { scope: 'range', to: 'file', locale: 'en' });
    expect(fake.notices.at(-1)?.[0]).toBe('fail');
    expect(String(fake.notices.at(-1)?.[1])).toContain('rows (limit 100)');
  });

  it('reports a user cancellation as such and copies to the clipboard otherwise', async () => {
    const fake = driver();
    const canceled: CaptureEnv = {
      ...fake.env,
      call: ((method: Method, ...args: unknown[]) =>
        method === 'isCanceled'
          ? Promise.resolve(true)
          : fake.env.call(method, ...args)) as CaptureEnv['call'],
    };
    await runCapture(canceled, { scope: 'range', to: 'clipboard', locale: 'en' });
    expect(fake.notices.at(-1)).toEqual(['fail', mainStringsFor('en').canceled]);

    const copied = driver();
    const writes: Uint8Array[] = [];
    await runCapture(
      {
        ...copied.env,
        copyToClipboard: (png) => {
          writes.push(png);
          return Promise.resolve();
        },
      },
      { scope: 'range', to: 'clipboard', locale: 'en' },
    );
    expect(writes).toHaveLength(1);
    expect(copied.notices.at(-1)).toEqual(['done', mainStringsFor('en').copied]);
    expect(copied.files.size).toBe(0);
  });
});
