import { clamp, h, swallow } from './dom.js';
import { contentHeight, visibleHeight } from './metrics.js';
import type { Strings } from './strings.js';

export const BAR_ID = 'zp-longshot-bar';
export const LAYER_ID = 'zp-longshot-sel-layer';

/** Two content coordinates, in pixels from the top of the content, or null while unset. */
export interface Selection {
  readonly el: HTMLElement;
  start: number | null;
  end: number | null;
}

export interface SelectionOptions {
  strings: () => Strings;
  /** Whether the export buttons are offered; read when the toolbar is built. */
  offersFile: () => boolean;
  offersClipboard: () => boolean;
  onExport: (target: 'file' | 'clipboard') => void;
}

/** The toolbar and the shaded overlay that mark the selected range on one timeline. */
export interface SelectionController {
  readonly current: Selection | null;
  /** Open the selection on `el`, or close it when it is already the selected timeline. */
  toggle(el: HTMLElement): 'opened' | 'closed';
  exit(): void;
  /** Recompute the overlay on the next frame. */
  refresh(): void;
  /** The toolbar steps aside while the capture state is active. */
  setToolbarVisible(visible: boolean): void;
}

interface Live extends Selection {
  lastHeight: number;
  lastTop: number;
  frame: number;
  bar: HTMLElement;
  layer: HTMLElement;
  onScroll: () => void;
  onResize: () => void;
}

