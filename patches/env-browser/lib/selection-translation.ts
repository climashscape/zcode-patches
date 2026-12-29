/**
 * In-place selection translation: the selected text turns into grains that
 * scatter from its own position while the translation fades in at the same
 * spot; pressing the shortcut again runs the same transition in reverse.
 */

export interface SelectionTranslationIpcLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
}

export interface SelectionTranslationOptions {
  requestChannel: string;
}

export interface SelectionTranslationController {
  requestSelectionTranslation(): void;
  dispose(): void;
}

interface Particle {
  sx: number;
  sy: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  delay: number;
  phase: number;
}

type MorphPhase = 'loading' | 'translated' | 'restoring';

interface ActiveInlineTranslation {
  token: number;
  sourceText: string;
  phase: MorphPhase;
  wrapper: HTMLSpanElement | null;
  originalNodes: DocumentFragment | null;
  translatedText: string;
  color: { r: number; g: number; b: number };
  originalRects: DOMRect[];
  animation: { cancel(): void } | null;
  layout: HeightAnimator | null;
}

interface HeightAnimator {
  step(progress: number): void;
  finish(): void;
}

interface AnimationHandle {
  cancel(): void;
}

interface RunAnimationOptions {
  reducedMotion: boolean;
  onFrame?: (progress: number) => void;
  onDone?: () => void;
}

const MORPH_DURATION = 900;
const SCATTER_DRAG = 3.6;
const SCATTER_GRAVITY = 95;
const MORPH_CANVAS_CSS =
  ':host{all:initial}.zt-canvas{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none}';
const SELECTION_STATUS_CSS =
  ':host{all:initial}' +
  '.pill{display:inline-block;box-sizing:border-box;padding:4px 9px;border-radius:7px;' +
  'background:rgba(28,28,30,.92);color:#fff;font:500 12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans CJK SC",sans-serif;' +
  'box-shadow:0 2px 10px rgba(0,0,0,.28);white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}' +
  '.pill[data-kind="error"]{background:rgba(127,29,29,.94)}';

function getDocument(): Document | null {
  try {
    return typeof document !== 'undefined' && document ? document : null;
  } catch {
    return null;
  }
}

function getWindow(): Window | null {
  try {
    return typeof window !== 'undefined' && window ? window : null;
  } catch {
    return null;
  }
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function easeOutCubic(value: number): number {
  const t = clamp01(value);
  return 1 - Math.pow(1 - t, 3);
}

function hashText(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function parseColor(
  value: string,
  fallback: { r: number; g: number; b: number },
): { r: number; g: number; b: number } {
  const match = value.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (!match) return fallback;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  if (![r, g, b].every((part) => Number.isFinite(part))) return fallback;
  return { r, g, b };
}

function rectsFromRange(range: Range | null): DOMRect[] {
  if (!range) return [];
  try {
    const list = typeof range.getClientRects === 'function' ? range.getClientRects() : null;
    const rects: DOMRect[] = [];
    if (list && typeof list.length === 'number') {
      for (let index = 0; index < list.length; index += 1) {
        const rect = list[index];
        if (rect && rect.width > 0 && rect.height > 0) rects.push(rect);
      }
    }
    if (rects.length === 0 && typeof range.getBoundingClientRect === 'function') {
      const rect = range.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) rects.push(rect);
    }
    return rects;
  } catch {
    return [];
  }
}

function rectsFromElement(element: Element, fallback: DOMRect[] = []): DOMRect[] {
  try {
    const list = typeof element.getClientRects === 'function' ? element.getClientRects() : null;
    const rects: DOMRect[] = [];
    if (list && typeof list.length === 'number') {
      for (let index = 0; index < list.length; index += 1) {
        const rect = list[index];
        if (rect && rect.width > 0 && rect.height > 0) rects.push(rect);
      }
    }
    if (rects.length === 0 && typeof element.getBoundingClientRect === 'function') {
      const rect = element.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) rects.push(rect);
    }
    return rects.length > 0 ? rects : fallback;
  } catch {
    return fallback;
  }
}

