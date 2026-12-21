import { contentHeight, dockInfo, visibleHeight } from './metrics.js';
import type { PrepareInfo, ScrollInfo } from './protocol.js';
import type { SelectionController } from './selection.js';
import type { Strings } from './strings.js';
import type { Toast } from './toast.js';
import { clamp, raf2, wait, wheelUp } from './dom.js';
import { DEFAULTS, KEYS } from './settings.js';
import { value } from '../../../src/payload-kit/flags.js';

/** Attributes the renderer reads off the official timeline. */
const TIMELINE_TITLE = '[data-testid="v4-session-title"]';
const FRAME = 'section[data-workspace-conversation-frame]';

/** Below this many frames the position is considered reached; virtual-list anchoring moves it by sub-pixels. */
const POSITION_TOLERANCE_PX = 1.5;
const POSITION_ATTEMPTS = 8;
const SETTLE_POLL_MS = 120;
const SETTLE_STABLE_ROUNDS = 2;
const IMAGE_WAIT_MS = 1200;
const IMAGE_SCAN_LIMIT = 60;

interface CaptureState {
  el: HTMLElement;
  top: number;
  focus: Element | null;
  prevented: ((event: Event) => void) | null;
  previousPointerEvents: string;
  rangeStart: number;
  rangeEnd: number;
}

export interface CaptureHost {
  selection: SelectionController;
  toast: Toast;
  strings: () => Strings;
  /** Mark the page as being captured; the stylesheet hides what must not appear in the frames. */
  setCapturing(on: boolean): void;
}

/**
 * What the main process drives while it captures: enter the capture state,
 * move the timeline to requested positions, and put everything back.
 */
export interface CaptureSurface {
  busy(): boolean;
  prepare(): Promise<PrepareInfo>;
  scrollTo(y: number): Promise<ScrollInfo>;
  isCanceled(): boolean;
  /** Title of the conversation being exported, for the file name; empty when unknown. */
  title(): string;
  /** Ask for the export to stop; the main process sees it before its next segment. */
  requestCancel(): void;
  /** Leave the capture state without waiting for the main process; used when the unit is switched off. */
  abort(): void;
  /** Leave the capture state and restore the page. Safe to call at any time. */
  finish(): { restored: boolean };
}

const titleOf = (el: HTMLElement): string => {
  const frame = el.closest<HTMLElement>(FRAME);
  const title = (frame ?? document).querySelector<HTMLElement>(TIMELINE_TITLE);
  return title?.getAttribute('data-title') ?? '';
};

async function waitImages(el: HTMLElement): Promise<void> {
  const pending = [...el.querySelectorAll('img')]
    .slice(0, IMAGE_SCAN_LIMIT)
    .filter((image) => !image.complete && image.getBoundingClientRect().width > 0);
  if (pending.length === 0) return;
  await Promise.race([
    Promise.all(
      pending.map(
        (image) =>
          new Promise<void>((resolve) => {
            image.addEventListener('load', () => resolve(), { once: true });
            image.addEventListener('error', () => resolve(), { once: true });
          }),
      ),
    ),
    wait(IMAGE_WAIT_MS),
  ]);
}

