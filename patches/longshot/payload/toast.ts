import { value } from '../../../src/payload-kit/flags.js';
import { DEFAULTS, KEYS } from './settings.js';
import { h } from './dom.js';

export const TOAST_ID = 'zp-longshot-toast';

/** Build the status pill: spinner, message, progress bar and a cancel button. */
function buildPill(onCancel: () => void): HTMLElement {
  const spinner = h('span', { class: 'zp-ls-spin' });
  const text = h('span', { class: 'zp-ls-text' });
  const fill = h('i');
  const bar = h('span', { class: 'zp-ls-bar' }, fill);
  const button = h(
    'button',
    { class: 'zp-ls-cancel', attrs: { type: 'button' }, on: { click: onCancel } },
    '×',
  );
  const pill = h('div', { attrs: { id: TOAST_ID } }, spinner, text, bar, button);
  document.body.append(pill);
  return pill;
}

/**
 * The status pill at the top of the window. It has two looks: working
 * (spinner, optional progress bar, cancel button) and settled (message only).
 */
export interface Toast {
  /** Show a notice on its own; `ttlMs` of 0 keeps it until replaced. */
  show(text: string, ttlMs: number, isError: boolean): void;
  /** Update the working pill; create it when absent. `percent` of null hides the bar. */
  progress(text: string, percent: number | null): void;
  /** The final message; the pill dismisses itself after the configured delay. */
  done(text: string): void;
  /** A failure notice in the error colour; the pill dismisses itself after the configured delay. */
  fail(text: string): void;
  hide(): void;
}

export function createToast(onCancel: () => void): Toast {
  let dismissTimer: ReturnType<typeof setTimeout> | undefined;
  const stopTimer = (): void => {
    if (dismissTimer !== undefined) clearTimeout(dismissTimer);
    dismissTimer = undefined;
  };
  const dismissLater = (ms: number): void => {
    stopTimer();
    dismissTimer = setTimeout(() => toast.hide(), ms);
  };
  const pill = (): HTMLElement => document.getElementById(TOAST_ID) ?? buildPill(onCancel);
  const setText = (text: string): void => {
    pill().querySelector('.zp-ls-text')!.textContent = text;
  };
  /** Leave the message only: what both the done and the failed state look like. */
  const settle = (text: string, ttlMs: number, error: boolean): void => {
    const node = pill();
    node.dataset.state = error ? 'error' : 'settled';
    for (const selector of ['.zp-ls-spin', '.zp-ls-bar', '.zp-ls-cancel']) {
      node.querySelector(selector)?.remove();
    }
    setText(text);
    dismissLater(ttlMs);
  };
  const toast: Toast = {
    show(text, ttlMs, isError) {
      toast.hide();
      const node = pill();
      node.dataset.state = isError ? 'error' : 'working';
      const spinner = node.querySelector<HTMLElement>('.zp-ls-spin');
      if (spinner) spinner.style.display = isError ? 'none' : '';
      setText(text);
      if (ttlMs > 0) dismissLater(ttlMs);
    },
    progress(text, percent) {
      if (!document.getElementById(TOAST_ID)?.querySelector('.zp-ls-spin')) {
        toast.hide();
        toast.show(text, 0, false);
      }
      const node = pill();
      node.dataset.state = 'working';
      const spinner = node.querySelector<HTMLElement>('.zp-ls-spin');
      const bar = node.querySelector<HTMLElement>('.zp-ls-bar');
      if (spinner) spinner.style.display = '';
      if (bar) bar.style.display = percent === null ? 'none' : '';
      const fill = node.querySelector<HTMLElement>('.zp-ls-bar>i');
      if (fill && percent !== null) fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
      setText(text);
    },
    done(text) {
      settle(text, value(KEYS.doneToastMs, DEFAULTS.doneToastMs), false);
    },
    fail(text) {
      settle(text, value(KEYS.failToastMs, DEFAULTS.failToastMs), true);
    },
    hide() {
      stopTimer();
      document.getElementById(TOAST_ID)?.remove();
    },
  };
  return toast;
}

/** Duration of a short notice such as "there is nothing to export here". */
export const infoToastMs = (): number => value(KEYS.infoToastMs, DEFAULTS.infoToastMs);
