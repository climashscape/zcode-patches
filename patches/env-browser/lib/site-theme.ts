/**
 * Site theme synchronization: when the browser theme is light or dark, pages
 * that offer their own theme switch are nudged to that theme. It covers the
 * common mechanisms sites use — root attributes/classes, storage, cookies,
 * meta color-scheme and theme controls — in addition to the emulated
 * `prefers-color-scheme` media query handled by the main process.
 */

export type SiteTheme = 'light' | 'dark';

export function normalizeSiteTheme(value: unknown): SiteTheme | null {
  if (value === 'light' || value === 'dark') return value;
  if (value && typeof value === 'object') {
    const record = value as { theme?: unknown; value?: unknown };
    if (record.theme === 'light' || record.theme === 'dark') return record.theme;
    if (record.value === 'light' || record.value === 'dark') return record.value;
  }
  return null;
}

type ThemeValueKind = 'light' | 'dark' | 'auto' | 'mixed' | 'empty' | null;

const DARK_WORDS = new Set(['dark', 'night', 'dim', 'black']);
const LIGHT_WORDS = new Set(['light', 'day', 'bright', 'white']);
const ANY_THEME_WORD_RE = /dark|night|dim|black|light|day|bright|white/gi;
const CLASS_ANY_WORD_RE = /(^|[-_])(dark|night|dim|black|light|day|bright|white)(?=$|[-_])/i;
const POLARITY_NAME_RE = /(^|[-_])(dark|light|night|day|dim|bright|black|white)(?=$|[-_])/i;
const THEME_ATTR_NAME_RE =
  /(^|[-_])(theme|appearance|skin|dark[-_]?mode|night[-_]?mode|color[-_]?mode|colormode|color[-_]?scheme|colorscheme)(?=$|[-_])/i;
const BOOLEAN_DARK_ATTRS = new Set(['dark', 'night', 'dim', 'data-dark', 'data-night']);
const BOOLEAN_LIGHT_ATTRS = new Set(['light', 'day', 'bright', 'data-light', 'data-day']);
const THEME_ATTR_SELECTOR = [
  '[data-theme]',
  '[data-color-mode]',
  '[data-bs-theme]',
  '[data-appearance]',
  '[data-color-scheme]',
  '[data-scheme]',
  '[data-mode]',
  '[data-skin]',
].join(',');
const THEME_OBSERVE_ATTRS = [
  'data-theme',
  'data-color-mode',
  'data-bs-theme',
  'data-appearance',
  'data-color-scheme',
  'data-scheme',
  'data-mode',
  'data-skin',
];
const MAX_DISCOVERY_STYLESHEETS = 4;
const MAX_DISCOVERY_CSS_CHARS = 1_200_000;
const THEME_STORAGE_KEY_RE =
  /(theme|appearance|color[-_ ]?mode|color[-_ ]?scheme|dark[-_ ]?mode|night[-_ ]?mode|prefers-color-scheme)/i;
const PLAIN_MODE_KEY_RE = /^(?:mode|ui[-_]?mode|display[-_]?mode)$/i;
const STANDARD_ROOT_ATTRS = ['data-theme', 'data-color-mode', 'data-bs-theme'] as const;
const THEME_CONTROL_SELECTOR = [
  'button',
  '[role="button"]',
  '[role="switch"]',
  '[role="menuitemradio"]',
  '[role="checkbox"]',
  'input[type="checkbox"]',
  'label',
].join(',');
const SITE_THEME_OVERRIDE_KEY = '__zp_site_theme_override';
const NATIVE_THEME_CONTROL_RE =
  /(?:^|[-_\s])(?:theme|dark|light|night|day|mode|scheme|appearance)(?=$|[-_\s])|(?:toggle|switch)[-_]?theme|theme[-_]?(?:toggle|switch)|(?:dark|night|light)[-_]?mode|夜间|日间|深色|浅色|暗色|明亮/i;
const NATIVE_THEME_CONTROL_SELECTOR = [
  'a',
  'button',
  '[role="button"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="menuitemcheckbox"]',
  'label',
  'input',
].join(',');

function matchCase(sample: string, replacement: string): string {
  if (!sample) return replacement;
  if (sample === sample.toUpperCase()) return replacement.toUpperCase();
  if (sample[0] === sample[0]!.toUpperCase()) {
    return replacement[0]!.toUpperCase() + replacement.slice(1);
  }
  return replacement.toLowerCase();
}

function booleanValueKind(value: string): 'dark' | 'light' | null {
  const lower = value.trim().toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'on' || lower === 'yes' || lower === 'enabled') {
    return 'dark';
  }
  if (lower === 'false' || lower === '0' || lower === 'off' || lower === 'no' || lower === 'disabled') {
    return 'light';
  }
  return null;
}

function booleanValueFor(value: string, theme: SiteTheme): string | null {
  const kind = booleanValueKind(value);
  if (kind === null) return null;
  if (kind === theme) return value;
  const lower = value.trim().toLowerCase();
  const darkToLight: Record<string, string> = {
    true: 'false',
    '1': '0',
    on: 'off',
    yes: 'no',
    enabled: 'disabled',
  };
  const lightToDark: Record<string, string> = {
    false: 'true',
    '0': '1',
    off: 'on',
    no: 'yes',
    disabled: 'enabled',
  };
  const next = kind === 'dark' ? darkToLight[lower] : lightToDark[lower];
  return next ? matchCase(value.trim(), next) : null;
}

function isThemeWordBoundary(value: string, start: number, end: number): boolean {
  const before = start > 0 ? value[start - 1]! : '';
  const first = value[start] ?? '';
  const after = end < value.length ? value[end]! : '';
  const beforeOk = !before || !/[A-Za-z]/.test(before) || (/[a-z]/.test(before) && /[A-Z]/.test(first));
  const afterOk = !after || !/[A-Za-z]/.test(after) || /[A-Z]/.test(after);
  return beforeOk && afterOk;
}

function containsThemeWord(value: string, words: ReadonlySet<string>): boolean {
  for (const match of value.matchAll(ANY_THEME_WORD_RE)) {
    const word = (match[0] ?? '').toLowerCase();
    if (!words.has(word)) continue;
    const start = match.index ?? 0;
    if (isThemeWordBoundary(value, start, start + word.length)) return true;
  }
  return false;
}

function themeKindOf(raw: string): ThemeValueKind {
  const value = String(raw ?? '').trim();
  if (!value) return 'empty';
  const lower = value.toLowerCase();
  const bool = booleanValueKind(lower);
  if (bool !== null) return bool;
  if (/^(auto|system|default|normal|inherit)$/.test(lower)) return 'auto';
  const dark = containsThemeWord(value, DARK_WORDS);
  const light = containsThemeWord(value, LIGHT_WORDS);
  if (dark && light) return 'mixed';
  if (dark) return 'dark';
  if (light) return 'light';
  return null;
}

function replacementForWord(word: string, theme: SiteTheme): string {
  const lower = word.toLowerCase();
  const fromDark = DARK_WORDS.has(lower);
  const target: Record<string, string> = {
    dark: 'light',
    night: 'day',
    dim: 'light',
    black: 'white',
    light: 'dark',
    day: 'night',
    bright: 'dim',
    white: 'black',
  };
  if ((theme === 'dark' && fromDark) || (theme === 'light' && !fromDark)) return word;
  const replacement = target[lower] ?? theme;
  return matchCase(word, replacement);
}

function replaceThemeWords(value: string, theme: SiteTheme): string {
  let result = '';
  let last = 0;
  for (const match of value.matchAll(ANY_THEME_WORD_RE)) {
    const start = match.index ?? 0;
    const word = match[0] ?? '';
    const end = start + word.length;
    if (!word || !isThemeWordBoundary(value, start, end)) continue;
    const lower = word.toLowerCase();
    let replacement = word;
    if (theme === 'dark' && DARK_WORDS.has(lower)) replacement = word;
    else if (theme === 'light' && LIGHT_WORDS.has(lower)) replacement = word;
    else replacement = replacementForWord(word, theme);
    if (replacement === word) continue;
    result += value.slice(last, start) + replacement;
    last = end;
  }
  return result ? `${result}${value.slice(last)}` : value;
}

function mapThemeValue(value: string, theme: SiteTheme): string | null {
  const kind = themeKindOf(value);
  if (kind === null) return null;
  if (kind === 'empty') return theme;
  if (kind === 'auto' || kind === 'mixed') return matchCase(value.trim(), theme);
  if (kind === theme) return value;
  const booleanMapped = booleanValueFor(value, theme);
  if (booleanMapped !== null) return booleanMapped;
  return replaceThemeWords(value, theme);
}

