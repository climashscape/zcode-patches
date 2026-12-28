import type { PatchBridge, RuntimeState, SettingsView } from '../../../src/payload-kit/bridge.js';
import { flag } from '../../../src/payload-kit/flags.js';
import { currentLocale } from '../../../src/payload-kit/i18n.js';
import { h, svgIcon } from './dom.js';
import { buildPanel } from './panel.js';
import { stringsFor } from './strings.js';

export const UNIT_ID = 'patch-settings';

const PAGE = '[data-testid="settings-page"]';
const NAV_ITEM = '[data-settings-section-nav]';
const NATIVE_GROUP = '[role="group"][aria-labelledby^="settings-sidebar-group-"]';
const LABEL_ID = 'zp-settings-group-label';
/** A rounded square with a plus: something added to the app. Drawn to match the host's 24-unit outline icons. */
const ICON = '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>';

/** Class strings of the host's own sidebar, read from the live page so the section restyles with it. */
interface NavStyle {
  group: string;
  label: string;
  off: string;
  on: string;
}

const without = (classes: string | undefined, drop: (token: string) => boolean): string =>
  (classes ?? '')
    .split(/\s+/)
    .filter((token) => token && !drop(token))
    .join(' ');

/**
 * The host's active and idle buttons differ by a few tokens; derive one from
 * the other when the page shows only one of them.
 */
function readNavStyle(root: HTMLElement): NavStyle {
  const group = root.querySelector<HTMLElement>(NATIVE_GROUP);
  const items = [...root.querySelectorAll<HTMLElement>(NAV_ITEM)];
  const active = items.find((item) => item.getAttribute('aria-current') === 'page');
  const idle = items.find((item) => item.getAttribute('aria-current') !== 'page');
  const base = without(
    idle?.className ?? active?.className,
    (token) => token.startsWith('hover:') || token === 'bg-surface-hover',
  );
  return {
    group: group?.className ?? 'space-y-1',
    label: group?.firstElementChild?.className ?? '',
    off:
      idle?.className ?? `${base} text-remote-foreground-muted hover:bg-surface-hover hover:text-foreground`,
    on: active?.className ?? `${base} bg-surface-hover text-foreground`,
  };
}

function viewOf(state: RuntimeState, secretsSet: string[] = [], problems: string[] = []): SettingsView {
  const runtime = globalThis.__zcodePatches;
  return {
    version: runtime?.version ?? '',
    catalog: runtime?.catalog ?? [],
    state,
    secretsSet,
    problems,
  };
}

/**
 * Add one group to the settings sidebar and one panel next to the host's
 * content. Both are siblings of React-managed nodes and are toggled through an
 * attribute on the page root, so the host's own rendering is never fought over.
 */
function mount(
  root: HTMLElement,
  bridge: PatchBridge,
  clientVersion: string,
): { dispose(): void } | undefined {
  const nav = root.querySelector<HTMLElement>('nav');
  const list = nav?.firstElementChild;
  const main = root.querySelector<HTMLElement>('main');
  if (!nav || !list || !main || !main.parentElement || !globalThis.__zcodePatches) return undefined;

  const strings = stringsFor(currentLocale());
  const style = readNavStyle(root);
  const button = h(
    'button',
    {
      class: style.off,
      attrs: { type: 'button', 'aria-label': strings.heading, 'data-zp-settings-nav': '' },
    },
    h('span', { class: 'flex size-4 shrink-0 items-center justify-center text-current' }, svgIcon(ICON)),
    h(
      'span',
      { class: 'min-w-0 flex-1' },
      h('span', { class: 'truncate text-ui-base text-foreground' }, strings.heading),
    ),
  );
  const group = h(
    'div',
    { class: style.group, attrs: { role: 'group', 'aria-labelledby': LABEL_ID } },
    h('div', { class: style.label, attrs: { id: LABEL_ID } }, strings.navGroup),
    button,
  );
  list.append(group);
  main.setAttribute('data-zp-native', '');

  let view = viewOf(globalThis.__zcodePatches);
  const panel = buildPanel({
    view,
    bridge,
    strings,
    clientVersion,
    frameClass: main.firstElementChild?.className ?? '',
  });
  main.after(panel.root);

  /** The host button that is active by React's state, parked while the patch section is shown. */
  let parked: { button: HTMLElement; className: string } | undefined;
  const isOpen = (): boolean => root.getAttribute('data-zp-settings') === 'open';
  const setOpen = (open: boolean): void => {
    if (open) {
      root.setAttribute('data-zp-settings', 'open');
      const current = nav.querySelector<HTMLElement>(`${NAV_ITEM}[aria-current="page"]`);
      if (current) {
        parked = { button: current, className: current.className };
        current.className = style.off;
        current.removeAttribute('aria-current');
      }
    } else {
      root.removeAttribute('data-zp-settings');
      if (parked) {
        parked.button.className = parked.className;
        parked.button.setAttribute('aria-current', 'page');
        parked = undefined;
      }
    }
    button.className = open ? style.on : style.off;
    if (open) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    if (open) {
      panel.refreshModelCatalog();
      panel.root.scrollTop = 0;
    }
  };

  const onNavClick = (event: Event): void => {
    if (isOpen() && event.target instanceof Node && !button.contains(event.target)) setOpen(false);
  };
  const onPageAttribute = (): void => {
    // The host switched section on its own (search, deep link) and has already restyled its buttons.
    if (isOpen()) {
      parked = undefined;
      setOpen(false);
    }
  };
  const onState = (state: RuntimeState): void => {
    view = { ...view, state };
    panel.update(view);
  };
  const offState = bridge.onStateChanged(onState);
  nav.addEventListener('click', onNavClick, true);
  button.addEventListener('click', () => setOpen(true));
  const attributes = new MutationObserver(onPageAttribute);
  attributes.observe(root, { attributes: true, attributeFilter: ['data-active-section'] });
  void bridge.getSettings().then(
    (next) => {
      view = next;
      panel.update(view);
    },
    () => undefined,
  );

  return {
    dispose() {
      attributes.disconnect();
      offState();
      nav.removeEventListener('click', onNavClick, true);
      setOpen(false);
      panel.dispose();
      group.remove();
      panel.root.remove();
      main.removeAttribute('data-zp-native');
    },
  };
}

/**
 * Follow the settings page: mount the section whenever the page is on screen
 * and the unit is on, remove it otherwise. Returns the function that stops
 * following for good.
 */
export function startSection(bridge: PatchBridge, clientVersion: string): () => void {
  const enabled = (): boolean => flag(UNIT_ID, true);
  let mounted: { dispose(): void } | undefined;
  const sync = (): void => {
    const root = document.querySelector<HTMLElement>(PAGE);
    if (mounted && (!root || !enabled())) {
      mounted.dispose();
      mounted = undefined;
    }
    if (!mounted && root && enabled()) mounted = mount(root, bridge, clientVersion);
  };
  const pages = new MutationObserver(sync);
  pages.observe(document.documentElement, { childList: true, subtree: true });
  const offRuntime = globalThis.__zcodePatches?.subscribe(sync);
  sync();
  return () => {
    pages.disconnect();
    offRuntime?.();
    mounted?.dispose();
    mounted = undefined;
  };
}

/** Runs once when the renderer's main module is evaluated, before the settings page exists. */
export default (_host: unknown, data: { clientVersion: string }): void => {
  const bridge = (globalThis as { zcodePatches?: PatchBridge }).zcodePatches;
  if (bridge && flag(UNIT_ID, true)) startSection(bridge, data.clientVersion);
};
