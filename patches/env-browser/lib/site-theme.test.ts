// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  applySiteThemeToDocument,
  colorContrastRatio,
  installSiteThemeSync,
  normalizeSiteTheme,
} from './site-theme.js';

const happySettings = (
  window as unknown as {
    happyDOM?: {
      settings?: { disableCSSFileLoading?: boolean; handleDisabledFileLoadingAsSuccess?: boolean };
    };
  }
).happyDOM?.settings;
if (happySettings) {
  happySettings.disableCSSFileLoading = true;
  happySettings.handleDisabledFileLoadingAsSuccess = true;
}

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length(): number {
      return data.size;
    },
    key(index: number): string | null {
      return [...data.keys()][index] ?? null;
    },
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, String(value));
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    clear(): void {
      data.clear();
    },
  };
}

Object.defineProperty(window, 'localStorage', {
  value: memoryStorage(),
  configurable: true,
  writable: true,
});
Object.defineProperty(window, 'sessionStorage', {
  value: memoryStorage(),
  configurable: true,
  writable: true,
});

function resetDocument(): void {
  document.documentElement.removeAttribute('class');
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-color-mode');
  document.documentElement.removeAttribute('data-bs-theme');
  for (const attr of [
    'data-mode',
    'data-appearance',
    'data-color-scheme',
    'data-scheme',
    'lab-style',
    'dark',
    'light',
    'night',
  ]) {
    document.documentElement.removeAttribute(attr);
    document.body.removeAttribute(attr);
  }
  document.body.removeAttribute('class');
  document.body.innerHTML = '';
  document.head.querySelectorAll('style').forEach((node) => node.remove());
  document.head.querySelectorAll('link[rel]').forEach((node) => node.remove());
  document.head.querySelectorAll('meta[name="color-scheme"]').forEach((meta) => meta.remove());
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
  } catch {
    // ignore
  }
  document.cookie = 'theme=; Max-Age=0; path=/';
  document.cookie = 'appearance=; Max-Age=0; path=/';
  document.cookie = 'color-mode=; Max-Age=0; path=/';
}

function makeVisible<T extends Element>(el: T): T {
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 24,
      bottom: 24,
      width: 24,
      height: 24,
      toJSON() {
        return {};
      },
    }),
    configurable: true,
  });
  return el;
}

function gmailTestView(): Window {
  return {
    location: { hostname: 'mail.google.com', protocol: 'https:', href: 'https://mail.google.com/' },
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
    getComputedStyle: (el: Element) => window.getComputedStyle(el),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    addEventListener(): void {},
    removeEventListener(): void {},
  } as unknown as Window;
}

function createGmailFixture(events: string[]): {
  settings: HTMLButtonElement;
  dialog: HTMLDivElement;
  darkChoice: HTMLDivElement;
} {
  const settings = makeVisible(document.createElement('button'));
  settings.setAttribute('role', 'button');
  settings.setAttribute('aria-label', '设置');
  settings.setAttribute('aria-expanded', 'false');
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.style.display = 'none';
  const defaultChoice = makeVisible(document.createElement('div'));
  defaultChoice.setAttribute('data-theme-id', 'basicwhite');
  defaultChoice.addEventListener('click', () => events.push('light'));
  const gallery = makeVisible(document.createElement('button'));
  gallery.textContent = '查看全部';
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  const darkChoice = makeVisible(document.createElement('div'));
  darkChoice.setAttribute('data-theme-id', 'basicblack');
  darkChoice.addEventListener('click', () => events.push('dark'));
  const save = makeVisible(document.createElement('button'));
  save.textContent = '保存';
  save.addEventListener('click', () => {
    events.push('save');
    dialog.remove();
  });
  gallery.addEventListener('click', () => {
    events.push('gallery');
    document.body.append(dialog);
  });
  settings.addEventListener('click', () => {
    const open = settings.getAttribute('aria-expanded') === 'true';
    settings.setAttribute('aria-expanded', open ? 'false' : 'true');
    menu.style.display = open ? 'none' : 'block';
  });
  menu.append(defaultChoice, gallery);
  dialog.append(darkChoice, save);
  document.body.append(menu, settings);
  return { settings, dialog, darkChoice };
}