function mapClassToken(token: string, theme: SiteTheme): string {
  const match = token.match(CLASS_ANY_WORD_RE);
  if (!match) return token;
  const word = match[2]!;
  const replacement = replacementForWord(word, theme);
  if (replacement === word) return token;
  const start = token.indexOf(word, match[1] ? match[1].length : 0);
  if (start < 0) return token;
  return `${token.slice(0, start)}${replacement}${token.slice(start + word.length)}`;
}

function isThemeAttributeName(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === 'class' || lower === 'style' || lower === 'id') return false;
  if (BOOLEAN_DARK_ATTRS.has(lower) || BOOLEAN_LIGHT_ATTRS.has(lower)) return true;
  // Attributes like data-dark-theme/data-light-theme name a theme variant,
  // not the active mode; touching them breaks GitHub's theme mapping.
  if (POLARITY_NAME_RE.test(lower)) return false;
  if (THEME_ATTR_NAME_RE.test(lower)) return true;
  if (/^(?:data-)?(?:theme|mode|appearance|scheme|skin)$/i.test(lower)) return true;
  return false;
}

function setBooleanAttribute(el: Element, name: string, present: boolean): boolean {
  if (present) {
    if (el.hasAttribute(name)) return false;
    el.setAttribute(name, '');
    return true;
  }
  if (!el.hasAttribute(name)) return false;
  el.removeAttribute(name);
  return true;
}

function applyAttribute(el: Element, attr: Attr, theme: SiteTheme): boolean {
  const name = attr.name;
  const lower = name.toLowerCase();
  const value = attr.value;
  if (value === '') {
    if (BOOLEAN_DARK_ATTRS.has(lower)) return setBooleanAttribute(el, name, theme === 'dark');
    if (BOOLEAN_LIGHT_ATTRS.has(lower)) return setBooleanAttribute(el, name, theme === 'light');
    if (isThemeAttributeName(name)) {
      if (el.getAttribute(name) === theme) return false;
      el.setAttribute(name, theme);
      return true;
    }
    return false;
  }
  if (!isThemeAttributeName(name)) return false;
  const kind = themeKindOf(value);
  if (kind === null) return false;
  const next = mapThemeValue(value, theme);
  if (next === null || next === value) return false;
  el.setAttribute(name, next);
  return true;
}

function syncElementClasses(el: Element, theme: SiteTheme, isRoot: boolean): boolean {
  let changed = false;
  let classes: string[] = [];
  try {
    classes = [...el.classList];
  } catch {
    return false;
  }
  for (const token of classes) {
    const next = mapClassToken(token, theme);
    if (next === token) continue;
    try {
      el.classList.remove(token);
      if (next && !el.classList.contains(next)) el.classList.add(next);
      changed = true;
    } catch {
      // Class mutation can be blocked on exotic elements.
    }
  }
  if (isRoot) {
    try {
      if (theme === 'dark') {
        if (!el.classList.contains('dark')) {
          el.classList.add('dark');
          changed = true;
        }
      } else if (el.classList.contains('dark')) {
        el.classList.remove('dark');
        changed = true;
      }
    } catch {
      // Ignore classList restrictions.
    }
  }
  return changed;
}

function syncRootAttributes(el: Element, theme: SiteTheme): boolean {
  let changed = false;
  for (const name of STANDARD_ROOT_ATTRS) {
    const current = el.getAttribute(name);
    if (current === null) {
      el.setAttribute(name, theme);
      changed = true;
      continue;
    }
    const kind = themeKindOf(current);
    if (kind === null) continue;
    const next = mapThemeValue(current, theme);
    if (next !== null && next !== current) {
      el.setAttribute(name, next);
      changed = true;
    }
  }
  return changed;
}

function syncInlineColorScheme(el: Element, view: Window, theme: SiteTheme): boolean {
  let declared = '';
  try {
    const style = (el as HTMLElement).style;
    if (style && typeof style.colorScheme === 'string') declared = style.colorScheme;
  } catch {
    declared = '';
  }
  if (declared) {
    const next = mapThemeValue(declared, theme);
    if (next !== null && next !== declared) {
      try {
        (el as HTMLElement).style.colorScheme = next;
        return true;
      } catch {
        // ignore
      }
    }
    return false;
  }
  let isRoot = false;
  try {
    isRoot = el === el.ownerDocument?.documentElement;
  } catch {
    isRoot = false;
  }
  if (!isRoot) return false;
  let computed = '';
  try {
    computed = String(view.getComputedStyle(el).colorScheme || '');
  } catch {
    computed = '';
  }
  if (!computed || computed === 'normal') return false;
  const kind = themeKindOf(computed);
  if (kind !== 'dark' && kind !== 'light') return false;
  if (kind === theme) return false;
  try {
    (el as HTMLElement).style.colorScheme = theme;
    return true;
  } catch {
    return false;
  }
}

function syncMetaColorScheme(document: Document, theme: SiteTheme): boolean {
  let changed = false;
  let metas: NodeListOf<Element>;
  try {
    metas = document.querySelectorAll('meta[name="color-scheme"]');
  } catch {
    return false;
  }
  for (const meta of metas) {
    const content = meta.getAttribute('content');
    if (!content) continue;
    const kind = themeKindOf(content);
    if (kind !== 'dark' && kind !== 'light' && kind !== 'auto' && kind !== 'mixed') continue;
    if (content === theme || kind === theme) continue;
    meta.setAttribute('content', theme);
    changed = true;
  }
  return changed;
}

function classifySurfaceColor(color: CssColor | null): SiteTheme | null {
  if (!color || color.a < 0.9) return null;
  const luminance = relativeLuminance(color);
  if (luminance < 0.35) return 'dark';
  if (luminance > 0.55) return 'light';
  return null;
}

function pageSurfaceTheme(document: Document, view: Window, fallback: SiteTheme): SiteTheme {
  let darkVotes = 0;
  let lightVotes = 0;
  let hadBackgroundImage = false;
  const consider = (background: string, image: string): boolean => {
    if (image && image !== 'none') hadBackgroundImage = true;
    const kind = classifySurfaceColor(parseCssColor(background));
    if (!kind) return false;
    if (kind === 'dark') darkVotes += 1;
    else lightVotes += 1;
    return true;
  };
  for (const element of [document.body, document.documentElement]) {
    if (!element) continue;
    try {
      const style = view.getComputedStyle(element);
      consider(style.backgroundColor, style.backgroundImage);
    } catch {
      // ignore
    }
  }
  let width = 0;
  let height = 0;
  try {
    width = Number(view.innerWidth) || 0;
    height = Number(view.innerHeight) || 0;
  } catch {
    width = 0;
    height = 0;
  }
  if (width > 0 && height > 0 && typeof document.elementFromPoint === 'function') {
    const points = [
      [0.5, 0.5],
      [0.2, 0.2],
      [0.8, 0.8],
      [0.5, 0.9],
    ];
    for (const [fx, fy] of points) {
      let element: Element | null = null;
      try {
        element = document.elementFromPoint(
          Math.max(1, Math.min(width - 1, Math.round(width * fx!))),
          Math.max(1, Math.min(height - 1, Math.round(height * fy!))),
        );
      } catch {
        element = null;
      }
      for (let depth = 0; element && depth < 12; depth += 1) {
        let style: CSSStyleDeclaration | null = null;
        try {
          style = view.getComputedStyle(element);
        } catch {
          style = null;
        }
        if (style && style.position === 'fixed') {
          element = element.parentElement;
          continue;
        }
        if (style && consider(style.backgroundColor, style.backgroundImage)) break;
        element = element.parentElement;
      }
    }
  }
  if (darkVotes > lightVotes) return 'dark';
  if (lightVotes > darkVotes) return 'light';
  if (darkVotes === 0 && lightVotes === 0 && !hadBackgroundImage) return 'light';
  return fallback;
}

function applyScrollbarColorScheme(document: Document, theme: SiteTheme): boolean {
  const root = document.documentElement;
  if (!root) return false;
  try {
    const style = root.style;
    if (!style || typeof style.colorScheme !== 'string') return false;
    if (style.colorScheme === theme) return false;
    style.colorScheme = theme;
    return true;
  } catch {
    return false;
  }
}

function syncScrollbarTheme(document: Document, view: Window, fallback: SiteTheme): boolean {
  return applyScrollbarColorScheme(document, pageSurfaceTheme(document, view, fallback));
}

function isThemeStorageKey(key: string): boolean {
  if (!key) return false;
  if (THEME_STORAGE_KEY_RE.test(key)) return true;
  return PLAIN_MODE_KEY_RE.test(key.trim());
}

function mapPreferenceValue(value: string | null, theme: SiteTheme): string | null {
  if (value === null) return null;
  if (value.length > 64) return null;
  if (value.startsWith('{') || value.startsWith('[')) return null;
  const kind = themeKindOf(value);
  if (kind === null || kind === 'empty' || kind === 'mixed') return null;
  return mapThemeValue(value, theme);
}