export function createSelection(options: SelectionOptions): SelectionController {
  let live: Live | null = null;

  const updateToolbar = (): void => {
    if (!live) return;
    const start = live.bar.querySelector<HTMLElement>('[data-act="start"]');
    const end = live.bar.querySelector<HTMLElement>('[data-act="end"]');
    const both = live.start !== null && live.end !== null;
    start?.classList.toggle('is-set', live.start !== null);
    end?.classList.toggle('is-set', live.end !== null);
    for (const act of ['export', 'export-clip']) {
      const button = live.bar.querySelector<HTMLButtonElement>(`[data-act="${act}"]`);
      if (button) button.disabled = !both;
    }
  };

  /** Older rows were prepended: keep the chosen bounds pointing at the same content. */
  const adjustForPrepend = (): void => {
    if (!live) return;
    const height = contentHeight(live.el);
    const top = live.el.scrollTop;
    const grew = height - live.lastHeight;
    const moved = top - live.lastTop;
    const loading = live.el.getAttribute('data-loading-older') === 'true';
    const nearTop = top < live.el.clientHeight * 3;
    if (grew > 1 && Math.abs(moved - grew) < 8 && (loading || nearTop)) {
      if (live.start !== null) live.start += grew;
      if (live.end !== null) live.end += grew;
    }
    live.lastHeight = height;
    live.lastTop = top;
  };

  const draw = (): void => {
    if (!live) return;
    const sel = live;
    sel.frame = 0;
    if (!sel.el.isConnected) {
      controller.exit();
      return;
    }
    adjustForPrepend();
    const rect = sel.el.getBoundingClientRect();
    const top = rect.top;
    // The selection only covers the visible content: its bottom is the composer's top edge.
    // Bounds are clamped for drawing only; they stay content coordinates so that
    // layout changes cannot drag them along frame by frame.
    const bottom = top + visibleHeight(sel.el);
    const scrollTop = sel.el.scrollTop;
    const screenY = (bound: number): number => top + (bound - scrollTop);
    const startY = sel.start === null ? null : screenY(sel.start);
    const endY = sel.end === null ? null : screenY(sel.end);
    const both = sel.start !== null && sel.end !== null;
    const low = both ? screenY(Math.min(sel.start!, sel.end!)) : null;
    const high = both ? screenY(Math.max(sel.start!, sel.end!)) : null;

    const shades = sel.layer.querySelectorAll<HTMLElement>('.zp-ls-shade');
    const lines = sel.layer.querySelectorAll<HTMLElement>('.zp-ls-line');
    const shade = (node: HTMLElement | undefined, from: number, to: number): void => {
      if (!node) return;
      const upper = clamp(from, top, bottom);
      const lower = clamp(to, top, bottom);
      if (lower - upper < 0.5) {
        node.style.display = 'none';
        return;
      }
      node.style.display = 'block';
      node.style.left = `${Math.round(rect.left)}px`;
      node.style.width = `${Math.round(rect.width)}px`;
      node.style.top = `${Math.round(upper)}px`;
      node.style.height = `${Math.round(lower - upper)}px`;
    };
    const line = (node: HTMLElement | undefined, y: number | null): void => {
      if (!node) return;
      if (y === null || y < top || y > bottom) {
        node.style.display = 'none';
        return;
      }
      node.style.display = 'block';
      node.style.left = `${Math.round(rect.left)}px`;
      node.style.width = `${Math.round(rect.width)}px`;
      node.style.top = `${Math.round(clamp(y, top, bottom) - 1)}px`;
    };
    shade(shades[0], top, low ?? startY ?? top);
    shade(shades[1], high ?? endY ?? bottom, bottom);
    line(lines[0], startY);
    line(lines[1], endY);
    updateToolbar();
  };

  const scheduleDraw = (): void => {
    if (!live || live.frame) return;
    live.frame = requestAnimationFrame(draw);
  };

  const buildToolbar = (): HTMLElement => {
    const s = options.strings();
    const actions: Array<[string, string, (() => void) | null]> = [
      ['start', s.setStart, () => setBound('start')],
      ['end', s.setEnd, () => setBound('end')],
      ['export', s.exportFile, () => options.onExport('file')],
      ['export-clip', s.exportClipboard, () => options.onExport('clipboard')],
      ['cancel', s.cancel, () => controller.exit()],
    ];
    const offered = new Set(['start', 'end', 'cancel']);
    if (options.offersFile()) offered.add('export');
    if (options.offersClipboard()) offered.add('export-clip');
    const bar = h('div', { attrs: { id: BAR_ID } });
    for (const [act, label, run] of actions) {
      if (!offered.has(act)) continue;
      bar.append(
        h(
          'button',
          {
            dataset: { act },
            attrs: { type: 'button' },
            on: {
              click: (event) => {
                swallow(event);
                run?.();
              },
            },
          },
          label,
        ),
      );
    }
    document.body.append(bar);
    return bar;
  };

  const buildLayer = (): HTMLElement => {
    const layer = h('div', { attrs: { id: LAYER_ID } });
    for (const kind of ['top', 'bottom']) {
      layer.append(h('div', { class: 'zp-ls-shade', dataset: { kind } }));
    }
    const s = options.strings();
    layer.append(
      h('div', { class: 'zp-ls-line', dataset: { kind: 'start' } }, h('span', undefined, s.startTag)),
      h('div', { class: 'zp-ls-line', dataset: { kind: 'end' } }, h('span', undefined, s.endTag)),
    );
    document.body.append(layer);
    return layer;
  };

  /** Upper bound: the top edge of the content in view. Lower bound: the bottom of the visible content. */
  const setBound = (bound: 'start' | 'end'): void => {
    if (!live) return;
    const total = contentHeight(live.el);
    live[bound] =
      bound === 'start'
        ? clamp(live.el.scrollTop, 0, total)
        : clamp(live.el.scrollTop + visibleHeight(live.el), 0, total);
    scheduleDraw();
  };

  const controller: SelectionController = {
    get current(): Selection | null {
      return live;
    },
    toggle(el) {
      if (live && live.el === el) {
        controller.exit();
        return 'closed';
      }
      controller.exit();
      const state = {
        el,
        start: null,
        end: null,
        lastHeight: contentHeight(el),
        lastTop: el.scrollTop,
        frame: 0,
        bar: buildToolbar(),
        layer: buildLayer(),
      } as Live;
      state.onScroll = () => scheduleDraw();
      state.onResize = () => scheduleDraw();
      el.addEventListener('scroll', state.onScroll, { passive: true });
      window.addEventListener('resize', state.onResize);
      live = state;
      updateToolbar();
      scheduleDraw();
      return 'opened';
    },
    exit() {
      const sel = live;
      if (!sel) return;
      live = null;
      sel.el.removeEventListener('scroll', sel.onScroll);
      window.removeEventListener('resize', sel.onResize);
      if (sel.frame) cancelAnimationFrame(sel.frame);
      sel.bar.remove();
      sel.layer.remove();
    },
    refresh: scheduleDraw,
    setToolbarVisible(visible) {
      if (live) live.bar.style.display = visible ? 'flex' : 'none';
    },
  };
  return controller;
}
