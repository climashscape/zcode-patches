import { flag, value } from '../../../src/payload-kit/flags.js';
import { currentLocale } from '../../../src/payload-kit/i18n.js';

import { DEFAULTS, KEYS, USAGE_ID, type Position } from '../options.js';
import type {
  ChannelSnapshot,
  MeterRow,
  TextRow,
  TrendRow,
  UsageRow,
  UsageSnapshot,
} from '../lib/protocol.js';
import {
  clock,
  compactTokens,
  durationText,
  formatValue,
  labelText,
  resetText,
  type Locale,
} from '../lib/renderer-format.js';
import { stringsFor, type RendererStrings } from '../lib/renderer-strings.js';

type UsageGlobal = typeof globalThis & { __zpUsagePush?: (snapshot: UsageSnapshot) => void };

export interface UsageRendererController {
  push(snapshot: UsageSnapshot): void;
  dispose(): void;
}

const CAPSULE_ID = 'zp-usage-capsule';
const PANEL_ID = 'zp-usage-panel';
const OPEN_KEY = 'zpUsageOpen';
const SVG_NS = 'http://www.w3.org/2000/svg';

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  textContent?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent !== undefined) node.textContent = textContent;
  return node;
}

function div(className?: string, textContent?: string): HTMLDivElement {
  return element('div', className, textContent);
}

function span(className?: string, textContent?: string): HTMLSpanElement {
  return element('span', className, textContent);
}

function iconChart(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of ['M3 3v18h18', 'M7 14l4-4 3 3 5-6']) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function iconChevron(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(SVG_NS, 'polyline');
  path.setAttribute('points', '9 18 15 12 9 6');
  svg.append(path);
  return svg;
}