function syncStorage(storage: Storage | undefined, theme: SiteTheme): boolean {
  if (!storage) return false;
  let changed = false;
  const keys: string[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key) keys.push(key);
    }
  } catch {
    return false;
  }
  for (const key of keys) {
    if (!isThemeStorageKey(key)) continue;
    let value: string | null = null;
    try {
      value = storage.getItem(key);
    } catch {
      continue;
    }
    const next = mapPreferenceValue(value, theme);
    if (next === null || next === value) continue;
    try {
      storage.setItem(key, next);
      changed = true;
    } catch {
      // Storage may be read-only or full.
    }
  }
  return changed;
}

function syncCookies(document: Document, view: Window, theme: SiteTheme): boolean {
  let raw = '';
  try {
    raw = document.cookie || '';
  } catch {
    return false;
  }
  if (!raw) return false;
  let changed = false;
  let secure = false;
  try {
    secure = view.location.protocol === 'https:';
  } catch {
    secure = false;
  }
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (!name || !isThemeStorageKey(name)) continue;
    const valueRaw = part.slice(index + 1).trim();
    let value = valueRaw;
    try {
      value = decodeURIComponent(valueRaw);
    } catch {
      value = valueRaw;
    }
    const next = mapPreferenceValue(value, theme);
    if (next === null || next === value) continue;
    const cookie = `${name}=${encodeURIComponent(next)}; path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
    try {
      document.cookie = cookie;
      changed = true;
    } catch {
      // Cookie writes can be disabled (sandbox, file URL).
    }
  }
  return changed;
}

function detectDocumentTheme(root: Element, body: Element | null, view: Window): SiteTheme | null {
  const elements = body && body !== root ? [root, body] : [root];
  for (const el of elements) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (!isThemeAttributeName(name)) continue;
      if (BOOLEAN_DARK_ATTRS.has(name) && attr.value === '') return 'dark';
      if (BOOLEAN_LIGHT_ATTRS.has(name) && attr.value === '') return 'light';
      if (!attr.value) continue;
      const kind = themeKindOf(attr.value);
      if (kind === 'dark' || kind === 'light') return kind;
    }
    let classes: string[] = [];
    try {
      classes = [...el.classList];
    } catch {
      classes = [];
    }
    for (const token of classes) {
      const kind = themeKindOf(token);
      if (kind === 'dark' || kind === 'light') return kind;
    }
  }
  let colorScheme = '';
  try {
    colorScheme = String(view.getComputedStyle(root).colorScheme || '').toLowerCase();
  } catch {
    colorScheme = '';
  }
  if (colorScheme === 'dark') return 'dark';
  if (colorScheme === 'light') return 'light';
  return null;
}

function controlIntent(el: Element): { dark: boolean; state: boolean | null } | null {
  const textContent = typeof el.textContent === 'string' ? el.textContent.slice(0, 200) : '';
  const text = [
    el.getAttribute('aria-label'),
    el.getAttribute('title'),
    el.getAttribute('data-tooltip'),
    el.id,
    textContent,
  ]
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .join(' ')
    .toLowerCase();
  if (!text) return null;
  const mentionsDark = /(dark|night|深色|夜间|暗色|暗夜)/i.test(text);
  const mentionsLight = /(light|day|浅色|明亮|日间|白天)/i.test(text);
  if (!mentionsDark && !mentionsLight) return null;
  let state: boolean | null = null;
  const ariaPressed = el.getAttribute('aria-pressed');
  const ariaChecked = el.getAttribute('aria-checked');
  const dataState = el.getAttribute('data-state');
  if (ariaPressed === 'true' || ariaChecked === 'true' || dataState === 'checked' || dataState === 'on') {
    state = true;
  } else if (
    ariaPressed === 'false' ||
    ariaChecked === 'false' ||
    dataState === 'unchecked' ||
    dataState === 'off'
  ) {
    state = false;
  }
  try {
    if (el instanceof HTMLInputElement && el.type === 'checkbox') state = el.checked;
  } catch {
    // ignore
  }
  if (mentionsDark && !mentionsLight) return { dark: true, state };
  if (mentionsLight && !mentionsDark) return { dark: false, state };
  return null;
}

function isNativeThemeControl(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  let el: Element | null = null;
  try {
    const candidate = target as Element;
    if (typeof candidate.closest === 'function') el = candidate;
  } catch {
    return false;
  }
  if (!el) return false;
  let interactive: Element | null = null;
  try {
    interactive = el.closest(NATIVE_THEME_CONTROL_SELECTOR);
  } catch {
    return false;
  }
  if (!interactive) return false;
  const parts = [
    interactive.id,
    String(interactive.className || ''),
    interactive.getAttribute('aria-label'),
    interactive.getAttribute('title'),
    interactive.getAttribute('name'),
    interactive.getAttribute('data-theme'),
  ];
  for (const part of parts) {
    if (part && NATIVE_THEME_CONTROL_RE.test(part)) return true;
  }
  return false;
}

function syncThemeControls(
  document: Document,
  view: Window,
  theme: SiteTheme,
  clicked: WeakMap<Element, { theme: SiteTheme; count: number }>,
): boolean {
  let controls: Element[] = [];
  try {
    controls = Array.from(document.querySelectorAll(THEME_CONTROL_SELECTOR));
  } catch {
    return false;
  }
  const direct: Element[] = [];
  let toggle: Element | null = null;
  for (const el of controls) {
    const intent = controlIntent(el);
    if (!intent) continue;
    const matchesTarget = intent.dark === (theme === 'dark');
    if (matchesTarget && intent.state !== true) {
      direct.push(el);
    } else if (!matchesTarget && intent.state === true && toggle === null) {
      toggle = el;
    }
  }
  const candidates = direct.length > 0 ? direct : toggle ? [toggle] : [];
  let tried = 0;
  for (const el of candidates) {
    if (tried >= 3) break;
    const prior = clicked.get(el);
    const count = prior && prior.theme === theme ? prior.count : 0;
    if (count >= 3) continue;
    clicked.set(el, { theme, count: count + 1 });
    tried += 1;
    try {
      if (typeof (el as HTMLElement).click === 'function') (el as HTMLElement).click();
    } catch {
      // A failing control must not block other theme mechanisms.
    }
  }
  return tried > 0;
}

function syncThemeAttributeElements(document: Document, theme: SiteTheme): boolean {
  let elements: Element[] = [];
  try {
    elements = Array.from(document.querySelectorAll(THEME_ATTR_SELECTOR));
  } catch {
    return false;
  }
  let changed = false;
  for (const el of elements) {
    if (el === document.documentElement || el === document.body) continue;
    for (const attr of Array.from(el.attributes)) {
      if (!isThemeAttributeName(attr.name)) continue;
      if (applyAttribute(el, attr, theme)) changed = true;
    }
  }
  return changed;
}

function isDarkThemeClassToken(token: string): boolean {
  if (!token || token.length > 32) return false;
  if (!/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/.test(token)) return false;
  const parts = token.split(/[-_]/);
  if (parts.some((part) => LIGHT_WORDS.has(part))) return false;
  return parts.some((part) => DARK_WORDS.has(part));
}

function collectDarkClassTokensFromSelector(selector: string, found: Set<string>): void {
  for (const part of selector.split(',')) {
    if (found.size >= 8) return;
    const first = part.trim().split(/[\s>+~]/)[0] ?? '';
    if (!first) continue;
    if (!/^(?:html|body)\b/i.test(first)) continue;
    const tokens = first.match(/\.[A-Za-z_][\w-]*/g) ?? [];
    for (const raw of tokens) {
      const token = raw.slice(1);
      if (!isDarkThemeClassToken(token)) continue;
      found.add(token);
    }
  }
}

function collectDarkClassTokensFromRules(rules: CSSRuleList, found: Set<string>): void {
  for (const rule of Array.from(rules)) {
    if (found.size >= 12) return;
    const styleRule = rule as CSSStyleRule;
    if (typeof styleRule.selectorText === 'string' && styleRule.selectorText) {
      collectDarkClassTokensFromSelector(styleRule.selectorText, found);
    }
    const grouping = rule as CSSGroupingRule;
    if (grouping.cssRules && grouping.cssRules.length > 0) {
      collectDarkClassTokensFromRules(grouping.cssRules, found);
    }
  }
}

function collectDarkClassTokensFromCssText(cssText: string, found: Set<string>): void {
  const ruleRe = /(?:^|[{}])([^{}]+)\{/g;
  for (const match of cssText.matchAll(ruleRe)) {
    if (found.size >= 8) return;
    const selector = (match[1] ?? '').trim();
    if (!selector || selector.startsWith('@')) continue;
    collectDarkClassTokensFromSelector(selector, found);
  }
}

function stylesheetLinks(document: Document, view: Window): string[] {
  const links: string[] = [];
  const seen = new Set<string>();
  let nodes: Element[] = [];
  try {
    nodes = Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'));
  } catch {
    return links;
  }
  for (const node of nodes) {
    const raw = node.getAttribute('href') || '';
    if (!raw) continue;
    try {
      const resolved = new URL(raw, view.location.href).href;
      if (!/^https?:/i.test(resolved) || seen.has(resolved)) continue;
      seen.add(resolved);
      links.push(resolved);
    } catch {
      // Skip malformed hrefs.
    }
  }
  return links;
}

async function discoverDarkClasses(
  document: Document,
  view: Window,
  isDisposed: () => boolean,
): Promise<string[]> {
  const found = new Set<string>();
  try {
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        collectDarkClassTokensFromRules(sheet.cssRules, found);
      } catch {
        // Cross-origin stylesheets cannot be read through CSSOM.
      }
    }
  } catch {
    // ignore
  }
  if (found.size > 0) return [...found];
  let protocol = '';
  try {
    protocol = view.location.protocol;
  } catch {
    protocol = '';
  }
  if (protocol !== 'http:' && protocol !== 'https:') return [];
  const links = stylesheetLinks(document, view);
  if (links.length === 0 || links.length > MAX_DISCOVERY_STYLESHEETS) return [];
  const fetchFn =
    typeof view.fetch === 'function' ? view.fetch.bind(view) : typeof fetch === 'function' ? fetch : null;
  if (!fetchFn) return [];
  let totalChars = 0;
  for (const link of links) {
    if (isDisposed()) return [];
    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      let timer: number | null = null;
      if (controller) {
        timer = view.setTimeout(() => controller.abort(), 4000);
      }
      let response: Response;
      try {
        response = await fetchFn(link, {
          credentials: 'omit',
          cache: 'force-cache',
          signal: controller?.signal,
        });
      } finally {
        if (timer !== null) view.clearTimeout(timer);
      }
      if (!response.ok) continue;
      const text = await response.text();
      if (totalChars + text.length > MAX_DISCOVERY_CSS_CHARS) continue;
      totalChars += text.length;
      collectDarkClassTokensFromCssText(text, found);
      if (found.size >= 12) break;
    } catch {
      // CSS discovery is best-effort; blocked fetches simply skip the site.
    }
  }
  return [...found];
}

export function applySiteThemeToDocument(document: Document, view: Window, theme: SiteTheme): boolean {
  let changed = false;
  const root = document.documentElement;
  if (root) {
    const elements: Element[] = [root];
    if (document.body && document.body !== root) elements.push(document.body);
    for (const el of elements) {
      for (const attr of Array.from(el.attributes)) {
        if (applyAttribute(el, attr, theme)) changed = true;
      }
      if (syncElementClasses(el, theme, true)) changed = true;
      if (syncInlineColorScheme(el, view, theme)) changed = true;
    }
    if (setBooleanAttribute(root, 'dark', theme === 'dark')) changed = true;
    if (syncRootAttributes(root, theme)) changed = true;
    if (syncThemeAttributeElements(document, theme)) changed = true;
    if (syncMetaColorScheme(document, theme)) changed = true;
  }
  try {
    if (syncStorage(view.localStorage, theme)) changed = true;
  } catch {
    // Storage access can throw for opaque origins.
  }
  try {
    if (syncStorage(view.sessionStorage, theme)) changed = true;
  } catch {
    // Ignore session storage restrictions.
  }
  if (syncCookies(document, view, theme)) changed = true;
  return changed;
}

interface CssColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseCssColor(raw: string): CssColor | null {
  const match = raw
    .trim()
    .match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+)(%)?)?\s*\)$/i);
  if (!match) return null;
  const alphaRaw = match[4];
  const alpha = alphaRaw === undefined ? 1 : Number(alphaRaw) / (match[5] === '%' ? 100 : 1);
  if (![match[1], match[2], match[3]].every((part) => Number.isFinite(Number(part)))) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: Number.isFinite(alpha) ? alpha : 1,
  };
}

function relativeLuminance(color: CssColor): number {
  const channel = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

export function colorContrastRatio(foreground: string, background: string): number | null {
  const fg = parseCssColor(foreground);
  const bg = parseCssColor(background);
  if (!fg || !bg || fg.a < 0.5 || bg.a < 0.5) return null;
  const lighter = Math.max(relativeLuminance(fg), relativeLuminance(bg));
  const darker = Math.min(relativeLuminance(fg), relativeLuminance(bg));
  return (lighter + 0.05) / (darker + 0.05);
}

interface EffectiveBackground {
  element: HTMLElement;
  color: CssColor;
}

function effectiveBackgroundInfo(el: Element, view: Window): EffectiveBackground | null {
  let current: Element | null = el;
  for (let depth = 0; current && depth < 8; depth += 1) {
    let style: CSSStyleDeclaration;
    try {
      style = view.getComputedStyle(current);
    } catch {
      return null;
    }
    if (style.backgroundImage && style.backgroundImage !== 'none') return null;
    const bg = parseCssColor(style.backgroundColor);
    if (bg && bg.a >= 0.5) {
      const target = current as HTMLElement;
      if (!target.style) return null;
      return { element: target, color: bg };
    }
    current = current.parentElement;
  }
  return null;
}

function effectiveBackground(el: Element, view: Window): CssColor | null {
  return effectiveBackgroundInfo(el, view)?.color ?? null;
}

function hasSevereContrastIssue(document: Document, view: Window): boolean {
  if (typeof document.createTreeWalker !== 'function' || !document.body) return false;
  let walker: TreeWalker;
  try {
    walker = document.createTreeWalker(document.body, 1);
  } catch {
    return false;
  }
  let checked = 0;
  let issues = 0;
  let severe = 0;
  let viewportWidth = 0;
  let viewportHeight = 0;
  try {
    viewportWidth = Number(view.innerWidth) || 0;
    viewportHeight = Number(view.innerHeight) || 0;
  } catch {
    // Viewport hooks are optional in non-browser documents.
  }
  let node = walker.nextNode();
  while (node && checked < 2000) {
    const el = node as Element;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'PATH') {
      node = walker.nextNode();
      continue;
    }
    const isField = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    let hasDirectText = false;
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3 && (child.textContent || '').trim().length > 0) {
        hasDirectText = true;
        break;
      }
    }
    if (!isField && !hasDirectText) {
      node = walker.nextNode();
      continue;
    }
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['hidden', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(type)) {
        node = walker.nextNode();
        continue;
      }
    }
    if (el.getAttribute('aria-hidden') === 'true' || (el as HTMLInputElement).disabled === true) {
      node = walker.nextNode();
      continue;
    }
    let rect: DOMRect;
    try {
      rect = el.getBoundingClientRect();
    } catch {
      node = walker.nextNode();
      continue;
    }
    if (rect.width < 4 || rect.height < 4) {
      node = walker.nextNode();
      continue;
    }
    if (
      viewportWidth > 0 &&
      viewportHeight > 0 &&
      (rect.bottom <= 0 || rect.top >= viewportHeight || rect.right <= 0 || rect.left >= viewportWidth)
    ) {
      node = walker.nextNode();
      continue;
    }
    let style: CSSStyleDeclaration;
    try {
      style = view.getComputedStyle(el);
    } catch {
      node = walker.nextNode();
      continue;
    }
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.2) {
      node = walker.nextNode();
      continue;
    }
    checked += 1;
    const fg = parseCssColor(style.color);
    const bg = effectiveBackground(el, view);
    if (fg && bg && fg.a >= 0.5) {
      const lighter = Math.max(relativeLuminance(fg), relativeLuminance(bg));
      const darker = Math.min(relativeLuminance(fg), relativeLuminance(bg));
      const ratio = (lighter + 0.05) / (darker + 0.05);
      if (ratio < 1.8) {
        issues += 1;
        if (ratio < 1.25) severe += 1;
        if (issues >= 3 || (severe >= 1 && issues >= 2)) return true;
      }
    }
    node = walker.nextNode();
  }
  return issues >= 2;
}

interface ContrastInlineRepair {
  element: HTMLElement;
  property: string;
  previousValue: string;
  previousPriority: string;
}

function recordInlineRepair(
  el: Element,
  property: string,
  value: string,
  repairs: ContrastInlineRepair[],
): void {
  const target = el as HTMLElement;
  if (!target.style) return;
  for (const repair of repairs) {
    if (repair.element === target && repair.property === property) return;
  }
  const previousValue = target.style.getPropertyValue(property);
  const previousPriority = target.style.getPropertyPriority(property);
  if (previousValue === value && previousPriority === 'important') return;
  try {
    target.style.setProperty(property, value, 'important');
    repairs.push({ element: target, property, previousValue, previousPriority });
  } catch {
    // Ignore elements that reject inline style changes.
  }
}

function restoreInlineRepairs(repairs: ContrastInlineRepair[]): void {
  for (let index = repairs.length - 1; index >= 0; index -= 1) {
    const repair = repairs[index]!;
    try {
      if (repair.previousValue) {
        repair.element.style.setProperty(repair.property, repair.previousValue, repair.previousPriority);
      } else {
        repair.element.style.removeProperty(repair.property);
      }
    } catch {
      // ignore
    }
  }
}

function repairDarkContrastIssues(document: Document, view: Window): ContrastInlineRepair[] {
  const repairs: ContrastInlineRepair[] = [];
  if (typeof document.createTreeWalker !== 'function' || !document.body) return repairs;
  let walker: TreeWalker;
  try {
    walker = document.createTreeWalker(document.body, 1);
  } catch {
    return repairs;
  }
  let viewportWidth = 0;
  let viewportHeight = 0;
  try {
    viewportWidth = Number(view.innerWidth) || 0;
    viewportHeight = Number(view.innerHeight) || 0;
  } catch {
    // ignore
  }
  let checked = 0;
  let node = walker.nextNode();
  while (node && checked < 2000 && repairs.length < 24) {
    const el = node as Element;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'PATH') {
      node = walker.nextNode();
      continue;
    }
    const isField = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    let hasDirectText = false;
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3 && (child.textContent || '').trim().length > 0) {
        hasDirectText = true;
        break;
      }
    }
    if (!isField && !hasDirectText) {
      node = walker.nextNode();
      continue;
    }
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['hidden', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(type)) {
        node = walker.nextNode();
        continue;
      }
    }
    if (el.getAttribute('aria-hidden') === 'true' || (el as HTMLInputElement).disabled === true) {
      node = walker.nextNode();
      continue;
    }
    let rect: DOMRect;
    try {
      rect = el.getBoundingClientRect();
    } catch {
      node = walker.nextNode();
      continue;
    }
    if (rect.width < 4 || rect.height < 4) {
      node = walker.nextNode();
      continue;
    }
    if (
      viewportWidth > 0 &&
      viewportHeight > 0 &&
      (rect.bottom <= 0 || rect.top >= viewportHeight || rect.right <= 0 || rect.left >= viewportWidth)
    ) {
      node = walker.nextNode();
      continue;
    }
    let style: CSSStyleDeclaration;
    try {
      style = view.getComputedStyle(el);
    } catch {
      node = walker.nextNode();
      continue;
    }
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.2) {
      node = walker.nextNode();
      continue;
    }
    checked += 1;
    const fg = parseCssColor(style.color);
    const bgInfo = effectiveBackgroundInfo(el, view);
    if (fg && bgInfo && fg.a >= 0.5) {
      const lighter = Math.max(relativeLuminance(fg), relativeLuminance(bgInfo.color));
      const darker = Math.min(relativeLuminance(fg), relativeLuminance(bgInfo.color));
      const ratio = (lighter + 0.05) / (darker + 0.05);
      if (ratio < 1.8) {
        const bgLuminance = relativeLuminance(bgInfo.color);
        const fgLuminance = relativeLuminance(fg);
        if (bgLuminance > 0.5 && fgLuminance > 0.35) {
          recordInlineRepair(bgInfo.element, 'background-color', '#18181b', repairs);
        } else if (bgLuminance < 0.35 && fgLuminance < 0.35) {
          recordInlineRepair(el, 'color', '#f5f5f5', repairs);
        } else if (bgLuminance > 0.5) {
          recordInlineRepair(el, 'color', '#141416', repairs);
        } else {
          recordInlineRepair(el, 'color', '#f5f5f5', repairs);
        }
      }
    }
    node = walker.nextNode();
  }
  return repairs;
}

export interface SiteThemeController {
  setTheme(theme: SiteTheme): void;
  dispose(): void;
}

function isBingHost(host: string): boolean {
  const lower = host.toLowerCase();
  return lower === 'bing.com' || lower.endsWith('.bing.com');
}

function readCookieValue(document: Document, name: string): string | null {
  let raw = '';
  try {
    raw = document.cookie || '';
  } catch {
    return null;
  }
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

function patchCompoundCookie(
  raw: string,
  updates: ReadonlyArray<readonly [string, string]>,
): { value: string; changed: boolean } {
  const pairs = new Map<string, string>();
  const order: string[] = [];
  for (const part of raw.split('&')) {
    if (!part) continue;
    const index = part.indexOf('=');
    const key = index < 0 ? part : part.slice(0, index);
    const value = index < 0 ? '' : part.slice(index + 1);
    if (!pairs.has(key)) order.push(key);
    pairs.set(key, value);
  }
  let changed = false;
  for (const [key, value] of updates) {
    if (pairs.get(key) === value) continue;
    if (!pairs.has(key)) order.push(key);
    pairs.set(key, value);
    changed = true;
  }
  return {
    value: order.map((key) => `${key}=${pairs.get(key) ?? ''}`).join('&'),
    changed,
  };
}

const GMAIL_THEME_IDS = { dark: 'basicblack', light: 'basicwhite' } as const;
const GMAIL_SYNC_KEY = '__zp_gmail_theme_synced';
const GMAIL_AUTOMATION_CLASS = 'zp-gmail-theme-concealed';
const GMAIL_BUSY_ATTR = 'data-zp-gmail-theme-busy';
const GMAIL_SETTINGS_NAMES = /^(?:Settings|设置|設定|Einstellungen|Setări|Paramètres|Configuración)(?:\s|$)/i;
const GMAIL_GALLERY_NAMES =
  /^(?:View all|See all|查看全部|查看所有|全部主题|更多主题|Alle ansehen|Vezi toate|Vedeți toate|Voir tout|Ver todo)(?:\s|$)/i;
const GMAIL_SAVE_NAMES =
  /^(?:Save(?: changes)?|保存|儲存|Speichern|Salvează|Salvați|Enregistrer|Guardar)(?:\s|$)/i;

function isGmailHost(host: string): boolean {
  return host.toLowerCase() === 'mail.google.com';
}

function isKnownLightFallbackPage(host: string, pathname: string): boolean {
  const lowerHost = host.toLowerCase();
  const path = pathname.toLowerCase();
  if (lowerHost === 'zhuanlan.zhihu.com') return true;
  return (
    (lowerHost === 'www.zhihu.com' || lowerHost === 'zhihu.com') &&
    (path === '/signin' || path.startsWith('/signin/'))
  );
}

function readThemeStorage(storage: Storage | undefined, key: string): SiteTheme | null {
  try {
    const raw = storage?.getItem(key);
    return raw === 'light' || raw === 'dark' ? raw : null;
  } catch {
    return null;
  }
}

function gmailAccessibleText(el: Element): string {
  return [
    el.textContent,
    el.getAttribute('aria-label'),
    el.getAttribute('data-tooltip'),
    el.getAttribute('title'),
  ]
    .filter((item): item is string => typeof item === 'string' && item.length > 0)
    .join(' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function gmailIsUsable(el: Element | null, view: Window): el is Element {
  if (!el) return false;
  if ((el as HTMLButtonElement).disabled === true) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  try {
    const style = view.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    if (rect && rect.width === 0 && rect.height === 0) return false;
  } catch {
    // Layoutless test documents may not provide geometry.
  }
  return true;
}

function gmailFindSettingsLauncher(document: Document, view: Window): Element | null {
  const selectors = [
    '[role="button"][aria-label="Settings"]',
    '[role="button"][aria-label="设置"]',
    '[role="button"][aria-label="設定"]',
    '[aria-label="Settings"]',
    '[aria-label="设置"]',
    '[aria-label="設定"]',
    '[data-tooltip="Settings"] [role="button"]',
    '[data-tooltip="设置"] [role="button"]',
  ];
  for (const selector of selectors) {
    let found: Element | null = null;
    try {
      found = document.querySelector(selector);
    } catch {
      found = null;
    }
    if (gmailIsUsable(found, view)) return found;
  }
  let candidates: Element[] = [];
  try {
    candidates = Array.from(document.querySelectorAll('button, a[role="button"], [role="button"]'));
  } catch {
    return null;
  }
  for (const candidate of candidates) {
    if (!gmailIsUsable(candidate, view)) continue;
    if (GMAIL_SETTINGS_NAMES.test(gmailAccessibleText(candidate))) return candidate;
  }
  return null;
}

function gmailActivationTarget(el: Element): Element {
  try {
    return el.closest('button, [role="button"], [role="radio"], [role="option"], [tabindex]') || el;
  } catch {
    return el;
  }
}

function gmailClickControl(el: Element): boolean {
  const target = gmailActivationTarget(el) as HTMLElement;
  if (!target || typeof target.click !== 'function') return false;
  target.click();
  return true;
}

function gmailFindThemeChoice(document: Document, view: Window, themeId: string): Element | null {
  const selectors = [`[data-theme-id="${themeId}"]`];
  if (themeId === GMAIL_THEME_IDS.dark) {
    selectors.push(`img[src*="/themes/${themeId}/"]`);
  }
  let elements: Element[] = [];
  try {
    elements = Array.from(document.querySelectorAll(selectors.join(', ')));
  } catch {
    return null;
  }
  for (const element of elements) {
    if (gmailIsUsable(element, view)) return element;
  }
  return null;
}

function gmailFindNamedAction(
  root: ParentNode,
  view: Window,
  names: RegExp,
  exclude: Element | null = null,
): Element | null {
  let elements: Element[] = [];
  try {
    elements = Array.from(root.querySelectorAll('button, [role="button"]'));
  } catch {
    return null;
  }
  for (const element of elements) {
    if (exclude && element === exclude) continue;
    if (!gmailIsUsable(element, view)) continue;
    if (names.test(gmailAccessibleText(element))) return element;
  }
  return null;
}

function gmailFindGalleryAction(document: Document, view: Window, defaultChoice: Element): Element | null {
  const defaultTarget = gmailActivationTarget(defaultChoice);
  let section: Element | null = null;
  try {
    section = defaultChoice.closest('[role="group"]') || defaultChoice.parentElement;
  } catch {
    section = defaultChoice.parentElement;
  }
  for (let depth = 0; section && depth < 4; depth += 1) {
    const named = gmailFindNamedAction(section, view, GMAIL_GALLERY_NAMES, defaultTarget);
    if (named) return named;
    let actions: Element[] = [];
    try {
      actions = Array.from(section.querySelectorAll('button, [role="button"]'));
    } catch {
      actions = [];
    }
    for (const action of actions) {
      if (action === defaultTarget) continue;
      try {
        if (action.contains(defaultChoice)) continue;
      } catch {
        // ignore
      }
      if (gmailIsUsable(action, view)) return action;
    }
    section = section.parentElement;
  }
  return gmailFindNamedAction(document, view, GMAIL_GALLERY_NAMES);
}

function gmailFindSaveAction(dialog: ParentNode, view: Window): Element | null {
  const named = gmailFindNamedAction(dialog, view, GMAIL_SAVE_NAMES);
  if (named) return named;
  let actions: Element[] = [];
  try {
    actions = Array.from(dialog.querySelectorAll('button, [role="button"]')).filter((element) =>
      gmailIsUsable(element, view),
    );
  } catch {
    return null;
  }
  return actions.length > 1 ? actions[actions.length - 1]! : null;
}

function gmailConcealSurface(el: Element, concealed: Set<Element>): void {
  let container: Element | null = null;
  try {
    container = el.closest('[role="dialog"], [role="menu"]');
  } catch {
    container = null;
  }
  if (!container) return;
  let surface: Element = container;
  try {
    if (container.matches('[role="menu"]') && container.parentElement) {
      surface = container.parentElement;
    }
    surface.classList.add(GMAIL_AUTOMATION_CLASS);
    concealed.add(surface);
  } catch {
    // ignore
  }
}

function gmailEnsureAutomationStyle(document: Document): void {
  try {
    if (document.getElementById('__zp_gmail_theme_style')) return;
    const style = document.createElement('style');
    style.id = '__zp_gmail_theme_style';
    style.textContent = `.${GMAIL_AUTOMATION_CLASS}{opacity:0!important;pointer-events:none!important}`;
    (document.head || document.documentElement)?.appendChild(style);
  } catch {
    // Styling is best-effort; automation still works without concealment.
  }
}

function gmailWaitFor(
  view: Window,
  locate: () => Element | null,
  timeoutMs: number,
  isDisposed: () => boolean,
): Promise<Element | null> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const poll = (): void => {
      if (isDisposed()) {
        resolve(null);
        return;
      }
      let found: Element | null = null;
      try {
        found = locate();
      } catch {
        found = null;
      }
      if (found) {
        resolve(found);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(null);
        return;
      }
      try {
        view.setTimeout(poll, 80);
      } catch {
        resolve(null);
      }
    };
    poll();
  });
}

function gmailWaitRender(view: Window): Promise<void> {
  return new Promise((resolve) => {
    try {
      view.setTimeout(resolve, 40);
    } catch {
      resolve();
    }
  });
}

async function gmailPerformNativeThemeSwitch(
  document: Document,
  view: Window,
  targetTheme: SiteTheme,
  isDisposed: () => boolean,
): Promise<boolean> {
  const settings = await gmailWaitFor(
    view,
    () => gmailFindSettingsLauncher(document, view),
    8000,
    isDisposed,
  );
  if (!settings || isDisposed()) return false;
  if (settings.getAttribute('aria-expanded') === 'true') return false;
  let themeDialogOpen = false;
  try {
    themeDialogOpen = Array.from(document.querySelectorAll('[role="dialog"] [data-theme-id]')).some(
      (element) => gmailIsUsable(element, view),
    );
  } catch {
    themeDialogOpen = false;
  }
  if (themeDialogOpen) return false;
  const previouslyFocused = document.activeElement;
  const concealed = new Set<Element>();
  gmailEnsureAutomationStyle(document);
  try {
    document.documentElement?.setAttribute(GMAIL_BUSY_ATTR, '');
    if (!gmailClickControl(settings)) return false;
    const lightChoice = await gmailWaitFor(
      view,
      () => gmailFindThemeChoice(document, view, GMAIL_THEME_IDS.light),
      8000,
      isDisposed,
    );
    if (!lightChoice) return false;
    gmailConcealSurface(lightChoice, concealed);
    if (targetTheme === 'light') {
      if (!gmailClickControl(lightChoice)) return false;
      await gmailWaitRender(view);
      return true;
    }
    const galleryAction = await gmailWaitFor(
      view,
      () =>
        lightChoice.isConnected
          ? gmailFindGalleryAction(document, view, lightChoice)
          : gmailFindNamedAction(document, view, GMAIL_GALLERY_NAMES),
      6000,
      isDisposed,
    );
    if (!galleryAction) return false;
    gmailConcealSurface(galleryAction, concealed);
    if (!gmailClickControl(galleryAction)) return false;
    const darkChoice = await gmailWaitFor(
      view,
      () => gmailFindThemeChoice(document, view, GMAIL_THEME_IDS.dark),
      8000,
      isDisposed,
    );
    if (!darkChoice) return false;
    gmailConcealSurface(darkChoice, concealed);
    let dialog: ParentNode = document;
    try {
      dialog = darkChoice.closest('[role="dialog"]') || document;
    } catch {
      dialog = document;
    }
    if (!gmailClickControl(darkChoice)) return false;
    const saveAction = await gmailWaitFor(view, () => gmailFindSaveAction(dialog, view), 5000, isDisposed);
    if (!saveAction) return false;
    gmailConcealSurface(saveAction, concealed);
    if (!gmailClickControl(saveAction)) return false;
    await gmailWaitRender(view);
    return true;
  } finally {
    for (const surface of concealed) {
      try {
        surface.classList.remove(GMAIL_AUTOMATION_CLASS);
      } catch {
        // ignore
      }
    }
    document.documentElement?.removeAttribute(GMAIL_BUSY_ATTR);
    try {
      if (settings.getAttribute('aria-expanded') === 'true') gmailClickControl(settings);
    } catch {
      // ignore
    }
    if (previouslyFocused && typeof (previouslyFocused as HTMLElement).focus === 'function') {
      try {
        (previouslyFocused as HTMLElement).focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
  }
}

function installGmailThemeSync(
  document: Document,
  view: Window,
  initialTheme?: SiteTheme | null,
): SiteThemeController {
  let theme: SiteTheme | null = initialTheme ?? null;
  let disposed = false;
  let running = false;
  let pendingTheme: SiteTheme | null = null;
  let overrideTheme: SiteTheme | null = readThemeStorage(view.sessionStorage, SITE_THEME_OVERRIDE_KEY);
  let syncedTheme: SiteTheme | null = readThemeStorage(view.localStorage, GMAIL_SYNC_KEY);

  const clearOverride = (): void => {
    overrideTheme = null;
    try {
      view.sessionStorage.removeItem(SITE_THEME_OVERRIDE_KEY);
    } catch {
      // ignore
    }
  };

  const refreshScrollbar = (directTheme?: SiteTheme | null): void => {
    if (disposed || !theme) return;
    const fallback = directTheme ?? theme;
    const update = (): void => {
      if (disposed) return;
      if (directTheme) applyScrollbarColorScheme(document, directTheme);
      else syncScrollbarTheme(document, view, fallback);
    };
    update();
    try {
      view.setTimeout(update, 150);
      view.setTimeout(update, 700);
    } catch {
      // ignore
    }
  };

  const onUserThemeClick = (event: Event): void => {
    if (disposed || !theme) return;
    let trusted = false;
    try {
      trusted = event.isTrusted === true;
    } catch {
      trusted = false;
    }
    if (!trusted) return;
    let target: Element | null = null;
    try {
      const candidate = event.target as Element | null;
      if (candidate && typeof candidate.closest === 'function') target = candidate;
    } catch {
      target = null;
    }
    if (!target) return;
    let themeControl: Element | null = null;
    try {
      themeControl = target.closest('[data-theme-id], img[src*="/themes/"]');
    } catch {
      themeControl = null;
    }
    if (!themeControl) return;
    overrideTheme = theme;
    try {
      view.sessionStorage.setItem(SITE_THEME_OVERRIDE_KEY, theme);
    } catch {
      // ignore
    }
    try {
      view.localStorage.removeItem(GMAIL_SYNC_KEY);
    } catch {
      // ignore
    }
    syncedTheme = null;
    refreshScrollbar();
  };

  const maybeSync = (): void => {
    if (disposed || !theme) return;
    if (overrideTheme && overrideTheme !== theme) clearOverride();
    if (overrideTheme === theme) return;
    if (syncedTheme === theme) {
      refreshScrollbar(theme);
      return;
    }
    pendingTheme = theme;
    if (running) return;
    running = true;
    void (async () => {
      try {
        while (pendingTheme && !disposed) {
          const target = pendingTheme;
          pendingTheme = null;
          if (overrideTheme === target) continue;
          if (syncedTheme === target) continue;
          const ok = await gmailPerformNativeThemeSwitch(document, view, target, () => disposed);
          if (disposed) break;
          if (ok) {
            syncedTheme = target;
            try {
              view.localStorage.setItem(GMAIL_SYNC_KEY, target);
            } catch {
              // ignore
            }
            refreshScrollbar(target);
          }
        }
      } finally {
        running = false;
        if (pendingTheme && !disposed) maybeSync();
      }
    })();
  };

  const onReady = (): void => {
    maybeSync();
    refreshScrollbar();
  };

  try {
    document.addEventListener('click', onUserThemeClick, true);
    document.addEventListener('DOMContentLoaded', onReady, { once: true });
    view.addEventListener('load', onReady, { once: true });
    view.addEventListener('pageshow', onReady);
  } catch {
    // Optional DOM events.
  }
  if (document.readyState !== 'loading') {
    try {
      view.setTimeout(onReady, 300);
    } catch {
      onReady();
    }
  }

  const controller: SiteThemeController = {
    setTheme(next: SiteTheme): void {
      if (disposed) return;
      if (overrideTheme && overrideTheme !== next) clearOverride();
      theme = next;
      if (overrideTheme === theme) return;
      maybeSync();
    },
    dispose(): void {
      disposed = true;
      try {
        document.removeEventListener('click', onUserThemeClick, true);
        document.removeEventListener('DOMContentLoaded', onReady);
        view.removeEventListener('load', onReady);
        view.removeEventListener('pageshow', onReady);
      } catch {
        // ignore
      }
    },
  };
  if (theme) controller.setTheme(theme);
  return controller;
}

/**
 * Bing keeps its theme in a compound SRCHHPGUSR cookie and renders the
 * matching markup server-side. Editing DOM classes under that state leaves
 * the page's transition overlays on top, so set WEBTHEME/PREFCOL and reload
 * once instead.
 */
function installBingThemeSync(
  document: Document,
  view: Window,
  initialTheme?: SiteTheme | null,
): SiteThemeController {
  let theme: SiteTheme | null = initialTheme ?? null;
  let disposed = false;
  let applying = false;
  const guardKey = '__zp_bing_theme_reload';

  const refreshScrollbar = (): void => {
    if (disposed || !theme) return;
    applyScrollbarColorScheme(document, theme);
  };

  const apply = (): void => {
    if (disposed || !theme || applying) return;
    applying = true;
    try {
      const raw = readCookieValue(document, 'SRCHHPGUSR') ?? '';
      const desired = theme === 'dark' ? '1' : '0';
      const patched = patchCompoundCookie(raw, [
        ['WEBTHEME', desired],
        ['PREFCOL', desired],
      ]);
      if (!patched.changed) {
        try {
          view.sessionStorage.removeItem(guardKey);
        } catch {
          // ignore
        }
        refreshScrollbar();
        return;
      }
      let pending: string | null = null;
      try {
        pending = view.sessionStorage.getItem(guardKey);
      } catch {
        pending = null;
      }
      const cookie = `SRCHHPGUSR=${patched.value}; path=/; domain=.bing.com; SameSite=Lax${
        view.location.protocol === 'https:' ? '; Secure' : ''
      }`;
      try {
        document.cookie = cookie;
      } catch {
        return;
      }
      if (pending === theme) {
        try {
          view.sessionStorage.removeItem(guardKey);
        } catch {
          // ignore
        }
        return;
      }
      try {
        view.sessionStorage.setItem(guardKey, theme);
      } catch {
        // The reload guard is best-effort.
      }
      try {
        view.location.reload();
      } catch {
        // A reload failure leaves the cookie set for the next navigation.
      }
    } finally {
      applying = false;
    }
  };

  const controller: SiteThemeController = {
    setTheme(next: SiteTheme): void {
      theme = next;
      if (disposed) return;
      try {
        if (document.readyState === 'loading') return;
      } catch {
        // ignore
      }
      apply();
    },
    dispose(): void {
      disposed = true;
    },
  };
  try {
    if (theme && document.readyState === 'loading') {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          apply();
          refreshScrollbar();
        },
        { once: true },
      );
    } else if (theme) {
      apply();
      refreshScrollbar();
    }
    view.setTimeout(refreshScrollbar, 600);
  } catch {
    // ignore
  }
  return controller;
}

export function installSiteThemeSync(
  document: Document,
  view: Window,
  initialTheme?: SiteTheme | null,
): SiteThemeController {
  let hostname = '';
  try {
    hostname = view.location.hostname;
  } catch {
    hostname = '';
  }
  if (isBingHost(hostname)) return installBingThemeSync(document, view, initialTheme);
  if (isGmailHost(hostname)) return installGmailThemeSync(document, view, initialTheme);
  let forcedLightPage = false;
  try {
    forcedLightPage = isKnownLightFallbackPage(hostname, String(view.location.pathname || ''));
  } catch {
    forcedLightPage = false;
  }
  let theme: SiteTheme | null = forcedLightPage ? 'light' : (initialTheme ?? null);
  let disposed = false;
  let applying = false;
  let darkRejected = false;
  let contrastChecked = false;
  let contrastRepairs: ContrastInlineRepair[] = [];
  let userOverrideTheme: SiteTheme | null = null;
  try {
    const stored = view.sessionStorage.getItem(SITE_THEME_OVERRIDE_KEY);
    if (stored === 'light' || stored === 'dark') userOverrideTheme = stored;
  } catch {
    // Session storage can be unavailable on opaque origins.
  }
  let contrastTimer: number | null = null;
  let scheduledTimer: number | null = null;
  let scheduledAt = Number.POSITIVE_INFINITY;
  let observer: MutationObserver | null = null;
  let treeObserver: MutationObserver | null = null;
  let treeObserved = false;
  let discoveredDarkClasses: string[] = [];
  let discoveryStarted = false;
  const observed = new Set<Element>();
  const clicked = new WeakMap<Element, { theme: SiteTheme; count: number }>();
  const timers = new Set<number>();

  const clearTimer = (timer: number): void => {
    timers.delete(timer);
    try {
      view.clearTimeout(timer);
    } catch {
      // ignore
    }
  };

  const clearUserOverride = (): void => {
    userOverrideTheme = null;
    try {
      view.sessionStorage.removeItem(SITE_THEME_OVERRIDE_KEY);
    } catch {
      // ignore
    }
  };

  const refreshScrollbarForTheme = (): void => {
    if (disposed || !theme) return;
    const fallback: SiteTheme = theme === 'dark' && darkRejected ? 'light' : theme;
    syncScrollbarTheme(document, view, fallback);
  };

  const scheduleScrollbarRefresh = (delays: number[]): void => {
    for (const delay of delays) {
      try {
        const timer = view.setTimeout(() => {
          timers.delete(timer);
          refreshScrollbarForTheme();
        }, delay);
        timers.add(timer);
      } catch {
        // ignore
      }
    }
  };

  const onUserThemeClick = (event: Event): void => {
    if (disposed || !theme) return;
    let trusted = false;
    try {
      trusted = event.isTrusted === true;
    } catch {
      trusted = false;
    }
    if (!trusted || !isNativeThemeControl(event.target)) return;
    if (contrastRepairs.length > 0) {
      restoreInlineRepairs(contrastRepairs);
      contrastRepairs = [];
    }
    userOverrideTheme = theme;
    try {
      view.sessionStorage.setItem(SITE_THEME_OVERRIDE_KEY, theme);
    } catch {
      // Ignore storage restrictions; the in-memory override still applies.
    }
    if (scheduledTimer !== null) {
      clearTimer(scheduledTimer);
      scheduledTimer = null;
      scheduledAt = Number.POSITIVE_INFINITY;
    }
    scheduleScrollbarRefresh([120, 500, 1300]);
  };

  const schedule = (delay = 0): void => {
    if (disposed) return;
    const target = Date.now() + delay;
    if (scheduledTimer !== null && scheduledAt <= target) return;
    if (scheduledTimer !== null) {
      clearTimer(scheduledTimer);
      scheduledTimer = null;
    }
    scheduledAt = target;
    const timer = view.setTimeout(() => {
      clearTimer(timer);
      if (scheduledTimer === timer) {
        scheduledTimer = null;
        scheduledAt = Number.POSITIVE_INFINITY;
      }
      run();
    }, delay);
    scheduledTimer = timer;
    timers.add(timer);
  };

  const observeTarget = (target: Element | null): void => {
    if (!observer || !target || observed.has(target)) return;
    observed.add(target);
    try {
      observer.observe(target, { attributes: true });
    } catch {
      observed.delete(target);
    }
  };

  const observeTree = (): void => {
    if (!treeObserver || treeObserved) return;
    const root = document.documentElement;
    if (!root) return;
    try {
      treeObserver.observe(root, {
        attributes: true,
        subtree: true,
        attributeFilter: THEME_OBSERVE_ATTRS,
      });
      treeObserved = true;
    } catch {
      treeObserved = false;
    }
  };

  const applyDiscoveredClasses = (activeTheme: SiteTheme): void => {
    if (discoveredDarkClasses.length === 0) return;
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      for (const token of discoveredDarkClasses) {
        try {
          if (activeTheme === 'dark') {
            if (!el.classList.contains(token)) el.classList.add(token);
          } else if (el.classList.contains(token)) {
            el.classList.remove(token);
          }
        } catch {
          // ignore
        }
      }
    }
  };

  const startDiscovery = (): void => {
    if (disposed || discoveryStarted) return;
    discoveryStarted = true;
    try {
      for (const el of Array.from(document.querySelectorAll(THEME_ATTR_SELECTOR))) {
        if (el !== document.documentElement && el !== document.body) return;
      }
    } catch {
      // Query failures simply skip class discovery.
    }
    void discoverDarkClasses(document, view, () => disposed)
      .then((tokens) => {
        if (disposed || tokens.length === 0) return;
        discoveredDarkClasses = tokens;
        run();
      })
      .catch(() => {
        // Theme discovery is best-effort.
      });
  };

  const scheduleContrastCheck = (): void => {
    if (
      disposed ||
      theme !== 'dark' ||
      darkRejected ||
      contrastChecked ||
      userOverrideTheme === theme ||
      contrastTimer !== null ||
      typeof document.createTreeWalker !== 'function'
    ) {
      return;
    }
    const timer = view.setTimeout(() => {
      timers.delete(timer);
      if (contrastTimer === timer) contrastTimer = null;
      if (disposed || theme !== 'dark' || darkRejected || contrastChecked) return;
      if (userOverrideTheme === theme) return;
      contrastChecked = true;
      let bad = false;
      try {
        bad = hasSevereContrastIssue(document, view);
      } catch {
        bad = false;
      }
      if (!bad) return;
      let repairs: ContrastInlineRepair[] = [];
      try {
        repairs = repairDarkContrastIssues(document, view);
      } catch {
        repairs = [];
      }
      if (repairs.length > 0) {
        let stillBad = true;
        try {
          stillBad = hasSevereContrastIssue(document, view);
        } catch {
          stillBad = true;
        }
        if (!stillBad) {
          contrastRepairs = repairs;
          return;
        }
        restoreInlineRepairs(repairs);
      }
      darkRejected = true;
      run();
    }, 900);
    contrastTimer = timer;
    timers.add(timer);
  };

  const run = (): void => {
    if (disposed || !theme || applying) return;
    if (userOverrideTheme) {
      if (userOverrideTheme === theme) {
        refreshScrollbarForTheme();
        return;
      }
      clearUserOverride();
    }
    applying = true;
    try {
      const activeTheme: SiteTheme = theme === 'dark' && darkRejected ? 'light' : theme;
      if (activeTheme !== 'dark' && contrastRepairs.length > 0) {
        restoreInlineRepairs(contrastRepairs);
        contrastRepairs = [];
      }
      const root = document.documentElement;
      const detected = root ? detectDocumentTheme(root, document.body, view) : null;
      applySiteThemeToDocument(document, view, activeTheme);
      applyDiscoveredClasses(activeTheme);
      syncScrollbarTheme(document, view, activeTheme);
      observeTarget(root);
      observeTarget(document.body);
      observeTree();
      if (detected !== activeTheme) syncThemeControls(document, view, activeTheme, clicked);
      if (activeTheme === 'dark') scheduleContrastCheck();
    } catch {
      // Theme sync is best-effort and must not break page scripts.
    } finally {
      applying = false;
      try {
        observer?.takeRecords();
        treeObserver?.takeRecords();
      } catch {
        // ignore
      }
    }
  };

  if (typeof MutationObserver === 'function') {
    try {
      observer = new MutationObserver(() => {
        if (disposed || applying) return;
        schedule(16);
      });
      treeObserver = new MutationObserver(() => {
        if (disposed || applying) return;
        schedule(16);
      });
      observeTarget(document.documentElement);
      observeTarget(document.body);
      if (!document.documentElement) {
        try {
          observer.observe(document, { childList: true });
        } catch {
          // ignore
        }
      }
    } catch {
      observer = null;
      treeObserver = null;
    }
  }

  const onReady = (): void => {
    schedule(0);
    schedule(250);
    schedule(1200);
    startDiscovery();
  };
  try {
    document.addEventListener('DOMContentLoaded', onReady, { once: true });
    document.addEventListener('click', onUserThemeClick, true);
    view.addEventListener('load', onReady, { once: true });
    view.addEventListener('pageshow', onReady);
    view.addEventListener('focus', onReady);
    view.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') schedule(0);
    });
    const media =
      typeof view.matchMedia === 'function' ? view.matchMedia('(prefers-color-scheme: dark)') : null;
    if (media) {
      const mediaListener = (): void => schedule(0);
      if (typeof media.addEventListener === 'function') media.addEventListener('change', mediaListener);
      else if (typeof media.addListener === 'function') media.addListener(mediaListener);
    }
  } catch {
    // Optional DOM events.
  }
  if (document.readyState !== 'loading') onReady();

  const controller: SiteThemeController = {
    setTheme(next: SiteTheme): void {
      if (disposed) return;
      const target = forcedLightPage ? 'light' : next;
      if (userOverrideTheme && userOverrideTheme !== target) clearUserOverride();
      if (target === 'dark' && theme !== 'dark') contrastChecked = false;
      theme = target;
      if (userOverrideTheme === theme) {
        refreshScrollbarForTheme();
        return;
      }
      run();
      schedule(100);
      scheduleScrollbarRefresh([350, 900, 1800]);
    },
    dispose(): void {
      disposed = true;
      if (contrastRepairs.length > 0) {
        restoreInlineRepairs(contrastRepairs);
        contrastRepairs = [];
      }
      try {
        document.removeEventListener('click', onUserThemeClick, true);
      } catch {
        // ignore
      }
      try {
        observer?.disconnect();
        treeObserver?.disconnect();
      } catch {
        // ignore
      }
      observer = null;
      treeObserver = null;
      observed.clear();
      discoveredDarkClasses = [];
      if (scheduledTimer !== null) {
        try {
          view.clearTimeout(scheduledTimer);
        } catch {
          // ignore
        }
      }
      scheduledTimer = null;
      scheduledAt = Number.POSITIVE_INFINITY;
      if (contrastTimer !== null) {
        timers.delete(contrastTimer);
      }
      contrastTimer = null;
      for (const timer of [...timers]) {
        try {
          view.clearTimeout(timer);
        } catch {
          // ignore
        }
      }
      timers.clear();
    },
  };
  if (theme) controller.setTheme(theme);
  return controller;
}
