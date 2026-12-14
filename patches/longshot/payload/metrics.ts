/**
 * Heights of the conversation scroller, in CSS pixels. The composer at the
 * bottom has to be counted as two separate quantities:
 *   flow    — the height it adds to scrollHeight (sticky/static in the flow; absolute/fixed not)
 *   overlay — the height by which it actually covers the bottom of the viewport
 * Content height = scrollHeight - flow; visible content height = clientHeight - overlay.
 */
export interface DockInfo {
  flow: number;
  overlay: number;
}

const DOCK = '[data-v4-composer-dock]';

export function dockInfo(el: HTMLElement): DockInfo {
  const dock = el.querySelector<HTMLElement>(DOCK);
  if (!dock) return { flow: 0, overlay: 0 };
  let position = '';
  try {
    position = getComputedStyle(dock).position;
  } catch {
    // A detached element has no style; count the dock as in the flow.
  }
  const flow = position === 'absolute' || position === 'fixed' ? 0 : dock.offsetHeight;
  let overlay = 0;
  try {
    const dockRect = dock.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const top = Math.max(dockRect.top, elRect.top);
    const bottom = Math.min(dockRect.bottom, elRect.bottom);
    if (bottom > top) overlay = Math.min(bottom - top, el.clientHeight);
  } catch {
    // Geometry is unavailable; assume the dock covers nothing.
  }
  return { flow: Math.max(0, flow), overlay: Math.max(0, overlay) };
}

/** Total height of the content, without the room the composer takes in the flow. */
export const contentHeight = (el: HTMLElement): number => Math.max(0, el.scrollHeight - dockInfo(el).flow);

/** Height of the content that is actually visible above the composer. */
export const visibleHeight = (el: HTMLElement): number => Math.max(0, el.clientHeight - dockInfo(el).overlay);