function setPx(node: HTMLElement, property: 'left' | 'bottom' | 'maxHeight', value: number): void {
  const current = Number.parseFloat(node.style[property]);
  if (!Number.isFinite(current) || Math.abs(current - value) >= 1) {
    node.style[property] = `${Math.round(value)}px`;
  }
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The client renderer always has localStorage; the test environment may expose a stub without methods. */
function storage(): StorageLike | null {
  try {
    const candidate = window.localStorage as unknown as Partial<StorageLike>;
    return typeof candidate?.getItem === 'function' && typeof candidate.setItem === 'function'
      ? (candidate as StorageLike)
      : null;
  } catch {
    return null;
  }
}

function readOpenMap(): Record<string, boolean> {
  try {
    const raw = storage()?.getItem(OPEN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const map: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') map[key] = value;
    }
    return map;
  } catch {
    return {};
  }
}

function writeOpenMap(map: Record<string, boolean>): void {
  try {
    storage()?.setItem(OPEN_KEY, JSON.stringify(map));
  } catch {
    // Private mode or a full quota: the panel still works, it just forgets.
  }
}

/**
 * The renderer half of the usage panel. It is appended to the renderer bundle
 * and receives ready-made snapshots through `globalThis.__zpUsagePush`; it
 * never fetches, never reads a secret, and only sees usage numbers plus the
 * "configured" flag of each channel.
 */
export default (): UsageRendererController => {
  const global = globalThis as UsageGlobal;
  let capsule: HTMLButtonElement | null = null;
  let panel: HTMLDivElement | null = null;
  let last: UsageSnapshot | null = null;
  let open = false;
  let dirty = true;
  let placement: ReturnType<typeof setInterval> | undefined;
  let observer: MutationObserver | undefined;
  let observerTimer: ReturnType<typeof setTimeout> | undefined;
  let langObserver: MutationObserver | undefined;
  let subscribeTimer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let locale: Locale = currentLocale();
  let strings: RendererStrings = stringsFor(locale);

  const enabled = (): boolean => flag(USAGE_ID, true);

  function position(): Position {
    return value(KEYS.position, DEFAULTS.position) === 'floating' ? 'floating' : 'composer';
  }

  function subscribe(): void {
    if (unsubscribe) return;
    const runtime = globalThis.__zcodePatches;
    if (!runtime) return;
    try {
      unsubscribe = runtime.subscribe(() => {
        if (!enabled()) removeUi();
        sync();
      });
    } catch {
      unsubscribe = undefined;
    }
    if (subscribeTimer !== undefined) {
      clearInterval(subscribeTimer);
      subscribeTimer = undefined;
    }
  }

  function ensurePanel(): HTMLDivElement | null {
    if (panel && panel.isConnected) return panel;
    if (!document.body) return null;
    const existing = document.getElementById(PANEL_ID);
    if (existing) {
      panel = existing as HTMLDivElement;
      return panel;
    }
    const node = div('zp-usage-panel');
    node.id = PANEL_ID;
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-label', strings.ariaLabel);
    node.setAttribute('data-open', '0');
    document.body.append(node);
    panel = node;
    return panel;
  }

  function ensureCapsule(): HTMLButtonElement | null {
    if (!enabled()) return null;
    if (capsule && capsule.isConnected) return capsule;
    if (!document.body) return null;
    const existing = document.getElementById(CAPSULE_ID);
    if (existing) {
      capsule = existing as HTMLButtonElement;
      return capsule;
    }
    const button = element('button', 'zp-usage-capsule');
    button.type = 'button';
    button.id = CAPSULE_ID;
    button.setAttribute('aria-label', strings.ariaLabel);
    button.setAttribute('aria-expanded', 'false');
    button.append(iconChart(), span('zp-usage-capsule-label', strings.title), span('zp-usage-capsule-pct'));
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggle();
    });
    const where = position();
    if (where === 'composer') {
      const row = document.querySelector('[data-testid="composer-status-row"]');
      if (!row) return null;
      button.classList.add('zp-usage-composer');
      row.append(button);
    } else {
      button.classList.add('zp-usage-floating');
      document.body.append(button);
    }
    capsule = button;
    updateCapsule();
    return button;
  }

  function channelPct(channel: ChannelSnapshot): number | null {
    const mini = channel.mini;
    if (mini && Number.isFinite(mini.pct)) return mini.pct;
    let max: number | null = null;
    for (const row of channel.rows) {
      if (row.type === 'meter' && Number.isFinite(row.pct)) {
        max = max === null ? row.pct : Math.max(max, row.pct);
      }
    }
    return max;
  }

  /** A channel counts as recently used only when its 5h/week windows show consumption. */
  function recentlyUsed(channel: ChannelSnapshot): boolean {
    const windowRows = channel.rows.filter(
      (row): row is MeterRow =>
        row.type === 'meter' && (row.label.key === 'fiveHour' || row.label.key === 'weekly'),
    );
    if (windowRows.length > 0) return windowRows.some((row) => row.pct > 0);
    return channel.rows.some((row) => row.type === 'meter' && row.pct > 0);
  }

  /** Capsule number: the tightest quota among recently used channels, ignoring idle full quotas. */
  function activePct(snapshot: UsageSnapshot | null): { pct: number; channel: ChannelSnapshot } | null {
    if (!snapshot) return null;
    let best: { pct: number; channel: ChannelSnapshot } | null = null;
    for (const channel of snapshot.channels) {
      if (channel.id === 'local' || !recentlyUsed(channel)) continue;
      const pct = channelPct(channel);
      if (pct === null) continue;
      if (!best || pct > best.pct) best = { pct, channel };
    }
    return best;
  }

  function updateCapsule(): void {
    if (!capsule) return;
    const target = capsule.querySelector<HTMLElement>('.zp-usage-capsule-pct');
    const active = activePct(last);
    const pct = active ? active.pct : null;
    const text = pct === null ? '' : `${Math.round(pct)}%`;
    if (target && target.textContent !== text) target.textContent = text;
    capsule.dataset.warn = pct !== null && pct >= 80 ? '1' : '0';
    capsule.title = active ? `${strings.channel[active.channel.id]} ${Math.round(active.pct)}%` : '';
    capsule.setAttribute('aria-expanded', open ? 'true' : 'false');
    capsule.setAttribute('data-open', open ? '1' : '0');
  }

  function removeUi(): void {
    stopPlacement();
    capsule?.remove();
    capsule = null;
    panel?.remove();
    panel = null;
    open = false;
  }

  function sync(): void {
    if (!document.body) return;
    subscribe();
    if (!enabled()) {
      removeUi();
      return;
    }
    if (capsule && capsule.isConnected) {
      const floating = capsule.classList.contains('zp-usage-floating');
      const wanted = position() === 'floating';
      if (floating !== wanted) {
        capsule.remove();
        capsule = null;
      }
    }
    if (!capsule || !capsule.isConnected) capsule = null;
    ensurePanel();
    ensureCapsule();
    updateCapsule();
    if (open) {
      if (dirty) {
        renderPanel();
        dirty = false;
      }
      place();
    }
  }

  function toggle(force?: boolean): void {
    const next = typeof force === 'boolean' ? force : !open;
    if (next) ensurePanel();
    if (!panel) return;
    open = next;
    if (open) {
      renderPanel();
      dirty = false;
      place();
      startPlacement();
    } else {
      stopPlacement();
    }
    updateCapsule();
    panel.setAttribute('data-open', open ? '1' : '0');
    if (capsule) {
      capsule.setAttribute('aria-expanded', open ? 'true' : 'false');
      capsule.setAttribute('data-open', open ? '1' : '0');
    }
  }

  function place(): void {
    if (!panel || !capsule) return;
    const rect = capsule.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const width = window.innerWidth || 0;
    const height = window.innerHeight || 0;
    if (width <= 0 || height <= 0) return;
    const panelWidth = Math.max(240, Math.min(360, width - 24));
    panel.style.width = `${Math.round(panelWidth)}px`;
    const left = Math.max(12, Math.min(width - panelWidth - 12, rect.left + rect.width / 2 - panelWidth / 2));
    const bottom = Math.max(12, height - rect.top + 8);
    const maxHeight = Math.max(180, Math.min(height * 0.6, rect.top - 16));
    setPx(panel, 'left', left);
    setPx(panel, 'bottom', bottom);
    setPx(panel, 'maxHeight', maxHeight);
    panel.style.top = 'auto';
    panel.style.right = 'auto';
  }

  function startPlacement(): void {
    stopPlacement();
    placement = setInterval(() => {
      if (!open) {
        stopPlacement();
        return;
      }
      place();
    }, 300);
  }

  function stopPlacement(): void {
    if (placement !== undefined) {
      clearInterval(placement);
      placement = undefined;
    }
  }

  function segmentBar(pct: number, warn: boolean, count: number, className: string): HTMLDivElement {
    const bar = div(className);
    if (warn) bar.classList.add('zp-usage-warn');
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const filled = Math.min(count, Math.ceil((clamped / 100) * count));
    for (let index = 0; index < count; index += 1) {
      bar.append(span(index < filled ? 'zp-usage-seg-on' : undefined));
    }
    return bar;
  }

  function rowLine(name: string, value: string, nowrap = false): HTMLDivElement {
    const line = div('zp-usage-row');
    line.append(span('zp-usage-name', name));
    const val = span(nowrap ? 'zp-usage-val zp-usage-nowrap' : 'zp-usage-val', value);
    if (nowrap) val.title = value;
    line.append(val);
    return line;
  }

  function subLine(text: string): HTMLDivElement {
    return div('zp-usage-sub', text);
  }

  function resetSub(row: MeterRow | TextRow): HTMLDivElement | null {
    if (row.resetAt && row.resetWord && row.resetAt > Date.now()) {
      return subLine(resetText(row.resetAt, row.resetWord, strings, locale));
    }
    return null;
  }

  function meterNode(row: MeterRow): HTMLDivElement {
    const block = div('zp-usage-block');
    block.append(rowLine(labelText(row.label, strings), `${row.est ? '≤ ' : ''}${Math.round(row.pct)}%`));
    const barClass = row.pct > 80 || row.warn ? 'zp-usage-bar zp-usage-warn' : 'zp-usage-bar';
    block.append(segmentBar(row.pct, row.warn, 20, barClass));
    const sub = resetSub(row);
    if (sub) block.append(sub);
    return block;
  }

  function textNode(row: TextRow): HTMLDivElement {
    const block = div('zp-usage-block');
    const text = row.values.map((item) => formatValue(item, strings, locale)).join(' · ');
    block.append(rowLine(labelText(row.label, strings), text, row.nowrap));
    const sub = resetSub(row);
    if (sub) block.append(sub);
    return block;
  }

  function trendNode(row: TrendRow): HTMLDivElement {
    const block = div('zp-usage-block');
    block.append(rowLine(labelText(row.label, strings), strings.average(`$${row.avg.toFixed(2)}`)));
    const chart = div('zp-usage-trend');
    let max = 0;
    for (const value of row.values) max = Math.max(max, value);
    let peak = -1;
    for (let index = 0; index < row.values.length; index += 1) {
      if (row.values[index] === max) peak = index;
    }
    for (let index = 0; index < row.values.length; index += 1) {
      const value = row.values[index] ?? 0;
      const today = index === row.values.length - 1;
      const bar = div('zp-usage-tcol');
      const label = today || index === peak ? `$${value.toFixed(2)}` : '';
      bar.append(span('zp-usage-tlabel', label));
      const fill = div(today ? 'zp-usage-tfill zp-usage-now' : 'zp-usage-tfill');
      fill.style.height = `${max > 0 ? Math.max(2, Math.round((value / max) * 21)) : 2}px`;
      bar.append(fill);
      chart.append(bar);
    }
    block.append(chart);
    return block;
  }

  function rowNode(row: UsageRow): HTMLDivElement {
    switch (row.type) {
      case 'meter':
        return meterNode(row);
      case 'text':
        return textNode(row);
      case 'trend':
        return trendNode(row);
    }
  }

  function noteText(note: NonNullable<ChannelSnapshot['note']>): string {
    if (note.code === 'console') return strings.noteConsole;
    return strings.noteLocal(note.minutes);
  }

  function stateText(channel: ChannelSnapshot): string {
    if (channel.state === 'unconfigured') return strings.unconfigured;
    if (channel.state === 'pending') return strings.pending;
    return last ? strings.empty : strings.loading;
  }

  function errorText(channel: ChannelSnapshot): string {
    const error = channel.error;
    if (!error) return strings.empty;
    return strings.error[error.code](error.status);
  }

  function channelSection(channel: ChannelSnapshot): HTMLElement {
    const section = div('zp-usage-chan');
    section.dataset.channel = channel.id;
    // Local usage is always expanded and listed first; only the subscription
    // channels use the persisted collapse/expand disclosure state.
    const collapsible = channel.id !== 'local';
    const map = readOpenMap();
    const expanded = !collapsible || map[channel.id] === true;
    if (expanded) section.classList.add('zp-usage-chan-open');

    const button = collapsible ? element('button', 'zp-usage-chan-hd') : null;
    const header: HTMLElement = button ?? div('zp-usage-chan-hd zp-usage-chan-static');
    if (button) {
      button.type = 'button';
      button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    }
    const line = div('zp-usage-chan-line');
    line.append(span('zp-usage-chan-name', strings.channel[channel.id]));
    line.append(span('zp-usage-spacer'));
    if (channel.state === 'error') {
      line.append(span('zp-usage-headline zp-usage-warn', '⚠'));
    } else if (channel.headline) {
      if (channel.error) line.append(span('zp-usage-headline zp-usage-warn', '⚠'));
      line.append(span('zp-usage-headline', formatValue(channel.headline, strings, locale)));
    } else if (channel.state === 'unconfigured') {
      line.append(span('zp-usage-headline zp-usage-muted', strings.unconfigured));
    }
    const tailAt = channel.mini?.tailAt ?? null;
    const tailWord = channel.mini?.tailWord ?? channel.resetWord;
    if (tailAt && tailWord && tailAt > Date.now()) {
      line.append(span('zp-usage-tail', resetText(tailAt, tailWord, strings, locale)));
    }
    if (collapsible) line.append(span('zp-usage-chevron'), iconChevron());
    header.append(line);

    if (collapsible) {
      const mini = div('zp-usage-mini');
      mini.append(segmentBar(channel.mini?.pct ?? 0, channel.state === 'warn', 12, 'zp-usage-mini-bar'));
      let miniText: string;
      if (channel.state === 'unconfigured') miniText = strings.unconfigured;
      else if (channel.state === 'error') miniText = errorText(channel);
      else if (channel.mini && channel.mini.parts.length > 0) {
        miniText = channel.mini.parts.map((part) => formatValue(part, strings, locale)).join(' · ');
      } else miniText = stateText(channel);
      const textNode = span('zp-usage-mini-text', miniText);
      textNode.title = miniText;
      mini.append(textNode);
      header.append(mini);

      if (button) {
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          const next = !section.classList.contains('zp-usage-chan-open');
          section.classList.toggle('zp-usage-chan-open', next);
          button.setAttribute('aria-expanded', next ? 'true' : 'false');
          const current = readOpenMap();
          current[channel.id] = next;
          writeOpenMap(current);
        });
      }
    }
    section.append(header);

    const body = div('zp-usage-body');
    if (channel.state === 'unconfigured') {
      body.append(div('zp-usage-note', strings.configure[channel.id]));
    } else if (channel.state === 'error') {
      body.append(div('zp-usage-error', errorText(channel)));
    } else {
      if (channel.error) {
        body.append(div('zp-usage-error', strings.stale(errorText(channel), clock(channel.fetchedAt))));
      }
      if (channel.pending && channel.pending.effectiveAt > Date.now()) {
        const pending = channel.pending;
        const block = div('zp-usage-block');
        const label = labelText(pending.label, strings);
        const value =
          pending.total === null ? strings.pending : `${compactTokens(pending.total, locale)} tok`;
        block.append(rowLine(label, value));
        block.append(segmentBar(0, false, 20, 'zp-usage-bar'));
        block.append(
          div(
            'zp-usage-sub',
            strings.pendingAt(clock(pending.effectiveAt), durationText(pending.effectiveAt, locale)),
          ),
        );
        body.append(block);
      }
      for (const row of channel.rows) body.append(rowNode(row));
      if (channel.rows.length === 0 && !channel.pending) {
        body.append(div('zp-usage-empty', stateText(channel)));
      }
      const foot: string[] = [];
      const rowHasReset = channel.rows.some(
        (row) =>
          row.type !== 'trend' &&
          row.resetAt !== null &&
          row.resetAt !== undefined &&
          row.resetAt > Date.now(),
      );
      if (channel.resetAt && channel.resetWord && !rowHasReset) {
        foot.push(resetText(channel.resetAt, channel.resetWord, strings, locale));
      }
      if (channel.note) foot.push(noteText(channel.note));
      if (foot.length) body.append(div('zp-usage-foot', foot.join(' · ')));
    }
    section.append(body);
    return section;
  }

  function renderPanel(): void {
    const node = ensurePanel();
    if (!node) return;
    node.replaceChildren();
    const head = div('zp-usage-head');
    head.append(span('zp-usage-title', strings.title));
    if (last) head.append(span('zp-usage-updated', strings.updated(clock(last.at))));
    node.append(head);

    const channels = last?.channels ?? [];
    if (channels.length === 0) {
      node.append(div('zp-usage-empty', last ? strings.empty : strings.loading));
    } else {
      for (const channel of channels) node.append(channelSection(channel));
    }
  }

  function push(snapshot: UsageSnapshot): void {
    last = snapshot;
    if (!enabled()) return;
    sync();
    updateCapsule();
    if (open) {
      renderPanel();
      dirty = false;
    } else {
      dirty = true;
    }
  }

  const onDocumentClick = (event: Event): void => {
    if (!open) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (panel?.contains(target) || capsule?.contains(target)) return;
    toggle(false);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && open) toggle(false);
  };

  document.addEventListener('click', onDocumentClick, true);
  document.addEventListener('keydown', onKeyDown, true);

  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(() => {
      if (observerTimer !== undefined) return;
      observerTimer = setTimeout(() => {
        observerTimer = undefined;
        sync();
      }, 400);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    langObserver = new MutationObserver(() => {
      const next = currentLocale();
      if (next === locale) return;
      locale = next;
      strings = stringsFor(locale);
      const label = capsule?.querySelector<HTMLElement>('.zp-usage-capsule-label');
      if (label) label.textContent = strings.title;
      capsule?.setAttribute('aria-label', strings.ariaLabel);
      panel?.setAttribute('aria-label', strings.ariaLabel);
      if (open) {
        renderPanel();
        dirty = false;
      } else {
        dirty = true;
      }
    });
    langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  }

  global.__zpUsagePush = push;
  subscribe();
  if (!unsubscribe) {
    subscribeTimer = setInterval(() => {
      if (globalThis.__zcodePatches) subscribe();
    }, 2000);
  }
  sync();

  return {
    push,
    dispose(): void {
      observer?.disconnect();
      langObserver?.disconnect();
      if (observerTimer !== undefined) clearTimeout(observerTimer);
      if (subscribeTimer !== undefined) clearInterval(subscribeTimer);
      stopPlacement();
      unsubscribe?.();
      unsubscribe = undefined;
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      if (global.__zpUsagePush === push) delete global.__zpUsagePush;
      removeUi();
    },
  };
};