export function createCaptureSurface(host: CaptureHost): CaptureSurface {
  let state: CaptureState | null = null;
  let cancelRequested = false;

  /**
   * The official timeline keeps the viewport pinned to the bottom while
   * data-following is true: its layout effect snaps scrollTop back after every
   * re-measure. A synthetic upward wheel event goes through the official
   * user-scroll path, which drops the follow state synchronously, and is
   * swallowed by the input block so nothing really scrolls.
   */
  const releaseFollowing = (el: HTMLElement): void => {
    try {
      el.dispatchEvent(wheelUp());
    } catch {
      // Without the wheel path the position check below still catches a drift.
    }
  };

  /** Wait until the content height stops changing: rows measure lazily and images load late. */
  const settle = async (el: HTMLElement): Promise<void> => {
    await raf2();
    const limit = value(KEYS.settleTimeoutMs, DEFAULTS.settleTimeoutMs);
    let last = el.scrollHeight;
    let stable = 0;
    const started = Date.now();
    while (Date.now() - started < limit) {
      await wait(SETTLE_POLL_MS);
      await waitImages(el);
      const now = el.scrollHeight;
      if (now === last) {
        stable += 1;
        if (stable >= SETTLE_STABLE_ROUNDS) break;
      } else {
        last = now;
        stable = 0;
      }
    }
  };

  /** Scroll to content position `y` and hold it; reports where the timeline really ended up. */
  const positionAt = async (el: HTMLElement, y: number): Promise<ScrollInfo> => {
    const maxTop = (): number => Math.max(0, el.scrollHeight - el.clientHeight);
    const target = clamp(y, 0, maxTop());
    for (let attempt = 0; attempt < POSITION_ATTEMPTS; attempt += 1) {
      releaseFollowing(el);
      el.scrollTop = target;
      await raf2();
      if (Math.abs(el.scrollTop - target) <= POSITION_TOLERANCE_PX) break;
      await wait(40 + attempt * 30);
    }
    await settle(el);
    // Row heights can still change while settling; the virtual list only corrects by
    // small amounts, so anything larger gets pinned again.
    for (let again = 0; again < 3 && Math.abs(el.scrollTop - target) > POSITION_TOLERANCE_PX; again += 1) {
      releaseFollowing(el);
      el.scrollTop = target;
      await raf2();
    }
    return {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      maxScrollTop: maxTop(),
    };
  };

  /** Stop the user's wheel and touch from moving the timeline while it is captured. */
  const blockInput = (current: CaptureState, on: boolean): void => {
    const el = current.el;
    if (on) {
      const prevented = (event: Event): void => {
        if (event.cancelable) event.preventDefault();
      };
      current.prevented = prevented;
      el.addEventListener('wheel', prevented, { passive: false, capture: true });
      el.addEventListener('touchmove', prevented, { passive: false, capture: true });
      current.previousPointerEvents = el.style.pointerEvents;
      el.style.pointerEvents = 'none';
      return;
    }
    if (current.prevented) {
      el.removeEventListener('wheel', current.prevented, true);
      el.removeEventListener('touchmove', current.prevented, true);
      current.prevented = null;
    }
    el.style.pointerEvents = current.previousPointerEvents;
  };

  const finish = (): { restored: boolean } => {
    const current = state;
    if (!current) return { restored: false };
    state = null;
    host.setCapturing(false);
    try {
      blockInput(current, false);
    } catch {
      // The element may be gone; nothing left to restore on it.
    }
    try {
      current.el.scrollTop = current.top;
    } catch {
      // Same as above.
    }
    try {
      if (current.focus instanceof HTMLElement) current.focus.focus();
    } catch {
      // A focus target that went away cannot be restored.
    }
    cancelRequested = false;
    host.selection.setToolbarVisible(true);
    host.selection.refresh();
    return { restored: true };
  };

  const surface: CaptureSurface = {
    busy: () => state !== null,
    async prepare() {
      const sel = host.selection.current;
      const el = sel?.el;
      if (!sel || !el || !el.isConnected) throw new Error(host.strings().targetMissing);
      if (sel.start === null || sel.end === null) throw new Error(host.strings().pickBounds);
      const minRange = value(KEYS.minRangePx, DEFAULTS.minRangePx);
      const total = contentHeight(el);
      const from = clamp(Math.min(sel.start, sel.end), 0, total);
      const to = clamp(Math.max(sel.start, sel.end), 0, total);
      if (to - from < minRange) throw new Error(host.strings().rangeTooShort);
      const current: CaptureState = {
        el,
        top: el.scrollTop,
        focus: document.activeElement,
        prevented: null,
        previousPointerEvents: '',
        rangeStart: from,
        rangeEnd: to,
      };
      state = current;
      cancelRequested = false;
      const cancelMessage = (): Error | undefined =>
        cancelRequested ? new Error(host.strings().canceled) : undefined;
      try {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      } catch {
        // Blurring is cosmetic.
      }
      try {
        await document.fonts?.ready;
      } catch {
        // Fonts that never settle must not block the export.
      }
      let canceled = cancelMessage();
      if (!canceled) {
        host.selection.setToolbarVisible(false);
        host.setCapturing(true);
        blockInput(current, true);
        await raf2();
        // Writing scrollTop directly would be undone by the follow-bottom effect;
        // positionAt releases that state first and verifies where the timeline landed.
        await positionAt(el, from);
        canceled = cancelMessage();
      }
      if (canceled) {
        finish();
        throw canceled;
      }
      const rect = el.getBoundingClientRect();
      const dock = dockInfo(el);
      const viewHeight = visibleHeight(el);
      const contentTotal = contentHeight(el);
      // Settling may have changed the content height, so the bounds are clamped once more.
      const start = clamp(Math.min(sel.start, sel.end), 0, contentTotal);
      const end = clamp(Math.max(sel.start, sel.end), 0, contentTotal);
      if (state) {
        state.rangeStart = start;
        state.rangeEnd = end;
      }
      // The capture rectangle is the visible content only. The composer is merely
      // hidden; it still takes room, so leaving its strip in would export the
      // content it covers.
      const height = viewHeight > 0 && viewHeight < rect.height ? viewHeight : rect.height;
      return {
        rect: { x: rect.left, y: rect.top, width: rect.width, height },
        clientHeight: viewHeight,
        scrollHeight: contentTotal,
        maxScrollTop: Math.max(0, el.scrollHeight - el.clientHeight),
        dockHeight: dock.flow,
        dockOverlay: dock.overlay,
        scrollTop: el.scrollTop,
        rangeStart: start,
        rangeEnd: end,
        title: titleOf(el),
        dpr: window.devicePixelRatio || 1,
      };
    },
    async scrollTo(y) {
      if (!state) throw new Error('not prepared');
      return positionAt(state.el, y);
    },
    isCanceled: () => cancelRequested,
    title: () => {
      const el = state?.el ?? host.selection.current?.el;
      return el && el.isConnected ? titleOf(el) : '';
    },
    requestCancel() {
      cancelRequested = true;
      host.toast.progress(host.strings().canceling, null);
    },
    abort() {
      cancelRequested = true;
      finish();
    },
    finish,
  };
  return surface;
}
