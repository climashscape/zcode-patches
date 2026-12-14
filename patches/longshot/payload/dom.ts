/** Small DOM helpers; payloads run outside the host's React tree and build their UI by hand. */

export type Child = Node | string | null | undefined;

export interface Props {
  class?: string;
  attrs?: Record<string, string | boolean>;
  /** Attributes written through `dataset`, e.g. `data-act`. */
  dataset?: Record<string, string>;
  on?: Record<string, (event: Event) => void>;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props?.class) element.className = props.class;
  for (const [name, value] of Object.entries(props?.attrs ?? {})) {
    if (value === false) continue;
    element.setAttribute(name, value === true ? '' : value);
  }
  for (const [name, value] of Object.entries(props?.dataset ?? {})) element.dataset[name] = value;
  for (const [type, listener] of Object.entries(props?.on ?? {})) {
    element.addEventListener(type, listener);
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    element.append(child);
  }
  return element;
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolve after two animation frames, i.e. once the browser painted the pending layout. */
export const raf2 = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

export const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

/** Stop a click from reaching the host's handlers, which would act on the button's parent controls. */
export function swallow(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

/** A `wheel` event that scrolls up, used to hand the scroll position back from the follow-bottom state. */
export function wheelUp(): Event {
  return new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
}