async function waitForCondition(check: () => boolean, timeout = 800): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await new Promise((resolve) => window.setTimeout(resolve, 10));
  }
  throw new Error('condition not reached');
}

beforeEach(resetDocument);
afterEach(resetDocument);

describe('site theme sync helpers', () => {
  it('normalizes incoming theme payloads', () => {
    expect(normalizeSiteTheme('dark')).toBe('dark');
    expect(normalizeSiteTheme({ theme: 'light' })).toBe('light');
    expect(normalizeSiteTheme({ value: 'dark' })).toBe('dark');
    expect(normalizeSiteTheme('auto')).toBeNull();
    expect(normalizeSiteTheme(null)).toBeNull();
  });

  it('computes WCAG contrast ratios and ignores transparent colors', () => {
    expect(colorContrastRatio('rgb(255, 255, 255)', 'rgb(0, 0, 0)')).toBeCloseTo(21, 0);
    expect(colorContrastRatio('rgb(255, 255, 255)', 'rgb(255, 255, 255)')).toBeCloseTo(1, 5);
    expect(colorContrastRatio('rgba(255, 255, 255, 0.2)', 'rgb(0, 0, 0)')).toBeNull();
    expect(colorContrastRatio('var(--x)', 'rgb(0, 0, 0)')).toBeNull();
  });

  it('updates existing root attributes, classes, boolean attributes and meta color-scheme', () => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'light');
    root.setAttribute('data-color-mode', 'auto');
    root.setAttribute('data-bs-theme', 'light');
    root.setAttribute('data-appearance', 'true');
    root.className = 'theme-light';
    root.setAttribute('dark', '');
    document.body.className = 'night';
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'color-scheme');
    meta.setAttribute('content', 'light');
    document.head.appendChild(meta);

    applySiteThemeToDocument(document, window, 'dark');

    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.getAttribute('data-color-mode')).toBe('dark');
    expect(root.getAttribute('data-bs-theme')).toBe('dark');
    expect(root.getAttribute('data-appearance')).toBe('true');
    expect(root.classList.contains('theme-dark')).toBe(true);
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.hasAttribute('dark')).toBe(true);
    expect(document.body.classList.contains('night')).toBe(true);
    expect(meta.getAttribute('content')).toBe('dark');

    applySiteThemeToDocument(document, window, 'light');

    expect(root.getAttribute('data-theme')).toBe('light');
    expect(root.getAttribute('data-color-mode')).toBe('light');
    expect(root.getAttribute('data-bs-theme')).toBe('light');
    expect(root.getAttribute('data-appearance')).toBe('false');
    expect(root.classList.contains('theme-light')).toBe(true);
    expect(root.hasAttribute('dark')).toBe(false);
    expect(document.body.classList.contains('day')).toBe(true);
    expect(meta.getAttribute('content')).toBe('light');
  });

  it('creates standard root theme hooks when the page has none yet', () => {
    applySiteThemeToDocument(document, window, 'dark');

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('dark');
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.body.classList.contains('dark')).toBe(true);

    applySiteThemeToDocument(document, window, 'light');

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('light');
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.body.classList.contains('dark')).toBe(false);
  });

  it('preserves custom theme names instead of overwriting them', () => {
    document.documentElement.setAttribute('data-theme', 'solarized');
    applySiteThemeToDocument(document, window, 'dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('solarized');
  });

  it('syncs nested theme attributes while leaving theme-variant attributes intact', () => {
    const root = document.documentElement;
    root.setAttribute('data-color-mode', 'light');
    root.setAttribute('data-light-theme', 'light');
    root.setAttribute('data-dark-theme', 'dark');
    const nested = document.createElement('div');
    nested.setAttribute('data-color-mode', 'light');
    const inner = document.createElement('section');
    inner.setAttribute('data-bs-theme', 'auto');
    nested.appendChild(inner);
    document.body.appendChild(nested);

    applySiteThemeToDocument(document, window, 'dark');

    expect(root.getAttribute('data-color-mode')).toBe('dark');
    expect(root.getAttribute('data-light-theme')).toBe('light');
    expect(root.getAttribute('data-dark-theme')).toBe('dark');
    expect(nested.getAttribute('data-color-mode')).toBe('dark');
    expect(inner.getAttribute('data-bs-theme')).toBe('dark');
    expect(root.hasAttribute('dark')).toBe(true);

    applySiteThemeToDocument(document, window, 'light');

    expect(root.getAttribute('data-color-mode')).toBe('light');
    expect(nested.getAttribute('data-color-mode')).toBe('light');
    expect(inner.getAttribute('data-bs-theme')).toBe('light');
    expect(root.hasAttribute('dark')).toBe(false);
  });

  it('discovers site-specific dark classes from stylesheets and applies them', async () => {
    const style = document.createElement('style');
    style.textContent = 'html.bili_dark { --bg1: #000; } body.b_dark { background: #111; }';
    document.head.appendChild(style);
    document.documentElement.className = '';
    document.body.className = 'page';

    const controller = installSiteThemeSync(document, window, 'dark');
    await new Promise((resolve) => window.setTimeout(resolve, 30));
    expect(document.documentElement.classList.contains('bili_dark')).toBe(true);
    expect(document.body.classList.contains('b_dark')).toBe(true);

    controller.setTheme('light');
    expect(document.documentElement.classList.contains('bili_dark')).toBe(false);
    expect(document.body.classList.contains('b_dark')).toBe(false);
    controller.dispose();
  });

  it('swaps server-rendered light and dark stylesheet links without touching other links', () => {
    const addLink = (attrs: Record<string, string>): HTMLLinkElement => {
      const link = document.createElement('link');
      for (const [name, value] of Object.entries(attrs)) link.setAttribute(name, value);
      document.head.appendChild(link);
      return link;
    };
    const palette = addLink({
      id: '__css-map__',
      rel: 'stylesheet',
      href: 'https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css?v=1',
    });
    const themed = addLink({ rel: 'stylesheet', href: 'https://cdn.example/assets/theme-light.css' });
    const syntax = addLink({ rel: 'stylesheet', href: 'https://cdn.example/assets/prism-light.css' });
    const component = addLink({ rel: 'stylesheet', href: 'https://cdn.example/assets/style-dark.css' });
    const conditional = addLink({
      rel: 'stylesheet',
      href: 'https://cdn.example/assets/dark.css',
      media: '(prefers-color-scheme: dark)',
    });
    const alternate = addLink({
      rel: 'alternate stylesheet',
      href: 'https://cdn.example/assets/light.css',
    });

    applySiteThemeToDocument(document, window, 'dark');

    expect(palette.getAttribute('href')).toBe(
      'https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/dark.css?v=1',
    );
    expect(themed.getAttribute('href')).toBe('https://cdn.example/assets/theme-dark.css');
    expect(syntax.getAttribute('href')).toBe('https://cdn.example/assets/prism-light.css');
    expect(component.getAttribute('href')).toBe('https://cdn.example/assets/style-dark.css');
    expect(conditional.getAttribute('href')).toBe('https://cdn.example/assets/dark.css');
    expect(alternate.getAttribute('href')).toBe('https://cdn.example/assets/light.css');

    applySiteThemeToDocument(document, window, 'light');

    expect(palette.getAttribute('href')).toBe(
      'https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css?v=1',
    );
    expect(themed.getAttribute('href')).toBe('https://cdn.example/assets/theme-light.css');
    expect(component.getAttribute('href')).toBe('https://cdn.example/assets/style-dark.css');
  });

  it('switches a Bilibili-style stylesheet link on the first load and writes the theme cookie', () => {
    const link = document.createElement('link');
    link.id = '__css-map__';
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', 'https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css');
    document.head.appendChild(link);
    document.cookie = 'theme_style=light; path=/';

    const controller = installSiteThemeSync(document, window, 'dark');

    expect(link.getAttribute('href')).toBe('https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/dark.css');
    expect(document.cookie).toContain('theme_style=dark');

    controller.setTheme('light');

    expect(link.getAttribute('href')).toBe(
      'https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css',
    );
    expect(document.cookie).toContain('theme_style=light');
    controller.dispose();
  });

  it('maps the Bilibili Live lab-style root attribute with the browser theme', () => {
    const root = document.documentElement;
    root.setAttribute('lab-style', 'dark,mirror');

    applySiteThemeToDocument(document, window, 'light');
    expect(root.getAttribute('lab-style')).toBe('light,mirror');

    applySiteThemeToDocument(document, window, 'dark');
    expect(root.getAttribute('lab-style')).toBe('dark,mirror');

    root.setAttribute('lab-style', '');
    applySiteThemeToDocument(document, window, 'dark');
    expect(root.getAttribute('lab-style')).toBe('dark');

    applySiteThemeToDocument(document, window, 'light');
    expect(root.getAttribute('lab-style')).toBe('light');

    root.removeAttribute('lab-style');
  });

  it('syncs lab-style on load and restores it after the page rewrites it', async () => {
    const root = document.documentElement;
    root.setAttribute('lab-style', 'dark,mirror');

    const controller = installSiteThemeSync(document, window, 'light');
    expect(root.getAttribute('lab-style')).toBe('light,mirror');

    root.setAttribute('lab-style', 'dark,mirror');
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    expect(root.getAttribute('lab-style')).toBe('light,mirror');

    controller.setTheme('dark');
    expect(root.getAttribute('lab-style')).toBe('dark,mirror');
    controller.dispose();
  });

  it('syncs theme storage, session storage and cookies but leaves unrelated keys alone', () => {
    window.localStorage.setItem('theme', 'light');
    window.localStorage.setItem('color-mode', 'auto');
    window.localStorage.setItem('ui-theme', 'system');
    window.localStorage.setItem('appearance', 'true');
    window.localStorage.setItem('theme-json', '{"theme":"dark"}');
    window.localStorage.setItem('unrelated', 'dark');
    window.sessionStorage.setItem('appearance', 'light');
    document.cookie = 'theme=light; path=/';
    document.cookie = 'color-mode=auto; path=/';
    document.cookie = 'other=dark; path=/';

    applySiteThemeToDocument(document, window, 'dark');

    expect(window.localStorage.getItem('theme')).toBe('dark');
    expect(window.localStorage.getItem('color-mode')).toBe('dark');
    expect(window.localStorage.getItem('ui-theme')).toBe('dark');
    expect(window.localStorage.getItem('appearance')).toBe('true');
    expect(window.localStorage.getItem('theme-json')).toBe('{"theme":"dark"}');
    expect(window.localStorage.getItem('unrelated')).toBe('dark');
    expect(window.sessionStorage.getItem('appearance')).toBe('dark');
    expect(document.cookie).toContain('theme=dark');
    expect(document.cookie).toContain('color-mode=dark');
    expect(document.cookie).toContain('other=dark');
  });

  it('applies the requested theme and reasserts it when the page resets root attrs', async () => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'light');
    let clicks = 0;
    const toggle = document.createElement('button');
    toggle.setAttribute('aria-label', '深色模式');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.addEventListener('click', () => {
      clicks += 1;
      const next = toggle.getAttribute('aria-pressed') === 'true' ? 'false' : 'true';
      toggle.setAttribute('aria-pressed', next);
      root.setAttribute('data-theme', next === 'true' ? 'dark' : 'light');
    });
    document.body.appendChild(toggle);

    const controller = installSiteThemeSync(document, window, 'dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(clicks).toBe(1);

    root.setAttribute('data-theme', 'light');
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(clicks).toBe(1);

    controller.setTheme('light');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(clicks).toBe(2);
    controller.dispose();
  });

  it('reasserts the theme class after the site replaces root classes', async () => {
    const controller = installSiteThemeSync(document, window, 'dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    document.documentElement.className = 'site-reset';
    await new Promise((resolve) => window.setTimeout(resolve, 80));

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('site-reset')).toBe(true);
    controller.dispose();
  });

  it('clicks only the matching option in a Light/System/Dark control group', () => {
    const root = document.documentElement;
    const body = document.body;
    let state = 'dark';
    const apply = () => {
      root.setAttribute('data-theme', state);
      body.setAttribute('data-duet-theme', state === 'dark' ? 'vergeDark' : 'vergeLight');
    };
    apply();
    let darkClicks = 0;
    let lightClicks = 0;
    const makeButton = (label: string, kind: 'light' | 'system' | 'dark') => {
      const button = document.createElement('button');
      button.textContent = label;
      button.setAttribute('aria-pressed', kind === state ? 'true' : 'false');
      button.addEventListener('click', () => {
        if (kind === 'dark') darkClicks += 1;
        if (kind === 'light') lightClicks += 1;
        state = kind;
        for (const sibling of document.querySelectorAll('button')) {
          const siblingKind =
            sibling.textContent === 'Light' ? 'light' : sibling.textContent === 'Dark' ? 'dark' : 'system';
          sibling.setAttribute('aria-pressed', siblingKind === state ? 'true' : 'false');
        }
        apply();
      });
      document.body.appendChild(button);
    };
    makeButton('Light', 'light');
    makeButton('System', 'system');
    makeButton('Dark', 'dark');

    const controller = installSiteThemeSync(document, window, 'light');
    expect(state).toBe('light');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(body.getAttribute('data-duet-theme')).toBe('vergeLight');
    expect(lightClicks).toBe(1);
    expect(darkClicks).toBe(0);

    controller.setTheme('dark');
    expect(state).toBe('dark');
    expect(lightClicks).toBe(1);
    expect(darkClicks).toBe(1);
    controller.dispose();
  });

  it('maps camelCase site theme storage and body attributes like the Verge', () => {
    window.localStorage.setItem('verge-theme', 'vergeDark');
    document.body.setAttribute('data-duet-theme', 'vergeDark');

    applySiteThemeToDocument(document, window, 'light');

    expect(window.localStorage.getItem('verge-theme')).toBe('vergeLight');
    expect(document.body.getAttribute('data-duet-theme')).toBe('vergeLight');

    applySiteThemeToDocument(document, window, 'dark');

    expect(window.localStorage.getItem('verge-theme')).toBe('vergeDark');
    expect(document.body.getAttribute('data-duet-theme')).toBe('vergeDark');
  });

  it('lets a trusted click on a native theme control override sync until the browser theme changes', async () => {
    const root = document.documentElement;
    const body = document.body;
    document.cookie = 'mbt_theme_night=2; path=/';
    const link = document.createElement('a');
    link.className = 'theme_night';
    link.href = 'javascript:;';
    link.addEventListener('click', () => {
      body.classList.add('night');
      document.cookie = 'mbt_theme_night=1; path=/';
    });
    document.body.appendChild(link);

    const controller = installSiteThemeSync(document, window, 'light');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(body.classList.contains('night')).toBe(false);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
    Object.defineProperty(click, 'isTrusted', { value: true });
    link.dispatchEvent(click);

    expect(body.classList.contains('night')).toBe(true);
    expect(document.cookie).toContain('mbt_theme_night=1');
    expect(window.sessionStorage.getItem('__zp_site_theme_override')).toBeNull();
    await new Promise((resolve) => window.setTimeout(resolve, 120));
    expect(body.classList.contains('night')).toBe(true);
    expect(document.cookie).toContain('mbt_theme_night=1');

    controller.setTheme('dark');
    expect(window.sessionStorage.getItem('__zp_site_theme_override')).toBeNull();
    expect(root.getAttribute('data-theme')).toBe('dark');
    controller.dispose();
  });

  it('reapplies the browser theme on reload instead of keeping a previous override', () => {
    const root = document.documentElement;
    document.body.classList.add('night');
    document.cookie = 'mbt_theme_night=1; path=/';
    window.sessionStorage.setItem('__zp_site_theme_override', 'dark');

    const controller = installSiteThemeSync(document, window, 'dark');
    expect(window.sessionStorage.getItem('__zp_site_theme_override')).toBeNull();
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(document.body.classList.contains('night')).toBe(true);
    expect(document.cookie).toContain('mbt_theme_night=1');

    controller.setTheme('light');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(document.body.classList.contains('night')).toBe(false);
    controller.dispose();
  });

  it('does not click controls that already match the requested theme', () => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'dark');
    let clicks = 0;
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = true;
    toggle.setAttribute('aria-label', '深色模式');
    toggle.addEventListener('click', () => {
      clicks += 1;
      root.setAttribute('data-theme', toggle.checked ? 'dark' : 'light');
    });
    document.body.appendChild(toggle);

    const controller = installSiteThemeSync(document, window, 'dark');
    expect(clicks).toBe(0);
    controller.dispose();
  });

  it('themes scrollbars from the resolved page surface instead of the browser theme', () => {
    document.body.style.backgroundColor = 'rgb(10, 11, 12)';
    const darkPage = installSiteThemeSync(document, window, 'dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    darkPage.dispose();

    resetDocument();
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    const lightOnlyPage = installSiteThemeSync(document, window, 'dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.body.style.colorScheme).toBe('');
    lightOnlyPage.dispose();
  });

  it('repairs isolated low-contrast dark panels instead of falling back to light', async () => {
    document.body.style.backgroundColor = 'rgb(10, 11, 12)';
    const banner = makeVisible(document.createElement('div'));
    banner.style.backgroundColor = 'rgb(255, 255, 255)';
    banner.style.opacity = '1';
    const first = makeVisible(document.createElement('span'));
    first.textContent = 'Introducing the new product';
    first.style.color = 'rgb(255, 255, 255)';
    first.style.opacity = '1';
    const second = makeVisible(document.createElement('span'));
    second.textContent = 'See announcement';
    second.style.color = 'rgb(255, 255, 255)';
    second.style.opacity = '1';
    banner.append(first, second);
    document.body.append(banner);

    const controller = installSiteThemeSync(document, window, 'dark');
    await waitForCondition(() => banner.style.getPropertyPriority('background-color') === 'important', 1500);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(banner.style.getPropertyValue('background-color')).toBe('#18181b');
    controller.dispose();
  });

  it('keeps the Zhihu sign-in page on the readable light appearance from the start', () => {
    const view = {
      ...gmailTestView(),
      location: {
        hostname: 'www.zhihu.com',
        pathname: '/signin',
        protocol: 'https:',
        href: 'https://www.zhihu.com/signin?next=%2F',
      },
    } as unknown as Window;
    const controller = installSiteThemeSync(document, view, 'dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    controller.dispose();
  });

  it('syncs Gmail native dark theme through its settings picker', async () => {
    const events: string[] = [];
    createGmailFixture(events);
    const controller = installSiteThemeSync(document, gmailTestView(), 'dark');
    await waitForCondition(() => window.localStorage.getItem('__zp_gmail_theme_synced') === 'dark', 1200);
    expect(events).toEqual(['gallery', 'dark', 'save']);
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();
    expect(document.getElementById('__zp_gmail_theme_style')).not.toBeNull();
    controller.dispose();
  });

  it('switches Gmail back to Default when the browser theme is light', async () => {
    const events: string[] = [];
    createGmailFixture(events);
    const controller = installSiteThemeSync(document, gmailTestView(), 'light');
    await waitForCondition(() => window.localStorage.getItem('__zp_gmail_theme_synced') === 'light', 1200);
    expect(events).toEqual(['light']);
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();
    controller.dispose();
  });

  it('skips Gmail automation when the native theme was already synced', async () => {
    const events: string[] = [];
    window.localStorage.setItem('__zp_gmail_theme_synced', 'dark');
    createGmailFixture(events);
    const controller = installSiteThemeSync(document, gmailTestView(), 'dark');
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    expect(events).toEqual([]);
    controller.dispose();
  });

  it('lets a trusted Gmail theme click override sync until the browser theme changes', async () => {
    const events: string[] = [];
    window.localStorage.setItem('__zp_gmail_theme_synced', 'light');
    const { dialog, darkChoice } = createGmailFixture(events);
    document.body.append(dialog);
    const controller = installSiteThemeSync(document, gmailTestView(), 'light');
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    expect(events).toEqual([]);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
    Object.defineProperty(click, 'isTrusted', { value: true });
    darkChoice.dispatchEvent(click);
    expect(events).toEqual(['dark']);
    expect(window.sessionStorage.getItem('__zp_site_theme_override')).toBeNull();
    expect(window.localStorage.getItem('__zp_gmail_theme_synced')).toBeNull();

    controller.setTheme('light');
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    expect(events).toEqual(['dark']);
    controller.setTheme('dark');
    expect(window.sessionStorage.getItem('__zp_site_theme_override')).toBeNull();
    controller.dispose();
  });

  it('ignores a persisted Gmail override on reload and syncs the browser theme again', async () => {
    const events: string[] = [];
    createGmailFixture(events);
    window.localStorage.removeItem('__zp_gmail_theme_synced');
    window.sessionStorage.setItem('__zp_site_theme_override', 'dark');
    const controller = installSiteThemeSync(document, gmailTestView(), 'dark');
    await waitForCondition(() => window.localStorage.getItem('__zp_gmail_theme_synced') === 'dark', 1200);
    expect(events).toEqual(['gallery', 'dark', 'save']);
    expect(window.sessionStorage.getItem('__zp_site_theme_override')).toBeNull();
    controller.dispose();
  });

  it('syncs Bing through its SRCHHPGUSR cookie and reloads once per change', () => {
    let cookieHeader = '';
    let reloads = 0;
    const fakeDocument = {
      readyState: 'complete',
      get cookie(): string {
        return cookieHeader;
      },
      set cookie(value: string) {
        const pair = String(value).split(';')[0] ?? '';
        const index = pair.indexOf('=');
        if (index <= 0) return;
        const name = pair.slice(0, index);
        const existing = cookieHeader
          ? cookieHeader.split('; ').filter((item) => !item.startsWith(`${name}=`))
          : [];
        existing.push(pair);
        cookieHeader = existing.join('; ');
      },
    } as unknown as Document;
    const view = {
      location: {
        hostname: 'www.bing.com',
        protocol: 'https:',
        href: 'https://www.bing.com/',
        reload() {
          reloads += 1;
        },
      },
      sessionStorage: memoryStorage(),
    } as unknown as Window;

    fakeDocument.cookie = 'SRCHHPGUSR=SRCHLANG=zh-Hans&IG=abc&PREFCOL=0; path=/';
    const controller = installSiteThemeSync(fakeDocument, view, 'dark');
    expect(reloads).toBe(1);
    expect(fakeDocument.cookie).toContain('SRCHHPGUSR=SRCHLANG=zh-Hans&IG=abc&PREFCOL=1&WEBTHEME=1');

    controller.setTheme('dark');
    expect(reloads).toBe(1);

    controller.setTheme('light');
    expect(reloads).toBe(2);
    expect(fakeDocument.cookie).toContain('SRCHHPGUSR=SRCHLANG=zh-Hans&IG=abc&PREFCOL=0&WEBTHEME=0');
    controller.dispose();
  });
});
