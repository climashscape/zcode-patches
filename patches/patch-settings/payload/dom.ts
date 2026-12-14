type Child = Node | string | null | undefined | false;
type Attr = string | number | boolean | null | undefined;

export interface Props {
  class?: string;
  /** `data-*` attributes, written through `dataset`. */
  dataset?: Record<string, string>;
  /** Any other attribute; `true` writes an empty value, `false`/`null`/`undefined` writes nothing. */
  attrs?: Record<string, Attr>;
  on?: Record<string, (event: Event) => void>;
}

/** Build one element without a framework; payloads run outside the host's React tree. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props?.class) element.className = props.class;
  for (const [name, value] of Object.entries(props?.attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    element.setAttribute(name, value === true ? '' : String(value));
  }
  for (const [name, value] of Object.entries(props?.dataset ?? {})) element.dataset[name] = value;
  for (const [type, listener] of Object.entries(props?.on ?? {})) element.addEventListener(type, listener);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child);
  }
  return element;
}

/** The SVG namespace sibling of `h`, for authored icons. */
export function svgIcon(paths: string): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  for (const [name, value] of [
    ['xmlns', namespace],
    ['viewBox', '0 0 24 24'],
    ['fill', 'none'],
    ['stroke', 'currentColor'],
    ['stroke-width', '2'],
    ['stroke-linecap', 'round'],
    ['stroke-linejoin', 'round'],
    ['aria-hidden', 'true'],
  ]) {
    icon.setAttribute(name!, value!);
  }
  icon.innerHTML = paths;
  return icon;
}
