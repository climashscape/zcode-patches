import { ENV_BROWSER_BOOTSTRAP_CHANNEL } from '../lib/bootstrap.js';
import { installTranslation } from '../lib/page-translation.js';
import { WEBAUTHN_SHIM_SCRIPT } from '../lib/webauthn-shim.js';
import {
  installSiteThemeSync,
  normalizeSiteTheme,
  type SiteTheme,
  type SiteThemeController,
} from '../lib/site-theme.js';
import { CAPABILITY_WORLD_ID, ENV_BROWSER_IPC } from './protocol.js';

export interface GuestPreloadWebFrameLike {
  executeJavaScript?(code: string): unknown;
  executeJavaScriptInIsolatedWorld?(
    worldId: number,
    scripts: Array<{ code: string }>,
    userGesture?: boolean,
  ): unknown;
  setIsolatedWorldInfo?(worldId: number, info: { name?: string }): unknown;
}

export interface GuestPreloadElectronLike {
  contextBridge: {
    exposeInMainWorld(key: string, api: unknown): void;
    exposeInIsolatedWorld?(worldId: number, key: string, api: unknown): void;
    executeInMainWorld?(details: { func: (...args: unknown[]) => unknown; args?: unknown[] }): unknown;
  };
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    sendSync?(channel: string, ...args: unknown[]): unknown;
    send?(channel: string, ...args: unknown[]): void;
    on?(channel: string, listener: (...args: unknown[]) => void): unknown;
  };
  webFrame?: GuestPreloadWebFrameLike;
}

export interface GuestPreloadHost {
  electron: GuestPreloadElectronLike;
  webFrame?: GuestPreloadWebFrameLike;
}

function extractScriptList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

/** Bootstrap scripts split by target world plus the browser theme for the page. */
function extractBootstrapScripts(response: unknown): {
  scripts: string[];
  mainScripts: string[];
  siteTheme: SiteTheme | null;
  passkey: boolean;
} {
  if (Array.isArray(response)) {
    return { scripts: extractScriptList(response), mainScripts: [], siteTheme: null, passkey: false };
  }
  if (response && typeof response === 'object') {
    const record = response as {
      scripts?: unknown;
      mainScripts?: unknown;
      siteTheme?: unknown;
      passkey?: unknown;
    };
    return {
      scripts: extractScriptList(record.scripts),
      mainScripts: extractScriptList(record.mainScripts),
      siteTheme: normalizeSiteTheme(record.siteTheme),
      passkey: record.passkey === true,
    };
  }
  return { scripts: [], mainScripts: [], siteTheme: null, passkey: false };
}

function isTopFrame(): boolean {
  try {
    if (typeof window === 'undefined' || !window) return true;
    return window.top === window;
  } catch {
    return true;
  }
}

/** Read the current page URL without assuming a DOM global exists in tests. */
function currentLocationHref(): string {
  try {
    if (typeof location === 'undefined' || !location) return '';
    return typeof location.href === 'string' ? location.href : '';
  } catch {
    return '';
  }
}

function isUsableBootstrapUrl(url: string): boolean {
  const trimmed = url.trim();
  return trimmed.length > 0 && trimmed.toLowerCase() !== 'about:blank';
}

/**
 * Bilibili live pages start their P2P/WebRTC player on load; with the clustered
 * STUN hostnames unreachable, Chromium opens hundreds of UDP sockets in a burst
 * and stalls the whole machine's network. The HLS fallback streams fine, so
 * disable the WebRTC constructors only on those live pages before site scripts
 * run.
 */
export function shouldDisableGuestWebRtc(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/\.$/u, '');
    return host === 'live.bilibili.com' || host.endsWith('.live.bilibili.com');
  } catch {
    return false;
  }
}

const DISABLE_GUEST_WEBRTC_SCRIPT =
  "(() => { for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) { try { if (delete globalThis[name]) continue; } catch {} try { Object.defineProperty(globalThis, name, { value: undefined, configurable: true, writable: true }); } catch {} } })();";

interface AutofillEntry {
  id: string;
  origin: string;
  username: string;
  password: string;
}

