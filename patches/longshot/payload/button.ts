import { swallow } from './dom.js';
import type { Strings } from './strings.js';

export const BUTTON_ATTR = 'data-zp-longshot-button';
const HEADER = '[data-testid="workspace-header"]';
const MORE = '[data-testid="workspace-more-button"]';
const FRAME = 'section[data-workspace-conversation-frame]';
const TIMELINE = '[data-testid="v4-timeline"]';
const TITLEBAR = '#zp-conversation-titlebar';
const TITLEBAR_PIN = '[data-zp-titlebar-pin]';
const TITLEBAR_CLOSE = '[data-zp-titlebar-close]';
/** Anything that sits in the header's action row; the first hit gives the row through its parent. */
const ACTION_ROW_PROBES = [
  '[data-testid="terminal-toggle"]',
  '[data-testid="workspace-help-menu-trigger"]',
  '[data-testid="side-pane-toggle"]',
  '[data-testid="conversation-share-trigger"]',
];
const SHARE = '[data-testid="conversation-share-trigger"]';

const ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3"/><path d="M18 8v2"/></svg>';

/** The export button the unit adds to every conversation header and detached-window titlebar that has content. */
export interface HeaderButtons {
  /** Add the button where it is missing and drop it from headers without content. Cheap enough to call often. */
  ensureAll(): void;
  removeAll(): void;
}

export function createHeaderButtons(
  onPick: (anchor: HTMLElement) => void,
  strings: () => Strings,
): HeaderButtons {
  const makeButton = (): HTMLButtonElement => {
    const label = strings().buttonLabel;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute(BUTTON_ATTR, '');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = ICON;
    button.addEventListener('click', (event) => {
      swallow(event);
      onPick(button);
    });
    return button;
  };

  const actionRow = (header: HTMLElement): HTMLElement | null => {
    for (const probe of ACTION_ROW_PROBES) {
      const found = header.querySelector<HTMLElement>(probe);
      if (found?.parentNode) return found.parentNode as HTMLElement;
    }
    const divs = header.querySelectorAll<HTMLElement>('div');
    return divs.length > 0 ? divs[divs.length - 1]! : null;
  };

  const ensureHeader = (header: HTMLElement): void => {
    const frame = header.closest<HTMLElement>(FRAME);
    const timeline = (frame ?? header.parentElement)?.querySelector<HTMLElement>(TIMELINE);
    const variant = header.getAttribute('data-workspace-header-variant') ?? '';
    // A draft conversation, or one without any row, has nothing to export.
    const empty = !timeline || variant === 'draft' || timeline.getAttribute('data-row-count') === '0';
    const existing = header.querySelector<HTMLButtonElement>(`[${BUTTON_ATTR}]`);
    if (empty) {
      existing?.remove();
      return;
    }
    if (existing) return;
    const button = makeButton();
    const more = header.querySelector<HTMLElement>(MORE);
    if (more?.parentNode) {
      more.parentNode.insertBefore(button, more.nextSibling);
      return;
    }
    const row = actionRow(header);
    if (!row) return;
    const share = row.querySelector<HTMLElement>(SHARE);
    row.insertBefore(button, share?.parentNode === row ? share : null);
  };

  const timelineInWindow = (): HTMLElement | null => {
    for (const frame of document.querySelectorAll<HTMLElement>(FRAME)) {
      const timeline = frame.querySelector<HTMLElement>(TIMELINE);
      if (timeline) return timeline;
    }
    return document.querySelector<HTMLElement>(TIMELINE);
  };

  /** The detached conversation window hides the workspace header and has its own titlebar. */
  const ensureTitlebar = (bar: HTMLElement): void => {
    const timeline = timelineInWindow();
    const empty = !timeline || timeline.getAttribute('data-row-count') === '0';
    const existing = bar.querySelector<HTMLButtonElement>(`[${BUTTON_ATTR}]`);
    if (empty) {
      existing?.remove();
      return;
    }
    if (existing) return;
    const button = makeButton();
    const before =
      bar.querySelector<HTMLElement>(TITLEBAR_PIN) ?? bar.querySelector<HTMLElement>(TITLEBAR_CLOSE);
    if (before?.parentElement === bar) bar.insertBefore(button, before);
    else bar.append(button);
  };

  return {
    ensureAll() {
      for (const header of document.querySelectorAll<HTMLElement>(HEADER)) {
        try {
          ensureHeader(header);
        } catch {
          // One header React is replacing must not stop the others.
        }
      }
      for (const bar of document.querySelectorAll<HTMLElement>(TITLEBAR)) {
        try {
          ensureTitlebar(bar);
        } catch {
          // The titlebar belongs to another unit; its changes must not affect the header buttons.
        }
      }
    },
    removeAll() {
      for (const button of document.querySelectorAll(`[${BUTTON_ATTR}]`)) button.remove();
    },
  };
}