function buildParticles(rects: DOMRect[], seed: number): Particle[] {
  const random = seededRandom(seed);
  const particles: Particle[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    minX = Math.min(minX, rect.left);
    minY = Math.min(minY, rect.top);
    maxX = Math.max(maxX, rect.right);
    maxY = Math.max(maxY, rect.bottom);
  }
  const centerX = Number.isFinite(minX) && Number.isFinite(maxX) ? (minX + maxX) / 2 : 0;
  const centerY = Number.isFinite(minY) && Number.isFinite(maxY) ? (minY + maxY) / 2 : 0;
  let remaining = 900;
  for (const rect of rects) {
    const width = Math.max(0, rect.width);
    const height = Math.max(0, rect.height);
    if (width <= 0 || height <= 0 || remaining <= 0) continue;
    const count = Math.min(remaining, Math.max(16, Math.min(240, Math.floor((width * height) / 32))));
    remaining -= count;
    for (let index = 0; index < count; index += 1) {
      const sx = rect.left + random() * width;
      const sy = rect.top + random() * height;
      // Burst radially away from the selection center with jitter instead of
      // one shared bias direction; drag slows the burst and gravity bends it.
      const dx = sx - centerX;
      const dy = sy - centerY;
      const distance = Math.hypot(dx, dy);
      const angle =
        distance > 6 ? Math.atan2(dy, dx) + (random() - 0.5) * Math.PI * 1.05 : random() * Math.PI * 2;
      const speed = 190 + random() * 430;
      particles.push({
        sx,
        sy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 0.65 + random() * 1.65,
        alpha: 0.22 + random() * 0.56,
        delay: random() * 0.12,
        phase: random() * Math.PI * 2,
      });
    }
  }
  return particles;
}

function drawScatter(
  ctx: CanvasRenderingContext2D,
  particles: Particle[],
  progress: number,
  color: { r: number; g: number; b: number },
  width: number,
  height: number,
): void {
  ctx.clearRect(0, 0, width, height);
  for (const particle of particles) {
    const local = clamp01((progress - particle.delay) / (1 - particle.delay || 1));
    const seconds = local * (MORPH_DURATION / 1000);
    const dragDistance = (1 - Math.exp(-SCATTER_DRAG * seconds)) / SCATTER_DRAG;
    const x =
      particle.sx +
      particle.vx * dragDistance +
      Math.sin(local * Math.PI * 1.4 + particle.phase) * 2.4 * local;
    const y =
      particle.sy +
      particle.vy * dragDistance +
      0.5 * SCATTER_GRAVITY * seconds * seconds +
      Math.cos(local * Math.PI * 1.3 + particle.phase) * 1.6 * local;
    const alpha = particle.alpha * Math.pow(1 - local, 1.5);
    if (alpha <= 0.01) continue;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgb(' + color.r + ',' + color.g + ',' + color.b + ')';
    const size = particle.size * (1 - local * 0.45);
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
  }
  ctx.globalAlpha = 1;
}

function runScatterAnimation(
  rects: DOMRect[],
  color: { r: number; g: number; b: number },
  seedText: string,
  options: RunAnimationOptions,
): AnimationHandle {
  if (options.reducedMotion || rects.length === 0) {
    options.onFrame?.(1);
    options.onDone?.();
    return { cancel: () => undefined };
  }
  const doc = getDocument();
  const win = getWindow();
  if (!doc || !win) {
    options.onFrame?.(1);
    options.onDone?.();
    return { cancel: () => undefined };
  }
  const host = doc.createElement('div');
  host.setAttribute('data-zcode-translate', 'selection');
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.zIndex = '2147483647';
  host.style.pointerEvents = 'none';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = MORPH_CANVAS_CSS;
  shadow.appendChild(style);
  const canvas = doc.createElement('canvas');
  canvas.className = 'zt-canvas';
  shadow.appendChild(canvas);
  (doc.documentElement || doc.body).appendChild(host);

  const width = Math.max(1, win.innerWidth || 1024);
  const height = Math.max(1, win.innerHeight || 768);
  const dpr = Math.min(2, Math.max(1, win.devicePixelRatio || 1));
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  } catch {
    ctx = null;
  }
  const particles = buildParticles(rects, hashText(seedText));
  let raf: number | null = null;
  let startedAt = 0;
  let cancelled = false;
  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    if (raf !== null) {
      try {
        cancelAnimationFrame(raf);
      } catch {
        // ignore
      }
      raf = null;
    }
    try {
      host.remove();
    } catch {
      // ignore
    }
  };
  const step = (now: number): void => {
    if (cancelled) return;
    if (startedAt === 0) startedAt = now;
    const progress = clamp01((now - startedAt) / MORPH_DURATION);
    if (ctx) drawScatter(ctx, particles, progress, color, width, height);
    options.onFrame?.(progress);
    if (progress < 1) {
      raf = requestAnimationFrame(step);
      return;
    }
    cleanup();
    options.onDone?.();
  };
  raf = requestAnimationFrame(step);
  return {
    cancel(): void {
      cancelled = true;
      cleanup();
    },
  };
}

