/**
 * Renderer payload for the browser-float unit. The patch inlines a portal into
 * S9n's render that calls `view(props)`; everything else (the fixed window
 * chrome, settings panel host and active-tab memory) lives here.
 *
 * The actual browser/browser-use/permissions panes are built by the injected
 * code inside S9n (official components keep their React context) and handed to
 * the chrome through `renderTab`/`renderSettings`.
 */

interface ReactLike {
  createElement(type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): unknown;
  useState<T>(initial: T | (() => T)): [T, (value: T | ((prev: T) => T)) => void];
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  useRef<T>(initial: T): { current: T };
}

export interface FloatHost {
  React: ReactLike;
  useServices?: () => unknown;
}

interface FloatTab {
  id?: unknown;
  type?: unknown;
  title?: unknown;
  faviconUrl?: unknown;
  origin?: unknown;
}

export interface FloatViewProps {
  locale?: unknown;
  visible?: unknown;
  tabs?: unknown;
  activeId?: unknown;
  services?: unknown;
  onActivate?: unknown;
  onClose?: unknown;
  onNewTab?: unknown;
  renderTab?: unknown;
  renderSettings?: unknown;
}

export interface BrowserFloatApi {
  isBrowserTab(tab: unknown): boolean;
  activeId(tabs: unknown, active: unknown, scope?: unknown): string;
  view(props: unknown): unknown;
  host(): HTMLElement | null;
}

declare global {
  var __zpBrowserFloat: BrowserFloatApi | undefined;
}

interface SettingServiceLike {
  get?: () => Promise<unknown>;
  update?: (patch: Record<string, unknown>) => Promise<unknown>;
}

const BROWSER_TAB_TYPES = new Set(['browser', 'browser-use', 'browser-permissions']);
const HOST_ATTRIBUTE = 'data-zp-bf-root';
const RECT_STORAGE_KEY = 'zp-browser-float-rect.v1';
const DEFAULT_WIDTH = 460;
const DEFAULT_HEIGHT = 340;
const DEFAULT_TOP = 64;
const DEFAULT_RIGHT = 16;
const MIN_WIDTH = 320;
const MIN_HEIGHT = 220;
const VIEWPORT_MARGIN = 8;
const lastActive = new Map<string, string>();

export interface FloatRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type ResizeMode = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const RESIZE_MODES: readonly ResizeMode[] = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'];

interface PointerDragEvent {
  clientX: number;
  clientY: number;
  button?: number;
  target?: unknown;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

function viewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return {
    width: Math.max(1, window.innerWidth || 1280),
    height: Math.max(1, window.innerHeight || 800),
  };
}

export function clampRect(rect: FloatRect): FloatRect {
  const viewport = viewportSize();
  const maxWidth = Math.max(MIN_WIDTH, viewport.width - VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(MIN_HEIGHT, viewport.height - VIEWPORT_MARGIN * 2);
  const width = Math.min(Math.max(Math.round(rect.width), MIN_WIDTH), maxWidth);
  const height = Math.min(Math.max(Math.round(rect.height), MIN_HEIGHT), maxHeight);
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - width - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, viewport.height - height - VIEWPORT_MARGIN);
  const left = Math.min(Math.max(Math.round(rect.left), VIEWPORT_MARGIN), maxLeft);
  const top = Math.min(Math.max(Math.round(rect.top), VIEWPORT_MARGIN), maxTop);
  return { left, top, width, height };
}

function defaultRect(): FloatRect {
  const viewport = viewportSize();
  const width = Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, viewport.width - VIEWPORT_MARGIN * 2));
  const height = Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, viewport.height - VIEWPORT_MARGIN * 2));
  return clampRect({
    left: viewport.width - DEFAULT_RIGHT - width,
    top: DEFAULT_TOP,
    width,
    height,
  });
}

function loadRect(): FloatRect {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(RECT_STORAGE_KEY);
      const record = raw ? asRecord(JSON.parse(raw)) : null;
      const left = record?.left;
      const top = record?.top;
      const width = record?.width;
      const height = record?.height;
      if (
        typeof left === 'number' &&
        Number.isFinite(left) &&
        typeof top === 'number' &&
        Number.isFinite(top) &&
        typeof width === 'number' &&
        Number.isFinite(width) &&
        typeof height === 'number' &&
        Number.isFinite(height)
      ) {
        return clampRect({ left, top, width, height });
      }
    }
  } catch {
    // Fall through to the default rectangle when storage is unavailable or damaged.
  }
  return defaultRect();
}