function parseAutofillResponse(raw: unknown): {
  ok?: boolean;
  unlocked?: boolean;
  entries?: AutofillEntry[];
} {
  if (!raw || typeof raw !== 'object') return {};
  const record = raw as Record<string, unknown>;
  const entries = Array.isArray(record.entries)
    ? record.entries.filter((item): item is AutofillEntry => {
        if (!item || typeof item !== 'object') return false;
        const entry = item as Record<string, unknown>;
        return typeof entry.username === 'string' && typeof entry.password === 'string';
      })
    : [];
  return {
    ok: record.ok === true,
    unlocked: record.unlocked !== false,
    entries,
  };
}

function installPasswordAutofill(ipcRenderer: GuestPreloadElectronLike['ipcRenderer']): void {
  if (typeof document === 'undefined' || !document || typeof ipcRenderer.invoke !== 'function') return;
  let host: HTMLDivElement | null = null;
  let shadow: ShadowRoot | null = null;
  let button: HTMLButtonElement | null = null;
  let menu: HTMLDivElement | null = null;
  let activeField: HTMLInputElement | null = null;
  let requestSeq = 0;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let busy = false;
  let saveBox: HTMLDivElement | null = null;
  let saveTitle: HTMLDivElement | null = null;
  let saveDetail: HTMLDivElement | null = null;
  let saveNote: HTMLDivElement | null = null;
  let saveSaveBtn: HTMLButtonElement | null = null;
  let saveDismissBtn: HTMLButtonElement | null = null;
  let saveCandidate: { username: string; password: string } | null = null;
  let saveIsUpdate = false;
  let saveHideTimer: ReturnType<typeof setTimeout> | null = null;

  const isVisibleInput = (input: HTMLInputElement): boolean => {
    if (input.disabled || input.readOnly) return false;
    try {
      const style = window.getComputedStyle(input);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    } catch {
      // Visibility checks are best-effort on unusual pages.
    }
    try {
      if (
        typeof input.checkVisibility === 'function' &&
        !input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      ) {
        return false;
      }
    } catch {
      // Older engines may not accept the visibility options object.
    }
    if (typeof input.closest === 'function' && input.closest('[hidden], [aria-hidden="true"]')) return false;
    const rect = input.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 16) return false;
    if (
      rect.bottom <= 0 ||
      rect.right <= 0 ||
      rect.top >= window.innerHeight ||
      rect.left >= window.innerWidth
    ) {
      return false;
    }
    try {
      if (typeof document.elementFromPoint === 'function') {
        const x = Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
        const y = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
        const hit = document.elementFromPoint(x, y);
        if (hit && hit !== input && !input.contains(hit) && !(hit as Node).contains(input)) {
          return false;
        }
      }
    } catch {
      // Hit testing is best-effort; viewport checks above remain authoritative.
    }
    return true;
  };

  const findPasswordField = (): HTMLInputElement | null => {
    const list = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="password"]'));
    return list.find(isVisibleInput) ?? null;
  };

  const findUsernameField = (password: HTMLInputElement): HTMLInputElement | null => {
    let scope: ParentNode | null = password.form;
    if (!scope) {
      let node: Element | null = password.parentElement;
      for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
        if (node.querySelector('input:not([type="password"])')) {
          scope = node;
          break;
        }
      }
    }
    scope = scope ?? document;
    const inputs = Array.from(scope.querySelectorAll<HTMLInputElement>('input'));
    const passwordIndex = inputs.indexOf(password);
    let best: HTMLInputElement | null = null;
    let bestScore = -1;
    for (let index = 0; index < inputs.length; index += 1) {
      const input = inputs[index]!;
      if (input === password || input.disabled || input.readOnly || !isVisibleInput(input)) continue;
      const type = (input.getAttribute('type') || 'text').toLowerCase();
      if (!['text', 'email', 'tel', 'search'].includes(type)) continue;
      const hint = [
        input.name,
        input.id,
        input.getAttribute('autocomplete') || '',
        input.getAttribute('aria-label') || '',
      ]
        .join(' ')
        .toLowerCase();
      let score = passwordIndex > index ? Math.max(1, 8 - Math.min(7, passwordIndex - index)) : 0;
      if (hint.includes('user') || hint.includes('login') || hint.includes('account')) score += 4;
      if (hint.includes('mail')) score += 4;
      if (input.autocomplete === 'username' || input.autocomplete === 'email') score += 5;
      if (type === 'email') score += 2;
      if (input.value.trim()) score += 1;
      if (score > bestScore) {
        best = input;
        bestScore = score;
      }
    }
    return best;
  };

  const setInputValue = (input: HTMLInputElement, value: string): void => {
    try {
      const descriptor =
        typeof HTMLInputElement !== 'undefined'
          ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
          : undefined;
      if (descriptor && typeof descriptor.set === 'function') descriptor.set.call(input, value);
      else input.value = value;
    } catch {
      input.value = value;
    }
    try {
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } catch {
      // Synthetic events are best-effort.
    }
  };

  const closeMenu = (): void => {
    if (!menu || menu.hidden) return;
    menu.hidden = true;
  };

  let buttonVisible: boolean | null = null;
  // Inline display on the button overrides the UA [hidden] rule, so hide explicitly.
  const setButtonVisible = (visible: boolean): void => {
    if (!button || buttonVisible === visible) return;
    buttonVisible = visible;
    button.hidden = !visible;
    button.style.display = visible ? 'inline-flex' : 'none';
  };

  const ensureUi = (): boolean => {
    if (host && shadow && button && menu) return true;
    const parent = document.documentElement;
    if (!parent) return false;
    host = document.createElement('div');
    host.setAttribute('data-zcode-autofill', '');
    host.style.cssText =
      'all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; width: 0; height: 0;';
    shadow = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'open' }) : null;
    if (!shadow) {
      host = null;
      return false;
    }
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      [hidden] { display: none !important; }
      .za-btn { position: fixed; z-index: 2147483647; display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border: 1px solid #2563eb; border-radius: 6px; background: #fff; color: #2563eb; font: 12px/1 system-ui, -apple-system, 'Noto Sans CJK SC', sans-serif; white-space: nowrap; cursor: pointer; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.18); }
      .za-menu { position: fixed; z-index: 2147483647; min-width: 180px; max-width: 280px; max-height: 240px; overflow: auto; padding: 4px; border: 1px solid #d7dce4; border-radius: 8px; background: #fff; color: #1b1f27; font: 12px/1.4 system-ui, -apple-system, 'Noto Sans CJK SC', sans-serif; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.2); }
      .za-item { display: block; width: 100%; padding: 6px 8px; border: 0; border-radius: 5px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .za-item:hover { background: #eef3ff; }
      .za-note { padding: 6px 8px; color: #657084; }
    `;
    shadow.appendChild(style);
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'za-btn';
    button.textContent = '自动填充密码';
    button.hidden = true;
    button.style.cssText =
      'position:fixed;z-index:2147483647;display:inline-flex;align-items:center;height:24px;' +
      'padding:0 8px;border:1px solid #2563eb;border-radius:6px;background:#fff;color:#2563eb;' +
      'font:12px/1 system-ui,-apple-system,sans-serif;white-space:nowrap;cursor:pointer;' +
      'box-shadow:0 2px 6px rgba(15,23,42,.18);';
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      event.preventDefault();
      event.stopPropagation();
      void openMenu();
    });
    menu = document.createElement('div');
    menu.className = 'za-menu';
    menu.hidden = true;
    menu.style.cssText =
      'position:fixed;z-index:2147483647;min-width:180px;max-width:280px;max-height:240px;' +
      'overflow:auto;padding:4px;border:1px solid #d7dce4;border-radius:8px;background:#fff;' +
      'color:#1b1f27;font:12px/1.4 system-ui,-apple-system,sans-serif;' +
      'box-shadow:0 8px 24px rgba(15,23,42,.2);';
    saveBox = document.createElement('div');
    saveBox.className = 'za-save';
    saveBox.hidden = true;
    saveBox.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:260px;padding:10px 12px;' +
      'border:1px solid #d7dce4;border-radius:8px;background:#fff;color:#1b1f27;' +
      'font:12px/1.45 system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px rgba(15,23,42,.22);';
    saveTitle = document.createElement('div');
    saveTitle.style.cssText = 'font-weight:600;margin-bottom:4px;';
    saveTitle.textContent = '保存这个网站的密码？';
    saveDetail = document.createElement('div');
    saveDetail.style.cssText = 'color:#657084;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    saveNote = document.createElement('div');
    saveNote.style.cssText = 'margin-top:6px;color:#657084;';
    saveNote.hidden = true;
    const saveRow = document.createElement('div');
    saveRow.style.cssText = 'display:flex;gap:8px;margin-top:10px;';
    saveSaveBtn = document.createElement('button');
    saveSaveBtn.type = 'button';
    saveSaveBtn.textContent = '保存密码';
    saveSaveBtn.style.cssText =
      'height:26px;padding:0 10px;border:1px solid #2563eb;border-radius:6px;background:#2563eb;' +
      'color:#fff;font:12px/1 system-ui,sans-serif;cursor:pointer;';
    saveDismissBtn = document.createElement('button');
    saveDismissBtn.type = 'button';
    saveDismissBtn.textContent = '不保存';
    saveDismissBtn.style.cssText =
      'height:26px;padding:0 10px;border:1px solid #d7dce4;border-radius:6px;background:#fff;' +
      'color:#1b1f27;font:12px/1 system-ui,sans-serif;cursor:pointer;';
    saveSaveBtn.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      event.preventDefault();
      event.stopPropagation();
      void saveCandidateToVault();
    });
    saveDismissBtn.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      event.preventDefault();
      event.stopPropagation();
      hideSavePrompt();
    });
    saveRow.append(saveSaveBtn, saveDismissBtn);
    saveBox.append(saveTitle, saveDetail, saveNote, saveRow);
    shadow.append(button, menu, saveBox);
    shadow.addEventListener('mousedown', (event) => event.preventDefault());
    parent.appendChild(host);
    return true;
  };

  const hideSavePrompt = (): void => {
    if (saveHideTimer) {
      clearTimeout(saveHideTimer);
      saveHideTimer = null;
    }
    if (saveBox) saveBox.hidden = true;
    saveCandidate = null;
  };

  const showSavePrompt = (username: string, password: string, isUpdate = false): void => {
    if (!ensureUi() || !saveBox) return;
    if (saveHideTimer) {
      clearTimeout(saveHideTimer);
      saveHideTimer = null;
    }
    saveCandidate = { username, password };
    saveIsUpdate = isUpdate;
    if (saveTitle) saveTitle.textContent = isUpdate ? '更新已保存的密码？' : '保存这个网站的密码？';
    if (saveDetail) saveDetail.textContent = username ? `账号：${username}` : '保存当前登录凭据';
    if (saveNote) {
      saveNote.hidden = true;
      saveNote.textContent = '';
    }
    if (saveSaveBtn) {
      saveSaveBtn.disabled = false;
      saveSaveBtn.hidden = false;
      saveSaveBtn.textContent = isUpdate ? '更新密码' : '保存密码';
    }
    if (saveDismissBtn) {
      saveDismissBtn.disabled = false;
      saveDismissBtn.hidden = false;
    }
    saveBox.hidden = false;
  };

  const saveCandidateToVault = async (): Promise<void> => {
    if (!saveCandidate) return;
    const candidate = saveCandidate;
    if (saveSaveBtn) saveSaveBtn.disabled = true;
    if (saveDismissBtn) saveDismissBtn.disabled = true;
    try {
      const raw = await ipcRenderer.invoke(ENV_BROWSER_IPC.autofillSave, {
        username: candidate.username,
        password: candidate.password,
      });
      const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      if (record.ok === true) {
        if (saveNote) {
          saveNote.hidden = false;
          saveNote.textContent =
            record.updated === true
              ? '密码已更新'
              : record.saved === false
                ? '密码库中已有相同条目'
                : '已保存到密码库';
        }
        if (saveDismissBtn) saveDismissBtn.hidden = true;
        saveHideTimer = setTimeout(() => {
          if (saveBox) saveBox.hidden = true;
          saveCandidate = null;
        }, 1600);
        return;
      }
      if (saveNote) {
        saveNote.hidden = false;
        saveNote.textContent =
          record.error === 'locked' ? '密码库已锁定，请先在“密码”标签页解锁后再保存' : '保存密码失败';
      }
      if (saveSaveBtn) {
        saveSaveBtn.disabled = false;
        saveSaveBtn.textContent = saveIsUpdate ? '重试更新' : '重试保存';
      }
      if (saveDismissBtn) saveDismissBtn.disabled = false;
    } catch {
      if (saveNote) {
        saveNote.hidden = false;
        saveNote.textContent = '保存密码失败';
      }
      if (saveSaveBtn) saveSaveBtn.disabled = false;
      if (saveDismissBtn) saveDismissBtn.disabled = false;
    }
  };

  const maybePromptSave = async (form: HTMLFormElement): Promise<void> => {
    const list = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="password"]')).filter(
      isVisibleInput,
    );
    const filled = list.filter((input) => input.value);
    const passwordField = filled[filled.length - 1];
    if (!passwordField) return;
    const value = passwordField.value;
    if (!value) return;
    const usernameField = findUsernameField(passwordField);
    const username = usernameField ? usernameField.value.trim() : '';
    try {
      const lookup = parseAutofillResponse(await ipcRenderer.invoke(ENV_BROWSER_IPC.autofill));
      if (lookup.ok && lookup.unlocked !== false) {
        const entries = lookup.entries ?? [];
        const same = entries.find((entry) => entry.username === username && entry.password === value);
        if (same) return;
        const existing = entries.find((entry) => entry.username === username);
        showSavePrompt(username, value, !!existing);
        return;
      }
    } catch {
      // Prompting still lets the main process report a locked vault or save result.
    }
    showSavePrompt(username, value, false);
  };

  const positionUi = (): void => {
    if (!button || !menu) return;
    const field = activeField && document.contains(activeField) ? activeField : findPasswordField();
    if (!field || !isVisibleInput(field)) {
      setButtonVisible(false);
      closeMenu();
      return;
    }
    activeField = field;
    const rect = field.getBoundingClientRect();
    const top = Math.min(Math.max(4, rect.bottom + 4), Math.max(4, window.innerHeight - 30));
    const left = Math.min(Math.max(4, rect.right - 84), Math.max(4, window.innerWidth - 90));
    button.style.top = `${Math.round(top)}px`;
    button.style.left = `${Math.round(left)}px`;
    setButtonVisible(true);
    if (!menu.hidden) {
      const buttonRect = button.getBoundingClientRect();
      menu.style.top = `${Math.round(Math.min(buttonRect.bottom + 4, Math.max(4, window.innerHeight - 210)))}px`;
      menu.style.left = `${Math.round(Math.max(4, Math.min(buttonRect.left, window.innerWidth - 280)))}px`;
    }
  };

  const showNote = (text: string): void => {
    if (!menu) return;
    menu.replaceChildren();
    const note = document.createElement('div');
    note.className = 'za-note';
    note.style.cssText = 'padding:6px 8px;color:#657084;';
    note.textContent = text;
    menu.appendChild(note);
  };

  const fillEntry = (entry: AutofillEntry): void => {
    const password = activeField && document.contains(activeField) ? activeField : findPasswordField();
    if (!password) return;
    const username = findUsernameField(password);
    if (username && entry.username) setInputValue(username, entry.username);
    setInputValue(password, entry.password);
    try {
      password.focus();
    } catch {
      // Focus is best-effort.
    }
    closeMenu();
    if (button) {
      button.textContent = '已填充';
      setTimeout(() => {
        if (button) button.textContent = '自动填充密码';
      }, 1400);
    }
  };

  const renderEntries = (raw: unknown): void => {
    if (!menu) return;
    const response = parseAutofillResponse(raw);
    if (!response.ok) {
      showNote('读取密码库失败');
      return;
    }
    if (response.unlocked === false) {
      showNote('密码库已锁定，请先在“密码”标签页解锁');
      return;
    }
    const entries = response.entries ?? [];
    if (!entries.length) {
      showNote('当前站点没有保存的密码');
      return;
    }
    menu.replaceChildren();
    for (const entry of entries) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'za-item';
      item.style.cssText =
        'display:block;width:100%;padding:6px 8px;border:0;border-radius:5px;background:transparent;' +
        'color:inherit;font:inherit;text-align:left;cursor:pointer;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap;';
      item.addEventListener('mouseenter', () => {
        item.style.background = '#eef3ff';
      });
      item.addEventListener('mouseleave', () => {
        item.style.background = 'transparent';
      });
      item.textContent = entry.username || '（无用户名）';
      item.title = `${entry.origin || ''} · ${entry.username || ''}`.trim();
      item.addEventListener('click', (event) => {
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopPropagation();
        fillEntry(entry);
      });
      menu.appendChild(item);
    }
  };

  const openMenu = async (): Promise<void> => {
    if (!ensureUi() || !menu || !button || busy) return;
    busy = true;
    const seq = ++requestSeq;
    menu.replaceChildren();
    showNote('正在读取密码…');
    menu.hidden = false;
    positionUi();
    try {
      const response = await ipcRenderer.invoke(ENV_BROWSER_IPC.autofill);
      if (seq === requestSeq) renderEntries(response);
    } catch {
      if (seq === requestSeq) showNote('读取密码库失败');
    } finally {
      busy = false;
    }
  };

  const refresh = (): void => {
    if (!ensureUi()) return;
    const focused = document.activeElement;
    let loginFocus = false;
    if (focused && typeof focused === 'object' && (focused as HTMLElement).tagName === 'INPUT') {
      const input = focused as HTMLInputElement;
      const type = (input.getAttribute('type') || 'text').toLowerCase();
      if (type === 'password') {
        if (isVisibleInput(input)) {
          activeField = input;
          loginFocus = true;
        }
      } else if (['text', 'email', 'tel', 'search'].includes(type)) {
        const password =
          activeField && document.contains(activeField) && isVisibleInput(activeField)
            ? activeField
            : findPasswordField();
        if (password && findUsernameField(password) === input) {
          activeField = password;
          loginFocus = true;
        }
      }
    }
    if (!loginFocus) {
      activeField = null;
      setButtonVisible(false);
      closeMenu();
      return;
    }
    if (!activeField) {
      setButtonVisible(false);
      closeMenu();
      return;
    }
    positionUi();
  };

  const scheduleRefresh = (): void => {
    if (refreshTimer !== null) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refresh();
    }, 120);
  };

  document.addEventListener(
    'focusin',
    (event) => {
      const target = event.target;
      if (target && typeof target === 'object' && (target as HTMLElement).tagName === 'INPUT') {
        const input = target as HTMLInputElement;
        if ((input.getAttribute('type') || '').toLowerCase() === 'password') activeField = input;
      }
      refresh();
    },
    true,
  );
  document.addEventListener('focusout', scheduleRefresh, true);
  document.addEventListener(
    'submit',
    (event) => {
      if (!host || !host.isConnected) return;
      const form = event.target;
      if (form && typeof (form as Element).querySelectorAll === 'function') {
        void maybePromptSave(form as HTMLFormElement);
      }
    },
    true,
  );
  document.addEventListener(
    'click',
    (event) => {
      if (!menu || menu.hidden) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (host && !path.includes(host)) closeMenu();
    },
    true,
  );
  window.addEventListener('scroll', scheduleRefresh, true);
  window.addEventListener('resize', scheduleRefresh);
  window.addEventListener('load', scheduleRefresh, { once: true });
  window.addEventListener('blur', () => {
    setButtonVisible(false);
    closeMenu();
  });
  window.addEventListener('focus', scheduleRefresh);
  const start = (): void => {
    refresh();
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => refresh());
    }
  };
  if (document.readyState === 'loading' || !document.documentElement) {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

/**
 * Sandboxed webview guest preload. Exposes only the capability host bridge
 * expected by the injected page scripts (`globalThis.__envBrowserHost.request`)
 * and fetches document-start capability scripts synchronously before page
 * scripts run.
 */
export default function guestPreloadPayload(host: GuestPreloadHost, _data?: unknown): void {
  const { contextBridge, ipcRenderer } = host.electron;
  let siteThemeController: SiteThemeController | null = null;
  const applySiteTheme = (raw: unknown): void => {
    const theme = normalizeSiteTheme(raw);
    if (!theme) return;
    if (!isTopFrame()) return;
    if (typeof document === 'undefined' || !document) return;
    if (typeof window === 'undefined' || !window) return;
    try {
      if (!siteThemeController) siteThemeController = installSiteThemeSync(document, window, theme);
      else siteThemeController.setTheme(theme);
    } catch {
      // Website theme sync is best-effort and must never break page scripts.
    }
  };
  const topFrame = isTopFrame();
  const passkeyBridge = {
    create: (options: unknown): Promise<unknown> =>
      ipcRenderer.invoke(ENV_BROWSER_IPC.passkey, { op: 'create', options }),
    get: (options: unknown): Promise<unknown> =>
      ipcRenderer.invoke(ENV_BROWSER_IPC.passkey, { op: 'get', options }),
  };
  if (typeof ipcRenderer.on === 'function' && topFrame) {
    try {
      ipcRenderer.on(ENV_BROWSER_IPC.siteTheme, (_event: unknown, payload: unknown) => {
        const record =
          payload && typeof payload === 'object' ? (payload as { theme?: unknown }).theme : payload;
        applySiteTheme(record);
      });
    } catch {
      // Theme notifications are optional.
    }
  }
  const eventListeners = new Set<{
    token: string;
    event: string;
    listener: (payload: unknown) => void;
  }>();
  const hostBridge = {
    request: (payload: unknown): Promise<unknown> => ipcRenderer.invoke(ENV_BROWSER_IPC.capRequest, payload),
    subscribe: (token: unknown, event: unknown, listener: unknown): (() => void) => {
      if (
        typeof token !== 'string' ||
        !token ||
        typeof event !== 'string' ||
        !event ||
        typeof listener !== 'function'
      ) {
        return () => {};
      }
      const entry = { token, event, listener: listener as (payload: unknown) => void };
      eventListeners.add(entry);
      return () => {
        eventListeners.delete(entry);
      };
    },
  };
  if (typeof ipcRenderer.on === 'function') {
    try {
      ipcRenderer.on(ENV_BROWSER_IPC.capEvent, (_event: unknown, rawMessage: unknown) => {
        const record =
          rawMessage && typeof rawMessage === 'object'
            ? (rawMessage as { token?: unknown; event?: unknown; payload?: unknown })
            : null;
        if (!record || typeof record.token !== 'string' || typeof record.event !== 'string') return;
        for (const entry of [...eventListeners]) {
          if (entry.token !== record.token || entry.event !== record.event) continue;
          try {
            entry.listener(record.payload);
          } catch {
            // One listener failing must not block the others.
          }
        }
      });
    } catch {
      // Event push is optional; request/response still works.
    }
  }
  contextBridge.exposeInMainWorld('__envBrowserHost', hostBridge);
  const webFrame = host.electron.webFrame ?? host.webFrame;
  if (webFrame && typeof contextBridge.exposeInIsolatedWorld === 'function') {
    try {
      if (typeof webFrame.setIsolatedWorldInfo === 'function') {
        webFrame.setIsolatedWorldInfo(CAPABILITY_WORLD_ID, { name: 'zcode-capability' });
      }
    } catch {
      // The world name is cosmetic; execution still works without it.
    }
    try {
      contextBridge.exposeInIsolatedWorld(CAPABILITY_WORLD_ID, '__envCapHost', hostBridge);
    } catch {
      // Without the isolated bridge, isolated scripts fail closed with ENV_BRIDGE_UNAVAILABLE.
    }
  }
  // Password autofill stays available in sub-frames (OAuth and embedded
  // sign-in widgets live there); only the site-theme listener is top-frame
  // scoped because theme sync never runs in sub-frames.
  installPasswordAutofill(ipcRenderer);

  // Selection translation works in every frame; full-page translation only
  // runs in the top document and is started by the browser toolbar.
  const translationGlobal = globalThis as {
    __zcodeEnvBrowserTranslationDispose?: () => void;
  };
  try {
    translationGlobal.__zcodeEnvBrowserTranslationDispose?.();
  } catch {
    // A stale controller from a previous preload load must not block this one.
  }
  const translation = installTranslation(ipcRenderer, {
    channels: {
      request: ENV_BROWSER_IPC.guestTranslate,
      event: ENV_BROWSER_IPC.guestTranslateEvent,
      page: ENV_BROWSER_IPC.pageTranslate,
    },
    topFrame,
  });
  translationGlobal.__zcodeEnvBrowserTranslationDispose = () => translation.dispose();

  const executeInMainWorld = (code: string): void => {
    try {
      if (typeof contextBridge.executeInMainWorld === 'function') {
        const result = contextBridge.executeInMainWorld({
          func: (...args: unknown[]) => {
            const source = args[0];
            if (typeof source === 'string') (0, eval)(source);
          },
          args: [code],
        });
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => {});
        }
        return;
      }
    } catch {
      // Fall through to webFrame when executeInMainWorld is unavailable or throws.
    }
    try {
      const frame = host.electron.webFrame ?? host.webFrame;
      if (frame && typeof frame.executeJavaScript === 'function') {
        const result = frame.executeJavaScript(code);
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => {});
        }
      }
    } catch {
      // Preload bootstrap must never block page loading.
    }
  };

  /** Isolated page scripts run in CAPABILITY_WORLD_ID; hosts without it fall back to the page world. */
  const executeInIsolatedWorld = (code: string): void => {
    if (webFrame && typeof webFrame.executeJavaScriptInIsolatedWorld === 'function') {
      try {
        const result = webFrame.executeJavaScriptInIsolatedWorld(CAPABILITY_WORLD_ID, [{ code }]);
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => {});
        }
        return;
      } catch {
        // Fall through to the page world below.
      }
    }
    executeInMainWorld(code);
  };

  if (typeof ipcRenderer.sendSync !== 'function') return;
  let bootstrapDone = false;
  const tryBootstrap = (): boolean => {
    if (bootstrapDone) return true;
    const url = currentLocationHref();
    if (!isUsableBootstrapUrl(url)) return false;
    if (shouldDisableGuestWebRtc(url)) executeInMainWorld(DISABLE_GUEST_WEBRTC_SCRIPT);
    bootstrapDone = true;
    let response: unknown;
    try {
      response = ipcRenderer.sendSync?.(ENV_BROWSER_BOOTSTRAP_CHANNEL, { url, top: isTopFrame() });
    } catch {
      return true;
    }
    const boot = extractBootstrapScripts(response);
    applySiteTheme(boot.siteTheme);
    if (boot.passkey && topFrame) {
      try {
        contextBridge.exposeInMainWorld('__zcodePasskey', passkeyBridge);
      } catch {
        // Exposing the passkey bridge is optional; the shim checks the global before installing.
      }
    }
    for (const code of boot.scripts) executeInIsolatedWorld(code);
    if (boot.passkey && topFrame) executeInMainWorld(WEBAUTHN_SHIM_SCRIPT);
    for (const code of boot.mainScripts) executeInMainWorld(code);
    return true;
  };

  if (tryBootstrap()) return;
  const retry = (): void => {
    tryBootstrap();
  };
  try {
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('readystatechange', retry);
      document.addEventListener('DOMContentLoaded', retry, { once: true });
    }
  } catch {
    // Ignore missing DOM listeners; the timer below remains a best-effort retry.
  }
  if (typeof setTimeout === 'function') {
    try {
      setTimeout(retry, 0);
    } catch {
      // Ignore timer failures in restricted preload environments.
    }
  }
}