function unwrap(wrapper: HTMLSpanElement): void {
  const parent = wrapper.parentNode;
  if (!parent) return;
  while (wrapper.firstChild) parent.insertBefore(wrapper.firstChild, wrapper);
  parent.removeChild(wrapper);
  try {
    if (typeof parent.normalize === 'function') parent.normalize();
  } catch {
    // Normalization is cosmetic.
  }
}

function editableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const element = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    closest?: (selector: string) => unknown;
    getAttribute?: (name: string) => string | null;
  };
  const tag = typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (element.isContentEditable === true) return true;
  try {
    if (typeof element.closest === 'function' && element.closest('[contenteditable]')) {
      const attr =
        typeof element.getAttribute === 'function'
          ? (element.getAttribute('contenteditable') ?? '').toLowerCase()
          : '';
      return attr !== 'false';
    }
  } catch {
    // ignore
  }
  return false;
}

function isTranslateShortcut(event: {
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  key?: string;
  code?: string;
}): boolean {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  return key === 't' || event.code === 'KeyT';
}

export function installSelectionTranslation(
  ipc: SelectionTranslationIpcLike,
  options: SelectionTranslationOptions,
): SelectionTranslationController {
  const doc = getDocument();
  const win = getWindow();
  if (!doc || !win || typeof ipc.invoke !== 'function') {
    return { requestSelectionTranslation: () => undefined, dispose: () => undefined };
  }
  const reducedMotion = (() => {
    try {
      return (
        typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    } catch {
      return false;
    }
  })();

  let active: ActiveInlineTranslation | null = null;
  let tokenSeed = 0;
  let statusHost: HTMLDivElement | null = null;
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  const clearStatus = (): void => {
    if (statusTimer !== null) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    if (statusHost) {
      try {
        statusHost.remove();
      } catch {
        // The overlay may already be detached.
      }
      statusHost = null;
    }
  };

  const showStatus = (text: string, kind: 'pending' | 'error', rects: DOMRect[], timeoutMs = 0): void => {
    try {
      if (statusHost) {
        statusHost.remove();
        statusHost = null;
      }
      if (statusTimer !== null) {
        clearTimeout(statusTimer);
        statusTimer = null;
      }
      const host = doc.createElement('div');
      host.setAttribute('data-zcode-translate', 'selection-status');
      host.style.position = 'fixed';
      host.style.zIndex = '2147483647';
      host.style.pointerEvents = 'none';
      const shadow = host.attachShadow({ mode: 'open' });
      const style = doc.createElement('style');
      style.textContent = SELECTION_STATUS_CSS;
      const pill = doc.createElement('span');
      pill.className = 'pill';
      pill.dataset.kind = kind;
      pill.textContent = text;
      shadow.append(style, pill);
      (doc.documentElement || doc.body)?.appendChild(host);
      const rect = rects[rects.length - 1] ?? rects[0];
      const width = win.innerWidth || 1024;
      const height = win.innerHeight || 768;
      const left = rect ? Math.min(Math.max(8, rect.right), Math.max(8, width - 220)) : width / 2;
      const top = rect ? Math.min(rect.bottom + 8, Math.max(8, height - 40)) : height - 48;
      host.style.left = Math.round(left) + 'px';
      host.style.top = Math.round(top) + 'px';
      statusHost = host;
      if (timeoutMs > 0) {
        statusTimer = setTimeout(() => {
          statusTimer = null;
          if (statusHost === host) {
            try {
              host.remove();
            } catch {
              // ignore
            }
            statusHost = null;
          }
        }, timeoutMs);
      }
    } catch {
      // The status pill is cosmetic and must never block translation.
    }
  };

  const selectionFromWindow = (): { text: string; range: Range | null } | null => {
    try {
      const selection = typeof win.getSelection === 'function' ? win.getSelection() : null;
      if (!selection || selection.rangeCount <= 0) return null;
      const text = String(selection.toString() ?? '').trim();
      if (!text) return null;
      let range: Range | null = null;
      try {
        range = selection.getRangeAt(0).cloneRange();
      } catch {
        range = null;
      }
      return { text, range };
    } catch {
      return null;
    }
  };

  const selectionInside = (range: Range | null, element: Element): boolean => {
    if (!range) return false;
    try {
      if (element.contains(range.commonAncestorContainer)) return true;
      if (typeof range.intersectsNode === 'function' && range.intersectsNode(element)) {
        return true;
      }
      return element.contains(range.startContainer) || element.contains(range.endContainer);
    } catch {
      return false;
    }
  };

  const colorOf = (range: Range | null): { r: number; g: number; b: number } => {
    let element: Element | null = null;
    try {
      if (range) {
        const container = range.startContainer;
        element = container.nodeType === 1 ? (container as Element) : (container.parentElement ?? null);
      }
    } catch {
      element = null;
    }
    const fallback = { r: 43, g: 41, b: 36 };
    if (!element || typeof win.getComputedStyle !== 'function') return fallback;
    try {
      return parseColor(win.getComputedStyle(element).color, fallback);
    } catch {
      return fallback;
    }
  };

  const blockOf = (node: Node | null): Element | null => {
    let current: Element | null =
      node && node.nodeType === 1
        ? (node as Element)
        : node && node.nodeType === 3
          ? (node.parentElement ?? null)
          : null;
    let depth = 0;
    while (current && depth < 24) {
      if (current === doc.body || current === doc.documentElement) return null;
      let display = '';
      try {
        display = win.getComputedStyle(current).display || '';
      } catch {
        display = '';
      }
      if (!display.startsWith('inline')) return current;
      current = current.parentElement;
      depth += 1;
    }
    return null;
  };

  const createHeightAnimator = (block: Element | null, from: number, to: number): HeightAnimator | null => {
    if (!block || !Number.isFinite(from) || !Number.isFinite(to) || Math.abs(to - from) < 0.5) {
      return null;
    }
    const element = block as HTMLElement;
    let extra = 0;
    try {
      const style = win.getComputedStyle(block);
      if (style.boxSizing !== 'border-box') {
        const parse = (value: string): number => Number.parseFloat(value) || 0;
        extra =
          parse(style.paddingTop) +
          parse(style.paddingBottom) +
          parse(style.borderTopWidth) +
          parse(style.borderBottomWidth);
      }
    } catch {
      extra = 0;
    }
    const fromCss = Math.max(0, from - extra);
    const toCss = Math.max(0, to - extra);
    const expanding = toCss > fromCss + 0.5;
    const previousHeight = element.style.height;
    const previousOverflow = element.style.overflow;
    const previousMask = element.style.getPropertyValue('mask-image');
    const previousWebkitMask = element.style.getPropertyValue('-webkit-mask-image');
    element.style.overflow = 'hidden';
    element.style.height = fromCss + 'px';
    if (expanding) {
      const mask = 'linear-gradient(to bottom, #000 calc(100% - 20px), transparent 100%)';
      element.style.setProperty('mask-image', mask);
      element.style.setProperty('-webkit-mask-image', mask);
    }
    let finished = false;
    return {
      step(progress: number): void {
        if (finished) return;
        const p = clamp01(progress);
        const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        element.style.height = fromCss + (toCss - fromCss) * eased + 'px';
      },
      finish(): void {
        if (finished) return;
        finished = true;
        if (previousHeight) element.style.height = previousHeight;
        else element.style.removeProperty('height');
        if (previousOverflow) element.style.overflow = previousOverflow;
        else element.style.removeProperty('overflow');
        if (expanding) {
          if (previousMask) element.style.setProperty('mask-image', previousMask);
          else element.style.removeProperty('mask-image');
          if (previousWebkitMask) element.style.setProperty('-webkit-mask-image', previousWebkitMask);
          else element.style.removeProperty('-webkit-mask-image');
        }
      },
    };
  };

  const finishLayout = (session: ActiveInlineTranslation): void => {
    if (!session.layout) return;
    session.layout.finish();
    session.layout = null;
  };

  const finishRestore = (session: ActiveInlineTranslation, wrapper: HTMLSpanElement): void => {
    if (session.animation) {
      session.animation.cancel();
      session.animation = null;
    }
    finishLayout(session);
    session.wrapper = null;
    session.originalNodes = null;
    if (active === session) active = null;
    if (wrapper.isConnected) unwrap(wrapper);
  };

  const restoreImmediately = (session: ActiveInlineTranslation | null): void => {
    if (!session) return;
    clearStatus();
    if (session.animation) {
      session.animation.cancel();
      session.animation = null;
    }
    finishLayout(session);
    const wrapper = session.wrapper;
    if (!wrapper) {
      if (active === session) active = null;
      return;
    }
    if (session.originalNodes) {
      wrapper.textContent = '';
      wrapper.appendChild(session.originalNodes);
    }
    wrapper.style.removeProperty('opacity');
    finishRestore(session, wrapper);
  };

  const restoreAnimated = (session: ActiveInlineTranslation): void => {
    clearStatus();
    if (session.phase === 'loading') {
      if (active === session) active = null;
      return;
    }
    const wrapper = session.wrapper;
    if (!wrapper) {
      if (active === session) active = null;
      return;
    }
    if (session.animation) {
      session.animation.cancel();
      session.animation = null;
    }
    finishLayout(session);
    wrapper.style.removeProperty('opacity');
    const rects = rectsFromElement(wrapper, session.originalRects);
    const block = blockOf(wrapper);
    const fromHeight = block ? block.getBoundingClientRect().height : 0;
    session.phase = 'restoring';
    wrapper.textContent = '';
    if (session.originalNodes) wrapper.appendChild(session.originalNodes);
    session.originalNodes = null;
    const toHeight = block ? block.getBoundingClientRect().height : 0;
    const layout = createHeightAnimator(block, fromHeight, toHeight);
    session.layout = layout;
    if (reducedMotion) {
      finishLayout(session);
      wrapper.style.removeProperty('opacity');
      finishRestore(session, wrapper);
      return;
    }
    wrapper.style.opacity = '0';
    session.animation = runScatterAnimation(rects, session.color, session.sourceText, {
      reducedMotion,
      onFrame(progress) {
        if (active !== session) return;
        layout?.step(progress);
        wrapper.style.opacity = String(easeOutCubic(clamp01((progress - 0.05) / 0.48)));
      },
      onDone() {
        session.animation = null;
        finishLayout(session);
        wrapper.style.removeProperty('opacity');
        finishRestore(session, wrapper);
      },
    });
  };

  const beginTranslation = (text: string, range: Range | null): void => {
    if (active) restoreImmediately(active);
    const token = ++tokenSeed;
    const initialRects = range ? rectsFromRange(range) : [];
    const session: ActiveInlineTranslation = {
      token,
      sourceText: text,
      phase: 'loading',
      wrapper: null,
      originalNodes: null,
      translatedText: '',
      color: { r: 43, g: 41, b: 36 },
      originalRects: [],
      animation: null,
      layout: null,
    };
    active = session;
    showStatus('翻译中…', 'pending', initialRects);
    const fail = (message: string): void => {
      if (active !== session || session.token !== token) return;
      active = null;
      clearStatus();
      showStatus(message || '翻译失败', 'error', initialRects, 3200);
    };
    void Promise.resolve()
      .then(() => ipc.invoke(options.requestChannel, { kind: 'selection', text }))
      .then((rawResponse) => {
        if (active !== session || session.token !== token || session.phase !== 'loading') return;
        const response =
          rawResponse && typeof rawResponse === 'object'
            ? (rawResponse as { ok?: unknown; text?: unknown; error?: unknown })
            : null;
        if (!response || response.ok !== true || typeof response.text !== 'string' || !response.text.trim()) {
          const errorRecord =
            response && typeof response.error === 'object' && response.error !== null
              ? (response.error as { message?: unknown })
              : null;
          fail(
            errorRecord && typeof errorRecord.message === 'string' && errorRecord.message
              ? errorRecord.message
              : '翻译失败',
          );
          return;
        }
        if (!range) {
          fail('选区已失效');
          return;
        }
        clearStatus();
        const color = colorOf(range);
        const rangeBlock = blockOf(range.startContainer);
        const fromHeight = rangeBlock ? rangeBlock.getBoundingClientRect().height : 0;
        let rects = rectsFromRange(range);
        let wrapper: HTMLSpanElement;
        try {
          const fragment = range.extractContents();
          wrapper = doc.createElement('span');
          wrapper.setAttribute('data-zcode-translation', 'inline');
          wrapper.setAttribute('data-zp-translate-skip', '1');
          wrapper.appendChild(fragment);
          range.insertNode(wrapper);
        } catch {
          fail('无法替换选区内容');
          return;
        }
        const measured = rectsFromElement(wrapper, rects);
        if (measured.length > 0) rects = measured;
        const originalNodes = doc.createDocumentFragment();
        while (wrapper.firstChild) originalNodes.appendChild(wrapper.firstChild);
        wrapper.textContent = response.text.trim();
        wrapper.setAttribute('data-zcode-translation-state', 'translated');
        const block = blockOf(wrapper);
        const toHeight = block ? block.getBoundingClientRect().height : 0;
        const layout =
          block && block === rangeBlock ? createHeightAnimator(block, fromHeight, toHeight) : null;
        session.wrapper = wrapper;
        session.originalNodes = originalNodes;
        session.translatedText = response.text.trim();
        session.color = color;
        session.originalRects = rects;
        session.layout = layout;
        session.phase = 'translated';
        if (reducedMotion) {
          finishLayout(session);
          wrapper.style.removeProperty('opacity');
          return;
        }
        wrapper.style.opacity = '0';
        session.animation = runScatterAnimation(rects, color, session.sourceText, {
          reducedMotion,
          onFrame(progress) {
            if (active !== session) return;
            layout?.step(progress);
            wrapper.style.opacity = String(easeOutCubic(clamp01((progress - 0.05) / 0.48)));
          },
          onDone() {
            session.animation = null;
            finishLayout(session);
            wrapper.style.removeProperty('opacity');
          },
        });
      })
      .catch((error: unknown) => {
        fail(error instanceof Error && error.message ? error.message : '翻译失败');
      });
  };

  const requestSelectionTranslation = (): void => {
    const selected = selectionFromWindow();
    if (active) {
      if (
        active.wrapper &&
        selected &&
        (selectionInside(selected.range, active.wrapper) ||
          (active.translatedText.trim() !== '' && selected.text.trim() === active.translatedText.trim()))
      ) {
        if (active.phase === 'restoring') return;
        restoreAnimated(active);
        return;
      }
      if (active.phase === 'loading') {
        if (!selected || selected.text.trim() === active.sourceText.trim()) {
          active = null;
          clearStatus();
          return;
        }
        const previous = active;
        active = null;
        previous.token = -1;
        beginTranslation(selected.text, selected.range);
        return;
      }
      if (selected && selected.text.trim() && selected.text.trim() !== active.sourceText.trim()) {
        restoreImmediately(active);
        const next = selectionFromWindow();
        if (next) beginTranslation(next.text, next.range);
        return;
      }
      if (active.phase === 'restoring') return;
      restoreAnimated(active);
      return;
    }
    if (!selected) return;
    beginTranslation(selected.text, selected.range);
  };

  const onKeyDown = (event: Event): void => {
    const keyboard = event as unknown as {
      altKey?: boolean;
      ctrlKey?: boolean;
      metaKey?: boolean;
      shiftKey?: boolean;
      key?: string;
      code?: string;
      target?: unknown;
      preventDefault?: () => void;
      stopPropagation?: () => void;
    };
    if (!isTranslateShortcut(keyboard)) return;
    if (editableTarget(keyboard.target)) return;
    const selected = selectionFromWindow();
    if (!active && !selected) return;
    keyboard.preventDefault?.();
    keyboard.stopPropagation?.();
    requestSelectionTranslation();
  };
  win.addEventListener('keydown', onKeyDown, true);

  return {
    requestSelectionTranslation,
    dispose(): void {
      clearStatus();
      try {
        win.removeEventListener('keydown', onKeyDown, true);
      } catch {
        // ignore
      }
      restoreImmediately(active);
    },
  };
}