function saveRect(rect: FloatRect): void {
  try {
    localStorage.setItem(RECT_STORAGE_KEY, JSON.stringify(rect));
  } catch {
    // Remembering the rectangle is best-effort only.
  }
}

export function resizeRect(mode: ResizeMode, dx: number, dy: number, start: FloatRect): FloatRect {
  const viewport = viewportSize();
  const maxWidth = Math.max(MIN_WIDTH, viewport.width - VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(MIN_HEIGHT, viewport.height - VIEWPORT_MARGIN * 2);
  let left = start.left;
  let top = start.top;
  let width = start.width;
  let height = start.height;
  if (mode.includes('w')) {
    const right = start.left + start.width;
    const cap = Math.max(MIN_WIDTH, Math.min(maxWidth, right - VIEWPORT_MARGIN));
    width = Math.min(Math.max(start.width - dx, MIN_WIDTH), cap);
    left = right - width;
  } else if (mode.includes('e')) {
    const cap = Math.max(MIN_WIDTH, Math.min(maxWidth, viewport.width - VIEWPORT_MARGIN - start.left));
    width = Math.min(Math.max(start.width + dx, MIN_WIDTH), cap);
  }
  if (mode.includes('n')) {
    const bottom = start.top + start.height;
    const cap = Math.max(MIN_HEIGHT, Math.min(maxHeight, bottom - VIEWPORT_MARGIN));
    height = Math.min(Math.max(start.height - dy, MIN_HEIGHT), cap);
    top = bottom - height;
  } else if (mode.includes('s')) {
    const cap = Math.max(MIN_HEIGHT, Math.min(maxHeight, viewport.height - VIEWPORT_MARGIN - start.top));
    height = Math.min(Math.max(start.height + dy, MIN_HEIGHT), cap);
  }
  return clampRect({ left, top, width, height });
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function tabType(tab: unknown): string {
  const record = asRecord(tab);
  return record ? text(record.type) : '';
}

export function isBrowserTab(tab: unknown): boolean {
  return BROWSER_TAB_TYPES.has(tabType(tab));
}

function tabId(tab: unknown): string {
  const record = asRecord(tab);
  return record ? text(record.id) : '';
}

export function pickActiveId(tabs: readonly unknown[], active: unknown, scope?: unknown): string {
  const ids = tabs.map(tabId).filter(Boolean);
  if (ids.length === 0) return '';
  const selected = text(active);
  const key = typeof scope === 'string' ? scope : '';
  if (selected && ids.includes(selected)) {
    lastActive.set(key, selected);
    return selected;
  }
  const remembered = lastActive.get(key);
  if (remembered && ids.includes(remembered)) return remembered;
  const fallback = ids[ids.length - 1]!;
  lastActive.set(key, fallback);
  return fallback;
}

function safeHttpUrl(value: unknown): string {
  const raw = text(value);
  if (!/^https?:\/\//i.test(raw)) return '';
  return raw;
}

function settingServiceOf(services: unknown): SettingServiceLike | null {
  const record = asRecord(services);
  const candidate = record ? asRecord(record.settingService) : null;
  return candidate ? candidate : null;
}

export default (host: FloatHost): void => {
  const React = host.React;
  const h = (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): unknown =>
    React.createElement(type, props, ...children);
  let hostElement: HTMLElement | null = null;

  const getHost = (): HTMLElement | null => {
    if (typeof document === 'undefined') return null;
    if (hostElement && hostElement.isConnected) return hostElement;
    const existing = document.querySelector<HTMLElement>(`[${HOST_ATTRIBUTE}]`);
    if (existing) {
      hostElement = existing;
      return existing;
    }
    const el = document.createElement('div');
    el.setAttribute(HOST_ATTRIBUTE, '');
    document.body.appendChild(el);
    hostElement = el;
    return el;
  };

  const useServices = (props: FloatViewProps): unknown => {
    if (typeof host.useServices === 'function') return host.useServices();
    return props.services;
  };

  function BrowserFloat(props: FloatViewProps): unknown {
    const tabs = Array.isArray(props.tabs) ? (props.tabs as FloatTab[]) : [];
    const activeId = text(props.activeId);
    const activeTab = tabs.find((tab) => text(tab.id) === activeId);
    const active = activeTab ?? tabs[tabs.length - 1] ?? null;
    const locale = text(props.locale) || (typeof navigator !== 'undefined' ? navigator.language : '');
    const zh = /^zh/i.test(locale);
    const labels = zh
      ? {
          title: '内置浏览器',
          newTab: '新标签页',
          settings: '设置',
          settingsTitle: '浏览器设置',
          back: '返回',
          minimize: '最小化',
          expand: '展开',
          closeTab: '关闭标签页',
        }
      : {
          title: 'Built-in browser',
          newTab: 'New tab',
          settings: 'Settings',
          settingsTitle: 'Browser settings',
          back: 'Back',
          minimize: 'Minimize',
          expand: 'Expand',
          closeTab: 'Close tab',
        };
    const [settingsOpen, setSettingsOpen] = React.useState<boolean>(false);
    const [collapsed, setCollapsed] = React.useState<boolean>(false);
    const [insecure, setInsecure] = React.useState<boolean>(false);
    const [rect, setRect] = React.useState<FloatRect>(() => loadRect());
    const rectRef = React.useRef<FloatRect>(rect);
    rectRef.current = rect;
    const services = useServices(props);

    React.useEffect(() => {
      const onResize = (): void => setRect((previous) => clampRect(previous));
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);

    React.useEffect(() => {
      const settingService = settingServiceOf(services);
      if (!settingService || typeof settingService.get !== 'function') return;
      let alive = true;
      Promise.resolve(settingService.get())
        .then((raw) => {
          if (!alive) return;
          const record = asRecord(raw);
          const value = record ? record.embeddedBrowserAllowInsecureCertificates : undefined;
          if (typeof value === 'boolean') setInsecure(value);
        })
        .catch(() => {});
      return () => {
        alive = false;
      };
    }, []);

    const changeInsecure = (next: boolean): void => {
      setInsecure(next);
      const settingService = settingServiceOf(services);
      if (settingService && typeof settingService.update === 'function') {
        Promise.resolve(settingService.update({ embeddedBrowserAllowInsecureCertificates: next })).catch(
          () => {},
        );
      }
    };

    const visible = props.visible !== false;
    const activeIdValue = text(active?.id);
    const renderTab =
      typeof props.renderTab === 'function'
        ? (props.renderTab as (id: string, active: boolean, shown: boolean) => unknown)
        : null;
    const renderSettings =
      typeof props.renderSettings === 'function'
        ? (props.renderSettings as (insecure: boolean, change: (next: boolean) => void) => unknown)
        : null;
    const onActivate =
      typeof props.onActivate === 'function' ? (props.onActivate as (id: string) => void) : null;
    const onClose = typeof props.onClose === 'function' ? (props.onClose as (id: string) => void) : null;
    const onNewTab = typeof props.onNewTab === 'function' ? (props.onNewTab as () => void) : null;

    const dragRect = (
      event: PointerDragEvent,
      compute: (dx: number, dy: number, start: FloatRect) => FloatRect,
    ): void => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      const startX = event.clientX;
      const startY = event.clientY;
      const start = rectRef.current;
      const move = (pointer: PointerEvent): void => {
        setRect(clampRect(compute(pointer.clientX - startX, pointer.clientY - startY, start)));
      };
      const up = (): void => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        saveRect(rectRef.current);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    };

    const tabNodes = tabs.map((tab) => {
      const id = text(tab.id);
      const title = text(tab.title) || labels.title;
      const favicon = safeHttpUrl(tab.faviconUrl);
      const isActive = id === activeIdValue;
      return h(
        'div',
        {
          key: id,
          className: 'zp-bf-tab',
          role: 'tab',
          'aria-selected': isActive ? 'true' : 'false',
          'data-active': isActive ? 'true' : 'false',
          title,
          onClick: () => onActivate?.(id),
        },
        favicon
          ? h('img', { className: 'zp-bf-tab-favicon', src: favicon, alt: '' })
          : h('span', { className: 'zp-bf-tab-dot', 'aria-hidden': 'true' }),
        h('span', { className: 'zp-bf-tab-title' }, title),
        h(
          'button',
          {
            type: 'button',
            className: 'zp-bf-tab-close',
            title: labels.closeTab,
            'aria-label': labels.closeTab,
            onClick: (event: { stopPropagation?: () => void }) => {
              event.stopPropagation?.();
              onClose?.(id);
            },
          },
          '×',
        ),
      );
    });

    const paneNodes = tabs.map((tab) => {
      const id = text(tab.id);
      const isPaneActive = id === activeIdValue;
      const isShown = isPaneActive && !settingsOpen;
      const body = renderTab ? renderTab(id, isPaneActive, visible) : null;
      return h(
        'div',
        {
          key: `pane:${id}`,
          className: 'zp-bf-pane',
          role: 'tabpanel',
          'data-zp-bf-pane': id,
          'data-active': isShown ? 'true' : 'false',
        },
        body,
      );
    });

    const settingsNode = settingsOpen
      ? h(
          'div',
          { className: 'zp-bf-settings', 'data-zp-bf-settings': '' },
          h(
            'div',
            { className: 'zp-bf-settings-head' },
            h('span', { className: 'zp-bf-settings-title' }, labels.settingsTitle),
            h(
              'button',
              {
                type: 'button',
                className: 'zp-bf-settings-close',
                onClick: () => setSettingsOpen(false),
              },
              labels.back,
            ),
          ),
          renderSettings ? renderSettings(insecure, changeInsecure) : null,
        )
      : null;

    const resizeHandles = collapsed
      ? null
      : RESIZE_MODES.map((mode) =>
          h('div', {
            key: `resize:${mode}`,
            className: `zp-bf-resize zp-bf-resize-${mode}`,
            'data-zp-bf-resize': mode,
            'aria-hidden': 'true',
            onPointerDown: (event: PointerDragEvent) => {
              dragRect(event, (dx, dy, start) => resizeRect(mode, dx, dy, start));
            },
          }),
        );

    return h(
      'div',
      {
        className: 'zp-bf',
        'data-zp-browser-float': '',
        'data-visible': visible ? 'true' : 'false',
        'data-collapsed': collapsed ? 'true' : 'false',
        role: 'dialog',
        'aria-label': labels.title,
        style: {
          left: `${rect.left}px`,
          top: `${rect.top}px`,
          width: `${rect.width}px`,
          height: collapsed ? 'auto' : `${rect.height}px`,
        },
      },
      h(
        'div',
        {
          className: 'zp-bf-head',
          onPointerDown: (event: PointerDragEvent) => {
            const target = event.target as { closest?: (selector: string) => unknown } | null;
            if (target && typeof target.closest === 'function' && target.closest('button')) return;
            dragRect(event, (dx, dy, start) => ({
              ...start,
              left: start.left + dx,
              top: start.top + dy,
            }));
          },
        },
        h('span', { className: 'zp-bf-title' }, labels.title),
        h(
          'div',
          { className: 'zp-bf-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'zp-bf-btn',
              title: labels.newTab,
              'aria-label': labels.newTab,
              'data-zp-bf-new-tab': '',
              onClick: () => onNewTab?.(),
            },
            '＋',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'zp-bf-btn',
              title: labels.settings,
              'aria-label': labels.settings,
              'data-active': settingsOpen ? 'true' : 'false',
              'data-zp-bf-settings-toggle': '',
              onClick: () => setSettingsOpen((value) => !value),
            },
            labels.settings,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'zp-bf-btn',
              title: collapsed ? labels.expand : labels.minimize,
              'aria-label': collapsed ? labels.expand : labels.minimize,
              'data-zp-bf-collapse': '',
              onClick: () => setCollapsed((value) => !value),
            },
            collapsed ? '▢' : '—',
          ),
        ),
      ),
      h('div', { className: 'zp-bf-tabs', role: 'tablist' }, tabNodes),
      h('div', { className: 'zp-bf-body' }, paneNodes, settingsNode),
      resizeHandles,
    );
  }

  function view(rawProps: unknown): unknown {
    const props = asRecord(rawProps);
    if (!props) return null;
    const tabs = props.tabs;
    if (!Array.isArray(tabs) || tabs.length === 0) return null;
    return React.createElement(BrowserFloat, props);
  }

  function activeId(tabs: unknown, active: unknown, scope?: unknown): string {
    if (!Array.isArray(tabs)) return '';
    return pickActiveId(tabs, active, scope);
  }

  globalThis.__zpBrowserFloat = {
    isBrowserTab,
    activeId,
    view,
    host: getHost,
  };
};
