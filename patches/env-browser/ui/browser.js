(() => {
  'use strict';

  const STRINGS = {
    appName: 'ZCode Browser',
    disconnected: '未连接主进程',
    disconnectedDetail: '预加载桥 window.zcodeEnvBrowser 不可用，当前界面保持只读。',
    newTab: '新标签页',
    bookmarkManager: '书签管理',
    bookmarks: '书签',
    history: '历史记录',
    downloads: '下载',
    passwords: '密码',
    capabilities: '能力',
    about: '设置与关于',
    loading: '加载中…',
    emptyBookmarks: '暂无书签——点击地址栏星标可收藏当前页',
    emptyHistory: '暂无历史记录',
    emptyDownloads: '暂无下载记录',
    emptyPasswords: '暂无密码条目，点击“新增密码”添加。',
    emptyCapabilities: '暂无已安装能力',
  };

  const STORAGE_PARTITION = 'persist:zcode-embedded-browser';
  const DEFAULT_PROFILE_ID = 'default';
  const DEFAULT_PROFILE_NAME = '默认配置';
  const DEFAULT_PROFILE_COLOR = '#3b82f6';
  const PROFILE_COLORS = [
    '#ef4444',
    '#f97316',
    '#eab308',
    '#22c55e',
    '#06b6d4',
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#64748b',
  ];
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SEARCH_URL = 'https://www.bing.com/search?q=';
  const LIST_PAGE_SIZE = 50;
  const DEFAULT_QUICK_LINKS = [
    { title: 'GitHub', url: 'https://github.com/' },
    { title: 'MDN Web Docs', url: 'https://developer.mozilla.org/' },
    { title: '哔哩哔哩', url: 'https://www.bilibili.com/' },
    { title: '知乎', url: 'https://www.zhihu.com/' },
  ];
  const ICON_DEFS = {
    close: ['M4 4l8 8', 'M12 4l-8 8'],
    folder: ['M1.8 4h4.1l1.3 1.6h7V12.5H1.8z'],
    bookmark: ['M3.8 2.2h8.4v11.4L8 10.7l-4.2 2.9z'],
    lock: ['M4.2 7.2V5.4a3.8 3.8 0 0 1 7.6 0v1.8', 'M3 7.2h10v6.3H3z'],
    plus: ['M8 3.2v9.6', 'M3.2 8h9.6'],
    search: ['M7 11.5A4.5 4.5 0 1 0 7 2.5a4.5 4.5 0 0 0 0 9z', 'M10.4 10.4 13.7 13.7'],
    chevron: ['M6 3.5 10.5 8 6 12.5'],
    extensions: ['M2.5 2.5h4.5v4.5H2.5z', 'M9 2.5h4.5v4.5H9z', 'M2.5 9h4.5v4.5H2.5z', 'M9 9h4.5v4.5H9z'],
  };

  const previousCleanup = window.__zcodeEnvBrowserUiCleanup;
  if (typeof previousCleanup === 'function') {
    try {
      previousCleanup();
    } catch {
      // Ignore stale cleanup errors from a previous load of this script.
    }
  }

  const state = {
    connected: false,
    tabs: [],
    activeTabId: null,
    overlayPanel: null,
    panelMode: null,
    panelKey: null,
    bookmarks: null,
    bookmarksLoaded: false,
    bookmarkIndex: new Map(),
    bookmarkPopoverFolderId: null,
    bookmarkPopoverOverflow: false,
    bookmarkPopoverAnchor: null,
    bookmarkPopoverChildren: [],
    bookmarkBarEntries: [],
    bookmarkOverflowButton: null,
    bookmarkOverflowNodes: [],
    bookmarkManager: {
      selectedFolderId: null,
      selectedIds: [],
      draggingIds: [],
      dropIndicatorEl: null,
      dropPosition: null,
      listPage: 0,
    },
    profiles: [],
    profilesLoaded: false,
    cookies: {
      loaded: false,
      loading: false,
      error: '',
      profileId: DEFAULT_PROFILE_ID,
      partition: '',
      total: 0,
      sites: [],
      items: [],
      backups: [],
      page: 0,
      itemPage: 0,
      loadSeq: 0,
    },
    newtabLoaded: false,
    newtabLoading: false,
    recentHistory: [],
    history: { query: '', entries: [], page: 0, total: 0, loading: false, error: '' },
    downloads: {
      query: '',
      entries: [],
      page: 0,
      total: 0,
      active: 0,
      loading: false,
      error: '',
      loaded: false,
      settings: null,
      settingsError: '',
      settingsLoaded: false,
    },
    downloadsPopoverOpen: false,
    downloadsUnsubscribe: null,
    passwords: {
      unlocked: false,
      checked: false,
      entries: [],
      query: '',
      revealed: new Set(),
      loading: false,
      error: '',
      page: 0,
    },
    capabilities: { items: [], loading: false, error: '', busy: new Set(), page: 0 },
    pageMenu: null,
    pageMenuUnsubscribe: null,
    capabilityUiUnsubscribe: null,
    capabilityNotifyUnsubscribe: null,
    capToolbar: { ...readToolbarChoice(), states: new Map(), signature: null },
    translationStates: new Map(),
    translateUnsubscribe: null,
    aiChannels: null,
    webviews: new Map(),
    navState: new Map(),
    faviconRequests: new Map(),
    addressDirty: false,
    addressTabId: undefined,
    theme: 'light',
    themeMode: 'system',
    systemTheme: 'light',
    themeReady: false,
    themeChosenByUser: false,
    themeUnsubscribe: null,
    timers: new Set(),
    toastTimer: null,
    searchTimers: { history: null, downloads: null, passwords: null },
    unsubscribeTabs: null,
    mediaListener: null,
    abortController: null,
    modalOpen: false,
    modalOnClose: null,
    browserPromptQueue: [],
    authRequestUnsubscribe: null,
    certificateErrorUnsubscribe: null,
  };

  const els = {};
  let profilesLoadPromise = null;

  function cacheElements() {
    els.app = document.getElementById('app');
    els.disconnectedBanner = document.getElementById('disconnected-banner');
    els.userTabs = document.getElementById('user-tabs');
    els.sessionStack = document.getElementById('session-stack');
    els.newTabBtn = document.getElementById('new-tab-btn');
    els.backBtn = document.getElementById('back-btn');
    els.forwardBtn = document.getElementById('forward-btn');
    els.reloadBtn = document.getElementById('reload-btn');
    els.reloadGlyph = els.reloadBtn ? els.reloadBtn.querySelector('.reload-glyph') : null;
    els.stopGlyph = els.reloadBtn ? els.reloadBtn.querySelector('.stop-glyph') : null;
    els.addressForm = document.getElementById('address-form');
    els.addressInput = document.getElementById('address-input');
    els.profileChip = document.getElementById('profile-chip');
    els.profileChipDot = document.getElementById('profile-chip-dot');
    els.profileChipLabel = document.getElementById('profile-chip-label');
    els.cookieImportFile = document.getElementById('cookie-import-file');
    els.siteIndicator = document.getElementById('site-indicator');
    els.indicatorGlobe = els.siteIndicator ? els.siteIndicator.querySelector('.indicator-globe') : null;
    els.indicatorLock = els.siteIndicator ? els.siteIndicator.querySelector('.indicator-lock') : null;
    els.starBtn = document.getElementById('star-btn');
    els.translateBtn = document.getElementById('translate-btn');
    els.capToolbar = document.getElementById('cap-toolbar');
    els.downloadsBtn = document.getElementById('downloads-btn');
    els.downloadsBadge = document.getElementById('downloads-badge');
    els.menuBtn = document.getElementById('menu-btn');
    els.sessionHereBtn = null;
    if (els.menuBtn && els.menuBtn.parentNode) {
      els.sessionHereBtn = el('button', {
        type: 'button',
        id: 'session-here-btn',
        class: 'btn session-here-btn',
        title: '就此开会话',
        attrs: { 'aria-label': '就此开会话' },
        text: '就此开会话',
      });
      els.sessionHereBtn.disabled = true;
      els.menuBtn.parentNode.insertBefore(els.sessionHereBtn, els.menuBtn);
    }
    els.bookmarksBar = document.getElementById('bookmarks-bar');
    els.content = document.getElementById('content');
    els.webviewHost = document.getElementById('webview-host');
    els.internalPanel = document.getElementById('internal-panel');
    els.popoverDismiss = document.getElementById('popover-dismiss');
    els.menuPopover = document.getElementById('menu-popover');
    els.menuCapabilitySection = document.getElementById('menu-capability-section');
    els.menuCapabilityActions = document.getElementById('menu-capability-actions');
    els.menuCapabilityGap = document.getElementById('menu-capability-gap');
    els.themeToggle = document.getElementById('theme-toggle');
    els.themeToggleLabel = document.getElementById('theme-toggle-label');
    els.bookmarkPopover = document.getElementById('bookmark-popover');
    els.downloadsPopover = document.getElementById('downloads-popover');
    els.pageMenu = document.getElementById('page-menu');
    els.toast = document.getElementById('toast');
    els.modalRoot = document.getElementById('modal-root');
    els.bookmarkImportFile = document.getElementById('bookmark-import-file');
  }

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------

  function appendChildren(node, children) {
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) {
        appendChildren(node, child);
      } else if (typeof child === 'string' || typeof child === 'number') {
        node.appendChild(document.createTextNode(String(child)));
      } else if (child && typeof child === 'object' && typeof child.nodeType === 'number') {
        node.appendChild(child);
      }
    }
  }

  function el(tag, options, ...children) {
    const node = document.createElement(tag);
    if (options && typeof options === 'object') {
      for (const [key, value] of Object.entries(options)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') {
          node.className = String(value);
        } else if (key === 'text') {
          node.textContent = String(value);
        } else if (key === 'attrs') {
          for (const [attr, attrValue] of Object.entries(value)) {
            if (attrValue === undefined || attrValue === null || attrValue === false) continue;
            node.setAttribute(attr, attrValue === true ? '' : String(attrValue));
          }
        } else if (key === 'dataset') {
          for (const [dataKey, dataValue] of Object.entries(value)) {
            if (dataValue === undefined || dataValue === null) continue;
            node.dataset[dataKey] = String(dataValue);
          }
        } else if (key === 'styles') {
          for (const [styleKey, styleValue] of Object.entries(value)) {
            node.style[styleKey] = String(styleValue);
          }
        } else if (key === 'on') {
          for (const [eventName, handler] of Object.entries(value)) {
            if (typeof handler === 'function') node.addEventListener(eventName, handler);
          }
        } else if (key in node) {
          try {
            node[key] = value;
          } catch {
            node.setAttribute(key, String(value));
          }
        } else {
          node.setAttribute(key, String(value));
        }
      }
    }
    appendChildren(node, children);
    return node;
  }

  function makeIcon(name, size = 14) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ICON_DEFS[name] || []) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    return svg;
  }

  const FAVICON_RETRY_DELAYS = [1500, 4000];

  function requestFaviconData(url, originKey) {
    const existing = state.faviconRequests.get(originKey);
    if (existing) return existing;
    const bridge = getBridge();
    const ui = bridge && bridge.ui ? bridge.ui : null;
    if (!ui || typeof ui.favicon !== 'function') return Promise.resolve(null);
    let pending = null;
    pending = Promise.resolve()
      .then(() => ui.favicon(url))
      .then((value) => (typeof value === 'string' && /^data:image\//i.test(value) ? value : null))
      .catch(() => null)
      .then((value) => {
        // A miss (offline at startup, flaky proxy) must not poison the session cache.
        if (!value && state.faviconRequests.get(originKey) === pending) {
          state.faviconRequests.delete(originKey);
        }
        return value;
      });
    state.faviconRequests.set(originKey, pending);
    return pending;
  }

  function bookmarkFavicon(url, size = 14) {
    let parsed = null;
    try {
      parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) parsed = null;
    } catch {
      parsed = null;
    }
    if (!parsed) return el('span', { class: 'icon' }, makeIcon('bookmark', size));
    const wrap = el('span', {
      class: 'bookmark-favicon',
      styles: { width: `${size}px`, height: `${size}px` },
    });
    const img = el('img', {
      src: `${parsed.origin}/favicon.ico`,
      width: String(size),
      height: String(size),
      loading: 'lazy',
      attrs: { alt: '', referrerpolicy: 'no-referrer' },
    });
    let discovered = false;
    let retries = 0;
    const showFallback = () => {
      if (wrap.querySelector('img')) wrap.replaceChildren(makeIcon('bookmark', size));
    };
    const showImage = (dataUrl) => {
      img.src = dataUrl;
      if (!img.parentNode) wrap.replaceChildren(img);
    };
    const discover = () => {
      void requestFaviconData(url, parsed.origin).then((dataUrl) => {
        if (dataUrl) {
          retries = FAVICON_RETRY_DELAYS.length;
          showImage(dataUrl);
          return;
        }
        showFallback();
        if (retries >= FAVICON_RETRY_DELAYS.length) return;
        const delay = FAVICON_RETRY_DELAYS[retries];
        retries += 1;
        setManagedTimeout(discover, delay);
      });
    };
    img.addEventListener('error', () => {
      if (discovered) {
        showFallback();
        return;
      }
      discovered = true;
      discover();
    });
    wrap.append(img);
    return wrap;
  }

  function buttonNode(label, opts = {}) {
    const { kind = '', icon, title, disabled = false, attrs, dataset, onClick } = opts;
    const node = el('button', {
      type: 'button',
      class: `btn ${kind}`.trim(),
      title,
      disabled: !!disabled,
      attrs,
      dataset,
    });
    if (icon) node.appendChild(el('span', { class: 'icon' }, makeIcon(icon, 14)));
    if (label !== null && label !== undefined && label !== '') node.appendChild(el('span', { text: label }));
    if (onClick) {
      node.addEventListener('click', (event) => {
        event.preventDefault();
        void invokeAction(() => onClick(event), '操作失败');
      });
    }
    return node;
  }

  function formField(label, control, hint) {
    const field = el('div', { class: 'form-field' });
    field.append(el('span', { class: 'form-label', text: label }), control);
    if (hint) field.append(el('span', { class: 'form-hint', text: hint }));
    return field;
  }

  /** Slice one page out of a list; out-of-range pages clamp to the last page. */
  function paginateList(items, page) {
    const list = Array.isArray(items) ? items : [];
    const pages = Math.max(1, Math.ceil(list.length / LIST_PAGE_SIZE));
    const current = Math.min(Math.max(0, Number.isFinite(page) ? Math.floor(page) : 0), pages - 1);
    const start = current * LIST_PAGE_SIZE;
    return { items: list.slice(start, start + LIST_PAGE_SIZE), page: current, pages, total: list.length };
  }

  function buildPager(info, onPage) {
    if (!info || info.pages <= 1) return null;
    const bar = el('nav', { class: 'pager', attrs: { 'aria-label': '分页' } });
    bar.append(
      buttonNode('上一页', {
        kind: 'btn-sm pager-prev',
        disabled: info.page <= 0,
        onClick: () => onPage(info.page - 1),
      }),
      el('span', {
        class: 'pager-status',
        text: `第 ${info.page + 1} / ${info.pages} 页 · 共 ${info.total} 条`,
      }),
      buttonNode('下一页', {
        kind: 'btn-sm pager-next',
        disabled: info.page >= info.pages - 1,
        onClick: () => onPage(info.page + 1),
      }),
    );
    return bar;
  }

  function errorText(error) {
    if (!error) return '未知错误';
    if (typeof error === 'string') return error;
    if (typeof error.message === 'string' && error.message.trim()) return error.message.trim();
    if (typeof error.error === 'string' && error.error.trim()) return error.error.trim();
    try {
      return String(error);
    } catch {
      return '未知错误';
    }
  }

  function invokeAction(fn, failurePrefix) {
    const report = (error) => {
      showToast(failurePrefix ? `${failurePrefix}：${errorText(error)}` : errorText(error), 'error');
      return undefined;
    };
    try {
      const result = fn();
      if (result && typeof result.then === 'function') {
        return Promise.resolve(result).catch(report);
      }
      return Promise.resolve(result);
    } catch (error) {
      return Promise.resolve(report(error));
    }
  }

  function runSafe(fn, failurePrefix = '操作失败') {
    return invokeAction(fn, failurePrefix);
  }

  function sameId(left, right) {
    return (
      left !== null &&
      left !== undefined &&
      right !== null &&
      right !== undefined &&
      String(left) === String(right)
    );
  }

  function sameOptionalId(left, right) {
    if (left === null || left === undefined || right === null || right === undefined) {
      return (left === null || left === undefined) && (right === null || right === undefined);
    }
    return sameId(left, right);
  }

  function setManagedTimeout(fn, delay) {
    const timer = setTimeout(() => {
      state.timers.delete(timer);
      fn();
    }, delay);
    state.timers.add(timer);
    return timer;
  }

  function showToast(message, kind) {
    if (!els.toast) return;
    els.toast.textContent = String(message === null || message === undefined ? '' : message);
    els.toast.classList.toggle('is-error', kind === 'error');
    els.toast.hidden = false;
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.timers.delete(state.toastTimer);
      state.toastTimer = null;
    }
    const timer = setManagedTimeout(
      () => {
        state.toastTimer = null;
        if (els.toast) els.toast.hidden = true;
      },
      kind === 'error' ? 4200 : 2800,
    );
    state.toastTimer = timer;
  }

  // ---------------------------------------------------------------------------
  // 主进程桥
  // ---------------------------------------------------------------------------

  function getBridge() {
    const bridge = window.zcodeEnvBrowser;
    return bridge && typeof bridge === 'object' ? bridge : null;
  }

  function hasBridgeMethod(moduleName, method) {
    const bridge = getBridge();
    const mod = bridge ? bridge[moduleName] : null;
    return !!(mod && typeof mod[method] === 'function');
  }

  function callBridge(moduleName, method, ...args) {
    const bridge = getBridge();
    const mod = bridge ? bridge[moduleName] : null;
    if (!mod || typeof mod[method] !== 'function') {
      return Promise.reject(new Error(STRINGS.disconnected));
    }
    return Promise.resolve().then(() => mod[method](...args));
  }

  function requireBridgeMethod(moduleName, method) {
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return false;
    }
    if (!hasBridgeMethod(moduleName, method)) {
      showToast('当前主进程未提供所需接口。', 'error');
      return false;
    }
    return true;
  }

  /** Subscribe to a main → window event when the host offers it; the unsubscribe is kept for cleanup. */
  function subscribeUiEvent(method, key, listener) {
    state[key] = null;
    const bridge = getBridge();
    const ui = bridge && bridge.ui ? bridge.ui : null;
    if (!ui || typeof ui[method] !== 'function') return;
    try {
      const unsubscribe = ui[method](listener);
      state[key] = typeof unsubscribe === 'function' ? unsubscribe : null;
    } catch {
      state[key] = null;
    }
  }

  // ---------------------------------------------------------------------------
  // 地址、网址与格式化
  // ---------------------------------------------------------------------------

  function isFolderNode(node) {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node.children) || node.kind === 'folder') return true;
    if (node.kind === 'bookmark') return false;
    return typeof node.url !== 'string';
  }

  function isBookmarkNode(node) {
    return (
      !!node &&
      typeof node === 'object' &&
      !isFolderNode(node) &&
      typeof node.url === 'string' &&
      node.url.trim() !== ''
    );
  }

  function nodeTitle(node, fallback) {
    if (node && typeof node.title === 'string' && node.title.trim()) return node.title.trim();
    return fallback || '';
  }

  function isBlankUrl(url) {
    if (typeof url !== 'string') return true;
    const trimmed = url.trim().toLowerCase();
    return (
      !trimmed || trimmed === 'about:blank' || trimmed === 'about:newtab' || trimmed === 'zcode://newtab'
    );
  }

  const INTERNAL_PANELS = {
    bookmarks: 'bookmarks',
    history: 'history',
    downloads: 'downloads',
    passwords: 'passwords',
    capabilities: 'capabilities',
    cookies: 'cookies',
    about: 'about',
    settings: 'about',
  };
  const INTERNAL_PAGE_TITLES = {
    bookmarks: STRINGS.bookmarkManager,
    history: STRINGS.history,
    downloads: STRINGS.downloads,
    passwords: STRINGS.passwords,
    capabilities: STRINGS.capabilities,
    cookies: 'Cookie 管理',
    about: STRINGS.about,
  };

  function internalPanelForUrl(url) {
    if (typeof url !== 'string') return null;
    const trimmed = url.trim().toLowerCase();
    if (!trimmed.startsWith('zcode://')) return null;
    const name = trimmed.slice('zcode://'.length).split(/[/?#]/)[0];
    return INTERNAL_PANELS[name] || null;
  }

  function internalUrlForPanel(panel) {
    return `zcode://${panel === 'about' ? 'settings' : panel}`;
  }

  function internalPageTitle(panel) {
    return INTERNAL_PAGE_TITLES[panel] || STRINGS.appName;
  }

  function isSafePageUrl(url) {
    if (typeof url !== 'string' || isBlankUrl(url)) return false;
    try {
      const parsed = new URL(url);
      return ['http:', 'https:', 'file:', 'ftp:', 'zcode:'].includes(parsed.protocol);
    } catch {
      return false;
    }
  }

  function urlKey(url) {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    try {
      return new URL(trimmed).href;
    } catch {
      return trimmed;
    }
  }

  function sameUrl(left, right) {
    const a = urlKey(left);
    const b = urlKey(right);
    return !!a && a === b;
  }

  function hostLabel(url) {
    if (typeof url !== 'string' || !url.trim()) return '';
    try {
      return new URL(url).hostname.replace(/^www\./i, '');
    } catch {
      return url;
    }
  }

  function normalizeAddress(input) {
    let value = String(input === null || input === undefined ? '' : input).trim();
    if (!value) return { error: '请输入网址' };
    if (/\s/.test(value)) return { error: '地址格式无效，请输入完整网址' };
    if (value.startsWith('//')) value = value.slice(2);
    const isLocal =
      /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|\[[0-9a-f:.]+\])(:\d+)?(\/|$)/i.test(value);
    if (!isLocal) {
      const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value);
      if (schemeMatch) {
        const scheme = `${schemeMatch[1].toLowerCase()}:`;
        if (!['http:', 'https:', 'file:', 'about:', 'ftp:', 'zcode:'].includes(scheme)) {
          return { error: `不支持的协议：${scheme.slice(0, -1)}` };
        }
        if (scheme === 'about:') {
          const rest = value.slice(6).replace(/^\/+/, '').toLowerCase();
          if (!rest) return { error: '地址格式无效' };
          if (rest === 'blank' || rest === 'newtab') return { url: `about:${rest}` };
          return { url: value };
        }
        if (scheme === 'file:') {
          try {
            const parsed = new URL(value);
            if (!parsed.pathname) return { error: '文件地址无效' };
            return { url: parsed.href };
          } catch {
            return { error: '地址格式无效' };
          }
        }
        if (scheme === 'http:' || scheme === 'https:' || scheme === 'ftp:') {
          try {
            const parsed = new URL(value);
            if (!parsed.hostname) return { error: '地址格式无效' };
            return { url: parsed.href };
          } catch {
            return { error: '地址格式无效' };
          }
        }
        return { url: value };
      }
    }
    const candidate = `${isLocal ? 'http' : 'https'}://${value}`;
    try {
      const parsed = new URL(candidate);
      if (!parsed.hostname) return { error: '地址格式无效' };
      if (!isLocal && !parsed.hostname.includes('.')) {
        return { error: '地址格式无效，请输入完整网址' };
      }
      return { url: parsed.href };
    } catch {
      return { error: '地址格式无效，请输入完整网址' };
    }
  }

  function looksLikeSearchQuery(value) {
    if (/\s/.test(value)) return true;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) return false;
    if (value.startsWith('//')) return false;
    if (/^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|\[[0-9a-f:.]+\])(:\d+)?(\/|$)/i.test(value)) {
      return false;
    }
    return !value.includes('.');
  }

  function resolveAddressInput(input) {
    const value = String(input === null || input === undefined ? '' : input).trim();
    if (!value) return { error: '请输入网址或搜索内容' };
    const parsed = normalizeAddress(value);
    if (!parsed.error) return parsed;
    if (!looksLikeSearchQuery(value)) return parsed;
    return { url: `${SEARCH_URL}${encodeURIComponent(value)}`, search: true };
  }

  function safeFaviconUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const trimmed = value.trim();
    if (/^data:image\/(?:png|jpe?g|gif|webp|x-icon|vnd\.microsoft\.icon)[;,]/i.test(trimmed)) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed);
      if (['http:', 'https:', 'file:'].includes(parsed.protocol)) return parsed.href;
    } catch {
      return null;
    }
    return null;
  }

  function faviconFallback(tab) {
    const host = hostLabel(tab && tab.url);
    return host ? host.charAt(0).toUpperCase() : '·';
  }

  function createFavicon(tab) {
    const wrap = el('span', { class: 'favicon', attrs: { 'aria-hidden': 'true' } });
    const src = tab ? safeFaviconUrl(tab.faviconUrl) : null;
    if (src) {
      const img = el('img', { attrs: { alt: '', src, loading: 'lazy' } });
      img.addEventListener('error', () => {
        img.remove();
        wrap.textContent = faviconFallback(tab);
      });
      wrap.append(img);
    } else {
      wrap.textContent = faviconFallback(tab);
    }
    return wrap;
  }

  function formatTime(value) {
    if (value === null || value === undefined || value === '') return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    const pad = (part) => String(part).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function formatAppValue(app) {
    if (app === null || app === undefined || app === '') return '未知应用';
    if (typeof app === 'string') return app;
    if (typeof app === 'object') {
      for (const key of ['name', 'title', 'id', 'appId']) {
        if (typeof app[key] === 'string' && app[key]) return app[key];
      }
      try {
        return JSON.stringify(app);
      } catch {
        return '未知应用';
      }
    }
    return String(app);
  }

  function statusLabel(status) {
    const raw = status === null || status === undefined ? '' : String(status);
    const map = {
      enabled: '已启用',
      active: '运行中',
      ready: '就绪',
      running: '运行中',
      disabled: '已停用',
      stopped: '已停止',
      loading: '加载中',
      pending: '等待中',
      updating: '更新中',
      error: '异常',
      failed: '异常',
      installed: '已安装',
    };
    return map[raw.toLowerCase()] || raw || '未知';
  }

  function statusClass(status) {
    const raw = String(status || '').toLowerCase();
    if (['enabled', 'active', 'ready', 'ok', 'running', 'installed'].includes(raw)) return 'badge-status-ok';
    if (['error', 'failed', 'disabled', 'stopped'].includes(raw)) return 'badge-status-bad';
    if (['loading', 'pending', 'updating', 'warning'].includes(raw)) return 'badge-status-warn';
    return '';
  }

  function stringifySafe(value) {
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      try {
        return String(value);
      } catch {
        return '';
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 主题
  // ---------------------------------------------------------------------------

  const THEME_MODE_KEY = 'zcode-browser:theme-mode';
  const THEME_MODE_ORDER = ['system', 'light', 'dark'];

  function normalizeTheme(theme) {
    return theme === 'dark' ? 'dark' : 'light';
  }

  function normalizeThemeMode(mode) {
    return mode === 'light' || mode === 'dark' ? mode : 'system';
  }

  function readStoredThemeMode() {
    try {
      return normalizeThemeMode(window.localStorage.getItem(THEME_MODE_KEY));
    } catch {
      return 'system';
    }
  }

  function storeThemeMode(mode) {
    try {
      if (mode === 'system') window.localStorage.removeItem(THEME_MODE_KEY);
      else window.localStorage.setItem(THEME_MODE_KEY, mode);
    } catch {
      // Storage is optional; the mode still applies for this window session.
    }
  }

  function themeModeLabel(mode) {
    if (mode === 'light') return '主题：浅色';
    if (mode === 'dark') return '主题：深色';
    return '主题：跟随系统';
  }

  function updateThemeToggle() {
    const label = themeModeLabel(state.themeMode);
    if (els.themeToggleLabel) els.themeToggleLabel.textContent = label;
    if (els.themeToggle) els.themeToggle.setAttribute('aria-label', `${label}，点击切换`);
  }

  function applyTheme(theme) {
    const normalized = normalizeTheme(theme);
    state.theme = normalized;
    document.documentElement.dataset.theme = normalized;
  }

  function applyThemeMode() {
    applyTheme(state.themeMode === 'system' ? state.systemTheme : state.themeMode);
    updateThemeToggle();
    // The host mirrors this choice into each guest page's prefers-color-scheme.
    if (state.connected && state.themeReady && hasBridgeMethod('ui', 'setThemePreference')) {
      void callBridge('ui', 'setThemePreference', state.themeMode).catch(() => {});
    }
  }

  function setThemeMode(mode) {
    state.themeMode = normalizeThemeMode(mode);
    state.themeReady = true;
    state.themeChosenByUser = true;
    storeThemeMode(state.themeMode);
    applyThemeMode();
    if (state.panelMode === 'about') renderInternalPanel();
  }

  function cycleThemeMode() {
    const index = THEME_MODE_ORDER.indexOf(state.themeMode);
    setThemeMode(THEME_MODE_ORDER[(index + 1) % THEME_MODE_ORDER.length]);
  }

  function applySystemTheme(theme) {
    const normalized = normalizeTheme(theme);
    state.systemTheme = normalized;
    if (state.themeMode !== 'system') return;
    applyTheme(normalized);
    if (state.panelMode === 'about') renderInternalPanel();
  }

  function initTheme() {
    let preset = '';
    try {
      preset = document.documentElement.dataset.theme || '';
    } catch {
      preset = '';
    }
    state.themeMode = readStoredThemeMode();
    state.themeChosenByUser = false;
    // A host-stored preference outlives per-runtime window storage (the browser's
    // localStorage directory changes whenever the runtime key changes), so wait for
    // it before syncing the local value back to the host.
    const hasHostPreference = hasBridgeMethod('ui', 'getThemePreference');
    state.themeReady = !hasHostPreference;
    let initial = preset === 'dark' ? 'dark' : 'light';
    if (preset !== 'light' && preset !== 'dark' && typeof window.matchMedia === 'function') {
      try {
        initial = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      } catch {
        initial = 'light';
      }
    }
    state.systemTheme = initial;
    applyThemeMode();
    if (typeof window.matchMedia === 'function') {
      try {
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const listener = () => {
          applySystemTheme(media.matches ? 'dark' : 'light');
        };
        state.mediaListener = listener;
        if (typeof media.addEventListener === 'function') media.addEventListener('change', listener);
        else if (typeof media.addListener === 'function') media.addListener(listener);
      } catch {
        // matchMedia is optional in minimal hosts.
      }
    }
    const bridge = getBridge();
    const ui = bridge && bridge.ui ? bridge.ui : null;
    if (ui && typeof ui.onThemeChanged === 'function') {
      try {
        const unsubscribe = ui.onThemeChanged((theme) => {
          if (theme === 'light' || theme === 'dark') applySystemTheme(theme);
        });
        state.themeUnsubscribe = typeof unsubscribe === 'function' ? unsubscribe : null;
      } catch {
        state.themeUnsubscribe = null;
      }
    }
    if (hasBridgeMethod('ui', 'getTheme')) {
      void Promise.resolve()
        .then(() => callBridge('ui', 'getTheme'))
        .then((theme) => {
          if (theme === 'light' || theme === 'dark') applySystemTheme(theme);
        })
        .catch(() => {});
    }
    if (hasHostPreference) {
      void Promise.resolve()
        .then(() => callBridge('ui', 'getThemePreference'))
        .then((stored) => {
          if (!state.themeChosenByUser && (stored === 'light' || stored === 'dark' || stored === 'system')) {
            state.themeMode = normalizeThemeMode(stored);
            storeThemeMode(state.themeMode);
          }
          state.themeReady = true;
          applyThemeMode();
          if (state.panelMode === 'about') renderInternalPanel();
        })
        .catch(() => {
          state.themeReady = true;
          applyThemeMode();
        });
    }
  }

  // ---------------------------------------------------------------------------
  // 账号配置
  // ---------------------------------------------------------------------------

  function defaultProfile() {
    return {
      id: DEFAULT_PROFILE_ID,
      name: DEFAULT_PROFILE_NAME,
      color: DEFAULT_PROFILE_COLOR,
      isDefault: true,
      partition: STORAGE_PARTITION,
    };
  }

  function normalizeProfile(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) return null;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
    const color =
      typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color)
        ? raw.color
        : DEFAULT_PROFILE_COLOR;
    const profile = {
      id,
      name,
      color,
      isDefault: raw.isDefault === true || id === DEFAULT_PROFILE_ID,
    };
    if (typeof raw.partition === 'string' && raw.partition) profile.partition = raw.partition;
    return profile;
  }

  function profilesList() {
    if (Array.isArray(state.profiles) && state.profiles.length) return state.profiles;
    return [defaultProfile()];
  }

  function findProfileById(id) {
    if (id === null || id === undefined) return null;
    return profilesList().find((profile) => sameId(profile.id, id)) || null;
  }

  function partitionForProfile(profileId) {
    if (!profileId || sameId(profileId, DEFAULT_PROFILE_ID)) return STORAGE_PARTITION;
    return `persist:zcode-env-browser-profile-${profileId}`;
  }

  function tabProfile(tab) {
    if (!tab) return defaultProfile();
    const id = tab.profileId || DEFAULT_PROFILE_ID;
    if (sameId(id, DEFAULT_PROFILE_ID)) return defaultProfile();
    const found = findProfileById(id);
    if (found) return found;
    return { id: String(id), name: String(id), color: '#64748b', isDefault: false, missing: true };
  }

  /** Profile used to pick a webview partition; unknown non-default profiles stay unloaded. */
  function profileForTabWebview(tab) {
    const id = tab && tab.profileId ? String(tab.profileId) : DEFAULT_PROFILE_ID;
    if (sameId(id, DEFAULT_PROFILE_ID)) return defaultProfile();
    const found = findProfileById(id);
    if (found) return found;
    if (!state.profilesLoaded && !profilesLoadPromise) void loadProfiles();
    return null;
  }

  async function loadProfiles() {
    if (profilesLoadPromise) return profilesLoadPromise;
    profilesLoadPromise = (async () => {
      if (!hasBridgeMethod('profiles', 'list')) {
        if (!state.profiles.length) state.profiles = [defaultProfile()];
        state.profilesLoaded = true;
        return profilesList();
      }
      try {
        const result = await callBridge('profiles', 'list');
        const rawList = result && Array.isArray(result.profiles) ? result.profiles : [];
        const profiles = rawList.map(normalizeProfile).filter(Boolean);
        if (!profiles.some((profile) => sameId(profile.id, DEFAULT_PROFILE_ID))) {
          profiles.unshift(defaultProfile());
        }
        state.profiles = profiles;
        state.profilesLoaded = true;
      } catch {
        if (!state.profiles.length) state.profiles = [defaultProfile()];
        state.profilesLoaded = false;
      }
      if (!findProfileById(state.cookies.profileId)) state.cookies.profileId = DEFAULT_PROFILE_ID;
      return profilesList();
    })();
    try {
      return await profilesLoadPromise;
    } finally {
      profilesLoadPromise = null;
    }
  }

  function profileDot(profile, className) {
    const color = profile && profile.color ? profile.color : DEFAULT_PROFILE_COLOR;
    return el('span', {
      class: `profile-dot${className ? ` ${className}` : ''}`,
      styles: { background: color },
      attrs: { 'aria-hidden': 'true' },
    });
  }

  async function setTabProfileId(tabId, profileId, options = {}) {
    const tab = findTab(tabId);
    if (!tab) return;
    if (tab.owner === 'session') throw new Error('会话标签不可切换账号配置');
    const profile = findProfileById(profileId) || defaultProfile();
    if (sameId(tab.profileId || DEFAULT_PROFILE_ID, profile.id)) return;
    if (hasBridgeMethod('tabs', 'setProfile')) {
      await callBridge('tabs', 'setProfile', tab.id, profile.id);
    }
    tab.profileId = profile.id;
    refreshUi();
    if (options.toast) showToast(`已切换到「${profile.name}」`);
  }

  async function openUrlInProfile(url, profileId) {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!target) return;
    closePopovers();
    closeBookmarkPopover();
    closeSessionStack();
    await createTab(target, profileId);
  }

  async function openProfilePicker(options) {
    const opts = options && typeof options === 'object' ? options : {};
    await loadProfiles();
    const targetUrl = typeof opts.url === 'string' ? opts.url.trim() : '';
    let siteMatches = [];
    if (targetUrl && hasBridgeMethod('profiles', 'availableForUrl')) {
      try {
        const result = await callBridge('profiles', 'availableForUrl', targetUrl);
        if (result && Array.isArray(result.matches)) siteMatches = result.matches.map(String);
      } catch {
        siteMatches = [];
      }
    }
    const profiles = profilesList();
    const body = el('div', { class: 'profile-picker' });
    if (targetUrl) {
      body.append(el('p', { class: 'form-hint profile-picker-target', text: targetUrl }));
    }
    const list = el('div', {
      class: 'profile-picker-list',
      dataset: { profilePicker: '1' },
      attrs: { role: 'listbox', 'aria-label': '账号配置' },
    });
    for (const profile of profiles) {
      const saved = siteMatches.includes(String(profile.id));
      const button = el('button', {
        type: 'button',
        class: 'profile-picker-item',
        dataset: { profileId: String(profile.id) },
        attrs: { role: 'option' },
      });
      button.append(
        profileDot(profile),
        el(
          'span',
          { class: 'profile-picker-main' },
          el('span', { class: 'profile-picker-name', text: profile.name }),
          el('span', {
            class: 'profile-picker-meta',
            text: profile.isDefault ? '默认 · 与内置浏览器共用登录' : '独立登录状态 · 仅独立浏览器',
          }),
        ),
      );
      if (saved) button.append(el('span', { class: 'profile-saved-badge', text: '此站点有 Cookie' }));
      button.addEventListener('click', () => {
        closeModal();
        if (typeof opts.onSelect === 'function') {
          void invokeAction(() => opts.onSelect(String(profile.id)), '操作失败');
        }
      });
      list.append(button);
    }
    body.append(list);
    const title =
      opts.title ||
      (opts.purpose === 'openBookmark'
        ? '在这个配置里打开书签'
        : opts.purpose === 'openLink'
          ? '在这个配置里打开链接'
          : '选择账号配置');
    openModal({
      title,
      body,
      actions: [{ label: '取消', onClick: (_event, close) => close() }],
    });
  }

  function openProfilePickerForUrl(url, title, purpose) {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!target) return Promise.resolve();
    return openProfilePicker({
      title,
      url: target,
      purpose,
      onSelect: (profileId) => openUrlInProfile(target, profileId),
    });
  }

  async function navigateFromNewtab(url) {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!target) return;
    const internalPanel = internalPanelForUrl(target);
    if (internalPanel) {
      await openInternalPanel(internalPanel);
      return;
    }
    let matches = [];
    if (hasBridgeMethod('profiles', 'availableForUrl')) {
      try {
        const result = await callBridge('profiles', 'availableForUrl', target);
        if (result && Array.isArray(result.matches)) matches = result.matches;
      } catch {
        matches = [];
      }
    }
    if (matches.length >= 2) {
      await openProfilePicker({
        title: '选择账号配置',
        url: target,
        purpose: 'navigateNewTab',
        onSelect: async (profileId) => {
          const tab = activeTab();
          if (tab && isBlankUrl(tab.url)) {
            await setTabProfileId(tab.id, profileId);
            await navigateActive(target);
          } else {
            await openUrlInProfile(target, profileId);
          }
        },
      });
      return;
    }
    await navigateActive(target);
  }

  // ---------------------------------------------------------------------------
  // 标签页与工具栏
  // ---------------------------------------------------------------------------

  function cloneTab(raw) {
    if (!raw || typeof raw !== 'object' || raw.id === null || raw.id === undefined) return null;
    const tab = {
      id: raw.id,
      url: typeof raw.url === 'string' ? raw.url : '',
      title: typeof raw.title === 'string' ? raw.title : '',
      owner: raw.owner === 'session' ? 'session' : 'user',
      loading: !!raw.loading,
    };
    if (typeof raw.faviconUrl === 'string') tab.faviconUrl = raw.faviconUrl;
    if (typeof raw.profileId === 'string' && raw.profileId) tab.profileId = raw.profileId;
    if (typeof raw.sessionId === 'string') tab.sessionId = raw.sessionId;
    if (typeof raw.sessionTitle === 'string') tab.sessionTitle = raw.sessionTitle;
    if (raw.delivered === true) tab.delivered = true;
    return tab;
  }

  function activeTab() {
    if (state.activeTabId === null || state.activeTabId === undefined) return null;
    return state.tabs.find((tab) => sameId(tab.id, state.activeTabId)) || null;
  }

  function findTab(id) {
    return state.tabs.find((tab) => sameId(tab.id, id)) || null;
  }

  function visibleUserTabs() {
    return state.tabs.filter((tab) => tab.owner !== 'session');
  }

  function sessionTabs() {
    return state.tabs.filter((tab) => tab.owner === 'session');
  }

  function tabDisplayTitle(tab) {
    const panel = internalPanelForUrl(tab.url);
    if (panel) return internalPageTitle(panel);
    if (tab.title && tab.title.trim()) return tab.title.trim();
    if (isBlankUrl(tab.url)) return STRINGS.newTab;
    return hostLabel(tab.url) || STRINGS.loading;
  }

  function tabDisplayUrl(tab) {
    return isBlankUrl(tab.url) ? '' : tab.url;
  }

  function renderDisconnected() {
    if (!els.app) return;
    els.disconnectedBanner.hidden = state.connected;
    els.app.classList.toggle('is-disconnected', !state.connected);
  }

  function updateTabOverflowFade() {
    const node = els.userTabs;
    if (!node) return;
    const overflow = node.scrollWidth > node.clientWidth + 1;
    node.classList.toggle('has-overflow', overflow);
    node.classList.toggle(
      'is-scroll-end',
      overflow && node.scrollLeft + node.clientWidth >= node.scrollWidth - 2,
    );
  }

  function renderTabStrip() {
    if (!els.userTabs) return;
    renderSessionStack();
    const fragment = document.createDocumentFragment();
    for (const tab of visibleUserTabs()) {
      fragment.appendChild(buildTabElement(tab));
    }
    els.userTabs.replaceChildren(fragment);
    updateTabOverflowFade();
    els.newTabBtn.disabled = !state.connected;
  }

  function buildTabElement(tab) {
    const active = sameId(tab.id, state.activeTabId);
    const closable = tab.owner !== 'session';
    const item = el('div', {
      class: `tab${active ? ' is-active' : ''}`,
      attrs: { role: 'tab', 'aria-selected': active ? 'true' : 'false', tabindex: active ? '0' : '-1' },
      dataset: { tabId: String(tab.id) },
      title: tabDisplayTitle(tab),
    });
    item.append(createFavicon(tab), el('span', { class: 'tab-title', text: tabDisplayTitle(tab) }));
    if (tab.loading) item.append(el('span', { class: 'tab-spinner', attrs: { 'aria-label': '加载中' } }));
    if (closable) {
      const close = el('button', {
        type: 'button',
        class: 'tab-close',
        title: '关闭标签页',
        attrs: { 'aria-label': `关闭 ${tabDisplayTitle(tab)}` },
      });
      close.append(makeIcon('close', 12));
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        void runSafe(() => closeTab(tab.id), '关闭标签页失败');
      });
      item.append(close);
    }
    item.addEventListener('click', () => {
      void runSafe(() => activateTab(tab.id), '切换标签页失败');
    });
    item.addEventListener('auxclick', (event) => {
      if (event.button === 1 && closable) {
        event.preventDefault();
        void runSafe(() => closeTab(tab.id), '关闭标签页失败');
      }
    });
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        void runSafe(() => activateTab(tab.id), '切换标签页失败');
      }
    });
    return item;
  }

  function renderSessionStack() {
    if (!els.sessionStack) return;
    const tabs = sessionTabs();
    if (!tabs.length) {
      els.sessionStack.hidden = true;
      els.sessionStack.replaceChildren();
      return;
    }
    els.sessionStack.hidden = false;
    const trigger = el('button', {
      type: 'button',
      class: 'session-stack-trigger',
      title: `会话标签（${tabs.length}）`,
      attrs: {
        'aria-label': `会话标签，共 ${tabs.length} 个，悬停展开选择`,
        'aria-haspopup': 'menu',
      },
    });
    const icons = el('span', { class: 'session-stack-icons' });
    const shown = tabs.slice(0, 3);
    for (const tab of shown) {
      const chip = el('span', {
        class: `session-chip${sameId(tab.id, state.activeTabId) ? ' is-active' : ''}`,
        title: `${tab.sessionTitle || '会话'} · ${tabDisplayTitle(tab)}`,
        attrs: { 'aria-hidden': 'true' },
      });
      chip.append(createFavicon(tab));
      icons.append(chip);
    }
    if (tabs.length > shown.length) {
      icons.append(
        el('span', {
          class: 'session-chip session-chip-more',
          text: `+${tabs.length - shown.length}`,
          title: `还有 ${tabs.length - shown.length} 个会话标签`,
          attrs: { 'aria-hidden': 'true' },
        }),
      );
    }
    trigger.append(icons);

    const panel = el('div', {
      class: 'session-stack-panel',
      attrs: { role: 'menu', 'aria-label': '会话标签' },
    });
    const card = el('div', { class: 'session-stack-card' });
    const groups = new Map();
    for (const tab of tabs) {
      const key = tab.sessionTitle || tab.sessionId || '__session__';
      if (!groups.has(key)) {
        groups.set(key, { title: tab.sessionTitle || tab.sessionId || '未命名会话', tabs: [] });
      }
      groups.get(key).tabs.push(tab);
    }
    for (const group of groups.values()) {
      const section = el('section', { class: 'session-group' });
      section.append(
        el(
          'div',
          { class: 'session-group-title' },
          el('span', { text: group.title }),
          el('span', { class: 'count-badge', text: String(group.tabs.length) }),
        ),
      );
      for (const tab of group.tabs) {
        const isActive = sameId(tab.id, state.activeTabId);
        const item = el('button', {
          type: 'button',
          class: `session-item${isActive ? ' is-active' : ''}`,
          title: tabDisplayTitle(tab),
          attrs: { role: 'menuitem' },
          dataset: { sessionTabId: String(tab.id) },
        });
        item.append(createFavicon(tab));
        item.append(
          el(
            'span',
            { class: 'session-item-main' },
            el('span', { class: 'session-item-title', text: tabDisplayTitle(tab) }),
            el('span', { class: 'session-item-url', text: tabDisplayUrl(tab) || '新标签页' }),
          ),
        );
        if (tab.delivered) item.append(el('span', { class: 'tab-badge-delivered', text: '交付' }));
        item.addEventListener('click', () => {
          closeSessionStack();
          void runSafe(() => activateTab(tab.id), '切换标签页失败');
        });
        section.append(item);
      }
      card.append(section);
    }
    panel.append(card);
    els.sessionStack.replaceChildren(trigger, panel);
  }

  function translationStateOf(tabId) {
    const key = String(tabId);
    return state.translationStates.get(key) || null;
  }

  function setTranslationStateLocal(tabId, next) {
    const key = String(tabId);
    if (!next || next.state === 'idle') state.translationStates.delete(key);
    else state.translationStates.set(key, { ...next });
    if (sameId(state.activeTabId, tabId)) renderToolbar();
  }

  function applyTranslationState(rawState) {
    if (!rawState || typeof rawState !== 'object') return;
    const tabId = rawState.tabId;
    if (typeof tabId !== 'string' || !tabId) return;
    const stateName =
      rawState.state === 'translating' || rawState.state === 'translated' || rawState.state === 'error'
        ? rawState.state
        : 'idle';
    const next = {
      state: stateName,
      ...(typeof rawState.progress === 'number' ? { progress: rawState.progress } : {}),
      ...(typeof rawState.total === 'number' ? { total: rawState.total } : {}),
      ...(typeof rawState.error === 'string' && rawState.error ? { error: rawState.error } : {}),
    };
    setTranslationStateLocal(tabId, next);
    if (stateName === 'error') {
      const message = typeof next.error === 'string' && next.error ? next.error : '翻译失败';
      showToast(`翻译失败：${message}`, 'error');
    }
  }

  function translateFailureText(reason) {
    if (reason === 'internal-page') return '内部页面无需翻译';
    if (reason === 'guest-unavailable') return '页面尚未就绪，请稍后再试';
    return reason || '无法启动翻译';
  }

  function togglePageTranslation() {
    const active = activeTab();
    if (!active) return;
    const status = translationStateOf(active.id)?.state || 'idle';
    const enabled = status === 'idle';
    setTranslationStateLocal(active.id, enabled ? { state: 'translating' } : null);
    void callBridge('tabs', 'translatePage', active.id, enabled)
      .then((result) => {
        if (result && typeof result === 'object' && result.ok === false) {
          const message = translateFailureText(result.reason);
          setTranslationStateLocal(active.id, null);
          showToast(`翻译失败：${message}`, 'error');
        }
      })
      .catch((error) => {
        const message = errorText(error);
        setTranslationStateLocal(active.id, null);
        showToast(`翻译失败：${message}`, 'error');
      });
  }

  function renderToolbar() {
    if (!els.backBtn) return;
    const active = activeTab();
    const connected = state.connected;
    const hasPage = !!active && !isBlankUrl(active.url);
    const internal = !!active && !!internalPanelForUrl(active.url);
    const nav = active ? state.navState.get(String(active.id)) : null;
    const canBack = hasPage && !internal && !(nav && nav.canGoBack === false);
    const canForward = hasPage && !internal && !(nav && nav.canGoForward === false);
    els.backBtn.disabled = !connected || !canBack;
    els.forwardBtn.disabled = !connected || !canForward;
    els.reloadBtn.disabled = !connected || !hasPage || internal;
    if (els.addressInput) els.addressInput.disabled = !connected;
    els.starBtn.disabled = !connected || !hasPage || internal;
    const translatable = !!active && hasPage && !internal && isSafePageUrl(active.url);
    const translationState = active ? translationStateOf(active.id) : null;
    const translationStatus = translationState ? translationState.state : 'idle';
    if (els.translateBtn) {
      els.translateBtn.disabled = !connected || !translatable;
      els.translateBtn.classList.toggle(
        'is-active',
        translationStatus === 'translating' ||
          translationStatus === 'translated' ||
          translationStatus === 'error',
      );
      els.translateBtn.classList.toggle('is-translating', translationStatus === 'translating');
      els.translateBtn.classList.toggle('is-error', translationStatus === 'error');
      const translateTitle =
        translationStatus === 'translating'
          ? '正在翻译页面…'
          : translationStatus === 'translated'
            ? '显示原文'
            : translationStatus === 'error'
              ? '翻译中断，点击还原页面'
              : '翻译页面';
      els.translateBtn.title = translateTitle;
      els.translateBtn.setAttribute('aria-label', translateTitle);
      els.translateBtn.setAttribute(
        'aria-pressed',
        String(translationStatus === 'translating' || translationStatus === 'translated'),
      );
    }
    if (els.downloadsBtn) els.downloadsBtn.disabled = !connected;
    updateDownloadsBadge();
    els.menuBtn.disabled = !connected;
    if (els.sessionHereBtn) els.sessionHereBtn.disabled = !connected;

    const loading = !!active && !!active.loading;
    if (els.reloadGlyph) els.reloadGlyph.hidden = loading;
    if (els.stopGlyph) els.stopGlyph.hidden = !loading;
    const reloadLabel = loading ? '停止加载' : '刷新';
    els.reloadBtn.title = reloadLabel;
    els.reloadBtn.setAttribute('aria-label', reloadLabel);
    els.reloadBtn.dataset.mode = loading ? 'stop' : 'reload';

    const activeId = active ? active.id : null;
    if (els.addressInput && !state.addressDirty) {
      const nextAddress = active ? tabDisplayUrl(active) : '';
      if (els.addressInput.value !== nextAddress) els.addressInput.value = nextAddress;
      els.addressInput.removeAttribute('aria-invalid');
      state.addressTabId = activeId;
    }
    if (els.profileChip) {
      const activeProfile = active ? tabProfile(active) : defaultProfile();
      const color = activeProfile.color || DEFAULT_PROFILE_COLOR;
      els.profileChip.disabled = !connected || (active !== null && active.owner === 'session');
      els.profileChip.title = `账号配置：${activeProfile.name}`;
      els.profileChip.setAttribute('aria-label', `账号配置：${activeProfile.name}`);
      els.profileChip.dataset.profileId = activeProfile.id;
      els.profileChip.style.setProperty('--profile-color', color);
      if (els.profileChipDot) els.profileChipDot.style.background = color;
      if (els.profileChipLabel) els.profileChipLabel.textContent = activeProfile.name;
    }

    let scheme = '';
    if (active && !isBlankUrl(active.url)) {
      try {
        scheme = new URL(active.url).protocol.replace(':', '');
      } catch {
        scheme = '';
      }
    }
    if (els.siteIndicator) {
      els.siteIndicator.dataset.scheme = scheme;
      els.siteIndicator.title = scheme ? `协议：${scheme}` : '新标签页';
    }
    if (els.indicatorGlobe) els.indicatorGlobe.hidden = scheme === 'https';
    if (els.indicatorLock) els.indicatorLock.hidden = scheme !== 'https';

    const bookmarked = !!(active && hasPage && state.bookmarkIndex.has(urlKey(active.url)));
    els.starBtn.classList.toggle('active', bookmarked);
    els.starBtn.setAttribute('aria-pressed', bookmarked ? 'true' : 'false');
    els.starBtn.title = bookmarked ? '取消收藏当前页' : '收藏当前页';
    els.starBtn.setAttribute('aria-label', els.starBtn.title);
    renderCapabilityToolbar();
  }

  // ---------------------------------------------------------------------------
  // 能力工具栏：地址栏右侧的能力按钮槽位
  // ---------------------------------------------------------------------------

  const CAP_TOOLBAR_STORE_KEY = 'zcode-env-browser.cap-toolbar';

  function readToolbarChoice() {
    try {
      const raw = window.localStorage.getItem(CAP_TOOLBAR_STORE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const list = (value) =>
        new Set(Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
      return { hidden: list(parsed?.hidden), shown: list(parsed?.shown) };
    } catch {
      return { hidden: new Set(), shown: new Set() };
    }
  }

  function storeToolbarChoice() {
    try {
      window.localStorage.setItem(
        CAP_TOOLBAR_STORE_KEY,
        JSON.stringify({ hidden: [...state.capToolbar.hidden], shown: [...state.capToolbar.shown] }),
      );
    } catch {
      // Storage is optional; the choice still applies to this window session.
    }
  }

  function toolbarButtonKey(capabilityId, buttonId) {
    return `${capabilityId}\u0000${buttonId}`;
  }

  /** Buttons default to shown; a `defaultVisible: false` button shows only once the user opts in. */
  function isToolbarButtonVisible(capabilityId, button) {
    const key = toolbarButtonKey(capabilityId, String(button.id));
    if (button.defaultVisible === false) return state.capToolbar.shown.has(key);
    return !state.capToolbar.hidden.has(key);
  }

  function setToolbarButtonVisible(cap, button, visible) {
    const key = toolbarButtonKey(String(cap.id), String(button.id));
    if (button.defaultVisible === false) {
      if (visible) state.capToolbar.shown.add(key);
      else state.capToolbar.shown.delete(key);
    } else if (visible) {
      state.capToolbar.hidden.delete(key);
    } else {
      state.capToolbar.hidden.add(key);
    }
    storeToolbarChoice();
    renderToolbar();
    if (state.panelMode === 'capabilities') renderInternalPanel();
    const label = String(button.label || button.id);
    showToast(visible ? `已显示「${label}」` : `已隐藏「${label}」，可在能力页恢复`);
  }

  function toolbarButtonsFor(active) {
    const buttons = [];
    if (!active || isBlankUrl(active.url) || internalPanelForUrl(active.url)) return buttons;
    const items = Array.isArray(state.capabilities.items) ? state.capabilities.items : [];
    for (const cap of items) {
      if (!cap || cap.enabled === false) continue;
      const capabilityId = cap.id === undefined || cap.id === null ? '' : String(cap.id);
      if (!capabilityId) continue;
      for (const button of Array.isArray(cap.toolbar) ? cap.toolbar : []) {
        if (!button || typeof button.id !== 'string' || typeof button.action !== 'string') continue;
        if (!matchPatternsMatch(button.documentUrlPatterns, active.url)) continue;
        if (isToolbarButtonVisible(capabilityId, button)) {
          buttons.push({ cap, capabilityId, button });
        }
      }
    }
    return buttons;
  }

  /** Only `data:` image sources from the capability view reach the DOM; anything else falls back. */
  function toolbarIconSource(icon) {
    return typeof icon === 'string' && /^data:image\/(?:svg[+]xml|png);base64,[A-Za-z0-9+/=]+$/.test(icon)
      ? icon
      : '';
  }

  function normalizeToolbarState(raw) {
    const record = raw && typeof raw === 'object' ? raw : {};
    const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
    return {
      title: text(record.title, 120),
      badge: text(record.badge, 4),
      active: record.active === true,
      disabled: record.disabled === true,
    };
  }

  function applyToolbarButtonState(node, rawState) {
    const buttonState = normalizeToolbarState(rawState);
    const title = buttonState.title || node.dataset.label || '';
    node.title = title;
    node.setAttribute('aria-label', title);
    node.setAttribute('aria-pressed', buttonState.active ? 'true' : 'false');
    node.classList.toggle('is-active', buttonState.active);
    node.disabled = buttonState.disabled;
    let badge = node.querySelector('.cap-toolbar-badge');
    if (buttonState.badge) {
      if (!badge) {
        badge = el('span', { class: 'cap-toolbar-badge' });
        node.append(badge);
      }
      badge.textContent = buttonState.badge;
    } else if (badge) {
      badge.remove();
    }
  }

  function buildToolbarButton(cap, capabilityId, button) {
    const label = String(button.label || button.id);
    const node = el('button', {
      type: 'button',
      class: 'icon-btn cap-toolbar-btn',
      title: label,
      attrs: { 'aria-label': label, 'aria-pressed': 'false' },
      dataset: { capabilityId, toolbarButton: String(button.id), label },
    });
    const icon = toolbarIconSource(button.icon);
    node.append(
      icon
        ? el('img', { class: 'cap-toolbar-icon', src: icon, alt: '', width: '16', height: '16' })
        : el('span', { class: 'icon' }, makeIcon('extensions', 15)),
    );
    node.addEventListener('click', (event) => {
      event.preventDefault();
      if (node.disabled) return;
      void executeCapabilityAction(capabilityId, String(button.action), label, {
        quiet: true,
        trigger: { source: 'toolbar', id: String(button.id) },
      });
    });
    node.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openToolbarButtonMenu(cap, button, node);
    });
    return node;
  }

  function renderCapabilityToolbar() {
    if (!els.capToolbar) return;
    const buttons = toolbarButtonsFor(activeTab());
    const signature = buttons.map((item) => toolbarButtonKey(item.capabilityId, item.button.id)).join('\n');
    if (signature !== state.capToolbar.signature) {
      state.capToolbar.signature = signature;
      const fragment = document.createDocumentFragment();
      for (const item of buttons) {
        fragment.append(buildToolbarButton(item.cap, item.capabilityId, item.button));
      }
      els.capToolbar.replaceChildren(fragment);
    }
    for (const node of els.capToolbar.querySelectorAll('.cap-toolbar-btn')) {
      const key = toolbarButtonKey(node.dataset.capabilityId || '', node.dataset.toolbarButton || '');
      applyToolbarButtonState(node, state.capToolbar.states.get(key));
    }
  }

  function openToolbarButtonMenu(cap, button, anchor) {
    if (!els.pageMenu) return;
    closeMenuPopover();
    closeBookmarkPopover();
    const label = String(button.label || button.id);
    els.pageMenu.replaceChildren(
      pageMenuItem(`隐藏「${label}」`, () => setToolbarButtonVisible(cap, button, false)),
      pageMenuItem('管理能力', () => void runSafe(() => openInternalPanel('capabilities'))),
    );
    els.pageMenu.hidden = false;
    positionPopover(els.pageMenu, anchor, 220);
    syncPopoverDismissLayer();
  }

  /** A capability asked for a toast through `cap.notify`. */
  function applyCapabilityNotification(rawNotification) {
    const notification = rawNotification && typeof rawNotification === 'object' ? rawNotification : null;
    if (!notification || typeof notification.message !== 'string' || !notification.message.trim()) return;
    showToast(notification.message.trim().slice(0, 400), notification.kind === 'error' ? 'error' : undefined);
  }

  /** A capability page reported a button state through `cap.ui.setState`. */
  function applyCapabilityUiEvent(rawEvent) {
    const event = rawEvent && typeof rawEvent === 'object' ? rawEvent : null;
    if (!event || typeof event.capabilityId !== 'string' || typeof event.buttonId !== 'string') return;
    state.capToolbar.states.set(toolbarButtonKey(event.capabilityId, event.buttonId), event.state);
    if (!els.capToolbar) return;
    for (const node of els.capToolbar.querySelectorAll('.cap-toolbar-btn')) {
      if (node.dataset.capabilityId === event.capabilityId && node.dataset.toolbarButton === event.buttonId) {
        applyToolbarButtonState(node, event.state);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 书签模型与书签栏
  // ---------------------------------------------------------------------------

  function collectBookmarks(node, out = []) {
    if (!isFolderNode(node)) return out;
    for (const child of node.children || []) {
      if (isFolderNode(child)) collectBookmarks(child, out);
      else if (isBookmarkNode(child)) out.push(child);
    }
    return out;
  }

  function walkFolders(root, depth = 0, out = []) {
    if (!isFolderNode(root)) return out;
    out.push({ node: root, depth });
    for (const child of root.children || []) {
      if (isFolderNode(child)) walkFolders(child, depth + 1, out);
    }
    return out;
  }

  function findFolderById(root, id) {
    if (!isFolderNode(root)) return null;
    if (sameId(root.id, id)) return root;
    for (const child of root.children || []) {
      if (!isFolderNode(child)) continue;
      const found = findFolderById(child, id);
      if (found) return found;
    }
    return null;
  }

  function findBookmarkNodeById(root, id) {
    if (!isFolderNode(root)) return null;
    for (const child of root.children || []) {
      if (sameId(child.id, id)) return child;
      if (isFolderNode(child)) {
        const found = findBookmarkNodeById(child, id);
        if (found) return found;
      }
    }
    return null;
  }

  function bookmarkSelected(id) {
    return (state.bookmarkManager.selectedIds || []).some((value) => sameId(value, id));
  }

  function toggleBookmarkSelection(id, force) {
    const current = (state.bookmarkManager.selectedIds || []).map(String);
    const key = String(id);
    const exists = current.some((value) => sameId(value, key));
    const shouldSelect = typeof force === 'boolean' ? force : !exists;
    if (shouldSelect && !exists) current.push(key);
    if (!shouldSelect && exists) {
      const index = current.findIndex((value) => sameId(value, key));
      if (index >= 0) current.splice(index, 1);
    }
    state.bookmarkManager.selectedIds = current;
  }

  function topLevelBookmarkSelection(ids) {
    const unique = [...new Set((ids || []).map(String))];
    const tree = state.bookmarks;
    if (!tree) return unique;
    return unique.filter((id) => {
      return !unique.some((other) => {
        if (sameId(other, id)) return false;
        const node = findBookmarkNodeById(tree, other);
        return !!node && isFolderNode(node) && !!findBookmarkNodeById(node, id);
      });
    });
  }

  function folderPathNodes(root, id, trail = []) {
    if (!isFolderNode(root)) return null;
    const nextTrail = [...trail, root];
    if (sameId(root.id, id)) return nextTrail;
    for (const child of root.children || []) {
      if (!isFolderNode(child)) continue;
      const found = folderPathNodes(child, id, nextTrail);
      if (found) return found;
    }
    return null;
  }

  function rebuildBookmarkIndex() {
    state.bookmarkIndex = new Map();
    if (!state.bookmarks) return;
    for (const bookmark of collectBookmarks(state.bookmarks)) {
      const key = urlKey(bookmark.url);
      if (!key) continue;
      if (!state.bookmarkIndex.has(key)) state.bookmarkIndex.set(key, []);
      state.bookmarkIndex.get(key).push(bookmark);
    }
  }

  function ensureSelectedFolder() {
    const root = state.bookmarks;
    if (!root) return null;
    const selected = state.bookmarkManager.selectedFolderId;
    if (selected !== null && selected !== undefined) {
      const found = findFolderById(root, selected);
      if (found) return found;
    }
    state.bookmarkManager.selectedFolderId = root.id;
    return root;
  }

  async function refreshBookmarks(options = {}) {
    const { silent = false, skipRender = false } = options;
    if (!state.connected) return;
    try {
      const tree = await callBridge('bookmarks', 'getTree');
      if (!isFolderNode(tree)) throw new Error('书签树格式无效');
      state.bookmarks = tree;
      rebuildBookmarkIndex();
      const selected = Array.isArray(state.bookmarkManager.selectedIds)
        ? state.bookmarkManager.selectedIds
        : [];
      state.bookmarkManager.selectedIds = selected.filter((id) => !!findBookmarkNodeById(tree, id));
    } catch (error) {
      if (!silent) showToast(`读取书签失败：${errorText(error)}`, 'error');
    } finally {
      state.bookmarksLoaded = true;
    }
    const root = state.bookmarks;
    if (root && state.bookmarkManager.selectedFolderId !== null) {
      if (!findFolderById(root, state.bookmarkManager.selectedFolderId)) {
        state.bookmarkManager.selectedFolderId = root.id;
      }
    }
    if (skipRender) return;
    renderBookmarksBar();
    renderToolbar();
    if (state.panelMode === 'newtab') renderNewtabSections();
    if (state.panelMode === 'bookmarks') renderInternalPanel();
  }

  function renderBookmarksBar() {
    state.bookmarkBarEntries = [];
    state.bookmarkOverflowButton = null;
    state.bookmarkOverflowNodes = [];
    if (!els.bookmarksBar) return;
    if (!state.connected) {
      els.bookmarksBar.replaceChildren(el('span', { class: 'bookmarks-empty', text: '未连接主进程' }));
      return;
    }
    if (!state.bookmarksLoaded) {
      els.bookmarksBar.replaceChildren(el('span', { class: 'bookmarks-empty', text: '正在加载书签…' }));
      return;
    }
    const root = state.bookmarks;
    const children = root && Array.isArray(root.children) ? root.children : [];
    if (!children.length) {
      els.bookmarksBar.replaceChildren(
        el('span', { class: 'bookmarks-empty', text: STRINGS.emptyBookmarks }),
      );
      return;
    }
    const fragment = document.createDocumentFragment();
    const entries = [];
    const rootId = root && root.id !== undefined ? String(root.id) : 'root';
    children.forEach((child) => {
      const childId = String(child.id);
      if (isFolderNode(child)) {
        const title = nodeTitle(child, '未命名文件夹');
        const button = el(
          'button',
          {
            type: 'button',
            class: 'bookmark-bar-item is-folder',
            title,
            dataset: { bookmarkFolderId: childId },
            draggable: true,
          },
          el('span', { class: 'icon' }, makeIcon('folder', 13)),
          el('span', { text: title }),
        );
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          openBookmarkPopover(child, button);
        });
        bindBookmarkDragSource(button, childId);
        bindBookmarkPositionDrop(button, rootId, childId, { horizontal: true });
        fragment.append(button);
        entries.push({ node: child, el: button });
      } else if (isBookmarkNode(child)) {
        const url = child.url.trim();
        const title = nodeTitle(child, url);
        const button = el(
          'button',
          {
            type: 'button',
            class: 'bookmark-bar-item',
            title: `${title}\n${url}`,
            dataset: { bookmarkUrl: url },
            draggable: true,
          },
          bookmarkFavicon(url, 14),
          el('span', { text: title }),
        );
        button.addEventListener('click', () => {
          closeBookmarkPopover();
          void runSafe(() => navigateActive(url), '导航失败');
        });
        button.addEventListener('contextmenu', (event) => {
          openBookmarkContextMenu(url, event);
        });
        bindBookmarkDragSource(button, childId);
        bindBookmarkPositionDrop(button, rootId, childId, { horizontal: true });
        fragment.append(button);
        entries.push({ node: child, el: button });
      }
    });
    const overflowBtn = el('button', {
      type: 'button',
      class: 'bookmarks-overflow-btn',
      title: '更多书签',
      attrs: { 'aria-label': '更多书签', 'aria-haspopup': 'menu' },
    });
    overflowBtn.hidden = true;
    overflowBtn.append(makeIcon('chevron', 13));
    overflowBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      openBookmarkOverflowPopover(overflowBtn);
    });
    fragment.append(overflowBtn);
    els.bookmarksBar.replaceChildren(fragment);
    state.bookmarkBarEntries = entries;
    state.bookmarkOverflowButton = overflowBtn;
    updateBookmarksOverflow();
  }

  function updateBookmarksOverflow() {
    const bar = els.bookmarksBar;
    const entries = state.bookmarkBarEntries || [];
    const overflowBtn = state.bookmarkOverflowButton;
    if (!bar || !overflowBtn) return;
    for (const entry of entries) entry.el.hidden = false;
    overflowBtn.hidden = false;
    state.bookmarkOverflowNodes = [];
    const rectWidth = typeof bar.getBoundingClientRect === 'function' ? bar.getBoundingClientRect().width : 0;
    const availableWidth = bar.clientWidth || rectWidth;
    const widths = entries.map((entry) => {
      const rect =
        typeof entry.el.getBoundingClientRect === 'function' ? entry.el.getBoundingClientRect() : null;
      return (rect && rect.width) || entry.el.offsetWidth || 0;
    });
    const buttonRect =
      typeof overflowBtn.getBoundingClientRect === 'function' ? overflowBtn.getBoundingClientRect() : null;
    const buttonWidth = (buttonRect && buttonRect.width) || overflowBtn.offsetWidth || 28;
    if (!availableWidth || !widths.some((width) => width > 0)) {
      overflowBtn.hidden = true;
      return;
    }
    const style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(bar) : null;
    const paddingLeft = style ? parseFloat(style.paddingLeft) || 0 : 0;
    const paddingRight = style ? parseFloat(style.paddingRight) || 0 : 0;
    const gap = style ? parseFloat(style.columnGap || style.gap) || 2 : 2;
    const available = availableWidth - paddingLeft - paddingRight;
    const total = widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, entries.length - 1);
    if (total <= available + 0.5) {
      overflowBtn.hidden = true;
      return;
    }
    const reserve = buttonWidth + gap;
    let used = 0;
    let fit = 0;
    for (let index = 0; index < entries.length; index += 1) {
      const next = used + (index > 0 ? gap : 0) + widths[index];
      if (next + reserve <= available + 0.5) {
        used = next;
        fit = index + 1;
      } else {
        break;
      }
    }
    for (let index = fit; index < entries.length; index += 1) {
      entries[index].el.hidden = true;
    }
    state.bookmarkOverflowNodes = entries.slice(fit).map((entry) => entry.node);
    overflowBtn.hidden = false;
  }

  function positionPopover(pop, anchor, width) {
    if (!pop) return;
    const root = document.documentElement;
    const viewportWidth = (root && root.clientWidth) || window.innerWidth || 1024;
    const viewportHeight = (root && root.clientHeight) || window.innerHeight || 768;
    const margin = 8;
    const rect =
      anchor && typeof anchor.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : null;
    const measured = typeof pop.getBoundingClientRect === 'function' ? pop.getBoundingClientRect() : null;
    const fallbackWidth = Math.max(width || 220, 180);
    const popWidth =
      measured && Number.isFinite(measured.width) && measured.width > 0 ? measured.width : fallbackWidth;
    const popHeight =
      measured && Number.isFinite(measured.height) && measured.height > 0 ? measured.height : 0;
    const maxLeft = Math.max(margin, viewportWidth - popWidth - margin);
    let left = margin;
    let top = margin;
    if (rect) {
      left = pop === els.menuPopover ? rect.right - popWidth : rect.left;
      left = Math.max(margin, Math.min(left, maxLeft));
      top = rect.bottom + 4;
      if (popHeight > 0) {
        if (top + popHeight > viewportHeight - margin) {
          const above = rect.top - popHeight - 4;
          top = above >= margin ? above : Math.max(margin, viewportHeight - popHeight - margin);
        }
      } else if (top > viewportHeight - 180) {
        top = Math.max(margin, viewportHeight - 220);
      }
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function syncPopoverDismissLayer() {
    if (!els.popoverDismiss) return;
    const open = !!(
      (els.menuPopover && !els.menuPopover.hidden) ||
      (els.bookmarkPopover && !els.bookmarkPopover.hidden) ||
      (els.downloadsPopover && !els.downloadsPopover.hidden) ||
      (els.pageMenu && !els.pageMenu.hidden)
    );
    els.popoverDismiss.hidden = !open;
  }

  function closeBookmarkPopover() {
    if (!els.bookmarkPopover) return;
    closeBookmarkChildPopovers(0);
    els.bookmarkPopover.hidden = true;
    els.bookmarkPopover.replaceChildren();
    state.bookmarkPopoverFolderId = null;
    state.bookmarkPopoverOverflow = false;
    state.bookmarkPopoverAnchor = null;
    syncPopoverDismissLayer();
  }

  function closeBookmarkChildPopovers(fromIndex = 0) {
    const start = Math.max(0, Math.floor(Number(fromIndex) || 0));
    while (state.bookmarkPopoverChildren.length > start) {
      const child = state.bookmarkPopoverChildren.pop();
      if (child && child.el && child.el.parentNode) child.el.parentNode.removeChild(child.el);
    }
  }

  function bookmarkPopoverContains(node) {
    if (!node || typeof node.nodeType !== 'number') return false;
    if (els.bookmarkPopover && els.bookmarkPopover.contains(node)) return true;
    return state.bookmarkPopoverChildren.some((child) => child && child.el && child.el.contains(node));
  }

  function buildBookmarkMenuChildren(folder) {
    const children = folder && Array.isArray(folder.children) ? folder.children : [];
    const wrap = el('div', { class: 'bookmark-menu-children' });
    let rendered = 0;
    for (const child of children) {
      if (isFolderNode(child)) {
        const title = nodeTitle(child, '未命名文件夹');
        const button = el('button', {
          type: 'button',
          class: 'menu-item bookmark-menu-folder-link',
          title,
          dataset: { bookmarkId: String(child.id) },
          attrs: { 'aria-haspopup': 'menu' },
        });
        button.append(
          el('span', { class: 'icon' }, makeIcon('folder', 13)),
          el('span', { class: 'bookmark-menu-label', text: title }),
          el('span', { class: 'bookmark-menu-chevron' }, makeIcon('chevron', 12)),
        );
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          openBookmarkChildPopover(child, button);
        });
        wrap.append(button);
        rendered += 1;
      } else if (isBookmarkNode(child)) {
        const url = child.url.trim();
        const link = el('button', {
          type: 'button',
          class: 'menu-item bookmark-menu-link',
          title: url,
          dataset: { bookmarkId: String(child.id) },
        });
        link.append(bookmarkFavicon(url, 13), el('span', { text: nodeTitle(child, url) }));
        link.addEventListener('click', () => {
          closeBookmarkPopover();
          void runSafe(() => navigateActive(url), '导航失败');
        });
        link.addEventListener('contextmenu', (event) => {
          openBookmarkContextMenu(url, event);
        });
        wrap.append(link);
        rendered += 1;
      }
    }
    return rendered ? wrap : null;
  }

  function renderBookmarkLevel(popover, folder) {
    if (!popover) return;
    const nodes = [el('div', { class: 'popover-heading', text: nodeTitle(folder, '未命名文件夹') })];
    const list = buildBookmarkMenuChildren(folder);
    if (list) nodes.push(list);
    else nodes.push(el('div', { class: 'empty-state', text: '空文件夹' }));
    popover.replaceChildren(...nodes);
  }

  function createBookmarkChildPopover() {
    const popover = document.createElement('div');
    popover.className = 'popover bookmark-popover bookmark-popover-child';
    popover.setAttribute('role', 'menu');
    popover.hidden = true;
    const host = (els.bookmarkPopover && els.bookmarkPopover.parentNode) || document.body;
    host.appendChild(popover);
    return popover;
  }

  function positionBookmarkChildPopover(popover, anchorEl, parentEl) {
    if (!popover) return;
    const root = document.documentElement;
    const viewportWidth = (root && root.clientWidth) || window.innerWidth || 1024;
    const viewportHeight = (root && root.clientHeight) || window.innerHeight || 768;
    const margin = 8;
    const measured =
      typeof popover.getBoundingClientRect === 'function' ? popover.getBoundingClientRect() : null;
    const popWidth = measured && Number.isFinite(measured.width) && measured.width > 0 ? measured.width : 240;
    const popHeight =
      measured && Number.isFinite(measured.height) && measured.height > 0 ? measured.height : 0;
    const parentRect =
      parentEl && typeof parentEl.getBoundingClientRect === 'function'
        ? parentEl.getBoundingClientRect()
        : null;
    const anchorRect =
      anchorEl && typeof anchorEl.getBoundingClientRect === 'function'
        ? anchorEl.getBoundingClientRect()
        : parentRect;
    const parentLeft = parentRect ? parentRect.left : 0;
    const parentRight = parentRect ? parentRect.right : 0;
    const maxLeft = Math.max(margin, viewportWidth - popWidth - margin);
    let left = parentRight + 4;
    if (left > maxLeft) {
      const leftSide = parentLeft - popWidth - 4;
      left = leftSide >= margin ? leftSide : maxLeft;
    }
    left = Math.max(margin, Math.min(left, maxLeft));
    let top = anchorRect ? anchorRect.top : margin;
    if (popHeight > 0) top = Math.min(top, viewportHeight - popHeight - margin);
    top = Math.max(margin, Math.min(top, Math.max(margin, viewportHeight - margin)));
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function openBookmarkChildPopover(folder, anchorEl) {
    if (!els.bookmarkPopover || els.bookmarkPopover.hidden) return;
    const parentIndex = state.bookmarkPopoverChildren.findIndex(
      (child) => child && child.el && child.el.contains(anchorEl),
    );
    const levelIndex = parentIndex + 1;
    const existing = state.bookmarkPopoverChildren[levelIndex];
    if (existing && sameId(existing.folder.id, folder.id) && !existing.el.hidden) {
      closeBookmarkChildPopovers(levelIndex);
      return;
    }
    closeBookmarkChildPopovers(levelIndex);
    const parentEl = parentIndex >= 0 ? state.bookmarkPopoverChildren[parentIndex].el : els.bookmarkPopover;
    const popover = createBookmarkChildPopover();
    renderBookmarkLevel(popover, folder);
    state.bookmarkPopoverChildren.splice(levelIndex, 0, {
      folder,
      el: popover,
      anchorEl,
      parentEl,
    });
    popover.hidden = false;
    positionBookmarkChildPopover(popover, anchorEl, parentEl);
    syncPopoverDismissLayer();
  }

  function openBookmarkPopover(folder, anchor) {
    if (!els.bookmarkPopover) return;
    if (
      state.bookmarkPopoverFolderId !== null &&
      sameId(state.bookmarkPopoverFolderId, folder.id) &&
      !els.bookmarkPopover.hidden
    ) {
      closeBookmarkPopover();
      return;
    }
    closeBookmarkChildPopovers(0);
    closeMenuPopover();
    state.bookmarkPopoverFolderId = folder.id;
    state.bookmarkPopoverOverflow = false;
    state.bookmarkPopoverAnchor = anchor;
    renderBookmarkLevel(els.bookmarkPopover, folder);
    els.bookmarkPopover.hidden = false;
    positionPopover(els.bookmarkPopover, anchor, 280);
    syncPopoverDismissLayer();
  }

  function renderBookmarkOverflowPopover(anchor) {
    if (!els.bookmarkPopover) return;
    closeBookmarkChildPopovers(0);
    const root = state.bookmarks;
    const rootId = root && root.id !== undefined ? String(root.id) : 'root';
    const nodes = [el('div', { class: 'popover-heading', text: '更多书签' })];
    const wrap = el('div', { class: 'bookmark-menu-children' });
    for (const node of state.bookmarkOverflowNodes || []) {
      const nodeId = String(node.id);
      if (isFolderNode(node)) {
        const title = nodeTitle(node, '未命名文件夹');
        const button = el('button', {
          type: 'button',
          class: 'menu-item bookmark-menu-folder-link',
          title,
          draggable: true,
          dataset: { bookmarkId: nodeId },
        });
        button.append(el('span', { class: 'icon' }, makeIcon('folder', 13)), el('span', { text: title }));
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          openBookmarkChildPopover(node, button);
        });
        bindBookmarkDragSource(button, nodeId);
        bindBookmarkPositionDrop(button, rootId, nodeId);
        wrap.append(button);
      } else if (isBookmarkNode(node)) {
        const url = node.url.trim();
        const link = el('button', {
          type: 'button',
          class: 'menu-item bookmark-menu-link',
          title: url,
          draggable: true,
          dataset: { bookmarkId: nodeId },
        });
        link.append(bookmarkFavicon(url, 13), el('span', { text: nodeTitle(node, url) }));
        link.addEventListener('click', () => {
          closeBookmarkPopover();
          void runSafe(() => navigateActive(url), '导航失败');
        });
        link.addEventListener('contextmenu', (event) => {
          openBookmarkContextMenu(url, event);
        });
        bindBookmarkDragSource(link, nodeId);
        bindBookmarkPositionDrop(link, rootId, nodeId);
        wrap.append(link);
      }
    }
    if (wrap.childNodes.length) nodes.push(wrap);
    else nodes.push(el('div', { class: 'empty-state', text: '没有更多书签' }));
    els.bookmarkPopover.replaceChildren(...nodes);
    els.bookmarkPopover.hidden = false;
    positionPopover(els.bookmarkPopover, anchor, 280);
    syncPopoverDismissLayer();
  }

  function openBookmarkOverflowPopover(anchor) {
    if (!els.bookmarkPopover) return;
    if (state.bookmarkPopoverOverflow && !els.bookmarkPopover.hidden) {
      closeBookmarkPopover();
      return;
    }
    closeMenuPopover();
    closeBookmarkChildPopovers(0);
    state.bookmarkPopoverFolderId = null;
    state.bookmarkPopoverOverflow = true;
    state.bookmarkPopoverAnchor = anchor;
    renderBookmarkOverflowPopover(anchor);
  }

  function refreshOpenBookmarkOverflowPopover() {
    if (!state.bookmarkPopoverOverflow || !els.bookmarkPopover || els.bookmarkPopover.hidden) return;
    renderBookmarkOverflowPopover(state.bookmarkOverflowButton || els.bookmarksBar);
  }

  function repositionBookmarkPopovers() {
    if (!els.bookmarkPopover || els.bookmarkPopover.hidden) return;
    if (state.bookmarkPopoverAnchor) {
      positionPopover(els.bookmarkPopover, state.bookmarkPopoverAnchor, 280);
    }
    for (const child of state.bookmarkPopoverChildren) {
      if (!child || !child.el || child.el.hidden) continue;
      positionBookmarkChildPopover(child.el, child.anchorEl, child.parentEl);
    }
  }

  // ---------------------------------------------------------------------------
  // webview 管理
  // ---------------------------------------------------------------------------

  function attachWebviewEvents(webview, tabId) {
    webview.addEventListener('focus', () => closePopovers());
    webview.addEventListener('did-start-loading', () => {
      applyTabPatch(tabId, { loading: true }, true);
    });
    webview.addEventListener('did-stop-loading', () => {
      applyTabPatch(tabId, { loading: false }, true);
      updateNavState(tabId, webview);
    });
    webview.addEventListener('did-navigate', (event) => {
      const url = event && typeof event.url === 'string' ? event.url : '';
      if (url) {
        webview.dataset.appliedUrl = url;
        applyTabPatch(tabId, { url, loading: false }, true);
      } else {
        applyTabPatch(tabId, { loading: false }, true);
      }
      state.translationStates.delete(String(tabId));
      if (sameId(state.activeTabId, tabId)) renderToolbar();
      updateNavState(tabId, webview);
    });
    webview.addEventListener('did-navigate-in-page', (event) => {
      if (event && event.isMainFrame === false) return;
      const url = event && typeof event.url === 'string' ? event.url : '';
      if (!url) return;
      webview.dataset.appliedUrl = url;
      applyTabPatch(tabId, { url }, true);
    });
    webview.addEventListener('page-title-updated', (event) => {
      const title = event && typeof event.title === 'string' ? event.title : '';
      if (title) applyTabPatch(tabId, { title }, true);
    });
    webview.addEventListener('page-favicon-updated', (event) => {
      const favicons = event && Array.isArray(event.favicons) ? event.favicons : [];
      if (favicons.length && typeof favicons[0] === 'string') {
        applyTabPatch(tabId, { faviconUrl: favicons[0] }, true);
      }
    });
    webview.addEventListener('did-fail-load', (event) => {
      if (event && event.isMainFrame === false) return;
      if (event && event.errorCode === -3) return;
      applyTabPatch(tabId, { loading: false }, true);
      const description =
        event && typeof event.errorDescription === 'string' && event.errorDescription
          ? event.errorDescription
          : event && event.errorCode !== undefined
            ? `错误码 ${event.errorCode}`
            : '未知错误';
      if (/ERR_CERT_/i.test(description)) return;
      showToast(`加载失败：${description}`, 'error');
    });
    webview.addEventListener('before-input-event', (event) => {
      const input = event && event.input;
      if (!input) return;
      const ctrl = !!(input.control || input.meta);
      const key = typeof input.key === 'string' ? input.key : '';
      if (handleShortcutKey(ctrl, !!input.shift, !!input.alt, key)) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
      }
    });
  }

  function removeWebview(id) {
    const key = String(id);
    const webview = state.webviews.get(key);
    if (webview && webview.parentNode) webview.parentNode.removeChild(webview);
    state.webviews.delete(key);
    state.navState.delete(key);
  }

  function syncWebviews() {
    if (!els.webviewHost) return;
    const wanted = new Set();
    const active = activeTab();
    const activeKey = active ? String(active.id) : null;
    for (const tab of state.tabs) {
      if (internalPanelForUrl(tab.url) || !isSafePageUrl(tab.url)) {
        removeWebview(tab.id);
        continue;
      }
      const key = String(tab.id);
      const profile = profileForTabWebview(tab);
      if (!profile) {
        removeWebview(tab.id);
        continue;
      }
      const profileKey = String(profile.id || DEFAULT_PROFILE_ID);
      let existing = state.webviews.get(key);
      if (existing && existing.dataset.profileId !== profileKey) {
        removeWebview(tab.id);
        existing = undefined;
      }
      // Restored and background tabs stay unloaded until first activation:
      // creating every webview up front starts every tab's page (and stream)
      // at once, starving the foreground tab and the rest of the machine.
      if (!existing && key !== activeKey) continue;
      wanted.add(key);
      let webview = existing;
      if (!webview) {
        webview = document.createElement('webview');
        webview.setAttribute('partition', partitionForProfile(profile.id));
        webview.setAttribute('allowpopups', '');
        webview.setAttribute('nodeintegrationinsubframes', '');
        webview.dataset.tabId = key;
        webview.dataset.profileId = profileKey;
        attachWebviewEvents(webview, tab.id);
        webview.addEventListener('dom-ready', () => {
          try {
            const id = typeof webview.getWebContentsId === 'function' ? webview.getWebContentsId() : 0;
            const bridge = getBridge();
            if (id && bridge && bridge.tabs && typeof bridge.tabs.attachGuest === 'function') {
              Promise.resolve(bridge.tabs.attachGuest(tab.id, id)).catch(() => {});
            }
          } catch {
            // Attaching the guest is best-effort; navigation still works without it.
          }
        });
        webview.setAttribute('src', tab.url);
        webview.dataset.appliedUrl = tab.url;
        state.webviews.set(key, webview);
        els.webviewHost.appendChild(webview);
      } else if (webview.dataset.appliedUrl !== tab.url) {
        // Guest navigations (redirects, SPA pushState) arrive through the host
        // tab snapshot; rewriting src would reload the page and race the guest.
        webview.dataset.appliedUrl = tab.url;
      }
    }
    for (const key of Array.from(state.webviews.keys())) {
      if (!wanted.has(key)) removeWebview(key);
    }
    updateWebviewVisibility();
  }

  function updateWebviewVisibility() {
    const active = activeTab();
    const visibleTabId = state.panelMode === null && active ? String(active.id) : null;
    for (const [key, webview] of state.webviews) {
      webview.classList.toggle('is-active', visibleTabId !== null && key === visibleTabId);
    }
  }

  function updateNavState(tabId, webview) {
    try {
      const canGoBack = typeof webview.canGoBack === 'function' ? !!webview.canGoBack() : undefined;
      const canGoForward = typeof webview.canGoForward === 'function' ? !!webview.canGoForward() : undefined;
      state.navState.set(String(tabId), { canGoBack, canGoForward });
    } catch {
      return;
    }
    if (sameId(state.activeTabId, tabId)) renderToolbar();
  }

  function reportTabUpdate(tabId, patch) {
    const bridge = getBridge();
    const tabs = bridge ? bridge.tabs : null;
    if (!tabs || typeof tabs.updateState !== 'function') return;
    try {
      Promise.resolve(tabs.updateState(tabId, patch)).catch(() => {});
    } catch {
      // Optional bridge hook must not break UI updates.
    }
  }

  function applyTabPatch(tabId, patch, report = true) {
    const tab = findTab(tabId);
    if (!tab) return;
    Object.assign(tab, patch);
    renderTabStrip();
    if (sameId(state.activeTabId, tabId)) {
      renderToolbar();
    }
    syncWebviews();
    updatePanelMode();
    if (report && patch && Object.keys(patch).length) reportTabUpdate(tabId, patch);
  }

  // ---------------------------------------------------------------------------
  // 标签页操作
  // ---------------------------------------------------------------------------

  function applyTabsPayload(payload, options = {}) {
    if (!payload || !Array.isArray(payload.tabs)) return;
    const { render = true } = options;
    const previousActive = state.activeTabId;
    const tabs = [];
    for (const raw of payload.tabs) {
      const tab = cloneTab(raw);
      if (tab) tabs.push(tab);
    }
    state.tabs = tabs;
    let nextActive = payload.activeTabId === undefined ? state.activeTabId : payload.activeTabId;
    if (nextActive !== null && nextActive !== undefined && !tabs.some((tab) => sameId(tab.id, nextActive))) {
      nextActive = null;
    }
    state.activeTabId = nextActive === undefined ? null : nextActive;
    if (!sameOptionalId(previousActive, state.activeTabId) && state.overlayPanel) {
      state.overlayPanel = null;
      state.panelKey = null;
    }
    if (render) refreshUi();
  }

  async function loadInitialTabs() {
    try {
      const result = await callBridge('tabs', 'list');
      if (result && Array.isArray(result.tabs)) {
        state.tabs = result.tabs.map(cloneTab).filter(Boolean);
        state.activeTabId = result.activeTabId === undefined ? null : result.activeTabId;
        if (state.activeTabId !== null && !state.tabs.some((tab) => sameId(tab.id, state.activeTabId))) {
          state.activeTabId = null;
        }
      }
    } catch {
      state.tabs = [];
      state.activeTabId = null;
    }
  }

  async function reloadTabsList() {
    if (!state.connected || !hasBridgeMethod('tabs', 'list')) return;
    try {
      const result = await callBridge('tabs', 'list');
      applyTabsPayload(result);
    } catch (error) {
      showToast(`读取标签页失败：${errorText(error)}`, 'error');
    }
  }

  async function createTab(url, profileId) {
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return null;
    }
    if (!requireBridgeMethod('tabs', 'create')) return null;
    try {
      const params = url ? { url, activate: true } : { activate: true };
      if (profileId) params.profileId = profileId;
      const created = await callBridge('tabs', 'create', params);
      const tab = cloneTab(created);
      if (tab && !tab.profileId) {
        tab.profileId = profileId || (activeTab() ? tabProfile(activeTab()).id : DEFAULT_PROFILE_ID);
      }
      if (tab) {
        if (!state.tabs.some((item) => sameId(item.id, tab.id))) state.tabs.push(tab);
        state.activeTabId = tab.id;
        state.overlayPanel = null;
        state.panelKey = null;
        closePopovers();
        closeSessionStack();
        refreshUi();
        return tab;
      }
      await reloadTabsList();
      return activeTab();
    } catch (error) {
      showToast(`新建标签页失败：${errorText(error)}`, 'error');
      return null;
    }
  }

  async function closeTab(id) {
    const tab = findTab(id);
    if (!tab) return;
    if (tab.owner === 'session') {
      showToast('会话标签不可关闭');
      return;
    }
    if (!requireBridgeMethod('tabs', 'close')) return;
    try {
      await callBridge('tabs', 'close', id);
    } catch (error) {
      showToast(`关闭标签页失败：${errorText(error)}`, 'error');
      return;
    }
    const index = state.tabs.findIndex((item) => sameId(item.id, id));
    const userTabs = visibleUserTabs();
    state.tabs = state.tabs.filter((item) => !sameId(item.id, id));
    removeWebview(id);
    if (sameId(state.activeTabId, id)) {
      const removedIndex = userTabs.findIndex((item) => sameId(item.id, id));
      const remainingUserTabs = userTabs.filter((item) => !sameId(item.id, id));
      const next =
        (removedIndex >= 0
          ? remainingUserTabs[Math.min(removedIndex, remainingUserTabs.length - 1)]
          : null) ||
        state.tabs[Math.min(index, state.tabs.length - 1)] ||
        state.tabs[index - 1] ||
        null;
      state.activeTabId = next ? next.id : null;
    }
    refreshUi();
  }

  async function closeActiveTab() {
    const tab = activeTab();
    if (!tab) return;
    if (tab.owner === 'session') {
      showToast('会话标签不可关闭');
      return;
    }
    await closeTab(tab.id);
  }

  function formatRelativeTime(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const diff = Date.now() - ms;
    if (diff < 60000) return '刚刚';
    const minutes = Math.floor(diff / 60000);
    if (minutes < 60) return `${minutes} 分钟前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} 小时前`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days} 天前`;
    try {
      return new Date(ms).toLocaleDateString();
    } catch {
      return '';
    }
  }

  async function openSessionHere() {
    const tab = activeTab();
    const pageUrl = tab && !isBlankUrl(tab.url) ? tab.url : '';
    if (
      hasBridgeMethod('app', 'listWorkspaces') &&
      hasBridgeMethod('app', 'listSessions') &&
      hasBridgeMethod('app', 'openSessionHere')
    ) {
      openSessionPicker(pageUrl);
      return;
    }
    if (!requireBridgeMethod('app', 'openSessionHere')) return;
    const result = await callBridge('app', 'openSessionHere', { url: pageUrl });
    if (result && result.canceled === true) return;
    if (result && result.ok === false) {
      throw new Error(result.error ? String(result.error) : '打开会话失败');
    }
    showToast('已在 ZCode 打开工作区草稿');
  }

  function openSessionPicker(pageUrl) {
    const body = el('div', { class: 'session-picker' });
    const errorBox = el('div', { class: 'form-error', hidden: true, attrs: { role: 'alert' } });
    const content = el('div', { class: 'session-picker-list' });
    body.append(errorBox, content);
    openModal({ title: '就此开会话', body, wide: true });
    const showError = (message) => {
      errorBox.textContent = message;
      errorBox.hidden = false;
    };
    const submitOpen = async (options, successText) => {
      errorBox.hidden = true;
      try {
        const result = await callBridge('app', 'openSessionHere', { url: pageUrl, ...options });
        if (result && result.canceled === true) return;
        if (result && result.ok === false) {
          throw new Error(result.error ? String(result.error) : '打开会话失败');
        }
        closeModal();
        showToast(successText);
      } catch (error) {
        showError(errorText(error));
      }
    };
    let workspaces = [];
    const renderWorkspaces = () => {
      errorBox.hidden = true;
      content.replaceChildren();
      content.append(
        el('div', {
          class: 'session-picker-hint',
          text: '选择要在哪个 ZCode 工作区打开会话',
        }),
      );
      if (!workspaces.length) {
        content.append(el('div', { class: 'session-picker-empty', text: '未找到 ZCode 工作区' }));
      }
      for (const workspace of workspaces) {
        const item = el('button', {
          type: 'button',
          class: 'session-picker-item session-picker-workspace-item',
          dataset: { workspacePath: String(workspace.path || '') },
        });
        item.append(
          el('span', {
            class: 'session-picker-name',
            text: workspace.name || workspace.path || '工作区',
          }),
          el('span', { class: 'session-picker-path', text: workspace.path || '' }),
        );
        item.addEventListener('click', () => void openWorkspaceStep(workspace));
        content.append(item);
      }
    };
    const openWorkspaceStep = async (workspace) => {
      errorBox.hidden = true;
      content.replaceChildren(el('div', { class: 'session-picker-hint', text: '正在读取会话…' }));
      let sessions = [];
      try {
        const result = await callBridge('app', 'listSessions', workspace.path);
        sessions = result && Array.isArray(result.sessions) ? result.sessions : [];
      } catch (error) {
        showError(`读取会话失败：${errorText(error)}`);
      }
      content.replaceChildren();
      const header = el('div', { class: 'session-picker-head' });
      const back = el('button', {
        type: 'button',
        class: 'btn btn-sm session-picker-back',
        text: '← 返回工作区',
      });
      back.addEventListener('click', renderWorkspaces);
      const workspaceInfo = el(
        'div',
        { class: 'session-picker-workspace' },
        el('span', { class: 'session-picker-name', text: workspace.name || workspace.path }),
        el('span', { class: 'session-picker-path', text: workspace.path || '' }),
      );
      header.append(back, workspaceInfo);
      content.append(header);
      const newButton = el('button', {
        type: 'button',
        class: 'session-picker-item session-picker-workspace-item session-picker-new',
      });
      newButton.append(
        el('span', { class: 'session-picker-name', text: '新开会话' }),
        el('span', {
          class: 'session-picker-path',
          text: '在该工作区新建会话草稿',
        }),
      );
      newButton.addEventListener(
        'click',
        () => void submitOpen({ workspacePath: workspace.path }, '已在 ZCode 新建会话'),
      );
      content.append(newButton);
      content.append(el('div', { class: 'session-picker-section', text: '选择已有会话' }));
      if (!sessions.length) {
        content.append(el('div', { class: 'session-picker-empty', text: '该工作区暂无会话' }));
      }
      for (const session of sessions) {
        const item = el('button', {
          type: 'button',
          class: 'session-picker-item',
          dataset: { taskId: String(session.id || '') },
        });
        item.append(
          el('span', {
            class: 'session-picker-name',
            text: session.title || session.id || '未命名会话',
          }),
        );
        const relative = formatRelativeTime(Number(session.updatedAt));
        if (relative) item.append(el('span', { class: 'session-picker-meta', text: relative }));
        item.addEventListener(
          'click',
          () => void submitOpen({ workspacePath: workspace.path, taskId: session.id }, '已在 ZCode 打开会话'),
        );
        content.append(item);
      }
    };
    content.append(el('div', { class: 'session-picker-hint', text: '正在读取工作区…' }));
    void (async () => {
      try {
        const result = await callBridge('app', 'listWorkspaces');
        workspaces = result && Array.isArray(result.workspaces) ? result.workspaces : [];
      } catch (error) {
        showError(`读取工作区失败：${errorText(error)}`);
      }
      renderWorkspaces();
    })();
  }

  async function activateTab(id) {
    const tab = findTab(id);
    if (!tab) return;
    closePopovers();
    closeSessionStack();
    const previousActive = state.activeTabId;
    state.overlayPanel = null;
    state.panelKey = null;
    state.activeTabId = tab.id;
    refreshUi();
    if (!hasBridgeMethod('tabs', 'activate')) return;
    try {
      await callBridge('tabs', 'activate', tab.id);
    } catch (error) {
      state.activeTabId = previousActive;
      refreshUi();
      showToast(`切换标签页失败：${errorText(error)}`, 'error');
    }
  }

  async function navigateActive(url) {
    if (typeof url !== 'string' || !url) return;
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return;
    }
    const internalPanel = internalPanelForUrl(url);
    if (internalPanel) {
      await openInternalPanel(internalPanel);
      return;
    }
    closePopovers();
    closeSessionStack();
    state.overlayPanel = null;
    state.panelKey = null;
    state.addressDirty = false;
    let tab = activeTab();
    if (!tab) {
      await createTab(url);
      return;
    }
    if (!requireBridgeMethod('tabs', 'navigate')) return;
    const previousUrl = tab.url;
    const previousLoading = tab.loading;
    tab.url = url;
    tab.loading = true;
    refreshUi();
    try {
      await callBridge('tabs', 'navigate', tab.id, url);
    } catch (error) {
      tab.url = previousUrl;
      tab.loading = previousLoading;
      refreshUi();
      showToast(`导航失败：${errorText(error)}`, 'error');
    }
  }

  async function submitAddress() {
    const parsed = resolveAddressInput(els.addressInput.value);
    if (parsed.error) {
      els.addressInput.setAttribute('aria-invalid', 'true');
      showToast(parsed.error, 'error');
      return;
    }
    els.addressInput.removeAttribute('aria-invalid');
    state.addressDirty = false;
    const currentTab = activeTab();
    if (currentTab && isBlankUrl(currentTab.url)) {
      await navigateFromNewtab(parsed.url);
    } else {
      await navigateActive(parsed.url);
    }
    if (els.addressInput) {
      try {
        els.addressInput.blur();
      } catch {
        // ignore
      }
    }
  }

  async function goBack() {
    const tab = activeTab();
    if (!tab) return;
    if (!requireBridgeMethod('tabs', 'back')) return;
    await callBridge('tabs', 'back', tab.id);
  }

  async function goForward() {
    const tab = activeTab();
    if (!tab) return;
    if (!requireBridgeMethod('tabs', 'forward')) return;
    await callBridge('tabs', 'forward', tab.id);
  }

  async function reloadOrStop() {
    const tab = activeTab();
    if (!tab || isBlankUrl(tab.url)) return;
    const wasLoading = !!tab.loading;
    if (wasLoading) {
      if (!requireBridgeMethod('tabs', 'stop')) return;
      await callBridge('tabs', 'stop', tab.id);
      tab.loading = false;
    } else {
      if (!requireBridgeMethod('tabs', 'reload')) return;
      tab.loading = true;
      await callBridge('tabs', 'reload', tab.id);
    }
    renderTabStrip();
    renderToolbar();
  }

  async function toggleStar() {
    const tab = activeTab();
    if (!tab || isBlankUrl(tab.url)) {
      showToast('当前页没有可收藏的地址');
      return;
    }
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return;
    }
    if (!state.bookmarksLoaded) {
      await refreshBookmarks({ silent: true, skipRender: true });
    }
    const key = urlKey(tab.url);
    const matches = state.bookmarkIndex.get(key) || [];
    if (matches.length) {
      if (!requireBridgeMethod('bookmarks', 'remove')) return;
      for (const bookmark of matches) {
        await callBridge('bookmarks', 'remove', bookmark.id);
      }
      showToast('已取消收藏当前页');
    } else {
      if (!requireBridgeMethod('bookmarks', 'add')) return;
      const root = state.bookmarks;
      if (!root) {
        showToast('书签尚未加载', 'error');
        return;
      }
      await callBridge('bookmarks', 'add', {
        parentId: root.id,
        title: tabDisplayTitle(tab),
        url: tab.url,
      });
      showToast('已收藏当前页');
    }
    await refreshBookmarks({ silent: true });
  }

  function renderCapabilityMenuActions() {
    if (!els.menuCapabilityActions) return;
    const fragment = document.createDocumentFragment();
    const items = Array.isArray(state.capabilities.items) ? state.capabilities.items : [];
    for (const capability of items) {
      if (!capability || capability.enabled === false) continue;
      const capabilityId = capability.id === undefined || capability.id === null ? '' : String(capability.id);
      if (!capabilityId) continue;
      const actions = Array.isArray(capability.actions) ? capability.actions : [];
      for (const action of actions) {
        if (!action || !action.id || !action.label) continue;
        const label = String(action.label);
        const button = el('button', {
          type: 'button',
          class: 'menu-item',
          role: 'menuitem',
          dataset: { capabilityId, capabilityAction: String(action.id) },
          title:
            typeof action.description === 'string' && action.description.trim()
              ? action.description.trim()
              : label,
        });
        button.append(el('span', { text: label }));
        fragment.append(button);
      }
    }
    els.menuCapabilityActions.replaceChildren(fragment);
    const hasActions = els.menuCapabilityActions.childElementCount > 0;
    if (els.menuCapabilitySection) els.menuCapabilitySection.hidden = !hasActions;
    if (els.menuCapabilityGap) els.menuCapabilityGap.hidden = !hasActions;
  }

  /**
   * Run a capability action in the active page. `options.trigger` names the UI
   * slot that started it; `options.quiet` drops the progress toast for slots
   * that live next to the page (toolbar buttons, context menu).
   */
  async function executeCapabilityAction(capabilityId, actionId, label, options = {}) {
    if (!requireBridgeMethod('capabilities', 'execute')) return;
    const name = label && String(label).trim() ? String(label).trim() : '能力动作';
    const quiet = options.quiet === true;
    if (!quiet) showToast(`正在执行：${name}`);
    try {
      const response = await callBridge('capabilities', 'execute', capabilityId, actionId, options.trigger);
      const result = response && typeof response === 'object' ? response.result : null;
      if (result && typeof result === 'object' && result.canceled === true) return;
      const message =
        result && typeof result === 'object' && typeof result.message === 'string' && result.message.trim()
          ? result.message.trim()
          : quiet
            ? ''
            : `已执行：${name}`;
      if (message) showToast(message);
    } catch (error) {
      showToast(`执行能力失败：${errorText(error)}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // 菜单与弹层
  // ---------------------------------------------------------------------------

  const ALL_URL_SCHEMES = ['http:', 'https:', 'ws:', 'wss:', 'ftp:', 'file:'];

  /** Match one WebExtension-style match pattern; mirrors the main-process matcher. */
  function patternMatchesUrl(pattern, url) {
    if (typeof pattern !== 'string' || !pattern.trim()) return false;
    const source = pattern.trim();
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (source === '<all_urls>') return ALL_URL_SCHEMES.includes(parsed.protocol);
    const match = /^(\*|https?|wss?|ftp|file):\/\/([^/]*)(\/.*)$/.exec(source);
    if (!match) return false;
    const scheme = match[1];
    const hostPattern = match[2].toLowerCase();
    const pathPattern = match[3];
    const protocol = parsed.protocol.slice(0, -1);
    if (scheme === '*') {
      if (protocol !== 'http' && protocol !== 'https') return false;
    } else if (protocol !== scheme) {
      return false;
    }
    if (hostPattern !== '*') {
      const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (hostPattern === '') return scheme === 'file';
      if (hostPattern.startsWith('*.')) {
        const suffix = hostPattern.slice(2);
        if (hostname !== suffix && !hostname.endsWith(`.${suffix}`)) return false;
      } else if (hostname !== hostPattern) {
        return false;
      }
    }
    const target = `${parsed.pathname}${parsed.search}`;
    const escapedPath = pathPattern
      .split('*')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    return new RegExp(`^${escapedPath}$`).test(target);
  }

  /** An absent list matches everything; otherwise any single pattern must match. */
  function matchPatternsMatch(patterns, url) {
    if (!Array.isArray(patterns) || patterns.length === 0) return true;
    return patterns.some((pattern) => patternMatchesUrl(pattern, url));
  }

  function pageMenuItem(label, onClick, options = {}) {
    const item = el('button', {
      type: 'button',
      class: 'menu-item page-menu-item',
      role: 'menuitem',
      title: options.title,
    });
    if (options.disabled) item.disabled = true;
    item.append(el('span', { text: label }));
    item.addEventListener('click', (event) => {
      event.preventDefault();
      if (item.disabled) return;
      closePageMenu();
      void onClick();
    });
    return item;
  }

  function pageMenuDivider() {
    return el('div', { class: 'menu-divider', attrs: { role: 'separator' } });
  }

  /** Capability context-menu entries that apply to this click's target and page. */
  function capabilityMenuContributions(menu) {
    const items = [];
    const capabilities = Array.isArray(state.capabilities.items) ? state.capabilities.items : [];
    for (const capability of capabilities) {
      if (!capability || capability.enabled === false) continue;
      const capabilityId = capability.id === undefined || capability.id === null ? '' : String(capability.id);
      if (!capabilityId) continue;
      const declared = Array.isArray(capability.contextMenus) ? capability.contextMenus : [];
      for (const entry of declared) {
        if (!entry || typeof entry.id !== 'string' || typeof entry.action !== 'string') continue;
        const contexts = Array.isArray(entry.contexts) ? entry.contexts : [];
        if (!contexts.includes(menu.contextType)) continue;
        if (!matchPatternsMatch(entry.documentUrlPatterns, menu.pageUrl)) continue;
        items.push({
          capabilityId,
          menuId: entry.id,
          actionId: entry.action,
          label: String(entry.label || entry.id),
        });
      }
    }
    return items;
  }

  /**
   * Electron's guest `context-menu` params already use window client
   * coordinates (the same space as the browser chrome), so they are used as is.
   * Adding the webview rect on top of them shifts the menu by the toolbar height.
   */
  function pageMenuPoint(menu) {
    return { x: Number(menu.x) || 0, y: Number(menu.y) || 0 };
  }

  function openPageMenu(rawMenu) {
    if (!els.pageMenu || !state.connected) return;
    const menu = rawMenu && typeof rawMenu === 'object' ? rawMenu : null;
    if (!menu || typeof menu.tabId !== 'string') return;
    closeMenuPopover();
    closeBookmarkPopover();
    closePageMenu();
    state.pageMenu = menu;
    const tabId = menu.tabId;
    const text = (value) => (typeof value === 'string' ? value : '');
    const linkUrl = text(menu.linkUrl);
    const srcUrl = text(menu.srcUrl);
    const selectionText = text(menu.selectionText);
    const mediaType = text(menu.mediaType);
    const runCommand = (command) => () =>
      callBridge('tabs', 'pageCommand', tabId, command).catch((error) =>
        showToast(`操作失败：${errorText(error)}`, 'error'),
      );
    const openInTab = (url) => () => void runSafe(() => createTab(url), '新建标签页失败');
    const fragment = document.createDocumentFragment();

    if (mediaType === 'image' && srcUrl) {
      fragment.append(
        pageMenuItem('在新标签页打开图片', openInTab(srcUrl)),
        pageMenuItem('复制图片', runCommand('copy')),
        pageMenuItem('复制图片地址', () => void copyToClipboard(srcUrl)),
      );
    } else if (mediaType === 'video' && srcUrl) {
      fragment.append(
        pageMenuItem('在新标签页打开视频', openInTab(srcUrl)),
        pageMenuItem('复制视频地址', () => void copyToClipboard(srcUrl)),
      );
    } else if (mediaType === 'audio' && srcUrl) {
      fragment.append(pageMenuItem('复制音频地址', () => void copyToClipboard(srcUrl)));
    } else if (linkUrl) {
      fragment.append(
        pageMenuItem('在新标签页打开链接', openInTab(linkUrl)),
        pageMenuItem('在这个配置里打开', () =>
          openProfilePickerForUrl(linkUrl, '在这个配置里打开链接', 'openLink'),
        ),
        pageMenuItem('复制链接地址', () => void copyToClipboard(linkUrl)),
      );
    }
    if (selectionText && mediaType !== 'image') {
      if (menu.isEditable !== true) {
        fragment.append(
          pageMenuItem('翻译所选内容', () =>
            callBridge('tabs', 'translateSelection', tabId).catch((error) =>
              showToast(`翻译失败：${errorText(error)}`, 'error'),
            ),
          ),
        );
      }
      fragment.append(pageMenuItem('复制', runCommand('copy')));
    }
    if (menu.isEditable === true) {
      fragment.append(pageMenuItem('剪切', runCommand('cut')));
      if (!selectionText) fragment.append(pageMenuItem('复制', runCommand('copy')));
      fragment.append(
        pageMenuItem('粘贴', runCommand('paste')),
        pageMenuItem('全选', runCommand('selectAll')),
      );
    }

    const contributions = capabilityMenuContributions(menu);
    if (contributions.length) {
      if (fragment.childNodes.length) fragment.append(pageMenuDivider());
      for (const entry of contributions) {
        const context = {
          contextType: menu.contextType,
          pageUrl: text(menu.pageUrl),
          frameUrl: text(menu.frameUrl),
          linkUrl,
          linkText: text(menu.linkText),
          srcUrl,
          mediaType,
          selectionText,
          x: Number(menu.x) || 0,
          y: Number(menu.y) || 0,
        };
        fragment.append(
          pageMenuItem(entry.label, () =>
            executeCapabilityAction(entry.capabilityId, entry.actionId, entry.label, {
              quiet: true,
              trigger: { source: 'context-menu', id: entry.menuId, context },
            }),
          ),
        );
      }
    }

    const nav = state.navState.get(String(tabId));
    const tabCommand = (method) => () =>
      callBridge('tabs', method, tabId).catch((error) => showToast(`操作失败：${errorText(error)}`, 'error'));
    if (fragment.childNodes.length) fragment.append(pageMenuDivider());
    fragment.append(
      pageMenuItem('后退', tabCommand('back'), { disabled: !!nav && nav.canGoBack === false }),
      pageMenuItem('前进', tabCommand('forward'), { disabled: !!nav && nav.canGoForward === false }),
      pageMenuItem('重新加载', tabCommand('reload')),
    );

    els.pageMenu.replaceChildren(fragment);
    els.pageMenu.hidden = false;
    const root = document.documentElement;
    const viewportWidth = (root && root.clientWidth) || window.innerWidth || 1024;
    const viewportHeight = (root && root.clientHeight) || window.innerHeight || 768;
    const measured = els.pageMenu.getBoundingClientRect();
    const point = pageMenuPoint(menu);
    const left = Math.max(8, Math.min(point.x, viewportWidth - measured.width - 8));
    const top = Math.max(8, Math.min(point.y, viewportHeight - measured.height - 8));
    els.pageMenu.style.left = `${Math.round(left)}px`;
    els.pageMenu.style.top = `${Math.round(top)}px`;
    syncPopoverDismissLayer();
  }

  function closePageMenu() {
    if (!els.pageMenu) return;
    els.pageMenu.hidden = true;
    els.pageMenu.replaceChildren();
    state.pageMenu = null;
    syncPopoverDismissLayer();
  }

  function closeSessionStack() {
    if (!els.sessionStack) return;
    els.sessionStack.classList.add('is-dismissed');
    const focused = document.activeElement;
    if (focused && els.sessionStack.contains(focused) && typeof focused.blur === 'function') {
      try {
        focused.blur();
      } catch {
        // Focus cleanup is best-effort.
      }
    }
  }

  function closeMenuPopover() {
    if (!els.menuPopover) return;
    els.menuPopover.hidden = true;
    if (els.menuBtn) els.menuBtn.setAttribute('aria-expanded', 'false');
    syncPopoverDismissLayer();
  }

  function toggleMenuPopover() {
    if (!els.menuPopover) return;
    if (!els.menuPopover.hidden) {
      closeMenuPopover();
      return;
    }
    closeBookmarkPopover();
    renderCapabilityMenuActions();
    els.menuPopover.hidden = false;
    els.menuBtn.setAttribute('aria-expanded', 'true');
    positionPopover(els.menuPopover, els.menuBtn, 360);
    syncPopoverDismissLayer();
  }

  function closePopovers() {
    closeMenuPopover();
    closeBookmarkPopover();
    closeDownloadsPopover();
    closePageMenu();
  }

  function onDocumentClick(event) {
    const target = event ? event.target : null;
    if (els.pageMenu && !els.pageMenu.hidden) {
      if (!target || typeof target.nodeType !== 'number' || !els.pageMenu.contains(target)) {
        closePageMenu();
      }
    }
    if (els.menuPopover && !els.menuPopover.hidden) {
      if (
        !target ||
        typeof target.nodeType !== 'number' ||
        (!els.menuPopover.contains(target) && !els.menuBtn.contains(target))
      ) {
        closeMenuPopover();
      }
    }
    if (els.bookmarkPopover && !els.bookmarkPopover.hidden) {
      const insideBookmarkButton =
        target &&
        typeof target.closest === 'function' &&
        (target.closest('.bookmark-bar-item.is-folder') || target.closest('.bookmarks-overflow-btn'));
      if (
        !target ||
        typeof target.nodeType !== 'number' ||
        (!bookmarkPopoverContains(target) && !insideBookmarkButton)
      ) {
        closeBookmarkPopover();
      }
    }
    if (els.downloadsPopover && !els.downloadsPopover.hidden) {
      const insideDownloadsButton =
        target &&
        typeof target.closest === 'function' &&
        (target.closest('#downloads-btn') || target.closest('#downloads-popover'));
      if (!target || typeof target.nodeType !== 'number' || !insideDownloadsButton) {
        closeDownloadsPopover();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 内容区面板与内部页
  // ---------------------------------------------------------------------------

  function computePanelMode() {
    if (!state.connected) return 'disconnected';
    const active = activeTab();
    if (!active) return 'newtab';
    const internal = internalPanelForUrl(active.url);
    if (internal) return internal;
    if (state.overlayPanel) return state.overlayPanel;
    if (isBlankUrl(active.url)) return 'newtab';
    if (!isSafePageUrl(active.url)) return 'unsupported';
    return null;
  }

  function loadInternalPanelData(panel) {
    if (panel === 'bookmarks') {
      void runSafe(() => refreshBookmarks({ silent: true }), '读取书签失败');
    } else if (panel === 'history') {
      void runSafe(loadHistory, '读取历史记录失败');
    } else if (panel === 'downloads') {
      void runSafe(loadDownloadsList, '读取下载记录失败');
    } else if (panel === 'passwords') {
      void runSafe(checkPasswordStatus, '读取密码库状态失败');
    } else if (panel === 'capabilities') {
      void runSafe(loadCapabilities, '读取能力列表失败');
    } else if (panel === 'cookies') {
      void runSafe(() => loadCookiesPanel(), '读取 Cookie 失败');
    } else if (panel === 'about') {
      void loadDownloadSettings();
      void runSafe(loadProfiles, '读取账号配置失败');
    }
  }

  function updatePanelMode() {
    if (!els.internalPanel) return;
    const desired = computePanelMode();
    const active = activeTab();
    const key = desired === 'unsupported' ? `unsupported:${active ? active.url : ''}` : desired;
    if (desired !== state.panelMode || key !== state.panelKey) {
      state.panelMode = desired;
      state.panelKey = key;
      if (desired === null) {
        els.internalPanel.hidden = true;
        els.internalPanel.replaceChildren();
      } else {
        renderInternalPanel();
        if (
          desired === 'bookmarks' ||
          desired === 'history' ||
          desired === 'downloads' ||
          desired === 'passwords' ||
          desired === 'capabilities' ||
          desired === 'cookies' ||
          desired === 'about'
        ) {
          loadInternalPanelData(desired);
        }
      }
    } else if (desired === null) {
      els.internalPanel.hidden = true;
    }
    updateWebviewVisibility();
    if (desired === 'newtab') prepareNewtabData();
  }

  function renderInternalPanel() {
    if (!els.internalPanel) return;
    const mode = state.panelMode;
    if (!mode) {
      els.internalPanel.hidden = true;
      return;
    }
    let content = null;
    switch (mode) {
      case 'disconnected':
        content = buildDisconnectedPanel();
        break;
      case 'newtab':
        content = buildNewtabPanel();
        break;
      case 'bookmarks':
        content = buildBookmarksPanel();
        break;
      case 'history':
        content = buildHistoryPanel();
        break;
      case 'downloads':
        content = buildDownloadsPanel();
        break;
      case 'passwords':
        content = buildPasswordsPanel();
        break;
      case 'capabilities':
        content = buildCapabilitiesPanel();
        break;
      case 'cookies':
        content = buildCookiesPanel();
        break;
      case 'about':
        content = buildAboutPanel();
        break;
      case 'unsupported':
        content = buildUnsupportedPanel();
        break;
      default:
        content = null;
    }
    els.internalPanel.hidden = false;
    if (content) els.internalPanel.replaceChildren(content);
    else els.internalPanel.replaceChildren();
    if (mode === 'newtab') renderNewtabSections();
  }

  async function openInternalPanel(panel) {
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return;
    }
    if (!INTERNAL_PAGE_TITLES[panel]) return;
    closePopovers();
    closeSessionStack();
    state.overlayPanel = null;
    state.panelKey = null;
    if (panel === 'history') {
      state.history.query = '';
      state.history.entries = [];
      state.history.error = '';
      state.history.loading = true;
    }
    if (panel === 'downloads') {
      state.downloads.query = '';
      state.downloads.page = 0;
      state.downloads.error = '';
      state.downloads.loading = true;
    }
    if (panel === 'passwords') {
      state.passwords.query = '';
      state.passwords.error = '';
      state.passwords.loading = false;
      state.passwords.checked = false;
    }
    if (panel === 'capabilities') {
      state.capabilities.error = '';
      state.capabilities.loading = true;
    }
    if (panel === 'cookies') {
      state.cookies.loaded = false;
      state.cookies.error = '';
      state.cookies.page = 0;
      state.cookies.itemPage = 0;
      state.cookies.loading = true;
    }
    const alreadyOpen = state.panelMode === panel;
    const existing = state.tabs.find((tab) => tab.owner === 'user' && internalPanelForUrl(tab.url) === panel);
    if (existing) {
      await activateTab(existing.id);
    } else {
      await createTab(internalUrlForPanel(panel));
    }
    if (alreadyOpen) {
      renderInternalPanel();
      loadInternalPanelData(panel);
    }
  }

  function closeOverlayPanel() {
    if (!state.overlayPanel) return;
    state.overlayPanel = null;
    state.panelKey = null;
    updatePanelMode();
  }

  function pageRoot(name) {
    return el('div', { class: 'page', dataset: { panel: name } });
  }

  function pageHeader(title, subtitle, actions) {
    const heading = el('div', { class: 'page-heading' }, el('h1', { class: 'page-title', text: title }));
    if (subtitle) heading.append(el('p', { class: 'page-subtitle', text: subtitle }));
    const header = el('div', { class: 'page-header' }, heading);
    if (actions && actions.length) header.append(el('div', { class: 'page-actions' }, actions));
    return header;
  }

  function emptyText(text) {
    return el('div', { class: 'empty-state', text });
  }

  function buildInlineError(message, retry) {
    const box = el('div', { class: 'form-error', attrs: { role: 'alert' } }, el('span', { text: message }));
    if (retry) {
      const btn = el('button', {
        type: 'button',
        class: 'btn btn-sm',
        text: '重试',
        styles: { marginLeft: '8px' },
      });
      btn.addEventListener('click', () => retry());
      box.append(btn);
    }
    return box;
  }

  function buildDisconnectedPanel() {
    const root = pageRoot('disconnected');
    const card = el('div', { class: 'card notice-card' });
    card.append(
      el('h1', { text: STRINGS.disconnected }),
      el('p', { text: STRINGS.disconnectedDetail }),
      el('p', {
        class: 'muted',
        text: '标签、导航与本地数据操作已停用；通过主进程 BrowserWindow 加载本页面后将自动恢复。',
      }),
    );
    root.append(card);
    return root;
  }

  function buildUnsupportedPanel() {
    const root = pageRoot('unsupported');
    const active = activeTab();
    const card = el('div', { class: 'card notice-card' });
    card.append(
      el('h1', { text: '无法打开此地址' }),
      el('p', { text: '当前地址的协议不在浏览器视图的支持范围内。' }),
      el('p', { class: 'muted', text: active ? active.url : '' }),
    );
    root.append(card);
    return root;
  }

  // ---------------------------------------------------------------------------
  // 新标签页
  // ---------------------------------------------------------------------------

  function computeQuickLinks() {
    const rootBookmarks =
      state.bookmarks && Array.isArray(state.bookmarks.children)
        ? state.bookmarks.children
            .filter((node) => isBookmarkNode(node))
            .slice(0, 8)
            .map((node) => ({ title: nodeTitle(node, node.url), url: node.url.trim() }))
        : [];
    if (rootBookmarks.length) return rootBookmarks;
    const topHistory = [...state.recentHistory]
      .filter((entry) => entry && typeof entry.url === 'string' && entry.url.trim())
      .sort((left, right) => (Number(right.visitCount) || 0) - (Number(left.visitCount) || 0))
      .slice(0, 6)
      .map((entry) => ({ title: entry.title || hostLabel(entry.url) || entry.url, url: entry.url.trim() }));
    if (topHistory.length) return topHistory;
    return DEFAULT_QUICK_LINKS;
  }

  function buildNewtabPanel() {
    const root = pageRoot('newtab');
    const wrap = el('div', { class: 'newtab' });
    wrap.append(el('h1', { class: 'newtab-title', text: STRINGS.newTab }));
    const form = el('form', { class: 'newtab-search', attrs: { role: 'search' } });
    const input = el('input', {
      class: 'newtab-search-input',
      type: 'search',
      placeholder: '搜索或输入网址',
      attrs: { 'aria-label': '搜索或输入网址', autocomplete: 'off', spellcheck: 'false' },
    });
    const submit = el('button', { class: 'btn btn-primary', type: 'submit' }, el('span', { text: '搜索' }));
    form.append(input, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void submitNewtabSearch(input.value);
    });
    wrap.append(form);
    wrap.append(
      el(
        'section',
        { class: 'newtab-section' },
        el('h2', { class: 'section-title', text: '常用入口' }),
        el('div', { class: 'quick-grid', dataset: { newtab: 'quick' } }),
      ),
    );
    wrap.append(
      el(
        'section',
        { class: 'newtab-section' },
        el('h2', { class: 'section-title', text: '最近访问' }),
        el('div', { class: 'recent-list', dataset: { newtab: 'recent' } }),
      ),
    );
    root.append(wrap);
    return root;
  }

  function renderNewtabSections() {
    if (state.panelMode !== 'newtab') return;
    const quickGrid = els.internalPanel.querySelector('[data-newtab="quick"]');
    const recentList = els.internalPanel.querySelector('[data-newtab="recent"]');
    if (!quickGrid || !recentList) return;
    const quickFragment = document.createDocumentFragment();
    for (const item of computeQuickLinks()) {
      const card = el('button', {
        type: 'button',
        class: 'quick-card',
        title: item.url,
        dataset: { quickUrl: item.url },
      });
      card.append(
        el('span', { class: 'quick-card-title', text: item.title || hostLabel(item.url) || item.url }),
        el('span', { class: 'quick-card-url', text: item.url }),
      );
      card.addEventListener('click', () => {
        void runSafe(() => navigateFromNewtab(item.url), '导航失败');
      });
      quickFragment.append(card);
    }
    quickGrid.replaceChildren(quickFragment);

    const recentFragment = document.createDocumentFragment();
    const recent = state.recentHistory.slice(0, 8);
    if (!recent.length) {
      recentFragment.append(emptyText(STRINGS.emptyHistory));
    } else {
      for (const entry of recent) {
        const url = typeof entry.url === 'string' ? entry.url : '';
        if (!url) continue;
        const button = el('button', {
          type: 'button',
          class: 'recent-item',
          title: url,
          dataset: { recentUrl: url },
        });
        button.append(
          createFavicon({ url, title: entry.title || '' }),
          el(
            'span',
            { class: 'recent-item-main' },
            el('span', { class: 'recent-item-title', text: entry.title || hostLabel(url) || url }),
            el('span', { class: 'recent-item-url', text: url }),
          ),
          el('span', { class: 'recent-item-time', text: formatTime(entry.lastVisitAt) }),
        );
        button.addEventListener('click', () => {
          void runSafe(() => navigateFromNewtab(url), '导航失败');
        });
        recentFragment.append(button);
      }
    }
    recentList.replaceChildren(recentFragment);
  }

  function prepareNewtabData(force = false) {
    if (!state.connected || state.newtabLoading) return;
    if (state.newtabLoaded && !force) return;
    state.newtabLoading = true;
    void (async () => {
      let entries = [];
      if (hasBridgeMethod('history', 'search')) {
        try {
          const result = await callBridge('history', 'search', '', 8);
          if (Array.isArray(result)) entries = result;
        } catch {
          entries = [];
        }
      }
      state.recentHistory = entries;
      state.newtabLoaded = true;
      state.newtabLoading = false;
      if (state.panelMode === 'newtab') renderNewtabSections();
    })();
  }

  async function submitNewtabSearch(raw) {
    const value = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!value) return;
    const parsed = normalizeAddress(value);
    let target;
    if (!parsed.error && parsed.url && !isBlankUrl(parsed.url)) target = parsed.url;
    else target = `${SEARCH_URL}${encodeURIComponent(value)}`;
    await navigateFromNewtab(target);
  }

  // ---------------------------------------------------------------------------
  // 书签管理页
  // ---------------------------------------------------------------------------

  function buildBookmarksPanel() {
    const root = pageRoot('bookmarks');
    const actions = [
      buttonNode('新建书签', { kind: 'btn-primary', icon: 'plus', onClick: () => openBookmarkForm(null) }),
      buttonNode('新建文件夹', { icon: 'folder', onClick: () => openFolderForm(null) }),
      buttonNode('导入 Firefox HTML', {
        onClick: () => {
          if (requireBridgeMethod('bookmarks', 'importFirefoxHtml')) els.bookmarkImportFile.click();
        },
      }),
      buttonNode('从 Firefox 导入', { onClick: () => importBookmarksFromFirefox() }),
      buttonNode('导出 HTML', { onClick: () => exportBookmarks() }),
      buttonNode('刷新', { onClick: () => refreshBookmarks() }),
    ];
    root.append(
      pageHeader('书签管理', '管理本地书签与文件夹，支持 Firefox / Netscape 书签 HTML 导入导出', actions),
    );
    const tree = state.bookmarks;
    if (!tree) {
      root.append(emptyText(state.bookmarksLoaded ? '书签不可用' : '正在加载书签…'));
      return root;
    }
    const selected = ensureSelectedFolder() || tree;
    const folders = walkFolders(tree);
    const layout = el('div', { class: 'manager-layout' });
    const aside = el('aside', { class: 'folder-tree', attrs: { 'aria-label': '书签文件夹' } });
    for (const { node, depth } of folders) {
      const item = el('button', {
        type: 'button',
        class: `folder-tree-item${sameId(node.id, selected.id) ? ' is-active' : ''}`,
        title: nodeTitle(node, '未命名文件夹'),
        dataset: { folderId: String(node.id) },
        styles: { paddingLeft: `${8 + depth * 14}px` },
      });
      item.append(
        el('span', { class: 'icon' }, makeIcon('folder', 13)),
        el('span', { text: nodeTitle(node, '书签') }),
      );
      item.addEventListener('click', () => {
        state.bookmarkManager.selectedFolderId = node.id;
        state.bookmarkManager.listPage = 0;
        renderInternalPanel();
      });
      bindBookmarkDropTarget(item, node.id);
      aside.append(item);
    }
    const pathNodes = folderPathNodes(tree, selected.id) || [tree];
    const breadcrumb = pathNodes.map((node) => nodeTitle(node, '书签')).join(' / ');
    const children = Array.isArray(selected.children) ? selected.children : [];
    const childrenPage = paginateList(children, state.bookmarkManager.listPage);
    state.bookmarkManager.listPage = childrenPage.page;
    const list = el('div', { class: 'folder-list' });
    if (!children.length) list.append(emptyText('此文件夹为空'));
    childrenPage.items.forEach((child) => {
      if (isFolderNode(child)) list.append(buildBookmarkRow(child, true, selected.id));
      else if (isBookmarkNode(child)) list.append(buildBookmarkRow(child, false, selected.id));
    });
    const listPager = buildPager(childrenPage, (next) => {
      state.bookmarkManager.listPage = Math.max(0, next);
      renderInternalPanel();
    });
    if (listPager) list.append(listPager);
    const bulkBar = buildBookmarkBulkBar(children);
    const main = el(
      'section',
      { class: 'manager-main' },
      el(
        'div',
        { class: 'manager-main-header' },
        el('div', { class: 'breadcrumb', text: breadcrumb }),
        el('span', { class: 'muted', text: `${children.length} 项` }),
      ),
      bulkBar,
      list,
    );
    layout.append(aside, main);
    root.append(layout);
    return root;
  }

  function buildBookmarkBulkBar(children) {
    const bar = el('div', { class: 'manager-bulk-bar' });
    const childIds = children.map((child) => String(child.id));
    const selectedIds = (state.bookmarkManager.selectedIds || []).map(String);
    const selectedInFolder = childIds.filter((id) => selectedIds.includes(id));
    const selectAllLabel = el('label', { class: 'row-select-label' });
    const selectAll = el('input', {
      type: 'checkbox',
      class: 'row-select',
      disabled: !childIds.length,
      attrs: { 'aria-label': '全选当前文件夹' },
    });
    selectAll.checked = childIds.length > 0 && selectedInFolder.length === childIds.length;
    selectAll.indeterminate = selectedInFolder.length > 0 && selectedInFolder.length < childIds.length;
    selectAll.addEventListener('click', (event) => event.stopPropagation());
    selectAll.addEventListener('change', () => {
      const current = new Set((state.bookmarkManager.selectedIds || []).map(String));
      for (const id of childIds) {
        if (selectAll.checked) current.add(id);
        else current.delete(id);
      }
      state.bookmarkManager.selectedIds = [...current];
      renderInternalPanel();
    });
    selectAllLabel.append(selectAll, el('span', { text: '全选' }));
    bar.append(selectAllLabel);
    if (selectedIds.length) {
      bar.append(
        el('span', { class: 'muted', text: `已选 ${selectedIds.length} 项` }),
        buttonNode('移动到…', { kind: 'btn-sm', onClick: () => openMoveBookmarksDialog() }),
        buttonNode('删除', { kind: 'btn-sm btn-danger', onClick: () => confirmDeleteSelectedBookmarks() }),
        buttonNode('取消选择', {
          kind: 'btn-sm',
          onClick: () => {
            state.bookmarkManager.selectedIds = [];
            renderInternalPanel();
          },
        }),
      );
    } else {
      bar.append(
        el('span', { class: 'muted', text: '勾选或 Ctrl 点击多选；拖到行上下调整顺序，拖到左侧文件夹移入' }),
      );
    }
    return bar;
  }

  function clearBookmarkDropTargets() {
    for (const target of document.querySelectorAll('.is-drop-target'))
      target.classList.remove('is-drop-target');
  }

  function clearBookmarkDropIndicators() {
    const target = state.bookmarkManager.dropIndicatorEl;
    if (target) {
      target.classList.remove('is-drop-before', 'is-drop-after');
      if (target.dataset) delete target.dataset.bookmarkDropPosition;
    }
    state.bookmarkManager.dropIndicatorEl = null;
    state.bookmarkManager.dropPosition = null;
  }

  function bookmarkDragIds(event) {
    const stored = state.bookmarkManager.draggingIds;
    if (Array.isArray(stored) && stored.length) return stored.map(String);
    try {
      const raw = event.dataTransfer && event.dataTransfer.getData('application/x-zcode-bookmarks');
      if (typeof raw === 'string' && raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map(String);
      }
    } catch {
      // Drag data can be unavailable in synthetic events.
    }
    return [];
  }

  function setBookmarkDragLayer(active) {
    if (!els.popoverDismiss || !els.popoverDismiss.style) return;
    els.popoverDismiss.style.pointerEvents = active ? 'none' : '';
  }

  function bindBookmarkDragSource(element, id) {
    element.addEventListener('dragstart', (event) => {
      const unique = [String(id)];
      state.bookmarkManager.draggingIds = unique;
      element.classList.add('is-dragging');
      setBookmarkDragLayer(true);
      if (event.dataTransfer) {
        try {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('application/x-zcode-bookmarks', JSON.stringify(unique));
          event.dataTransfer.setData('text/plain', unique.join('\n'));
        } catch {
          // Drag data is optional; in-memory draggingIds still drives drops.
        }
      }
    });
    element.addEventListener('dragend', () => {
      state.bookmarkManager.draggingIds = [];
      element.classList.remove('is-dragging');
      setBookmarkDragLayer(false);
      clearBookmarkDropTargets();
      clearBookmarkDropIndicators();
    });
  }

  function openBookmarkInNewTab(url) {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!target) return;
    closePopovers();
    closeBookmarkPopover();
    void runSafe(() => createTab(target), '新建标签页失败');
  }

  function positionFloatingMenu(menu, x, y) {
    if (!menu) return;
    const root = document.documentElement;
    const viewportWidth = (root && root.clientWidth) || window.innerWidth || 1024;
    const viewportHeight = (root && root.clientHeight) || window.innerHeight || 768;
    const measured = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(Number(x) || 0, viewportWidth - measured.width - 8));
    const top = Math.max(8, Math.min(Number(y) || 0, viewportHeight - measured.height - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function openBookmarkContextMenu(url, event) {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!target) return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!els.pageMenu) return;
    closeMenuPopover();
    closeBookmarkPopover();
    closePageMenu();
    els.pageMenu.replaceChildren(
      pageMenuItem('在新标签页打开', () => openBookmarkInNewTab(target)),
      pageMenuItem('在这个配置里打开', () =>
        openProfilePickerForUrl(target, '在这个配置里打开书签', 'openBookmark'),
      ),
      pageMenuItem('复制链接地址', () => void copyToClipboard(target)),
    );
    els.pageMenu.hidden = false;
    const x = event && typeof event.clientX === 'number' ? event.clientX : 8;
    const y = event && typeof event.clientY === 'number' ? event.clientY : 8;
    positionFloatingMenu(els.pageMenu, x, y);
    syncPopoverDismissLayer();
  }

  function bookmarkDropPosition(element, event, horizontal = false) {
    const rect = element.getBoundingClientRect();
    if (horizontal) {
      if (rect.width > 0 && typeof event.clientX === 'number') {
        return event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
      }
      return 'before';
    }
    if (rect.height > 0 && typeof event.clientY === 'number') {
      return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    }
    return 'before';
  }

  function bindBookmarkPositionDrop(element, parentId, targetId, options = {}) {
    const horizontal = options.horizontal === true;
    let dragRect = null;
    element.addEventListener('dragenter', () => {
      dragRect = null;
    });
    element.addEventListener('dragover', (event) => {
      if (!state.bookmarkManager.draggingIds.length) return;
      event.preventDefault();
      if (!dragRect) dragRect = element.getBoundingClientRect();
      let position = 'before';
      if (horizontal) {
        if (dragRect.width > 0 && typeof event.clientX === 'number') {
          position = event.clientX < dragRect.left + dragRect.width / 2 ? 'before' : 'after';
        }
      } else if (dragRect.height > 0 && typeof event.clientY === 'number') {
        position = event.clientY < dragRect.top + dragRect.height / 2 ? 'before' : 'after';
      }
      if (
        state.bookmarkManager.dropIndicatorEl === element &&
        state.bookmarkManager.dropPosition === position
      ) {
        return;
      }
      clearBookmarkDropIndicators();
      element.classList.add(position === 'before' ? 'is-drop-before' : 'is-drop-after');
      if (element.dataset) element.dataset.bookmarkDropPosition = position;
      state.bookmarkManager.dropIndicatorEl = element;
      state.bookmarkManager.dropPosition = position;
      if (event.dataTransfer) {
        try {
          event.dataTransfer.dropEffect = 'move';
        } catch {
          // Best-effort drop effect for synthetic events.
        }
      }
    });
    element.addEventListener('dragleave', () => {
      dragRect = null;
      element.classList.remove('is-drop-before', 'is-drop-after');
      if (element.dataset) delete element.dataset.bookmarkDropPosition;
      if (state.bookmarkManager.dropIndicatorEl === element) {
        state.bookmarkManager.dropIndicatorEl = null;
        state.bookmarkManager.dropPosition = null;
      }
    });
    element.addEventListener('drop', (event) => {
      const ids = bookmarkDragIds(event);
      const position =
        (element.dataset && element.dataset.bookmarkDropPosition) ||
        bookmarkDropPosition(element, event, horizontal);
      clearBookmarkDropIndicators();
      clearBookmarkDropTargets();
      state.bookmarkManager.draggingIds = [];
      if (!ids.length) return;
      event.preventDefault();
      event.stopPropagation();
      void runSafe(
        () => moveBookmarksToPosition(ids, String(parentId), position, String(targetId)),
        '移动书签失败',
      );
    });
  }

  function bindBookmarkDropTarget(target, folderId) {
    target.addEventListener('dragover', (event) => {
      if (!state.bookmarkManager.draggingIds.length) return;
      event.preventDefault();
      clearBookmarkDropIndicators();
      if (event.dataTransfer) {
        try {
          event.dataTransfer.dropEffect = 'move';
        } catch {
          // Best-effort drop effect for synthetic events.
        }
      }
      target.classList.add('is-drop-target');
    });
    target.addEventListener('dragleave', () => target.classList.remove('is-drop-target'));
    target.addEventListener('drop', (event) => {
      const ids = bookmarkDragIds(event);
      target.classList.remove('is-drop-target');
      clearBookmarkDropIndicators();
      state.bookmarkManager.draggingIds = [];
      if (!ids.length) return;
      event.preventDefault();
      event.stopPropagation();
      void runSafe(() => moveBookmarksToFolder(ids, String(folderId)), '移动书签失败');
    });
  }

  async function moveBookmarksToPosition(ids, parentId, position, targetId) {
    const targetParentId = String(parentId);
    const targetKey = String(targetId);
    const moving = topLevelBookmarkSelection(ids).filter((id) => !sameId(id, targetKey));
    if (!moving.length) return;
    if (!requireBridgeMethod('bookmarks', 'move')) return;
    const tree = state.bookmarks;
    const parent = tree ? findFolderById(tree, targetParentId) : null;
    const siblings =
      parent && Array.isArray(parent.children) ? parent.children.map((child) => String(child.id)) : [];
    const ordered = moving.slice().sort((left, right) => {
      const leftIndex = siblings.indexOf(left);
      const rightIndex = siblings.indexOf(right);
      if (leftIndex !== -1 && rightIndex !== -1) return leftIndex - rightIndex;
      if (leftIndex !== -1) return -1;
      if (rightIndex !== -1) return 1;
      return 0;
    });
    const remaining = siblings.filter((id) => !ordered.some((movingId) => sameId(movingId, id)));
    const targetPos = remaining.findIndex((id) => sameId(id, targetKey));
    let insertIndex = 0;
    if (targetPos >= 0) insertIndex = position === 'after' ? targetPos + 1 : targetPos;
    else insertIndex = position === 'after' ? remaining.length : 0;
    insertIndex = Math.max(0, Math.min(insertIndex, remaining.length));
    showToast('正在移动书签…');
    await new Promise((resolve) => setTimeout(resolve, 0));
    let moved = 0;
    let failed = 0;
    const anyInTarget = ordered.some((id) => siblings.some((existing) => sameId(existing, id)));
    if (ordered.length === 1 || !anyInTarget) {
      let index = insertIndex;
      for (const id of ordered) {
        try {
          await callBridge('bookmarks', 'move', id, targetParentId, index);
          moved += 1;
          index += 1;
        } catch {
          failed += 1;
        }
      }
    } else {
      // Moving siblings inside the same folder changes indices as each one
      // leaves; park them at the tail first, then insert them in order.
      const parked = [];
      for (const id of ordered) {
        try {
          await callBridge('bookmarks', 'move', id, targetParentId);
          parked.push(id);
        } catch {
          failed += 1;
        }
      }
      for (let offset = 0; offset < parked.length; offset += 1) {
        try {
          await callBridge('bookmarks', 'move', parked[offset], targetParentId, insertIndex + offset);
          moved += 1;
        } catch {
          failed += 1;
        }
      }
    }
    state.bookmarkManager.selectedIds = [];
    state.bookmarkManager.draggingIds = [];
    setBookmarkDragLayer(false);
    clearBookmarkDropIndicators();
    clearBookmarkDropTargets();
    await refreshBookmarks({ silent: true });
    refreshOpenBookmarkOverflowPopover();
    if (!failed) showToast(`已移动 ${moved} 项`);
    else if (!moved) showToast('移动失败', 'error');
    else showToast(`已移动 ${moved} 项，${failed} 项失败`, 'error');
  }

  async function moveBookmarksToFolder(ids, parentId) {
    const targetId = String(parentId);
    const moving = topLevelBookmarkSelection(ids).filter((id) => !sameId(id, targetId));
    if (!moving.length) return;
    if (!requireBridgeMethod('bookmarks', 'move')) return;
    showToast('正在移动书签…');
    await new Promise((resolve) => setTimeout(resolve, 0));
    let moved = 0;
    let failed = 0;
    for (const id of moving) {
      try {
        await callBridge('bookmarks', 'move', id, targetId);
        moved += 1;
      } catch {
        failed += 1;
      }
    }
    state.bookmarkManager.selectedIds = [];
    state.bookmarkManager.draggingIds = [];
    setBookmarkDragLayer(false);
    clearBookmarkDropIndicators();
    await refreshBookmarks({ silent: true });
    refreshOpenBookmarkOverflowPopover();
    if (!failed) showToast(`已移动 ${moved} 项`);
    else if (!moved) showToast('移动失败', 'error');
    else showToast(`已移动 ${moved} 项，${failed} 项失败`, 'error');
  }

  function openMoveBookmarksDialog() {
    const ids = (state.bookmarkManager.selectedIds || []).map(String);
    if (!ids.length) return;
    if (!requireBridgeMethod('bookmarks', 'move')) return;
    const tree = state.bookmarks;
    if (!tree) return;
    const folders = walkFolders(tree);
    let select = null;
    openFormModal({
      title: `移动 ${ids.length} 项`,
      submitLabel: '移动',
      build(body) {
        select = el('select', { class: 'select' });
        populateFolderSelect(select, folders, ensureSelectedFolder()?.id ?? tree.id);
        body.append(formField('目标文件夹', select));
      },
      async onSubmit() {
        await moveBookmarksToFolder(ids, select.value);
      },
    });
  }

  function confirmDeleteSelectedBookmarks() {
    const ids = topLevelBookmarkSelection(state.bookmarkManager.selectedIds || []);
    if (!ids.length) return;
    if (!requireBridgeMethod('bookmarks', 'remove')) return;
    confirmAction({
      title: '删除书签',
      message: `确认删除选中的 ${ids.length} 项？`,
      confirmLabel: '删除',
      onConfirm: async () => {
        let removed = 0;
        for (const id of ids) {
          try {
            await callBridge('bookmarks', 'remove', id);
            removed += 1;
          } catch {
            // A selected folder removal can already take a selected child with it.
          }
        }
        state.bookmarkManager.selectedIds = [];
        showToast(`已删除 ${removed} 项`);
        await refreshBookmarks({ silent: true });
      },
    });
  }

  function buildBookmarkRow(node, isFolder, parentFolderId) {
    const id = String(node.id);
    const selected = bookmarkSelected(id);
    const title = nodeTitle(node, isFolder ? '未命名文件夹' : node.url);
    const row = el('div', {
      class: `list-row${selected ? ' is-selected' : ''}${isFolder ? ' is-folder-row' : ''}`,
      dataset: { bookmarkId: id },
      draggable: true,
    });
    const checkbox = el('input', {
      type: 'checkbox',
      class: 'row-select',
      checked: selected,
      attrs: { 'aria-label': `选择 ${title}` },
    });
    checkbox.addEventListener('click', (event) => event.stopPropagation());
    checkbox.addEventListener('change', () => {
      toggleBookmarkSelection(id, checkbox.checked);
      renderInternalPanel();
    });
    const mainBtn = el('button', { type: 'button', class: 'row-main' });
    mainBtn.append(
      isFolder ? el('span', { class: 'icon' }, makeIcon('folder', 14)) : bookmarkFavicon(node.url, 14),
      el(
        'span',
        { class: 'row-text' },
        el('span', { class: 'row-title', text: nodeTitle(node, isFolder ? '未命名文件夹' : node.url) }),
        el('span', {
          class: 'row-subtitle',
          text: isFolder ? `文件夹 · ${(node.children || []).length} 项` : node.url,
        }),
      ),
    );
    if (isFolder) {
      mainBtn.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          toggleBookmarkSelection(id);
          renderInternalPanel();
          return;
        }
        state.bookmarkManager.selectedFolderId = node.id;
        renderInternalPanel();
      });
    } else {
      mainBtn.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          toggleBookmarkSelection(id);
          renderInternalPanel();
          return;
        }
        closeOverlayPanel();
        void runSafe(() => navigateActive(node.url.trim()), '导航失败');
      });
      mainBtn.addEventListener('contextmenu', (event) => {
        openBookmarkContextMenu(node.url.trim(), event);
      });
    }
    const folderId =
      parentFolderId === undefined || parentFolderId === null
        ? state.bookmarks
          ? String(state.bookmarks.id)
          : 'root'
        : String(parentFolderId);
    bindBookmarkPositionDrop(row, folderId, id);
    row.addEventListener('dragstart', (event) => {
      const ids = selected ? (state.bookmarkManager.selectedIds || []).map(String) : [id];
      const unique = [...new Set(ids.length ? ids : [id])];
      state.bookmarkManager.draggingIds = unique;
      row.classList.add('is-dragging');
      if (event.dataTransfer) {
        try {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('application/x-zcode-bookmarks', JSON.stringify(unique));
          event.dataTransfer.setData('text/plain', unique.join('\n'));
        } catch {
          // Drag data is optional; in-memory draggingIds still drives drops.
        }
      }
    });
    row.addEventListener('dragend', () => {
      state.bookmarkManager.draggingIds = [];
      row.classList.remove('is-dragging');
      clearBookmarkDropTargets();
      clearBookmarkDropIndicators();
    });
    const actions = el('div', { class: 'row-actions' });
    if (!isFolder) {
      actions.append(
        buttonNode('打开', {
          kind: 'btn-sm',
          onClick: () => {
            closeOverlayPanel();
            return navigateActive(node.url.trim());
          },
        }),
      );
    }
    actions.append(
      buttonNode(isFolder ? '重命名' : '编辑', {
        kind: 'btn-sm',
        onClick: () => {
          if (isFolder) openFolderForm(node);
          else openBookmarkForm(node);
        },
      }),
      buttonNode('删除', { kind: 'btn-sm btn-danger', onClick: () => confirmDeleteBookmark(node, isFolder) }),
    );
    row.append(checkbox, mainBtn, actions);
    return row;
  }

  function populateFolderSelect(select, folders, selectedId) {
    for (const { node, depth } of folders) {
      const option = el('option', {
        value: String(node.id),
        text: `${'\u00a0\u00a0'.repeat(depth)}${nodeTitle(node, '书签')}`,
      });
      if (selectedId !== null && selectedId !== undefined && sameId(node.id, selectedId))
        option.selected = true;
      select.append(option);
    }
  }

  function openBookmarkForm(editNode) {
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return;
    }
    const tree = state.bookmarks;
    if (!tree) {
      showToast('书签尚未加载', 'error');
      return;
    }
    const editing = !!editNode;
    if (!editing && !requireBridgeMethod('bookmarks', 'add')) return;
    if (editing && !requireBridgeMethod('bookmarks', 'update')) return;
    const defaultParent = ensureSelectedFolder() || tree;
    const folders = walkFolders(tree);
    const byId = new Map(folders.map(({ node }) => [String(node.id), node]));
    let titleInput = null;
    let urlInput = null;
    let parentSelect = null;
    openFormModal({
      title: editing ? '编辑书签' : '新建书签',
      submitLabel: editing ? '保存' : '添加',
      build(body) {
        const active = activeTab();
        const initialUrl = editing ? editNode.url : active && !isBlankUrl(active.url) ? active.url : '';
        titleInput = el('input', {
          class: 'input',
          type: 'text',
          value: editing ? nodeTitle(editNode, '') : '',
          placeholder: '书签标题',
          attrs: { spellcheck: 'false' },
        });
        urlInput = el('input', {
          class: 'input',
          type: 'text',
          value: initialUrl || '',
          placeholder: 'https://example.com',
          attrs: { spellcheck: 'false' },
        });
        body.append(formField('标题', titleInput, '留空时使用网址作为标题'), formField('网址', urlInput));
        if (!editing) {
          parentSelect = el('select', { class: 'select' });
          populateFolderSelect(parentSelect, folders, defaultParent.id);
          body.append(formField('父文件夹', parentSelect));
        }
      },
      async onSubmit() {
        const parsed = normalizeAddress(urlInput.value);
        if (parsed.error) throw new Error(parsed.error);
        if (!parsed.url || isBlankUrl(parsed.url)) throw new Error('请输入有效的书签网址');
        const title = String(titleInput.value || '').trim() || parsed.url;
        const url = parsed.url;
        if (editing) {
          await callBridge('bookmarks', 'update', editNode.id, { title, url });
          showToast('书签已更新');
        } else {
          const parentNode = byId.get(parentSelect.value) || defaultParent;
          await callBridge('bookmarks', 'add', { parentId: parentNode.id, title, url });
          state.bookmarkManager.selectedFolderId = parentNode.id;
          showToast('已添加书签');
        }
        await refreshBookmarks({ silent: true });
      },
    });
  }

  function canCreateFolder() {
    return hasBridgeMethod('bookmarks', 'addFolder') || hasBridgeMethod('bookmarks', 'add');
  }

  async function addBookmarkFolder(parentId, title) {
    if (hasBridgeMethod('bookmarks', 'addFolder')) {
      return callBridge('bookmarks', 'addFolder', { parentId, title });
    }
    // 约定之外的兼容形态：bookmarks.add 仅传 parentId/title/kind 创建文件夹。
    return callBridge('bookmarks', 'add', { parentId, title, kind: 'folder' });
  }

  function openFolderForm(editNode) {
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return;
    }
    const tree = state.bookmarks;
    if (!tree) {
      showToast('书签尚未加载', 'error');
      return;
    }
    const editing = !!editNode;
    if (!editing && !canCreateFolder()) {
      showToast('当前主进程未提供新建文件夹接口。', 'error');
      return;
    }
    if (editing && !requireBridgeMethod('bookmarks', 'update')) return;
    const defaultParent = ensureSelectedFolder() || tree;
    const folders = walkFolders(tree);
    const byId = new Map(folders.map(({ node }) => [String(node.id), node]));
    let nameInput = null;
    let parentSelect = null;
    openFormModal({
      title: editing ? '重命名文件夹' : '新建文件夹',
      submitLabel: editing ? '保存' : '创建',
      build(body) {
        nameInput = el('input', {
          class: 'input',
          type: 'text',
          value: editing ? nodeTitle(editNode, '') : '',
          placeholder: '文件夹名称',
          attrs: { spellcheck: 'false' },
        });
        body.append(formField('名称', nameInput));
        if (!editing) {
          parentSelect = el('select', { class: 'select' });
          populateFolderSelect(parentSelect, folders, defaultParent.id);
          body.append(formField('父文件夹', parentSelect));
        }
      },
      async onSubmit() {
        const title = String(nameInput.value || '').trim();
        if (!title) throw new Error('请输入文件夹名称');
        if (editing) {
          await callBridge('bookmarks', 'update', editNode.id, { title });
          showToast('文件夹已重命名');
        } else {
          const parentNode = byId.get(parentSelect.value) || defaultParent;
          await addBookmarkFolder(parentNode.id, title);
          state.bookmarkManager.selectedFolderId = parentNode.id;
          showToast('已新建文件夹');
        }
        await refreshBookmarks({ silent: true });
      },
    });
  }

  function confirmDeleteBookmark(node, isFolder) {
    if (!requireBridgeMethod('bookmarks', 'remove')) return;
    const title = nodeTitle(node, isFolder ? '未命名文件夹' : node.url);
    const message = isFolder ? `确认删除文件夹「${title}」及其中的全部书签？` : `确认删除书签「${title}」？`;
    confirmAction({
      title: '删除书签',
      message,
      confirmLabel: '删除',
      onConfirm: async () => {
        await callBridge('bookmarks', 'remove', node.id);
        if (isFolder && state.bookmarks) {
          const root = state.bookmarks;
          const selected = state.bookmarkManager.selectedFolderId;
          if (selected !== null && (sameId(selected, node.id) || findFolderById(node, selected))) {
            state.bookmarkManager.selectedFolderId = root.id;
          }
        }
        showToast('已删除');
        await refreshBookmarks({ silent: true });
      },
    });
  }

  async function exportBookmarks() {
    if (!requireBridgeMethod('bookmarks', 'exportHtml')) return;
    const html = await callBridge('bookmarks', 'exportHtml');
    if (typeof html !== 'string') throw new Error('导出内容为空');
    if (downloadText('bookmarks.html', html, 'text/html;charset=utf-8')) {
      showToast('已导出书签 HTML');
    } else {
      openTextExportModal('导出书签 HTML', html, 'bookmarks.html', 'text/html;charset=utf-8');
    }
  }

  function readFileText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      if (typeof FileReader !== 'function') {
        reject(new Error('当前环境不支持文件读取'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
      reader.readAsText(file);
    });
  }

  async function handleBookmarkImportFile() {
    const input = els.bookmarkImportFile;
    const file = input && input.files && input.files[0];
    if (input) input.value = '';
    if (!file) return;
    if (!requireBridgeMethod('bookmarks', 'importFirefoxHtml')) return;
    const text = await readFileText(file);
    await callBridge('bookmarks', 'importFirefoxHtml', text);
    await refreshBookmarks({ silent: true });
    showToast('已导入 Firefox 书签');
  }

  async function importBookmarksFromFirefox() {
    if (!requireBridgeMethod('bookmarks', 'importFirefoxProfile')) return;
    try {
      showToast('正在从 Firefox 导入书签…');
      await new Promise((resolve) => setTimeout(resolve, 0));
      const result = await callBridge('bookmarks', 'importFirefoxProfile');
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(errorText(result.error || '导入失败'));
      }
      const imported =
        result && typeof result === 'object' && typeof result.imported === 'number' ? result.imported : 0;
      await refreshBookmarks({ silent: true });
      showToast(`已导入 ${imported} 条书签`);
    } catch (error) {
      showToast(`导入 Firefox 书签失败：${errorText(error)}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // 历史记录页
  // ---------------------------------------------------------------------------

  function buildHistoryPanel() {
    const root = pageRoot('history');
    root.append(
      pageHeader('历史记录', '本地浏览记录，可按标题或网址搜索', [
        buttonNode('从 Firefox 导入', { onClick: () => importHistoryFromFirefox() }),
        buttonNode('清空全部', { kind: 'btn-danger', onClick: () => confirmClearHistory() }),
        buttonNode('刷新', { onClick: () => loadHistory() }),
      ]),
    );
    const searchWrap = el('form', { class: 'password-search' });
    const input = el('input', {
      class: 'input',
      type: 'search',
      value: state.history.query,
      placeholder: '搜索标题或网址',
      attrs: { 'aria-label': '搜索历史记录' },
    });
    searchWrap.append(input);
    searchWrap.addEventListener('submit', (event) => {
      event.preventDefault();
      state.history.query = input.value;
      state.history.page = 0;
      void loadHistory();
    });
    input.addEventListener('input', () => {
      state.history.query = input.value;
      state.history.page = 0;
      if (state.searchTimers.history) {
        clearTimeout(state.searchTimers.history);
        state.timers.delete(state.searchTimers.history);
      }
      state.searchTimers.history = setManagedTimeout(() => {
        state.searchTimers.history = null;
        void runSafe(loadHistory, '搜索历史记录失败');
      }, 160);
    });
    root.append(searchWrap);
    const results = el('div', { class: 'history-results', dataset: { historyResults: '1' } });
    root.append(results);
    renderHistoryResults(results);
    return root;
  }

  function updateHistoryResults() {
    if (state.panelMode !== 'history') return;
    const container = els.internalPanel.querySelector('[data-history-results]');
    if (container) renderHistoryResults(container);
    else renderInternalPanel();
  }

  function renderHistoryResults(container) {
    if (!container) return;
    const h = state.history;
    if (h.loading) {
      container.replaceChildren(emptyText('正在加载历史记录…'));
      return;
    }
    if (h.error) {
      container.replaceChildren(buildInlineError(h.error, () => void loadHistory()));
      return;
    }
    if (!h.entries.length) {
      container.replaceChildren(emptyText(h.query ? '没有匹配的历史记录' : STRINGS.emptyHistory));
      return;
    }
    const table = el('table', { class: 'data-table' });
    table.append(
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          el('th', { text: '标题与网址' }),
          el('th', { text: '最近访问' }),
          el('th', { text: '次数' }),
          el('th', { text: '操作' }),
        ),
      ),
    );
    const tbody = el('tbody');
    for (const entry of h.entries) {
      if (!entry || typeof entry !== 'object') continue;
      const url = typeof entry.url === 'string' ? entry.url : '';
      const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : url;
      const row = el('tr', { dataset: { historyUrl: url } });
      const titleCell = el('td', { class: 'cell-wrap' });
      const link = el('button', { type: 'button', class: 'link-btn', title: url, text: title });
      link.addEventListener('click', () => {
        closeOverlayPanel();
        void runSafe(() => navigateActive(url), '导航失败');
      });
      titleCell.append(link, el('span', { class: 'cell-url', text: url }));
      const actionCell = el(
        'td',
        {},
        el(
          'div',
          { class: 'row-actions-cell' },
          buttonNode('删除', { kind: 'btn-sm btn-danger', onClick: () => deleteHistoryEntry(entry) }),
        ),
      );
      row.append(
        titleCell,
        el('td', { class: 'cell-muted', text: formatTime(entry.lastVisitAt) }),
        el('td', {
          class: 'cell-muted',
          text: String(entry.visitCount === undefined ? 1 : entry.visitCount),
        }),
        actionCell,
      );
      tbody.append(row);
    }
    table.append(tbody);
    const total = Math.max(state.history.total, state.history.entries.length);
    const pages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
    const fragment = document.createDocumentFragment();
    fragment.append(el('div', { class: 'table-wrap' }, table));
    const pager = buildPager({ page: state.history.page, pages, total }, (next) => {
      state.history.page = Math.max(0, next);
      void loadHistory();
    });
    if (pager) fragment.append(pager);
    container.replaceChildren(fragment);
  }

  async function loadHistory() {
    if (!state.connected) return;
    state.history.loading = true;
    state.history.error = '';
    updateHistoryResults();
    try {
      if (!hasBridgeMethod('history', 'search')) throw new Error('当前主进程未提供历史记录接口');
      const page = Math.max(0, Number.isFinite(state.history.page) ? Math.floor(state.history.page) : 0);
      let total = -1;
      if (hasBridgeMethod('history', 'count')) {
        const counted = await callBridge('history', 'count', state.history.query);
        if (typeof counted === 'number' && Number.isFinite(counted)) total = counted;
      }
      const entries = await callBridge(
        'history',
        'search',
        state.history.query,
        LIST_PAGE_SIZE,
        page * LIST_PAGE_SIZE,
      );
      state.history.entries = Array.isArray(entries) ? entries : [];
      state.history.total = total >= 0 ? total : state.history.entries.length;
      const pages = Math.max(1, Math.ceil(state.history.total / LIST_PAGE_SIZE));
      if (page > pages - 1) {
        state.history.page = pages - 1;
        state.history.loading = false;
        await loadHistory();
        return;
      }
      state.history.page = page;
    } catch (error) {
      state.history.entries = [];
      state.history.error = errorText(error);
    } finally {
      state.history.loading = false;
    }
    updateHistoryResults();
  }

  async function deleteHistoryEntry(entry) {
    if (!requireBridgeMethod('history', 'remove')) return;
    const target = entry.id !== undefined && entry.id !== null ? entry.id : entry.url;
    await callBridge('history', 'remove', target);
    state.newtabLoaded = false;
    await loadHistory();
    showToast('已删除该条历史记录');
  }

  async function importHistoryFromFirefox() {
    if (!requireBridgeMethod('history', 'importFirefoxProfile')) return;
    try {
      const result = await callBridge('history', 'importFirefoxProfile');
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(errorText(result.error || '导入失败'));
      }
      const imported =
        result && typeof result === 'object' && typeof result.imported === 'number' ? result.imported : 0;
      await loadHistory();
      showToast(`已导入 ${imported} 条历史记录`);
    } catch (error) {
      showToast(`导入 Firefox 历史记录失败：${errorText(error)}`, 'error');
    }
  }

  function confirmClearHistory() {
    if (!requireBridgeMethod('history', 'clear')) return;
    confirmAction({
      title: '清空历史记录',
      message: '确认清空全部历史记录？此操作无法撤销。',
      confirmLabel: '清空',
      onConfirm: async () => {
        await callBridge('history', 'clear');
        state.history.entries = [];
        state.history.total = 0;
        state.history.page = 0;
        state.newtabLoaded = false;
        updateHistoryResults();
        showToast('历史记录已清空');
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 下载页与下载弹层
  // ---------------------------------------------------------------------------

  const DOWNLOAD_STATUS_LABELS = {
    downloading: '下载中',
    paused: '已暂停',
    completed: '已完成',
    cancelled: '已取消',
    interrupted: '已中断',
    failed: '失败',
    'handed-off': '已交给外部下载',
  };

  function formatBytes(value) {
    const bytes = Number(value);
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let size = bytes;
    let index = 0;
    while (size >= 1024 && index < units.length - 1) {
      size /= 1024;
      index += 1;
    }
    return index === 0 ? `${Math.round(size)} B` : `${size.toFixed(size >= 10 ? 1 : 2)} ${units[index]}`;
  }

  function downloadStatusLabel(status) {
    const key = status === null || status === undefined ? '' : String(status);
    return DOWNLOAD_STATUS_LABELS[key] || key || '未知';
  }

  function downloadProgressText(item) {
    const total = Number(item && item.totalBytes) || 0;
    const done = Number(item && item.receivedBytes) || 0;
    if (total > 0) {
      const percent = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
      return `${percent}% · ${formatBytes(done)} / ${formatBytes(total)}`;
    }
    return formatBytes(done);
  }

  function downloadCanRetry(item) {
    if (!item || typeof item.url !== 'string' || !item.url) return false;
    const status = String(item.status || '');
    return status !== 'downloading' && status !== 'paused';
  }

  async function downloadAction(method, id, successMessage) {
    if (!requireBridgeMethod('downloads', method)) return;
    try {
      await callBridge('downloads', method, id);
      if (successMessage) showToast(successMessage);
      await loadDownloadsList({ silent: true });
    } catch (error) {
      showToast(`下载操作失败：${errorText(error)}`, 'error');
    }
  }

  function downloadRowActions(item) {
    const id = item && item.id !== undefined && item.id !== null ? String(item.id) : '';
    if (!id) return [];
    const status = String(item.status || '');
    const actions = [];
    if (status === 'downloading') {
      actions.push(
        buttonNode('暂停', { kind: 'btn-sm', onClick: () => void downloadAction('pause', id, '已暂停') }),
      );
    }
    if (status === 'paused') {
      actions.push(
        buttonNode('继续', { kind: 'btn-sm', onClick: () => void downloadAction('resume', id, '已继续') }),
      );
    }
    if (status === 'downloading' || status === 'paused') {
      actions.push(
        buttonNode('取消', {
          kind: 'btn-sm btn-danger',
          onClick: () => void downloadAction('cancel', id, '已取消下载'),
        }),
      );
    }
    if (downloadCanRetry(item)) {
      actions.push(
        buttonNode('重试', {
          kind: 'btn-sm',
          onClick: () => void downloadAction('retry', id, '已重新发起下载'),
        }),
      );
    }
    if (item.savePath) {
      actions.push(
        buttonNode('打开', { kind: 'btn-sm', onClick: () => void downloadAction('open', id, '') }),
        buttonNode('所在目录', {
          kind: 'btn-sm',
          onClick: () => void downloadAction('reveal', id, ''),
        }),
      );
    }
    return actions;
  }

  function buildDownloadsPanel() {
    const root = pageRoot('downloads');
    root.append(
      pageHeader('下载', '浏览器下载与已交给外部下载器的任务记录', [
        buttonNode('清空记录', { kind: 'btn-danger', onClick: () => confirmClearDownloads() }),
        buttonNode('刷新', { onClick: () => void loadDownloadsList() }),
      ]),
    );
    const searchWrap = el('form', { class: 'password-search' });
    const input = el('input', {
      class: 'input',
      type: 'search',
      value: state.downloads.query,
      placeholder: '搜索文件名、网址或状态',
      attrs: { 'aria-label': '搜索下载记录' },
    });
    searchWrap.append(input);
    searchWrap.addEventListener('submit', (event) => {
      event.preventDefault();
      state.downloads.query = input.value;
      state.downloads.page = 0;
      void loadDownloadsList();
    });
    input.addEventListener('input', () => {
      state.downloads.query = input.value;
      state.downloads.page = 0;
      if (state.searchTimers.downloads) {
        clearTimeout(state.searchTimers.downloads);
        state.timers.delete(state.searchTimers.downloads);
      }
      state.searchTimers.downloads = setManagedTimeout(() => {
        state.searchTimers.downloads = null;
        void runSafe(loadDownloadsList, '读取下载记录失败');
      }, 160);
    });
    root.append(searchWrap);
    root.append(el('div', { class: 'downloads-results', dataset: { downloadsResults: '1' } }));
    renderDownloadsResults();
    return root;
  }

  function renderDownloadsResults() {
    if (state.panelMode !== 'downloads' || !els.internalPanel) return;
    const container = els.internalPanel.querySelector('[data-downloads-results]');
    if (!container) return;
    const d = state.downloads;
    if (d.loading && !d.entries.length) {
      container.replaceChildren(emptyText('正在加载下载记录…'));
      return;
    }
    if (d.error) {
      container.replaceChildren(buildInlineError(d.error, () => void loadDownloadsList()));
      return;
    }
    if (!d.entries.length) {
      container.replaceChildren(emptyText(d.query ? '没有匹配的下载记录' : STRINGS.emptyDownloads));
      return;
    }
    const table = el('table', { class: 'data-table' });
    table.append(
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          el('th', { text: '文件与网址' }),
          el('th', { text: '状态' }),
          el('th', { text: '进度' }),
          el('th', { text: '开始时间' }),
          el('th', { text: '操作' }),
        ),
      ),
    );
    const tbody = el('tbody');
    for (const item of d.entries) {
      if (!item || typeof item !== 'object') continue;
      const id = item.id === undefined || item.id === null ? '' : String(item.id);
      const url = typeof item.url === 'string' ? item.url : '';
      const filename =
        typeof item.filename === 'string' && item.filename.trim() ? item.filename.trim() : url || '下载';
      const row = el('tr', { dataset: { downloadId: id } });
      const nameCell = el('td', { class: 'cell-wrap' });
      nameCell.append(el('span', { class: 'download-name', text: filename }));
      const detail = typeof item.savePath === 'string' && item.savePath ? item.savePath : url;
      if (detail) nameCell.append(el('span', { class: 'cell-url', text: detail }));
      if (item.message || item.error) {
        nameCell.append(
          el('span', {
            class: 'cell-muted',
            text: String(item.error || item.message),
          }),
        );
      }
      const statusCell = el('td', { class: 'cell-muted' });
      statusCell.append(
        el('span', {
          class: `download-status is-${String(item.status || 'unknown')}`,
          text: downloadStatusLabel(item.status),
        }),
      );
      if (item.capabilityId) {
        statusCell.append(el('span', { class: 'cell-url', text: `来源：${String(item.capabilityId)}` }));
      }
      const total = Number(item.totalBytes) || 0;
      const done = Number(item.receivedBytes) || 0;
      const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0;
      const progressCell = el('td', { class: 'download-progress-cell' });
      const bar = el('div', {
        class: 'download-progress',
        attrs: {
          role: 'progressbar',
          'aria-valuemin': '0',
          'aria-valuemax': '100',
          'aria-valuenow': String(percent),
        },
      });
      const fill = el('span', { class: 'download-progress-fill' });
      fill.style.width = `${percent}%`;
      bar.append(fill);
      progressCell.append(bar, el('span', { class: 'cell-muted', text: downloadProgressText(item) }));
      const actionCell = el('td', {}, el('div', { class: 'row-actions-cell' }, downloadRowActions(item)));
      row.append(
        nameCell,
        statusCell,
        progressCell,
        el('td', { class: 'cell-muted', text: formatTime(item.startedAt) }),
        actionCell,
      );
      tbody.append(row);
    }
    table.append(tbody);
    const pages = Math.max(1, Math.ceil(d.total / LIST_PAGE_SIZE));
    const fragment = document.createDocumentFragment();
    fragment.append(el('div', { class: 'table-wrap' }, table));
    const pager = buildPager({ page: d.page, pages, total: d.total }, (next) => {
      state.downloads.page = Math.max(0, next);
      void loadDownloadsList();
    });
    if (pager) fragment.append(pager);
    container.replaceChildren(fragment);
  }

  async function loadDownloadsList(options = {}) {
    if (!state.connected) return;
    const d = state.downloads;
    if (!options.silent) {
      d.loading = true;
      d.error = '';
    }
    if (state.panelMode === 'downloads') renderDownloadsResults();
    try {
      if (!hasBridgeMethod('downloads', 'list')) throw new Error('当前主进程未提供下载记录接口');
      const page = Math.max(0, Number.isFinite(d.page) ? Math.floor(d.page) : 0);
      const result = await callBridge('downloads', 'list', d.query, LIST_PAGE_SIZE, page * LIST_PAGE_SIZE);
      const record = result && typeof result === 'object' ? result : {};
      d.entries = Array.isArray(record.downloads) ? record.downloads : [];
      d.total =
        typeof record.total === 'number' && Number.isFinite(record.total) ? record.total : d.entries.length;
      if (typeof record.active === 'number' && Number.isFinite(record.active)) {
        d.active = record.active;
      }
      d.loaded = true;
      const pages = Math.max(1, Math.ceil(d.total / LIST_PAGE_SIZE));
      if (page > pages - 1) {
        d.page = pages - 1;
        d.loading = false;
        await loadDownloadsList(options);
        return;
      }
      d.page = page;
    } catch (error) {
      if (!options.silent) {
        d.entries = [];
        d.error = errorText(error);
      }
    } finally {
      d.loading = false;
    }
    updateDownloadsBadge();
    if (state.panelMode === 'downloads') renderDownloadsResults();
    if (state.downloadsPopoverOpen) renderDownloadsPopover();
  }

  async function refreshDownloadsBadge() {
    if (!state.connected || !hasBridgeMethod('downloads', 'list')) return;
    try {
      const result = await callBridge('downloads', 'list', '', 0, 0);
      const record = result && typeof result === 'object' ? result : {};
      if (typeof record.active === 'number' && Number.isFinite(record.active)) {
        state.downloads.active = record.active;
        updateDownloadsBadge();
      }
    } catch {
      // Badge refresh is best-effort.
    }
  }

  function updateDownloadsBadge() {
    if (!els.downloadsBadge) return;
    const active = Number(state.downloads.active) || 0;
    els.downloadsBadge.hidden = active <= 0;
    els.downloadsBadge.textContent = active > 99 ? '99+' : String(active);
  }

  function renderDownloadsPopover() {
    if (!els.downloadsPopover) return;
    const d = state.downloads;
    const fragment = document.createDocumentFragment();
    const head = el('div', { class: 'downloads-popover-head' });
    head.append(
      el('strong', { text: '下载' }),
      el('span', {
        class: 'muted',
        text: d.active > 0 ? `${d.active} 个进行中` : '暂无进行中的下载',
      }),
    );
    fragment.append(head);
    const entries = Array.isArray(d.entries) ? d.entries.slice(0, 6) : [];
    if (!entries.length) {
      fragment.append(
        el('div', {
          class: 'downloads-popover-empty',
          text: d.loaded ? '暂无下载记录' : '加载中…',
        }),
      );
    } else {
      const list = el('div', { class: 'downloads-popover-list' });
      for (const item of entries) {
        if (!item || typeof item !== 'object') continue;
        const row = el('div', {
          class: 'download-item',
          dataset: { downloadId: String(item.id ?? '') },
        });
        const info = el('div', { class: 'download-item-main' });
        info.append(
          el('span', {
            class: 'download-item-name',
            title: typeof item.url === 'string' ? item.url : '',
            text: item.filename || item.url || '下载',
          }),
          el('span', {
            class: 'download-item-meta',
            text: `${downloadStatusLabel(item.status)} · ${downloadProgressText(item)}`,
          }),
        );
        const actions = el('div', { class: 'download-item-actions' });
        for (const action of downloadRowActions(item).slice(0, 3)) actions.append(action);
        row.append(info, actions);
        list.append(row);
      }
      fragment.append(list);
    }
    const foot = el('div', { class: 'downloads-popover-foot' });
    foot.append(
      buttonNode('查看全部下载', {
        kind: 'btn-sm',
        onClick: () => {
          closeDownloadsPopover();
          void openInternalPanel('downloads');
        },
      }),
    );
    fragment.append(foot);
    els.downloadsPopover.replaceChildren(fragment);
  }

  function closeDownloadsPopover() {
    if (!els.downloadsPopover) return;
    els.downloadsPopover.hidden = true;
    els.downloadsPopover.replaceChildren();
    state.downloadsPopoverOpen = false;
    if (els.downloadsBtn) els.downloadsBtn.setAttribute('aria-expanded', 'false');
    syncPopoverDismissLayer();
  }

  async function toggleDownloadsPopover() {
    if (!els.downloadsPopover) return;
    if (!els.downloadsPopover.hidden) {
      closeDownloadsPopover();
      return;
    }
    closePopovers();
    state.downloads.query = '';
    state.downloads.page = 0;
    state.downloadsPopoverOpen = true;
    els.downloadsPopover.hidden = false;
    if (els.downloadsBtn) els.downloadsBtn.setAttribute('aria-expanded', 'true');
    renderDownloadsPopover();
    positionPopover(els.downloadsPopover, els.downloadsBtn, 380);
    syncPopoverDismissLayer();
    await loadDownloadsList({ silent: true });
  }

  function confirmClearDownloads() {
    if (!requireBridgeMethod('downloads', 'clearHistory')) return;
    confirmAction({
      title: '清空下载记录',
      message: '确认清空已结束的下载记录？正在下载的任务会保留。',
      confirmLabel: '清空',
      onConfirm: async () => {
        const result = await callBridge('downloads', 'clearHistory');
        state.downloads.page = 0;
        await loadDownloadsList({ silent: true });
        const cleared =
          result && typeof result === 'object' && typeof result.cleared === 'number' ? result.cleared : 0;
        showToast(`已清除 ${cleared} 条下载记录`);
      },
    });
  }

  function applyDownloadSettings(settings, toastMessage) {
    state.downloads.settings = settings && typeof settings === 'object' ? settings : state.downloads.settings;
    state.downloads.settingsLoaded = true;
    state.downloads.settingsError = '';
    if (state.panelMode === 'about') renderInternalPanel();
    if (toastMessage) showToast(toastMessage);
  }

  async function loadDownloadSettings() {
    if (!state.connected || !hasBridgeMethod('downloads', 'getSettings')) return;
    try {
      const result = await callBridge('downloads', 'getSettings');
      state.downloads.settings = result && typeof result === 'object' ? result : null;
      state.downloads.settingsLoaded = true;
      state.downloads.settingsError = '';
    } catch (error) {
      state.downloads.settings = null;
      state.downloads.settingsLoaded = true;
      state.downloads.settingsError = errorText(error);
    }
    if (state.panelMode === 'about') renderInternalPanel();
  }

  async function saveDownloadSaveDir(rawValue) {
    if (!requireBridgeMethod('downloads', 'setSaveDir')) return;
    const value = String(rawValue === null || rawValue === undefined ? '' : rawValue).trim();
    try {
      const result = await callBridge('downloads', 'setSaveDir', value);
      applyDownloadSettings(result, '下载保存位置已更新');
    } catch (error) {
      showToast(`保存下载位置失败：${errorText(error)}`, 'error');
      if (state.panelMode === 'about') renderInternalPanel();
    }
  }

  async function chooseDownloadSaveDir() {
    if (!requireBridgeMethod('downloads', 'chooseSaveDir')) return;
    try {
      const result = await callBridge('downloads', 'chooseSaveDir');
      if (result && typeof result === 'object' && result.canceled === true) return;
      applyDownloadSettings(result, '下载保存位置已更新');
    } catch (error) {
      showToast(`选择下载位置失败：${errorText(error)}`, 'error');
    }
  }

  function buildDownloadSettingsCard() {
    const card = el('section', { class: 'card about-card' });
    card.append(el('h2', { text: '下载' }));
    const d = state.downloads;
    if (d.settingsError) {
      card.append(buildInlineError(d.settingsError, () => void loadDownloadSettings()));
      return card;
    }
    if (!d.settings || typeof d.settings !== 'object') {
      card.append(el('p', { class: 'form-hint', text: '正在读取下载设置…' }));
      return card;
    }
    const settings = d.settings;
    const current = typeof settings.saveDir === 'string' ? settings.saveDir : '';
    const configured = typeof settings.configuredSaveDir === 'string' ? settings.configuredSaveDir : '';
    const defaultDir = typeof settings.defaultSaveDir === 'string' ? settings.defaultSaveDir : '';
    const input = el('input', {
      class: 'input',
      type: 'text',
      value: current,
      placeholder: defaultDir || '默认下载目录',
      attrs: { 'aria-label': '下载保存位置' },
    });
    let timer = null;
    const commit = () => {
      if (timer) {
        clearTimeout(timer);
        state.timers.delete(timer);
        timer = null;
      }
      void saveDownloadSaveDir(input.value);
    };
    input.addEventListener('input', () => {
      if (timer) {
        clearTimeout(timer);
        state.timers.delete(timer);
      }
      timer = setManagedTimeout(() => {
        timer = null;
        void saveDownloadSaveDir(input.value);
      }, 600);
    });
    input.addEventListener('change', commit);
    const row = el(
      'div',
      { class: 'row-actions' },
      buttonNode('选择目录…', { kind: 'btn-sm', onClick: () => void chooseDownloadSaveDir() }),
      buttonNode('恢复默认', {
        kind: 'btn-sm',
        disabled: !configured,
        onClick: () => void saveDownloadSaveDir(''),
      }),
    );
    card.append(formField('保存位置', input, '留空则使用系统下载目录；修改后立即生效。'), row);
    return card;
  }

  // ---------------------------------------------------------------------------
  // 密码页
  // ---------------------------------------------------------------------------

  function buildPasswordsPanel() {
    const root = pageRoot('passwords');
    const p = state.passwords;
    const actions = [];
    if (p.unlocked) {
      actions.push(
        buttonNode('新增密码', { kind: 'btn-primary', icon: 'plus', onClick: () => openPasswordForm(null) }),
        buttonNode('导入 JSON', { onClick: () => openPasswordImportModal() }),
        buttonNode('从 Firefox 导入', { onClick: () => importPasswordsFromFirefox() }),
        buttonNode('导出 JSON', { onClick: () => exportPasswords() }),
        buttonNode('锁定', { onClick: () => lockPasswords() }),
      );
    }
    root.append(pageHeader('密码', '本地加密保存站点凭据，主口令只在本地用于解密', actions));
    if (!p.checked) {
      root.append(emptyText('正在检查密码库状态…'));
      return root;
    }
    if (!p.unlocked) {
      root.append(buildPasswordsLockedView());
      return root;
    }
    const searchWrap = el('div', { class: 'password-search' });
    const input = el('input', {
      class: 'input',
      type: 'search',
      value: p.query,
      placeholder: '搜索站点、用户名或备注',
      attrs: { 'aria-label': '搜索密码' },
    });
    input.addEventListener('input', () => {
      state.passwords.query = input.value;
      state.passwords.page = 0;
      if (state.searchTimers.passwords) {
        clearTimeout(state.searchTimers.passwords);
        state.timers.delete(state.searchTimers.passwords);
      }
      state.searchTimers.passwords = setManagedTimeout(() => {
        state.searchTimers.passwords = null;
        void runSafe(refreshPasswordList, '搜索密码失败');
      }, 160);
    });
    searchWrap.append(input);
    root.append(searchWrap);
    const listContainer = el('div', { class: 'password-results', dataset: { passwordResults: '1' } });
    root.append(listContainer);
    renderPasswordResults(listContainer);
    return root;
  }

  function buildPasswordsLockedView() {
    const p = state.passwords;
    const card = el('div', { class: 'card locked-card' });
    card.append(
      el('span', { class: 'locked-icon' }, makeIcon('lock', 20)),
      el('h2', { class: 'locked-title', text: '密码库已锁定' }),
      el('p', { class: 'muted', text: '输入主口令解锁本地密码库。口令仅用于本地解密，不会离开本机。' }),
    );
    const form = el('form', { class: 'unlock-form' });
    const input = el('input', {
      class: 'input',
      type: 'password',
      placeholder: '主口令',
      attrs: { 'aria-label': '主口令', autocomplete: 'current-password' },
    });
    const submit = el('button', { class: 'btn btn-primary', type: 'submit', text: '解锁' });
    form.append(input, submit);
    const error = el('div', { class: 'form-error', hidden: true, attrs: { role: 'alert' } });
    if (p.error) {
      error.textContent = p.error;
      error.hidden = false;
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const passphrase = input.value;
      if (!passphrase) {
        error.textContent = '请输入主口令';
        error.hidden = false;
        return;
      }
      void (async () => {
        submit.disabled = true;
        error.hidden = true;
        try {
          const result = await callBridge('passwords', 'unlock', passphrase);
          if (result && (result.ok === false || result.error)) {
            error.textContent = (result && result.error) || '口令不正确';
            error.hidden = false;
            return;
          }
          input.value = '';
          state.passwords.unlocked = true;
          state.passwords.checked = true;
          state.passwords.error = '';
          await refreshPasswordList();
          if (state.panelMode === 'passwords') renderInternalPanel();
          showToast('密码库已解锁');
        } catch (err) {
          error.textContent = errorText(err);
          error.hidden = false;
        } finally {
          submit.disabled = false;
        }
      })();
    });
    card.append(form, error);
    return card;
  }

  async function loadPasswordEntries() {
    if (!hasBridgeMethod('passwords', 'list')) throw new Error('当前主进程未提供密码接口');
    const result = await callBridge('passwords', 'list', state.passwords.query || undefined);
    if (Array.isArray(result)) {
      state.passwords.entries = result;
      state.passwords.error = '';
    } else if (result && typeof result === 'object' && result.error) {
      throw new Error(String(result.error));
    } else {
      state.passwords.entries = [];
      state.passwords.error = '';
    }
  }

  function updatePasswordResults() {
    if (state.panelMode !== 'passwords') return;
    const container = els.internalPanel.querySelector('[data-password-results]');
    if (container) renderPasswordResults(container);
    else renderInternalPanel();
  }

  async function refreshPasswordList() {
    state.passwords.loading = true;
    state.passwords.error = '';
    updatePasswordResults();
    try {
      await loadPasswordEntries();
    } catch (error) {
      state.passwords.error = errorText(error);
      const status = await callBridge('passwords', 'status').catch(() => null);
      if (status && status.unlocked === false) {
        state.passwords.unlocked = false;
        state.passwords.entries = [];
        state.passwords.loading = false;
        if (state.panelMode === 'passwords') renderInternalPanel();
        return;
      }
    }
    state.passwords.loading = false;
    updatePasswordResults();
  }

  async function checkPasswordStatus() {
    try {
      const status = await callBridge('passwords', 'status');
      state.passwords.unlocked = !!(status && status.unlocked);
      state.passwords.error = '';
      if (state.passwords.unlocked) {
        state.passwords.loading = true;
        try {
          await loadPasswordEntries();
        } catch (error) {
          state.passwords.error = errorText(error);
          state.passwords.entries = [];
        }
        state.passwords.loading = false;
      } else {
        state.passwords.entries = [];
      }
    } catch (error) {
      state.passwords.unlocked = false;
      state.passwords.entries = [];
      state.passwords.error = errorText(error);
    } finally {
      state.passwords.checked = true;
    }
    if (state.panelMode === 'passwords') renderInternalPanel();
  }

  function renderPasswordResults(container) {
    if (!container) return;
    const p = state.passwords;
    if (p.loading) {
      container.replaceChildren(emptyText('正在加载密码条目…'));
      return;
    }
    if (p.error) {
      container.replaceChildren(el('div', { class: 'form-error', text: p.error }));
      return;
    }
    if (!p.entries.length) {
      container.replaceChildren(emptyText(p.query ? '没有匹配的密码条目' : STRINGS.emptyPasswords));
      return;
    }
    const table = el('table', { class: 'data-table' });
    table.append(
      el(
        'thead',
        {},
        el('tr', {}, ...['站点', '用户名', '密码', '备注', '操作'].map((label) => el('th', { text: label }))),
      ),
    );
    const tbody = el('tbody');
    const passwordPage = paginateList(p.entries, p.page);
    state.passwords.page = passwordPage.page;
    for (const entry of passwordPage.items) {
      if (!entry || typeof entry !== 'object') continue;
      const idKey = String(entry.id);
      const revealed = p.revealed.has(idKey);
      const row = el('tr', { dataset: { passwordId: idKey } });
      const originCell = el('td', { class: 'cell-wrap' }, el('span', { text: entry.origin || '—' }));
      const usernameCell = el('td', { class: 'cell-wrap' }, el('span', { text: entry.username || '—' }));
      const passwordCell = el('td', { class: 'cell-nowrap' });
      const secret = el('span', {
        class: 'password-secret',
        text: revealed ? String(entry.password === undefined ? '' : entry.password) : '••••••••',
      });
      const toggle = el('button', {
        type: 'button',
        class: 'btn btn-sm password-toggle',
        text: revealed ? '隐藏' : '显示',
        title: revealed ? '隐藏密码' : '显示密码',
      });
      toggle.addEventListener('click', () => {
        if (state.passwords.revealed.has(idKey)) state.passwords.revealed.delete(idKey);
        else state.passwords.revealed.add(idKey);
        updatePasswordResults();
      });
      passwordCell.append(secret, toggle);
      const notesCell = el(
        'td',
        { class: 'cell-wrap' },
        el('span', { text: entry.notes ? entry.notes : '—' }),
      );
      const actionCell = el(
        'td',
        {},
        el(
          'div',
          { class: 'row-actions-cell' },
          buttonNode('编辑', { kind: 'btn-sm', onClick: () => openPasswordForm(entry) }),
          buttonNode('删除', { kind: 'btn-sm btn-danger', onClick: () => confirmDeletePassword(entry) }),
        ),
      );
      row.append(originCell, usernameCell, passwordCell, notesCell, actionCell);
      tbody.append(row);
    }
    table.append(tbody);
    const pager = buildPager(passwordPage, (next) => {
      state.passwords.page = Math.max(0, next);
      updatePasswordResults();
    });
    const fragment = document.createDocumentFragment();
    fragment.append(el('div', { class: 'table-wrap' }, table));
    if (pager) fragment.append(pager);
    container.replaceChildren(fragment);
  }

  function openPasswordForm(editEntry) {
    if (!state.connected) {
      showToast(STRINGS.disconnected, 'error');
      return;
    }
    if (!state.passwords.unlocked) {
      showToast('请先解锁密码库', 'error');
      return;
    }
    const editing = !!editEntry;
    if (!editing && !requireBridgeMethod('passwords', 'add')) return;
    if (editing && !requireBridgeMethod('passwords', 'update')) return;
    let originInput = null;
    let usernameInput = null;
    let passwordInput = null;
    let notesInput = null;
    openFormModal({
      title: editing ? '编辑密码' : '新增密码',
      submitLabel: editing ? '保存' : '添加',
      build(body) {
        originInput = el('input', {
          class: 'input',
          type: 'text',
          value: editing ? editEntry.origin || '' : '',
          placeholder: 'https://example.com',
          attrs: { spellcheck: 'false' },
        });
        usernameInput = el('input', {
          class: 'input',
          type: 'text',
          value: editing ? editEntry.username || '' : '',
          placeholder: '用户名或邮箱',
          attrs: { spellcheck: 'false' },
        });
        passwordInput = el('input', {
          class: 'input',
          type: 'password',
          value: editing ? editEntry.password || '' : '',
          placeholder: '密码',
          attrs: { autocomplete: 'new-password' },
        });
        const toggle = el('button', { type: 'button', class: 'btn', text: '显示' });
        toggle.addEventListener('click', () => {
          const nextType = passwordInput.type === 'password' ? 'text' : 'password';
          passwordInput.type = nextType;
          toggle.textContent = nextType === 'text' ? '隐藏' : '显示';
        });
        notesInput = el('textarea', {
          class: 'textarea',
          value: editing ? editEntry.notes || '' : '',
          placeholder: '备注（可选）',
        });
        body.append(
          formField('站点', originInput, '通常填写来源，例如 https://example.com'),
          formField('用户名', usernameInput),
          formField('密码', el('div', { class: 'form-row' }, passwordInput, toggle)),
          formField('备注', notesInput),
        );
      },
      async onSubmit() {
        const origin = String(originInput.value || '').trim();
        const username = String(usernameInput.value || '');
        const password = String(passwordInput.value || '');
        const notes = String(notesInput.value || '').trim();
        if (!origin) throw new Error('请输入站点来源');
        if (!password) throw new Error('请输入密码');
        if (editing) {
          await callBridge('passwords', 'update', editEntry.id, {
            origin,
            username,
            password,
            notes: notes ? notes : null,
          });
          showToast('密码条目已更新');
        } else {
          const payload = { origin, username, password };
          if (notes) payload.notes = notes;
          await callBridge('passwords', 'add', payload);
          showToast('已添加密码');
        }
        await refreshPasswordList();
      },
    });
  }

  function confirmDeletePassword(entry) {
    if (!requireBridgeMethod('passwords', 'remove')) return;
    confirmAction({
      title: '删除密码',
      message: `确认删除「${entry.origin || '未知站点'}」的密码条目？`,
      confirmLabel: '删除',
      onConfirm: async () => {
        await callBridge('passwords', 'remove', entry.id);
        state.passwords.revealed.delete(String(entry.id));
        showToast('密码条目已删除');
        await refreshPasswordList();
      },
    });
  }

  async function lockPasswords() {
    if (!requireBridgeMethod('passwords', 'lock')) return;
    await callBridge('passwords', 'lock');
    state.passwords.unlocked = false;
    state.passwords.entries = [];
    state.passwords.query = '';
    state.passwords.revealed = new Set();
    state.passwords.error = '';
    state.passwords.loading = false;
    if (state.panelMode === 'passwords') renderInternalPanel();
    showToast('密码库已锁定');
  }

  async function importPasswordsFromFirefox() {
    if (!state.passwords.unlocked) {
      showToast('请先解锁密码库', 'error');
      return;
    }
    if (!requireBridgeMethod('passwords', 'importFirefoxProfile')) return;
    try {
      const result = await callBridge('passwords', 'importFirefoxProfile');
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(errorText(result.error || '导入失败'));
      }
      const imported =
        result && typeof result === 'object' && typeof result.imported === 'number' ? result.imported : 0;
      const skipped =
        result && typeof result === 'object' && typeof result.skipped === 'number' ? result.skipped : 0;
      await refreshPasswordList();
      showToast(
        skipped > 0 ? `已导入 ${imported} 条密码，${skipped} 条已存在并更新` : `已导入 ${imported} 条密码`,
      );
    } catch (error) {
      showToast(`导入 Firefox 密码失败：${errorText(error)}`, 'error');
    }
  }

  async function exportPasswords() {
    if (!requireBridgeMethod('passwords', 'exportJson')) return;
    const json = await callBridge('passwords', 'exportJson');
    if (typeof json !== 'string') throw new Error('导出内容为空');
    openTextExportModal(
      '导出密码 JSON',
      json,
      'zcode-passwords.json',
      'application/json;charset=utf-8',
      '导出内容包含明文密码，请妥善保管。',
    );
  }

  function openPasswordImportModal() {
    if (!requireBridgeMethod('passwords', 'importJson')) return;
    let textarea = null;
    openFormModal({
      title: '导入密码 JSON',
      wide: true,
      submitLabel: '导入',
      build(body, errorBox) {
        const fileInput = el('input', {
          type: 'file',
          accept: '.json,application/json',
          hidden: true,
        });
        const pickButton = el('button', { type: 'button', class: 'btn btn-sm', text: '选择 JSON 文件' });
        pickButton.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', () => {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          void (async () => {
            try {
              textarea.value = await readFileText(file);
              errorBox.hidden = true;
            } catch (error) {
              errorBox.textContent = errorText(error);
              errorBox.hidden = false;
            } finally {
              fileInput.value = '';
            }
          })();
        });
        textarea = el('textarea', {
          class: 'textarea',
          placeholder: '在此粘贴密码 JSON，或选择本地 JSON 文件…',
          styles: { minHeight: '190px' },
          attrs: { spellcheck: 'false' },
        });
        body.append(
          el('p', { class: 'form-hint', text: '导入内容仅在本机处理，不会上传；请确认 JSON 来自可信来源。' }),
          textarea,
          el('div', { class: 'form-row', styles: { marginTop: '8px' } }, pickButton, fileInput),
        );
      },
      async onSubmit() {
        const text = String(textarea.value || '').trim();
        if (!text) throw new Error('请粘贴或选择密码 JSON 文件');
        await callBridge('passwords', 'importJson', text);
        showToast('已导入密码 JSON');
        await refreshPasswordList();
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 能力页
  // ---------------------------------------------------------------------------

  async function loadCapabilities() {
    if (!state.connected) return;
    state.capabilities.loading = true;
    state.capabilities.error = '';
    if (state.panelMode === 'capabilities') renderInternalPanel();
    try {
      if (!hasBridgeMethod('capabilities', 'list')) throw new Error('当前主进程未提供能力接口');
      const items = await callBridge('capabilities', 'list');
      state.capabilities.items = Array.isArray(items) ? items : [];
    } catch (error) {
      state.capabilities.items = [];
      state.capabilities.error = errorText(error);
    } finally {
      state.capabilities.loading = false;
    }
    if (state.panelMode === 'capabilities') renderInternalPanel();
  }

  function buildCapabilitiesPanel() {
    const root = pageRoot('capabilities');
    const caps = state.capabilities;
    root.append(
      pageHeader('能力', '管理已安装能力的启用状态、重载、回滚与源文件', [
        buttonNode('刷新', { onClick: () => loadCapabilities() }),
      ]),
    );
    if (caps.error) root.append(buildInlineError(caps.error, () => void loadCapabilities()));
    if (caps.loading && !caps.items.length) {
      root.append(emptyText('正在加载能力列表…'));
      return root;
    }
    if (!caps.items.length) {
      if (!caps.error) root.append(emptyText(STRINGS.emptyCapabilities));
      return root;
    }
    const capsPage = paginateList(caps.items, caps.page);
    state.capabilities.page = capsPage.page;
    const grid = el('div', { class: 'capability-grid' });
    for (const cap of capsPage.items) grid.append(buildCapabilityCard(cap));
    root.append(grid);
    const pager = buildPager(capsPage, (next) => {
      state.capabilities.page = Math.max(0, next);
      renderInternalPanel();
    });
    if (pager) root.append(pager);
    return root;
  }

  function buildCapabilityCard(cap) {
    const busy = state.capabilities.busy.has(String(cap.id));
    const card = el('article', { class: 'card capability-card', dataset: { capabilityId: String(cap.id) } });
    const titleWrap = el('div', { class: 'cap-title-wrap' });
    const displayName = cap.name || cap.id || '未命名能力';
    titleWrap.append(el('h2', { class: 'cap-name', text: String(displayName) }));
    if (cap.name && cap.id && String(cap.name) !== String(cap.id)) {
      titleWrap.append(el('div', { class: 'cap-id', text: String(cap.id) }));
    }
    const badges = el('div', { class: 'cap-badges' });
    if (cap.version !== undefined && cap.version !== null && cap.version !== '') {
      badges.append(
        el('span', { class: 'badge badge-version', text: `v${String(cap.version).replace(/^v/i, '')}` }),
      );
    }
    const rawStatus = cap.status === undefined || cap.status === null ? '' : String(cap.status);
    badges.append(
      el('span', {
        class: `badge ${statusClass(rawStatus)}`.trim(),
        text: statusLabel(rawStatus),
        title: rawStatus,
      }),
    );
    titleWrap.append(badges);
    const toggleLabel = el('label', { class: 'toggle', title: cap.enabled ? '点击停用' : '点击启用' });
    const checkbox = el('input', {
      type: 'checkbox',
      checked: !!cap.enabled,
      disabled: busy || !state.connected,
      attrs: { 'aria-label': `${displayName} 启用开关` },
    });
    checkbox.addEventListener('change', () => {
      void setCapabilityEnabled(cap, checkbox.checked);
    });
    toggleLabel.append(
      checkbox,
      el('span', { class: 'toggle-track' }),
      el('span', { text: cap.enabled ? '已启用' : '已停用' }),
    );
    const header = el('div', { class: 'cap-header' }, titleWrap, toggleLabel);
    card.append(header);
    if (cap.description) card.append(el('p', { class: 'cap-description', text: String(cap.description) }));
    const meta = el('div', { class: 'cap-meta' }, el('span', { text: `应用：${formatAppValue(cap.app)}` }));
    const permissions = Array.isArray(cap.permissions) ? cap.permissions.map(String) : [];
    const chips = el('div', { class: 'chip-list' });
    if (permissions.length) {
      for (const permission of permissions) chips.append(el('span', { class: 'chip', text: permission }));
    } else {
      chips.append(el('span', { class: 'muted', text: '无额外权限' }));
    }
    card.append(meta, chips);
    for (const section of [
      buildCapabilityToolbarSection(cap, busy),
      buildCapabilitySettingsSection(cap, busy),
    ]) {
      if (section) card.append(section);
    }
    const actions = el('div', { class: 'cap-actions' });
    actions.append(
      buttonNode('查看源码', {
        kind: 'btn-sm',
        onClick: () => openCapabilitySource(cap),
      }),
      buttonNode('重载', {
        kind: 'btn-sm',
        disabled: busy,
        onClick: () => runCapabilityAction(cap, 'reload', '已重载能力', '重载能力失败'),
      }),
      buttonNode('回滚', {
        kind: 'btn-sm',
        disabled: busy || cap.hasVersions === false,
        title: cap.hasVersions === false ? '没有可回滚的版本' : '回滚到上一个版本',
        onClick: () => runCapabilityAction(cap, 'rollback', '已回滚能力', '回滚能力失败'),
      }),
      buttonNode('删除', {
        kind: 'btn-sm btn-danger',
        disabled: busy,
        onClick: () => confirmRemoveCapability(cap),
      }),
    );
    card.append(actions);
    return card;
  }

  /** Per-button visibility toggles; the toolbar slot itself honours the same choice. */
  function buildCapabilityToolbarSection(cap, busy) {
    const buttons = Array.isArray(cap.toolbar) ? cap.toolbar : [];
    if (!buttons.length) return null;
    const section = el('div', { class: 'cap-settings' });
    section.append(el('div', { class: 'cap-settings-heading', text: '工具栏按钮' }));
    for (const button of buttons) {
      if (!button || typeof button.id !== 'string') continue;
      const label = String(button.label || button.id);
      const toggle = el('label', { class: 'toggle' });
      const checkbox = el('input', {
        type: 'checkbox',
        checked: isToolbarButtonVisible(String(cap.id), button),
        disabled: busy || !state.connected,
        attrs: { 'aria-label': `${label} 在工具栏显示` },
      });
      checkbox.addEventListener('change', () => setToolbarButtonVisible(cap, button, checkbox.checked));
      toggle.append(checkbox, el('span', { class: 'toggle-track' }), el('span', { text: label }));
      section.append(toggle);
    }
    return section;
  }

  /** Settings and secrets a capability declared, rendered from the capability view. */
  function buildCapabilitySettingsSection(cap, busy) {
    const settings = (Array.isArray(cap.settings) ? cap.settings : []).filter(
      (setting) => setting && typeof setting.key === 'string',
    );
    const secrets = (Array.isArray(cap.secrets) ? cap.secrets : []).filter(
      (secret) => secret && typeof secret.key === 'string',
    );
    if (!settings.length && !secrets.length) return null;
    const section = el('div', { class: 'cap-settings' });
    if (settings.length) {
      section.append(el('div', { class: 'cap-settings-heading', text: '设置' }));
      for (const setting of settings) section.append(buildSettingField(cap, setting, busy));
    }
    if (secrets.length) {
      section.append(el('div', { class: 'cap-settings-heading', text: '密钥' }));
      for (const secret of secrets) section.append(buildSecretField(cap, secret, busy));
    }
    return section;
  }

  /** Effective value of a setting: the stored one, else the declared default. */
  function settingValue(setting) {
    return setting.value === undefined || setting.value === null ? (setting.default ?? null) : setting.value;
  }

  async function saveCapabilitySetting(cap, setting, value) {
    if (!requireBridgeMethod('capabilities', 'setSetting')) return null;
    try {
      const response = await callBridge('capabilities', 'setSetting', cap.id, setting.key, value);
      const result = response && typeof response === 'object' ? response : {};
      setting.value = result.value;
      setting.stored = result.isDefault === false;
      return result;
    } catch (error) {
      showToast(`保存设置失败：${errorText(error)}`, 'error');
      return null;
    }
  }

  async function loadAiChannels() {
    if (!state.connected || !hasBridgeMethod('capabilities', 'aiChannels')) return [];
    if (!state.aiChannels) {
      try {
        const list = await callBridge('capabilities', 'aiChannels');
        state.aiChannels = Array.isArray(list)
          ? list
              .filter((item) => item && typeof item.id === 'string')
              .map((item) => ({ id: String(item.id), label: String(item.label || item.id) }))
          : [];
      } catch {
        state.aiChannels = [];
      }
    }
    return state.aiChannels;
  }

  function buildSettingField(cap, setting, busy) {
    const key = String(setting.key);
    const type = String(setting.type || 'string');
    const label = String(setting.label || key);
    const current = settingValue(setting);
    const hint =
      typeof setting.description === 'string' && setting.description.trim() ? setting.description.trim() : '';
    const disabled = busy || !state.connected;
    const reset = buttonNode('恢复默认', {
      kind: 'btn-sm',
      disabled: disabled || setting.stored !== true,
      onClick: async () => {
        if (await saveCapabilitySetting(cap, setting, null)) reset.disabled = !setting.stored;
      },
    });
    const field = (control) =>
      el('div', { class: 'cap-setting-row' }, formField(label, control, hint), reset);

    if (type === 'boolean') {
      const toggle = el('label', { class: 'toggle' });
      const checkbox = el('input', {
        type: 'checkbox',
        checked: current === true,
        disabled,
        attrs: { 'aria-label': label },
      });
      const stateLabel = el('span', { text: checkbox.checked ? '开' : '关' });
      checkbox.addEventListener('change', async () => {
        stateLabel.textContent = checkbox.checked ? '开' : '关';
        if (await saveCapabilitySetting(cap, setting, checkbox.checked)) {
          reset.disabled = !setting.stored;
        }
      });
      toggle.append(checkbox, el('span', { class: 'toggle-track' }), stateLabel);
      return field(toggle);
    }

    if (type === 'select' || type === 'ai-channel') {
      const select = el('select', { class: 'select', disabled, attrs: { 'aria-label': label } });
      select.append(el('option', { value: '', text: '（未设置）' }));
      const choices = [];
      if (type === 'select') {
        for (const option of Array.isArray(setting.options) ? setting.options : []) {
          if (option && typeof option.value === 'string') {
            choices.push({ value: option.value, label: String(option.label || option.value) });
          }
        }
      } else {
        const channels = state.aiChannels || [];
        for (const channel of channels) choices.push({ value: channel.id, label: channel.label });
        if (typeof current === 'string' && current && !channels.some((channel) => channel.id === current)) {
          choices.push({ value: current, label: current });
        }
        if (!channels.length) {
          void loadAiChannels().then((list) => {
            if (list.length && state.panelMode === 'capabilities') renderInternalPanel();
          });
        }
      }
      for (const choice of choices) select.append(el('option', { value: choice.value, text: choice.label }));
      select.value = typeof current === 'string' ? current : '';
      select.addEventListener('change', async () => {
        if (await saveCapabilitySetting(cap, setting, select.value || null)) {
          reset.disabled = !setting.stored;
        }
      });
      return field(select);
    }

    const isNumber = type === 'number';
    const input = el('input', {
      class: 'input',
      type: isNumber ? 'number' : 'text',
      value: current === null || current === undefined ? '' : String(current),
      disabled,
      attrs: { 'aria-label': label },
    });
    if (isNumber) {
      if (typeof setting.min === 'number') input.min = String(setting.min);
      if (typeof setting.max === 'number') input.max = String(setting.max);
      if (typeof setting.step === 'number') input.step = String(setting.step);
    }
    let timer = null;
    const commit = async (raw) => {
      const value = isNumber ? Number(raw) : raw;
      if (isNumber && (raw === '' || !Number.isFinite(value))) {
        input.setAttribute('aria-invalid', 'true');
        return;
      }
      input.removeAttribute('aria-invalid');
      if (await saveCapabilitySetting(cap, setting, value)) reset.disabled = !setting.stored;
    };
    // Text commits on blur and after a short pause in typing, so an unfinished edit is not lost.
    input.addEventListener('input', () => {
      if (timer) {
        clearTimeout(timer);
        state.timers.delete(timer);
      }
      timer = setManagedTimeout(() => {
        timer = null;
        void commit(input.value);
      }, 600);
    });
    input.addEventListener('change', () => {
      if (timer) {
        clearTimeout(timer);
        state.timers.delete(timer);
        timer = null;
      }
      void commit(input.value);
    });
    return field(input);
  }

  function buildSecretField(cap, secret, busy) {
    const key = String(secret.key);
    const label = String(secret.label || key);
    const hint =
      typeof secret.description === 'string' && secret.description.trim() ? secret.description.trim() : '';
    const disabled = busy || !state.connected;
    const setInputState = (isSet) => {
      input.setAttribute('placeholder', isSet ? '已设置，留空保持不变' : '尚未设置');
      clear.disabled = disabled || !isSet;
    };
    const input = el('input', {
      class: 'input',
      type: 'password',
      value: '',
      disabled,
      attrs: {
        autocomplete: 'new-password',
        placeholder: secret.set === true ? '已设置，留空保持不变' : '尚未设置',
        'aria-label': label,
      },
    });
    const save = buttonNode('保存', {
      kind: 'btn-sm',
      disabled,
      onClick: async () => {
        if (!input.value) {
          showToast('请输入密钥', 'error');
          return;
        }
        if (await saveCapabilitySecret(cap, key, input.value)) {
          input.value = '';
          setInputState(true);
        }
      },
    });
    const clear = buttonNode('清除', {
      kind: 'btn-sm btn-danger',
      disabled: disabled || secret.set !== true,
      onClick: async () => {
        if (await clearCapabilitySecret(cap, key)) setInputState(false);
      },
    });
    return el(
      'div',
      { class: 'cap-setting-row' },
      formField(label, el('div', { class: 'cap-secret-row' }, input, save, clear), hint),
    );
  }

  async function saveCapabilitySecret(cap, key, value) {
    if (!requireBridgeMethod('capabilities', 'setSecret')) return false;
    try {
      await callBridge('capabilities', 'setSecret', cap.id, key, value);
      showToast('已保存密钥');
      return true;
    } catch (error) {
      showToast(`保存密钥失败：${errorText(error)}`, 'error');
      return false;
    }
  }

  async function clearCapabilitySecret(cap, key) {
    if (!requireBridgeMethod('capabilities', 'clearSecret')) return false;
    try {
      await callBridge('capabilities', 'clearSecret', cap.id, key);
      showToast('已清除密钥');
      return true;
    } catch (error) {
      showToast(`清除密钥失败：${errorText(error)}`, 'error');
      return false;
    }
  }

  async function setCapabilityEnabled(cap, enabled) {
    if (!requireBridgeMethod('capabilities', 'setEnabled')) {
      if (state.panelMode === 'capabilities') renderInternalPanel();
      return;
    }
    const key = String(cap.id);
    if (state.capabilities.busy.has(key)) return;
    const previous = cap.enabled;
    cap.enabled = !!enabled;
    state.capabilities.busy.add(key);
    if (state.panelMode === 'capabilities') renderInternalPanel();
    try {
      await callBridge('capabilities', 'setEnabled', cap.id, !!enabled);
      showToast(enabled ? '已启用能力' : '已停用能力');
    } catch (error) {
      cap.enabled = previous;
      showToast(`更新能力状态失败：${errorText(error)}`, 'error');
    } finally {
      state.capabilities.busy.delete(key);
      await loadCapabilities();
    }
  }

  async function runCapabilityAction(cap, method, successMessage, failureLabel) {
    if (!requireBridgeMethod('capabilities', method)) return;
    const key = String(cap.id);
    if (state.capabilities.busy.has(key)) return;
    state.capabilities.busy.add(key);
    if (state.panelMode === 'capabilities') renderInternalPanel();
    try {
      await callBridge('capabilities', method, cap.id);
      showToast(successMessage);
    } catch (error) {
      showToast(`${failureLabel}：${errorText(error)}`, 'error');
    } finally {
      state.capabilities.busy.delete(key);
      await loadCapabilities();
    }
  }

  function confirmRemoveCapability(cap) {
    if (!requireBridgeMethod('capabilities', 'remove')) return;
    const name = cap.name || cap.id;
    confirmAction({
      title: '删除能力',
      message: `确认删除能力「${name}」？`,
      confirmLabel: '删除',
      onConfirm: async () => {
        await callBridge('capabilities', 'remove', cap.id);
        showToast('已删除能力');
        await loadCapabilities();
      },
    });
  }

  async function openCapabilitySource(cap) {
    if (!requireBridgeMethod('capabilities', 'readSource')) return;
    const result = await callBridge('capabilities', 'readSource', cap.id);
    const manifest = result && result.manifest !== undefined ? result.manifest : {};
    const files = result && Array.isArray(result.files) ? result.files : [];
    const body = el('div');
    body.append(
      el(
        'section',
        { class: 'source-section' },
        el('h3', { class: 'source-heading', text: 'manifest' }),
        el('pre', { class: 'source-pre', text: stringifySafe(manifest) }),
      ),
    );
    const filesSection = el(
      'section',
      { class: 'source-section' },
      el('h3', { class: 'source-heading', text: `文件（${files.length}）` }),
    );
    if (!files.length) filesSection.append(emptyText('没有可显示的文件'));
    for (const file of files) {
      const pathText =
        file && file.path !== undefined && file.path !== null ? String(file.path) : '未命名文件';
      const text = file && file.text !== undefined && file.text !== null ? String(file.text) : '';
      filesSection.append(
        el('div', { class: 'source-path', text: pathText }),
        el('pre', { class: 'source-pre', text }),
      );
    }
    body.append(filesSection);
    openModal({ title: `源码 · ${cap.name || cap.id}`, wide: true, body });
  }

  // ---------------------------------------------------------------------------
  // Cookie 管理（按账号配置分开）
  // ---------------------------------------------------------------------------

  function activeCookieProfile() {
    return findProfileById(state.cookies.profileId) || defaultProfile();
  }

  async function loadCookiesPanel(profileId) {
    if (!state.connected) return;
    const cookies = state.cookies;
    await loadProfiles();
    if (typeof profileId === 'string' && profileId) {
      const found = findProfileById(profileId);
      cookies.profileId = found ? found.id : DEFAULT_PROFILE_ID;
    }
    if (!findProfileById(cookies.profileId)) cookies.profileId = DEFAULT_PROFILE_ID;
    const selected = cookies.profileId;
    const seq = (cookies.loadSeq || 0) + 1;
    cookies.loadSeq = seq;
    cookies.loading = true;
    cookies.error = '';
    if (state.panelMode === 'cookies') renderInternalPanel();
    try {
      if (!hasBridgeMethod('cookies', 'status')) throw new Error('当前主进程未提供登录状态接口');
      const statusResult = await callBridge('cookies', 'status', selected);
      let backupsResult = null;
      if (hasBridgeMethod('cookies', 'listBackups')) {
        try {
          backupsResult = await callBridge('cookies', 'listBackups', selected);
        } catch {
          backupsResult = null;
        }
      }
      let listResult = null;
      if (hasBridgeMethod('cookies', 'list')) {
        try {
          listResult = await callBridge('cookies', 'list', selected);
        } catch {
          listResult = null;
        }
      }
      if (cookies.loadSeq !== seq || cookies.profileId !== selected) return;
      const status = statusResult && typeof statusResult === 'object' ? statusResult : {};
      cookies.total = typeof status.total === 'number' ? status.total : 0;
      cookies.sites = Array.isArray(status.sites) ? status.sites : [];
      cookies.partition =
        typeof status.partition === 'string' && status.partition
          ? status.partition
          : partitionForProfile(selected);
      cookies.backups = backupsResult && Array.isArray(backupsResult.backups) ? backupsResult.backups : [];
      cookies.items = listResult && Array.isArray(listResult.cookies) ? listResult.cookies : [];
      cookies.loaded = true;
    } catch (error) {
      if (cookies.loadSeq !== seq || cookies.profileId !== selected) return;
      cookies.error = errorText(error);
      cookies.loaded = true;
    } finally {
      if (cookies.loadSeq === seq && cookies.profileId === selected) {
        cookies.loading = false;
        if (state.panelMode === 'cookies') renderInternalPanel();
      }
    }
  }

  function selectCookieProfile(profileId) {
    const found = findProfileById(profileId);
    const nextId = found ? found.id : DEFAULT_PROFILE_ID;
    if (state.cookies.profileId === nextId && state.cookies.loaded) return;
    state.cookies.profileId = nextId;
    state.cookies.loaded = false;
    state.cookies.page = 0;
    state.cookies.itemPage = 0;
    return loadCookiesPanel(nextId);
  }

  function cookieApplyHint(applied) {
    if (!applied || typeof applied !== 'object') return '';
    if (applied.reloaded === true) return '，已通知 ZCode 刷新登录状态';
    if (typeof applied.message === 'string' && applied.message.trim()) return `，${applied.message.trim()}`;
    return '';
  }

  async function importCookiesFromFirefox() {
    if (!requireBridgeMethod('cookies', 'importFirefox')) return;
    const profileId = activeCookieProfile().id;
    showToast('正在从 Firefox 导入登录状态…');
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      const result = await callBridge('cookies', 'importFirefox', undefined, profileId);
      const imported = result && typeof result.imported === 'number' ? result.imported : 0;
      const failed = result && typeof result.failed === 'number' ? result.failed : 0;
      const appliedHint = cookieApplyHint(result && result.applied);
      showToast(
        `已导入 ${imported} 条登录凭据${failed ? `，${failed} 条失败` : ''}${appliedHint}；刷新页面即可使用`,
      );
      await loadCookiesPanel(profileId);
    } catch (error) {
      showToast(`导入 Firefox 登录状态失败：${errorText(error)}`, 'error');
    }
  }

  function confirmRemoveCookieSite(domain, count) {
    if (!requireBridgeMethod('cookies', 'removeSite')) return;
    const profileId = activeCookieProfile().id;
    confirmAction({
      title: '退出站点登录',
      message: `确认移除「${domain}」的 ${count} 条登录凭据？修改前会自动备份。`,
      confirmLabel: '移除',
      onConfirm: async () => {
        const result = await callBridge('cookies', 'removeSite', domain, profileId);
        const removed = result && typeof result.removed === 'number' ? result.removed : 0;
        showToast(`已移除 ${removed} 条凭据${cookieApplyHint(result && result.applied)}`);
        await loadCookiesPanel(profileId);
      },
    });
  }

  function confirmClearCookies() {
    if (!requireBridgeMethod('cookies', 'clearAll')) return;
    const profileId = activeCookieProfile().id;
    const profile = activeCookieProfile();
    confirmAction({
      title: '清空全部登录状态',
      message: `确认清空配置「${profile.name}」的全部 Cookie？手工登录的站点也会退出，清空前会自动备份。`,
      confirmLabel: '清空',
      onConfirm: async () => {
        const result = await callBridge('cookies', 'clearAll', profileId);
        showToast(`已清空登录状态${cookieApplyHint(result && result.applied)}`);
        await loadCookiesPanel(profileId);
      },
    });
  }

  async function backupCookiesNow() {
    if (!requireBridgeMethod('cookies', 'backup')) return;
    const profileId = activeCookieProfile().id;
    const result = await callBridge('cookies', 'backup', '手动备份', profileId);
    const count = result && typeof result.count === 'number' ? result.count : 0;
    showToast(`已备份 ${count} 条登录凭据`);
    await loadCookiesPanel(profileId);
  }

  function confirmRestoreCookieBackup(path, name) {
    if (!requireBridgeMethod('cookies', 'restoreBackup')) return;
    const profileId = activeCookieProfile().id;
    confirmAction({
      title: '恢复登录状态备份',
      message: `确认恢复到备份「${name || path}」？当前状态会先自动备份。`,
      confirmLabel: '恢复',
      onConfirm: async () => {
        const result = await callBridge('cookies', 'restoreBackup', path, profileId);
        const restored = result && typeof result.restored === 'number' ? result.restored : 0;
        showToast(`已恢复 ${restored} 条凭据${cookieApplyHint(result && result.applied)}`);
        await loadCookiesPanel(profileId);
      },
    });
  }

  function confirmDeleteCookieBackup(path, name) {
    if (!requireBridgeMethod('cookies', 'deleteBackup')) return;
    const profileId = activeCookieProfile().id;
    confirmAction({
      title: '删除登录状态备份',
      message: `确认删除备份「${name || path}」？删除后无法恢复。`,
      confirmLabel: '删除',
      onConfirm: async () => {
        await callBridge('cookies', 'deleteBackup', path, profileId);
        showToast('已删除备份');
        await loadCookiesPanel(profileId);
      },
    });
  }

  function confirmUndoCookieBackup() {
    if (!requireBridgeMethod('cookies', 'undo')) return;
    const profileId = activeCookieProfile().id;
    const profile = activeCookieProfile();
    confirmAction({
      title: '回滚最近登录状态备份',
      message: `确认将配置「${profile.name}」恢复为最近一份登录状态备份？当前状态会先自动备份。`,
      confirmLabel: '回滚',
      onConfirm: async () => {
        const result = await callBridge('cookies', 'undo', profileId);
        const restored = result && typeof result.restored === 'number' ? result.restored : 0;
        showToast(`已回滚 ${restored} 条凭据${cookieApplyHint(result && result.applied)}`);
        await loadCookiesPanel(profileId);
      },
    });
  }

  async function exportCookiesNetscape() {
    if (!requireBridgeMethod('cookies', 'exportNetscape')) return;
    const profileId = activeCookieProfile().id;
    const text = await callBridge('cookies', 'exportNetscape', profileId);
    if (typeof text !== 'string' || !text) throw new Error('导出内容为空');
    if (downloadText('cookies.txt', text, 'text/plain;charset=utf-8')) {
      showToast('已导出 cookies.txt');
    } else {
      openTextExportModal(
        '导出登录状态（Netscape Cookie）',
        text,
        'cookies.txt',
        'text/plain;charset=utf-8',
        '文件包含可直接登录的 Cookie，请仅保存在本机，不要分享或上传。',
      );
    }
  }

  async function exportCookiesJson() {
    if (!requireBridgeMethod('cookies', 'exportJson')) return;
    const profileId = activeCookieProfile().id;
    const text = await callBridge('cookies', 'exportJson', profileId);
    if (typeof text !== 'string' || !text) throw new Error('导出内容为空');
    if (downloadText('cookies.json', text, 'application/json;charset=utf-8')) {
      showToast('已导出 cookies.json');
    } else {
      openTextExportModal(
        '导出 Cookie（JSON）',
        text,
        'cookies.json',
        'application/json;charset=utf-8',
        '文件包含可直接登录的 Cookie，请仅保存在本机，不要分享或上传。',
      );
    }
  }

  async function handleCookieImportFile() {
    const input = els.cookieImportFile;
    const file = input && input.files && input.files[0];
    if (!file) return;
    try {
      if (!requireBridgeMethod('cookies', 'importFile')) return;
      const text =
        typeof file.text === 'function'
          ? await file.text()
          : await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
              reader.readAsText(file);
            });
      const profileId = activeCookieProfile().id;
      const result = await callBridge('cookies', 'importFile', text, profileId);
      const imported = result && typeof result.imported === 'number' ? result.imported : 0;
      const failed = result && typeof result.failed === 'number' ? result.failed : 0;
      showToast(
        `已导入 ${imported} 条 Cookie${failed ? `，${failed} 条失败` : ''}${cookieApplyHint(result && result.applied)}`,
      );
      await loadCookiesPanel(profileId);
    } catch (error) {
      showToast(`导入 Cookie 文件失败：${errorText(error)}`, 'error');
    } finally {
      if (input) input.value = '';
    }
  }

  function parseCookieExpiration(raw) {
    const text = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!text) return undefined;
    if (/^\d+(?:\.\d+)?$/.test(text)) {
      const value = Number(text);
      return value > 0 ? value : undefined;
    }
    const ms = Date.parse(text);
    if (Number.isFinite(ms) && ms > 0) return Math.floor(ms / 1000);
    throw new Error('过期时间格式无效，请填 Unix 秒或 ISO 时间');
  }

  function buildCookieFormBody(body, cookie) {
    const source = cookie && typeof cookie === 'object' ? cookie : {};
    const domainInput = el('input', {
      class: 'input',
      type: 'text',
      value: typeof source.domain === 'string' ? source.domain : '',
      placeholder: 'example.com 或 .example.com',
      dataset: { cookieField: 'domain' },
    });
    const nameInput = el('input', {
      class: 'input',
      type: 'text',
      value: typeof source.name === 'string' ? source.name : '',
      dataset: { cookieField: 'name' },
    });
    const valueInput = el('input', {
      class: 'input',
      type: 'text',
      value: typeof source.value === 'string' ? source.value : '',
      dataset: { cookieField: 'value' },
    });
    const pathInput = el('input', {
      class: 'input',
      type: 'text',
      value: typeof source.path === 'string' && source.path ? source.path : '/',
      dataset: { cookieField: 'path' },
    });
    const sameSiteSelect = el('select', { class: 'select', dataset: { cookieField: 'sameSite' } });
    for (const option of [
      ['unspecified', '未指定'],
      ['lax', 'Lax'],
      ['strict', 'Strict'],
      ['no_restriction', 'None（需 Secure）'],
    ]) {
      const node = el('option', { value: option[0], text: option[1] });
      if ((source.sameSite || 'unspecified') === option[0]) node.selected = true;
      sameSiteSelect.append(node);
    }
    const secureInput = el('input', { type: 'checkbox', dataset: { cookieField: 'secure' } });
    secureInput.checked = source.secure === true;
    const httpOnlyInput = el('input', { type: 'checkbox', dataset: { cookieField: 'httpOnly' } });
    httpOnlyInput.checked = source.httpOnly === true;
    const expirationInput = el('input', {
      class: 'input',
      type: 'text',
      value:
        typeof source.expirationDate === 'number' && source.expirationDate > 0
          ? String(Math.floor(source.expirationDate))
          : '',
      placeholder: '留空表示会话 Cookie',
      dataset: { cookieField: 'expiration' },
    });
    const checks = el(
      'div',
      { class: 'form-checks' },
      el('label', { class: 'check-field' }, secureInput, el('span', { text: 'Secure' })),
      el('label', { class: 'check-field' }, httpOnlyInput, el('span', { text: 'HttpOnly' })),
    );
    body.append(
      formField('域名', domainInput, '带前导点（如 .example.com）对子域生效'),
      formField('名称', nameInput),
      formField('值', valueInput),
      formField('路径', pathInput),
      formField('SameSite', sameSiteSelect),
      checks,
      formField('过期时间', expirationInput, 'Unix 秒或 ISO 时间；留空表示会话 Cookie'),
    );
    return () => {
      const expirationDate = parseCookieExpiration(expirationInput.value);
      const next = {
        domain: domainInput.value.trim(),
        name: nameInput.value.trim(),
        value: valueInput.value,
        path: pathInput.value.trim() || '/',
        sameSite: sameSiteSelect.value || 'unspecified',
        secure: secureInput.checked === true,
        httpOnly: httpOnlyInput.checked === true,
        expirationDate: expirationDate === undefined ? null : expirationDate,
      };
      return next;
    };
  }

  function openCookieForm(cookie) {
    const editing = !!cookie;
    const method = editing ? 'update' : 'add';
    if (!requireBridgeMethod('cookies', method)) return;
    let collect = () => ({});
    openFormModal({
      title: editing ? '编辑 Cookie' : '新增 Cookie',
      build: (body) => {
        collect = buildCookieFormBody(body, cookie);
      },
      submitLabel: editing ? '保存' : '新增',
      onSubmit: async () => {
        const profileId = activeCookieProfile().id;
        const next = collect();
        const result = editing
          ? await callBridge('cookies', 'update', cookie, next, profileId)
          : await callBridge('cookies', 'add', next, profileId);
        showToast(`${editing ? '已修改' : '已新增'} Cookie${cookieApplyHint(result && result.applied)}`);
        await loadCookiesPanel(profileId);
      },
    });
  }

  function confirmRemoveCookie(cookie) {
    if (!requireBridgeMethod('cookies', 'remove')) return;
    const profileId = activeCookieProfile().id;
    const name = cookie && typeof cookie.name === 'string' ? cookie.name : '';
    const domain = cookie && typeof cookie.domain === 'string' ? cookie.domain : '';
    confirmAction({
      title: '删除 Cookie',
      message: `确认删除 Cookie「${name}」（${domain}）？删除前会自动备份。`,
      confirmLabel: '删除',
      onConfirm: async () => {
        const result = await callBridge('cookies', 'remove', cookie, profileId);
        const removed = result && typeof result.removed === 'number' ? result.removed : 0;
        showToast(`已删除 ${removed} 条 Cookie${cookieApplyHint(result && result.applied)}`);
        await loadCookiesPanel(profileId);
      },
    });
  }

  function cookieFlagsText(cookie) {
    const flags = [];
    if (cookie && cookie.secure === true) flags.push('Secure');
    if (cookie && cookie.httpOnly === true) flags.push('HttpOnly');
    if (cookie && typeof cookie.sameSite === 'string' && cookie.sameSite !== 'unspecified') {
      flags.push(cookie.sameSite);
    }
    if (cookie && typeof cookie.expirationDate === 'number' && cookie.expirationDate > 0) {
      flags.push(`exp ${Math.floor(cookie.expirationDate)}`);
    }
    return flags.join(' · ') || '—';
  }

  function formatBackupName(name) {
    const match = /^(\d{4})(\d{2})(\d{2})[-T](\d{2})(\d{2})(?:\d{2})?-(.*)$/.exec(name);
    if (!match) return name;
    const label = match[6] || '';
    const time = `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}`;
    return label ? `${time} · ${label}` : time;
  }

  function buildCookiesPanel() {
    const root = pageRoot('cookies');
    const cookies = state.cookies;
    const profile = activeCookieProfile();
    const headerActions = [
      buttonNode('新增 Cookie', {
        kind: 'btn-primary cookie-action',
        dataset: { testid: 'cookie-add' },
        onClick: () => openCookieForm(),
      }),
      buttonNode('导入文件', {
        kind: 'cookie-action',
        dataset: { testid: 'cookie-import-file' },
        onClick: () => {
          if (els.cookieImportFile) els.cookieImportFile.click();
        },
      }),
    ];
    root.append(pageHeader('Cookie 管理', '按账号配置查看与管理 Cookie、登录状态与备份', headerActions));
    const card = el('section', {
      class: 'card cookie-card',
      dataset: { cookieCard: '1', cookieProfile: profile.id },
    });
    const switcher = el('div', {
      class: 'cookie-profile-tabs',
      attrs: { role: 'tablist', 'aria-label': '账号配置' },
    });
    for (const item of profilesList()) {
      const active = sameId(item.id, profile.id);
      const tab = el(
        'button',
        {
          type: 'button',
          class: `cookie-profile-tab${active ? ' is-active' : ''}`,
          attrs: { role: 'tab', 'aria-selected': active ? 'true' : 'false' },
          dataset: { cookieProfileOption: String(item.id) },
        },
        profileDot(item),
        el('span', { text: item.name }),
      );
      tab.addEventListener('click', () => {
        if (!sameId(item.id, cookies.profileId)) {
          void runSafe(() => selectCookieProfile(item.id), '切换配置失败');
        }
      });
      switcher.append(tab);
    }
    card.append(switcher);
    const partition = cookies.partition || partitionForProfile(profile.id);
    const summary = `${profile.name} · ${partition} · 共 ${cookies.total} 条凭据 · ${cookies.sites.length} 个站点${
      cookies.backups.length ? ` · 备份 ${cookies.backups.length} 份` : ''
    }`;
    card.append(el('p', { class: 'cookie-summary', text: summary }));
    const actions = el('div', { class: 'cookie-actions' });
    actions.append(
      buttonNode('从 Firefox 导入登录状态', {
        kind: 'btn-primary cookie-action',
        dataset: { testid: 'cookies-import-firefox' },
        onClick: () => importCookiesFromFirefox(),
      }),
      buttonNode('刷新', { kind: 'cookie-action', onClick: () => loadCookiesPanel(profile.id) }),
      buttonNode('导出 Netscape', { kind: 'cookie-action', onClick: () => exportCookiesNetscape() }),
      buttonNode('导出 JSON', { kind: 'cookie-action', onClick: () => exportCookiesJson() }),
      buttonNode('备份', { kind: 'cookie-action', onClick: () => backupCookiesNow() }),
      buttonNode('回滚最近备份', {
        kind: 'btn-danger cookie-action',
        onClick: () => confirmUndoCookieBackup(),
      }),
      buttonNode('清空全部登录', {
        kind: 'btn-danger cookie-action',
        onClick: () => confirmClearCookies(),
      }),
    );
    card.append(actions);
    if (cookies.error) card.append(buildInlineError(cookies.error, () => void loadCookiesPanel(profile.id)));
    if (cookies.loading && !cookies.loaded) {
      card.append(el('p', { class: 'form-hint', text: '正在读取 Cookie…' }));
      root.append(card);
      return root;
    }
    const cookieSection = el('div', { class: 'cookie-section' });
    cookieSection.append(
      el('h3', { class: 'cookie-section-title', text: `Cookie（${cookies.items.length}）` }),
    );
    if (!cookies.items.length) {
      cookieSection.append(el('p', { class: 'form-hint', text: '当前配置没有 Cookie' }));
    } else {
      const itemPage = paginateList(cookies.items, cookies.itemPage);
      cookies.itemPage = itemPage.page;
      const itemList = el('div', { class: 'cookie-item-list', dataset: { cookieItems: '1' } });
      for (const rawCookie of itemPage.items) {
        const item = rawCookie && typeof rawCookie === 'object' ? rawCookie : {};
        const name = typeof item.name === 'string' ? item.name : '';
        const domain = typeof item.domain === 'string' ? item.domain : '';
        if (!name) continue;
        const value = typeof item.value === 'string' ? item.value : '';
        const row = el('div', {
          class: 'cookie-item-row',
          dataset: { cookieName: name, cookieDomain: domain },
        });
        row.append(
          el('span', { class: 'cookie-item-domain', text: domain || '—', title: domain }),
          el('span', { class: 'cookie-item-name', text: name, title: name }),
          el('span', { class: 'cookie-item-value', text: value || '—', title: value }),
          el('span', { class: 'cookie-item-flags', text: cookieFlagsText(item) }),
          buttonNode('编辑', { kind: 'cookie-row-btn', onClick: () => openCookieForm(item) }),
          buttonNode('删除', {
            kind: 'cookie-row-btn btn-danger',
            onClick: () => confirmRemoveCookie(item),
          }),
        );
        itemList.append(row);
      }
      cookieSection.append(itemList);
      const itemPager = buildPager(itemPage, (next) => {
        state.cookies.itemPage = Math.max(0, next);
        renderInternalPanel();
      });
      if (itemPager) cookieSection.append(itemPager);
    }
    card.append(cookieSection);

    const siteSection = el('div', { class: 'cookie-section' });
    siteSection.append(el('h3', { class: 'cookie-section-title', text: `站点（${cookies.sites.length}）` }));
    if (!cookies.sites.length) {
      siteSection.append(el('p', { class: 'form-hint', text: '当前配置没有登录凭据' }));
    } else {
      const sitePage = paginateList(cookies.sites, cookies.page);
      state.cookies.page = sitePage.page;
      const list = el('div', { class: 'cookie-site-list' });
      for (const rawSite of sitePage.items) {
        const site = rawSite && typeof rawSite === 'object' ? rawSite : {};
        const domain = typeof site.domain === 'string' ? site.domain : '';
        const count = typeof site.count === 'number' ? site.count : 0;
        if (!domain) continue;
        const row = el('div', { class: 'cookie-site-row', dataset: { siteDomain: domain } });
        row.append(
          el('span', { class: 'cookie-site-name', text: domain, title: domain }),
          el('span', { class: 'cookie-count', text: `${count} 条` }),
          buttonNode('退出', {
            kind: 'cookie-row-btn btn-danger',
            onClick: () => confirmRemoveCookieSite(domain, count),
          }),
        );
        list.append(row);
      }
      siteSection.append(list);
      const sitePager = buildPager(sitePage, (next) => {
        state.cookies.page = Math.max(0, next);
        renderInternalPanel();
      });
      if (sitePager) siteSection.append(sitePager);
    }
    card.append(siteSection);

    if (cookies.backups.length) {
      const backupSection = el('div', { class: 'cookie-section' });
      backupSection.append(
        el('h3', { class: 'cookie-section-title', text: `备份（${cookies.backups.length}）` }),
      );
      const backupList = el('div', { class: 'cookie-backup-list', dataset: { cookieBackups: '1' } });
      for (const rawBackup of cookies.backups.slice(0, 20)) {
        const backup = rawBackup && typeof rawBackup === 'object' ? rawBackup : {};
        const backupPath = typeof backup.path === 'string' ? backup.path : '';
        const backupName =
          typeof backup.name === 'string' && backup.name
            ? backup.name
            : typeof backup.label === 'string'
              ? backup.label
              : backupPath;
        const count = typeof backup.count === 'number' ? backup.count : 0;
        if (!backupPath) continue;
        const row = el('div', { class: 'cookie-backup-row', dataset: { cookieBackup: backupName } });
        row.append(
          el('span', {
            class: 'cookie-backup-name',
            text: formatBackupName(backupName),
            title: backupName,
          }),
          el('span', { class: 'cookie-count', text: `${count} 条` }),
          buttonNode('恢复', {
            kind: 'cookie-row-btn',
            onClick: () => confirmRestoreCookieBackup(backupPath, backupName),
          }),
          buttonNode('删除', {
            kind: 'cookie-row-btn btn-danger',
            onClick: () => confirmDeleteCookieBackup(backupPath, backupName),
          }),
        );
        backupList.append(row);
      }
      if (backupList.childNodes.length) {
        backupSection.append(backupList);
        card.append(backupSection);
      }
    }
    root.append(card);
    return root;
  }

  // ---------------------------------------------------------------------------
  // 设置 / 关于
  // ---------------------------------------------------------------------------

  function buildProfileFormBody(body, options = {}) {
    const { name = '', color = PROFILE_COLORS[0], showName = true, showColor = true } = options;
    let nameInput = null;
    let getColor = () => color;
    if (showName) {
      nameInput = el('input', {
        class: 'input',
        type: 'text',
        value: name,
        placeholder: '例如：工作、个人、小号',
        dataset: { profileField: 'name' },
      });
      body.append(formField('配置名称', nameInput));
    }
    if (showColor) {
      const palette = el('div', {
        class: 'color-palette',
        attrs: { role: 'radiogroup', 'aria-label': '配置颜色' },
      });
      let selected = color || PROFILE_COLORS[0];
      const inputs = [];
      for (const swatch of PROFILE_COLORS) {
        const input = el('input', {
          type: 'radio',
          name: 'profile-color',
          value: swatch,
          class: 'color-swatch-input',
          attrs: { 'aria-label': swatch },
        });
        input.checked = swatch === selected;
        input.addEventListener('change', () => {
          if (input.checked) selected = swatch;
        });
        inputs.push(input);
        const label = el(
          'label',
          { class: 'color-swatch', title: swatch, styles: { background: swatch } },
          input,
        );
        if (swatch === selected) label.classList.add('is-selected');
        palette.append(label);
      }
      getColor = () => {
        const checked = inputs.find((input) => input.checked);
        return checked ? checked.value : selected;
      };
      body.append(formField('配置颜色', palette));
    }
    return () => ({
      name: nameInput ? nameInput.value.trim() : name,
      color: getColor(),
    });
  }

  async function refreshProfileUi() {
    await loadProfiles();
    renderToolbar();
    if (state.panelMode === 'about' || state.panelMode === 'cookies') renderInternalPanel();
  }

  function buildProfilesCard() {
    const card = el('section', {
      class: 'card about-card profile-card',
      dataset: { profileCard: '1' },
    });
    const header = el(
      'div',
      { class: 'profile-card-header' },
      el('h2', { text: '账号配置' }),
      buttonNode('新建配置', {
        kind: 'btn-sm btn-primary',
        dataset: { testid: 'profile-create' },
        onClick: () => {
          if (!requireBridgeMethod('profiles', 'create')) return;
          let collect = () => ({});
          openFormModal({
            title: '新建账号配置',
            build: (body) => {
              collect = buildProfileFormBody(body, { color: PROFILE_COLORS[0] });
            },
            submitLabel: '创建',
            onSubmit: async () => {
              const values = collect();
              await callBridge('profiles', 'create', values);
              await refreshProfileUi();
              showToast(`已创建配置「${values.name}」`);
            },
          });
        },
      }),
    );
    card.append(header);
    card.append(
      el('p', {
        class: 'form-hint',
        text: '默认配置与 ZCode 内置浏览器共用登录；其他配置拥有独立登录状态，仅存在于独立浏览器。',
      }),
    );
    const list = el('div', { class: 'profile-list', dataset: { profileList: '1' } });
    for (const profile of profilesList()) {
      const row = el('div', {
        class: 'profile-row',
        dataset: { profileRow: String(profile.id) },
      });
      const info = el(
        'div',
        { class: 'profile-row-main' },
        profileDot(profile, 'profile-dot-lg'),
        el(
          'span',
          { class: 'profile-row-text' },
          el('span', { class: 'profile-row-name', text: profile.name }),
          el('span', {
            class: 'profile-row-meta',
            text: profile.isDefault ? '默认 · 与内置浏览器共用登录' : '独立登录状态 · 仅独立浏览器',
          }),
        ),
      );
      const actions = el('div', { class: 'profile-row-actions' });
      actions.append(
        buttonNode('重命名', {
          kind: 'cookie-row-btn',
          dataset: { profileAction: 'rename' },
          onClick: () => {
            if (!requireBridgeMethod('profiles', 'rename')) return;
            let collect = () => ({ name: profile.name });
            openFormModal({
              title: `重命名配置 · ${profile.name}`,
              build: (body) => {
                collect = buildProfileFormBody(body, {
                  name: profile.name,
                  showColor: false,
                });
              },
              submitLabel: '保存',
              onSubmit: async () => {
                const values = collect();
                await callBridge('profiles', 'rename', profile.id, values.name);
                await refreshProfileUi();
                showToast('已重命名配置');
              },
            });
          },
        }),
        buttonNode('改色', {
          kind: 'cookie-row-btn',
          dataset: { profileAction: 'color' },
          onClick: () => {
            if (!requireBridgeMethod('profiles', 'setColor')) return;
            let collect = () => ({ name: profile.name, color: profile.color });
            openFormModal({
              title: `配置颜色 · ${profile.name}`,
              build: (body) => {
                collect = buildProfileFormBody(body, {
                  name: profile.name,
                  color: profile.color,
                  showName: false,
                });
              },
              submitLabel: '保存',
              onSubmit: async () => {
                const values = collect();
                await callBridge('profiles', 'setColor', profile.id, values.color);
                await refreshProfileUi();
                showToast('已修改配置颜色');
              },
            });
          },
        }),
      );
      if (!profile.isDefault) {
        actions.append(
          buttonNode('删除', {
            kind: 'cookie-row-btn btn-danger',
            dataset: { profileAction: 'delete' },
            onClick: () => {
              if (!requireBridgeMethod('profiles', 'remove')) return;
              confirmAction({
                title: '删除账号配置',
                message: `确认删除配置「${profile.name}」？该配置的全部登录数据（Cookie、站点存储与备份）会被清除，且无法恢复。`,
                confirmLabel: '删除',
                onConfirm: async () => {
                  await callBridge('profiles', 'remove', profile.id);
                  if (state.cookies.profileId === profile.id) state.cookies.profileId = DEFAULT_PROFILE_ID;
                  await loadProfiles();
                  await reloadTabsList().catch(() => {});
                  refreshUi();
                  if (state.panelMode === 'about' || state.panelMode === 'cookies') renderInternalPanel();
                  showToast('已删除配置并清除登录数据');
                },
              });
            },
          }),
        );
      }
      row.append(info, actions);
      list.append(row);
    }
    card.append(list);
    return card;
  }

  function buildAboutPanel() {
    const root = pageRoot('about');
    root.append(pageHeader('设置与关于', 'ZCode Browser 的本地信息与快捷键'));
    const grid = el('div', { class: 'about-grid' });
    const bookmarkCount = state.bookmarks ? collectBookmarks(state.bookmarks).length : 0;
    const userCount = state.tabs.filter((tab) => tab.owner !== 'session').length;
    const sessionCount = state.tabs.filter((tab) => tab.owner === 'session').length;
    const infoCard = el('section', { class: 'card about-card' });
    infoCard.append(el('h2', { text: '关于' }));
    const info = el('dl', { class: 'info-list' });
    const rows = [
      ['应用', STRINGS.appName],
      ['主进程桥', state.connected ? '已连接（window.zcodeEnvBrowser）' : '未连接'],
      ['主题', state.theme === 'dark' ? '深色' : '浅色'],
      ['共享分区', STORAGE_PARTITION],
      ['账号配置', `共 ${profilesList().length} 个`],
      ['标签', `用户 ${userCount} · 会话 ${sessionCount}`],
      ['书签', state.bookmarksLoaded ? `${bookmarkCount} 条` : '未加载'],
    ];
    for (const [label, value] of rows) info.append(el('dt', { text: label }), el('dd', { text: value }));
    infoCard.append(
      info,
      el('p', {
        class: 'form-hint',
        text: 'ZCode Browser 与 ZCode 侧栏浏览器共用同一用户级实例；会话标签堆叠在标签栏最左侧，悬停展开后选择，不提供关闭操作。',
      }),
      el('p', {
        class: 'form-hint',
        text: '整页翻译用地址栏右侧按钮；翻译模型、目标语言在 ZCode「设置 → 补丁设置 → ZCode Browser」中选择。选区翻译默认快捷键 Alt+T。',
      }),
    );
    const shortcutCard = el('section', { class: 'card about-card' });
    shortcutCard.append(el('h2', { text: '快捷键' }));
    const list = el('dl', { class: 'shortcut-list' });
    const shortcuts = [
      ['Ctrl+L', '聚焦地址栏并全选'],
      ['Ctrl+T', '新建标签页'],
      ['Ctrl+W', '关闭当前用户标签页'],
      ['Ctrl+Tab / Ctrl+Shift+Tab', '切换标签页'],
      ['Ctrl+R', '刷新当前页'],
      ['Alt+T', '翻译选中的文本；再按一次用粒子合拢还原'],
      ['Esc', '关闭弹层、面板或还原地址栏'],
    ];
    for (const [key, desc] of shortcuts) list.append(el('dt', { text: key }), el('dd', { text: desc }));
    shortcutCard.append(list);
    grid.append(infoCard, buildDownloadSettingsCard(), shortcutCard);
    root.append(buildProfilesCard(), grid);
    return root;
  }

  // ---------------------------------------------------------------------------
  // 弹窗、导出与剪贴板
  // ---------------------------------------------------------------------------

  function openModal(options) {
    const { title, body, actions = [], wide = false, onClose } = options || {};
    if (!els.modalRoot) return;
    const dialog = el('div', {
      class: `modal-dialog${wide ? ' modal-wide' : ''}`,
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '对话框' },
    });
    const header = el(
      'div',
      { class: 'modal-header' },
      el('h2', { class: 'modal-title', text: title || '' }),
    );
    const closeBtn = el('button', {
      type: 'button',
      class: 'icon-btn',
      title: '关闭',
      attrs: { 'aria-label': '关闭对话框' },
    });
    closeBtn.append(el('span', { class: 'icon' }, makeIcon('close', 14)));
    closeBtn.addEventListener('click', () => closeModal());
    header.append(closeBtn);
    const bodyWrap = el('div', { class: 'modal-body' });
    if (body) bodyWrap.append(body);
    dialog.append(header, bodyWrap);
    if (actions.length) {
      const footer = el('div', { class: 'modal-footer' });
      for (const action of actions) {
        const btn = el('button', {
          type: 'button',
          class: `btn ${action.kind || ''}`.trim(),
          text: action.label || '确定',
          disabled: !!action.disabled,
        });
        btn.addEventListener('click', (event) => {
          event.preventDefault();
          void invokeAction(() => action.onClick && action.onClick(event, closeModal), '');
        });
        footer.append(btn);
      }
      dialog.append(footer);
    }
    state.modalOnClose = typeof onClose === 'function' ? onClose : null;
    els.modalRoot.replaceChildren(dialog);
    els.modalRoot.hidden = false;
    state.modalOpen = true;
  }

  function closeModal() {
    if (!els.modalRoot || els.modalRoot.hidden) return;
    els.modalRoot.hidden = true;
    els.modalRoot.replaceChildren();
    state.modalOpen = false;
    const callback = state.modalOnClose;
    state.modalOnClose = null;
    if (typeof callback === 'function') {
      try {
        callback();
      } catch {
        // Ignore close callbacks from stale dialogs.
      }
    }
  }

  function openFormModal(options) {
    const {
      title,
      wide = false,
      build,
      submitLabel = '保存',
      cancelLabel = '取消',
      onSubmit,
      onClose,
    } = options || {};
    if (!els.modalRoot) return;
    const form = el('form', { class: 'modal-form', attrs: { novalidate: '' } });
    const body = el('div', { class: 'modal-body' });
    const errorBox = el('div', { class: 'form-error', hidden: true, attrs: { role: 'alert' } });
    body.append(errorBox);
    if (typeof build === 'function') build(body, errorBox);
    const footer = el('div', { class: 'modal-footer' });
    const cancelBtn = el('button', { type: 'button', class: 'btn', text: cancelLabel });
    const submitBtn = el('button', { type: 'submit', class: 'btn btn-primary', text: submitLabel });
    cancelBtn.addEventListener('click', () => closeModal());
    footer.append(cancelBtn, submitBtn);
    form.append(body, footer);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (submitBtn.disabled) return;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      errorBox.hidden = true;
      Promise.resolve()
        .then(() => (typeof onSubmit === 'function' ? onSubmit() : undefined))
        .then((result) => {
          if (result !== false) closeModal();
        })
        .catch((error) => {
          errorBox.textContent = errorText(error);
          errorBox.hidden = false;
        })
        .finally(() => {
          submitBtn.disabled = false;
          cancelBtn.disabled = false;
        });
    });
    const dialog = el('div', {
      class: `modal-dialog${wide ? ' modal-wide' : ''}`,
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '对话框' },
    });
    const header = el(
      'div',
      { class: 'modal-header' },
      el('h2', { class: 'modal-title', text: title || '' }),
    );
    const closeBtn = el('button', {
      type: 'button',
      class: 'icon-btn',
      title: '关闭',
      attrs: { 'aria-label': '关闭对话框' },
    });
    closeBtn.append(el('span', { class: 'icon' }, makeIcon('close', 14)));
    closeBtn.addEventListener('click', () => closeModal());
    header.append(closeBtn);
    dialog.append(header, form);
    state.modalOnClose = typeof onClose === 'function' ? onClose : null;
    els.modalRoot.replaceChildren(dialog);
    els.modalRoot.hidden = false;
    state.modalOpen = true;
    const firstField = dialog.querySelector('input:not([type="hidden"]), textarea, select');
    if (firstField && typeof firstField.focus === 'function') {
      try {
        firstField.focus();
      } catch {
        // Focus is best-effort.
      }
    }
  }

  function confirmAction(options) {
    const { title, message, confirmLabel = '确认', onConfirm } = options || {};
    openModal({
      title,
      body: el('p', { class: 'confirm-text', text: message || '' }),
      actions: [
        { label: '取消', onClick: (_event, close) => close() },
        {
          label: confirmLabel,
          kind: 'btn-danger-solid',
          onClick: async (_event, close) => {
            await onConfirm();
            close();
          },
        },
      ],
    });
  }

  function enqueueBrowserPrompt(show) {
    if (state.modalOpen) {
      state.browserPromptQueue.push(show);
      return;
    }
    show();
  }

  function runNextBrowserPrompt() {
    if (state.modalOpen) return;
    const next = state.browserPromptQueue.shift();
    if (typeof next === 'function') next();
  }

  function openAuthPrompt(payload) {
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') return;
    let settled = false;
    const settle = (credentials) => {
      if (settled) return;
      settled = true;
      try {
        Promise.resolve(callBridge('ui', 'respondAuth', payload.id, credentials)).catch(() => {});
      } catch {
        // Ignore a missing or disconnected bridge.
      }
    };
    let usernameInput = null;
    let passwordInput = null;
    const hostPort =
      payload.host && payload.port ? `${payload.host}:${payload.port}` : String(payload.host || '');
    openFormModal({
      title: payload.isProxy ? '需要代理登录' : '需要登录',
      submitLabel: '登录',
      cancelLabel: '取消',
      onClose: () => {
        if (!settled) settle(null);
        runNextBrowserPrompt();
      },
      build(body) {
        const hint = [hostPort, payload.realm ? String(payload.realm) : ''].filter(Boolean).join(' · ');
        if (hint) body.append(el('p', { class: 'form-hint', text: hint }));
        usernameInput = el('input', {
          class: 'input',
          type: 'text',
          value: '',
          placeholder: '用户名',
          attrs: { autocomplete: 'username', spellcheck: 'false' },
        });
        passwordInput = el('input', {
          class: 'input',
          type: 'password',
          value: '',
          placeholder: '密码',
          attrs: { autocomplete: 'current-password' },
        });
        body.append(formField('用户名', usernameInput), formField('密码', passwordInput));
      },
      async onSubmit() {
        const username = usernameInput ? String(usernameInput.value || '') : '';
        const password = passwordInput ? String(passwordInput.value || '') : '';
        await callBridge('ui', 'respondAuth', payload.id, { username, password });
        settled = true;
      },
    });
  }

  function openCertificatePrompt(payload) {
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') return;
    let settled = false;
    const settle = (proceed) => {
      if (settled) return;
      settled = true;
      try {
        Promise.resolve(callBridge('ui', 'resolveCertificateError', payload.id, proceed)).catch(() => {});
      } catch {
        // Ignore a missing or disconnected bridge.
      }
    };
    const meta = [];
    if (payload.subjectName) meta.push(`主体：${String(payload.subjectName)}`);
    if (payload.issuerName) meta.push(`签发者：${String(payload.issuerName)}`);
    if (payload.error) meta.push(`错误：${String(payload.error)}`);
    const body = el('div', { class: 'cert-prompt' });
    body.append(el('p', { text: `无法验证 ${String(payload.url || '此页面')} 的证书。` }));
    if (meta.length) body.append(el('p', { class: 'form-hint', text: meta.join(' · ') }));
    body.append(
      el('p', {
        class: 'form-hint',
        text: '继续前往会忽略本次会话中的该证书错误，页面内容可能被篡改或窃听。',
      }),
    );
    openModal({
      title: '证书错误',
      body,
      actions: [
        {
          label: '取消',
          onClick: async (_event, close) => {
            settle(false);
            close();
          },
        },
        {
          label: '继续前往（不安全）',
          kind: 'btn-danger-solid',
          onClick: async (_event, close) => {
            settle(true);
            close();
          },
        },
      ],
      onClose: () => {
        if (!settled) settle(false);
        runNextBrowserPrompt();
      },
    });
  }

  function downloadText(filename, text, mime) {
    try {
      if (
        typeof Blob !== 'function' ||
        typeof URL === 'undefined' ||
        typeof URL.createObjectURL !== 'function'
      ) {
        return false;
      }
      const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setManagedTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }, 1000);
      return true;
    } catch {
      return false;
    }
  }

  async function copyToClipboard(text) {
    const value = String(text === null || text === undefined ? '' : text);
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {
      // Fall through to the legacy path.
    }
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      area.remove();
      return !!ok;
    } catch {
      return false;
    }
  }

  function openTextExportModal(title, text, filename, mime, warning) {
    const area = el('textarea', {
      class: 'textarea',
      value: text,
      readOnly: true,
      styles: { minHeight: '220px' },
      attrs: { spellcheck: 'false', 'aria-label': title },
    });
    const body = el('div');
    if (warning) body.append(el('p', { class: 'form-hint', text: warning }));
    body.append(area);
    openModal({
      title,
      wide: true,
      body,
      actions: [
        {
          label: '复制',
          onClick: async () => {
            const ok = await copyToClipboard(text);
            showToast(ok ? '已复制到剪贴板' : '复制失败', ok ? undefined : 'error');
          },
        },
        {
          label: '下载文件',
          kind: 'btn-primary',
          onClick: (_event, close) => {
            if (downloadText(filename, text, mime)) {
              showToast(`已导出 ${filename}`);
              close();
            } else {
              showToast('当前环境不支持直接下载，请手动复制文本。', 'error');
            }
          },
        },
        { label: '关闭', onClick: (_event, close) => close() },
      ],
    });
  }

  // ---------------------------------------------------------------------------
  // 快捷键与全局事件
  // ---------------------------------------------------------------------------

  function focusAddressBar() {
    if (!els.addressInput || els.addressInput.disabled) return;
    els.addressInput.focus();
    try {
      els.addressInput.select();
    } catch {
      // Selection is best-effort in minimal hosts.
    }
  }

  function cycleTabs(delta) {
    const list = visibleUserTabs();
    if (!list.length) return;
    let index = list.findIndex((tab) => sameId(tab.id, state.activeTabId));
    if (index === -1) index = delta > 0 ? -1 : 0;
    const next = list[(index + delta + list.length) % list.length];
    if (next) void runSafe(() => activateTab(next.id), '切换标签页失败');
  }

  function handleShortcutKey(ctrl, shift, alt, key) {
    if (!ctrl || alt) return false;
    const lower = String(key || '').toLowerCase();
    if (lower === 'l' && !shift) {
      focusAddressBar();
      return true;
    }
    if (lower === 't' && !shift) {
      void runSafe(() => createTab(), '新建标签页失败');
      return true;
    }
    if (lower === 'w' && !shift) {
      void runSafe(closeActiveTab, '关闭标签页失败');
      return true;
    }
    if (key === 'Tab') {
      cycleTabs(shift ? -1 : 1);
      return true;
    }
    if (lower === 'r' && !shift) {
      void runSafe(reloadOrStop, '刷新失败');
      return true;
    }
    if (lower === 'd' && !shift) {
      void runSafe(toggleStar, '收藏操作失败');
      return true;
    }
    return false;
  }

  function onGlobalKeyDown(event) {
    const key = typeof event.key === 'string' ? event.key : '';
    if (key === 'Escape') {
      if (state.modalOpen) {
        event.preventDefault();
        closeModal();
        return;
      }
      if (els.pageMenu && !els.pageMenu.hidden) {
        closePageMenu();
        return;
      }
      if (els.menuPopover && !els.menuPopover.hidden) {
        closeMenuPopover();
        return;
      }
      if (els.bookmarkPopover && !els.bookmarkPopover.hidden) {
        closeBookmarkPopover();
        return;
      }
      if (els.downloadsPopover && !els.downloadsPopover.hidden) {
        closeDownloadsPopover();
        return;
      }
      if (els.sessionStack && els.sessionStack.contains(document.activeElement)) {
        closeSessionStack();
        return;
      }
      if (state.overlayPanel) {
        event.preventDefault();
        closeOverlayPanel();
        return;
      }
      if (document.activeElement === els.addressInput) {
        state.addressDirty = false;
        renderToolbar();
        els.addressInput.blur();
      }
      return;
    }
    if (state.modalOpen) return;
    if (handleShortcutKey(event.ctrlKey || event.metaKey, event.shiftKey, event.altKey, key)) {
      event.preventDefault();
    }
  }

  function bindEvents() {
    const controller = new AbortController();
    state.abortController = controller;
    const signal = controller.signal;

    window.addEventListener('keydown', onGlobalKeyDown, { signal });
    if (els.userTabs) {
      els.userTabs.addEventListener('scroll', updateTabOverflowFade, { signal });
    }
    window.addEventListener(
      'resize',
      () => {
        updateTabOverflowFade();
        updateBookmarksOverflow();
        if (els.menuPopover && !els.menuPopover.hidden && els.menuBtn) {
          positionPopover(els.menuPopover, els.menuBtn, 360);
        }
        if (els.downloadsPopover && !els.downloadsPopover.hidden && els.downloadsBtn) {
          positionPopover(els.downloadsPopover, els.downloadsBtn, 380);
        }
        if (els.bookmarkPopover && !els.bookmarkPopover.hidden) {
          repositionBookmarkPopovers();
        }
      },
      { signal },
    );

    els.newTabBtn.addEventListener('click', () => void runSafe(() => createTab(), '新建标签页失败'), {
      signal,
    });
    if (els.sessionStack) {
      const clearDismissed = () => els.sessionStack.classList.remove('is-dismissed');
      els.sessionStack.addEventListener('mouseenter', clearDismissed, { signal });
      els.sessionStack.addEventListener('mouseleave', clearDismissed, { signal });
    }

    els.backBtn.addEventListener('click', () => void runSafe(goBack, '后退失败'), { signal });
    els.forwardBtn.addEventListener('click', () => void runSafe(goForward, '前进失败'), { signal });
    els.reloadBtn.addEventListener('click', () => void runSafe(reloadOrStop, '刷新失败'), { signal });

    els.addressForm.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        void runSafe(submitAddress, '导航失败');
      },
      { signal },
    );
    els.addressInput.addEventListener(
      'focus',
      () => {
        try {
          els.addressInput.select();
        } catch {
          // ignore
        }
        // 鼠标点击时 mouseup 可能把选区折叠，下一拍再全选一次。
        setManagedTimeout(() => {
          if (document.activeElement !== els.addressInput) return;
          try {
            els.addressInput.select();
          } catch {
            // ignore
          }
        }, 0);
      },
      { signal },
    );
    els.addressInput.addEventListener(
      'input',
      () => {
        state.addressDirty = true;
        els.addressInput.removeAttribute('aria-invalid');
      },
      { signal },
    );
    els.addressInput.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          state.addressDirty = false;
          renderToolbar();
          els.addressInput.blur();
        }
      },
      { signal },
    );
    els.addressInput.addEventListener(
      'blur',
      () => {
        if (state.addressDirty) {
          state.addressDirty = false;
          renderToolbar();
        }
      },
      { signal },
    );
    els.starBtn.addEventListener('click', () => void runSafe(toggleStar, '收藏操作失败'), { signal });
    if (els.translateBtn) {
      els.translateBtn.addEventListener('click', () => runSafe(togglePageTranslation), { signal });
    }
    if (els.downloadsBtn) {
      els.downloadsBtn.addEventListener(
        'click',
        (event) => {
          event.stopPropagation();
          void runSafe(toggleDownloadsPopover, '打开下载列表失败');
        },
        { signal },
      );
    }
    if (els.profileChip) {
      els.profileChip.addEventListener(
        'click',
        () => {
          const tab = activeTab();
          if (!tab) return;
          if (tab.owner === 'session') {
            showToast('会话标签不可切换账号配置');
            return;
          }
          const targetUrl = isBlankUrl(tab.url) ? '' : tab.url;
          void runSafe(
            () =>
              openProfilePicker({
                title: '切换账号配置',
                url: targetUrl,
                onSelect: async (profileId) => {
                  await setTabProfileId(tab.id, profileId, { toast: true });
                },
              }),
            '切换账号配置失败',
          );
        },
        { signal },
      );
    }
    if (els.sessionHereBtn) {
      els.sessionHereBtn.addEventListener('click', () => void runSafe(openSessionHere, '打开会话失败'), {
        signal,
      });
    }

    els.menuBtn.addEventListener(
      'click',
      (event) => {
        event.stopPropagation();
        toggleMenuPopover();
      },
      { signal },
    );
    els.menuPopover.addEventListener(
      'click',
      (event) => {
        const target = event.target;
        const item =
          target && typeof target.closest === 'function'
            ? target.closest('[data-theme-toggle], [data-panel], [data-capability-action]')
            : null;
        if (!item) return;
        if (item.hasAttribute('data-theme-toggle')) {
          closeMenuPopover();
          cycleThemeMode();
          return;
        }
        const capabilityAction = item.getAttribute('data-capability-action');
        if (capabilityAction) {
          const capabilityId = item.getAttribute('data-capability-id') || '';
          const label = item.textContent || '';
          closeMenuPopover();
          void executeCapabilityAction(capabilityId, capabilityAction, label, {
            trigger: { source: 'menu' },
          });
          return;
        }
        const panel = item.getAttribute('data-panel');
        if (panel) void openInternalPanel(panel);
      },
      { signal },
    );
    els.modalRoot.addEventListener(
      'click',
      (event) => {
        if (event.target === els.modalRoot) closeModal();
      },
      { signal },
    );
    if (els.popoverDismiss) {
      els.popoverDismiss.addEventListener('click', () => closePopovers(), { signal });
    }
    window.addEventListener('blur', () => closePopovers(), { signal });
    document.addEventListener('click', onDocumentClick, { signal });
    els.bookmarkImportFile.addEventListener(
      'change',
      () => {
        void runSafe(handleBookmarkImportFile, '导入书签失败');
      },
      { signal },
    );
    if (els.cookieImportFile) {
      els.cookieImportFile.addEventListener(
        'change',
        () => {
          void runSafe(handleCookieImportFile, '导入 Cookie 失败');
        },
        { signal },
      );
    }
    if (els.bookmarksBar) {
      els.bookmarksBar.addEventListener(
        'dragover',
        (event) => {
          if (!state.bookmarkManager.draggingIds.length) return;
          const target = event.target;
          if (target && typeof target.closest === 'function' && target.closest('.bookmark-bar-item')) return;
          event.preventDefault();
        },
        { signal },
      );
      els.bookmarksBar.addEventListener(
        'drop',
        (event) => {
          const target = event.target;
          if (target && typeof target.closest === 'function' && target.closest('.bookmark-bar-item')) return;
          const ids = bookmarkDragIds(event);
          clearBookmarkDropIndicators();
          clearBookmarkDropTargets();
          state.bookmarkManager.draggingIds = [];
          if (!ids.length) return;
          const root = state.bookmarks;
          if (!root) return;
          event.preventDefault();
          const children = Array.isArray(root.children) ? root.children : [];
          const lastId = children.length ? String(children[children.length - 1].id) : '';
          void runSafe(() => moveBookmarksToPosition(ids, String(root.id), 'after', lastId), '移动书签失败');
        },
        { signal },
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 总渲染、初始化与清理
  // ---------------------------------------------------------------------------

  function renderChrome() {
    if (!els.app) return;
    renderDisconnected();
    renderTabStrip();
    renderToolbar();
    renderBookmarksBar();
  }

  function refreshUi() {
    renderChrome();
    syncWebviews();
    updatePanelMode();
  }

  function cleanup() {
    for (const key of [
      'unsubscribeTabs',
      'downloadsUnsubscribe',
      'pageMenuUnsubscribe',
      'capabilityUiUnsubscribe',
      'capabilityNotifyUnsubscribe',
      'translateUnsubscribe',
      'authRequestUnsubscribe',
      'certificateErrorUnsubscribe',
    ]) {
      const unsubscribe = state[key];
      if (typeof unsubscribe === 'function') {
        try {
          unsubscribe();
        } catch {
          // ignore
        }
      }
      state[key] = null;
    }
    if (state.abortController) {
      try {
        state.abortController.abort();
      } catch {
        // ignore
      }
      state.abortController = null;
    }
    for (const timer of state.timers) clearTimeout(timer);
    state.timers.clear();
    if (state.themeUnsubscribe) {
      try {
        state.themeUnsubscribe();
      } catch {
        // ignore
      }
      state.themeUnsubscribe = null;
    }
    if (state.mediaListener && typeof window.matchMedia === 'function') {
      try {
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        if (typeof media.removeEventListener === 'function') {
          media.removeEventListener('change', state.mediaListener);
        } else if (typeof media.removeListener === 'function') {
          media.removeListener(state.mediaListener);
        }
      } catch {
        // ignore
      }
    }
    state.mediaListener = null;
    for (const webview of state.webviews.values()) {
      if (webview && webview.parentNode) webview.parentNode.removeChild(webview);
    }
    state.webviews.clear();
    state.navState.clear();
    state.translationStates.clear();
    if (els.bookmarkPopover) {
      closeBookmarkPopover();
    }
    if (els.downloadsPopover) {
      closeDownloadsPopover();
    }
    if (els.modalRoot) {
      els.modalRoot.hidden = true;
      els.modalRoot.replaceChildren();
    }
    if (els.sessionHereBtn && els.sessionHereBtn.parentNode) {
      els.sessionHereBtn.parentNode.removeChild(els.sessionHereBtn);
      els.sessionHereBtn = null;
    }
    state.modalOpen = false;
    state.modalOnClose = null;
  }

  async function init() {
    cacheElements();
    state.connected = !!getBridge();
    bindEvents();
    initTheme();
    renderChrome();
    if (!state.connected) {
      refreshUi();
      return;
    }
    const bridge = getBridge();
    if (bridge.tabs && typeof bridge.tabs.onChanged === 'function') {
      try {
        const unsubscribe = bridge.tabs.onChanged((payload) => {
          applyTabsPayload(payload);
        });
        state.unsubscribeTabs = typeof unsubscribe === 'function' ? unsubscribe : null;
      } catch {
        // Subscription is optional; fall back to explicit refreshes.
      }
    }
    if (bridge.tabs && typeof bridge.tabs.onTranslateState === 'function') {
      try {
        const unsubscribe = bridge.tabs.onTranslateState((payload) => applyTranslationState(payload));
        state.translateUnsubscribe = typeof unsubscribe === 'function' ? unsubscribe : null;
      } catch {
        state.translateUnsubscribe = null;
      }
    }
    if (bridge.downloads && typeof bridge.downloads.onChanged === 'function') {
      try {
        const unsubscribe = bridge.downloads.onChanged(() => {
          if (state.panelMode === 'downloads' || state.downloadsPopoverOpen) {
            void loadDownloadsList({ silent: true });
          } else {
            void refreshDownloadsBadge();
          }
        });
        state.downloadsUnsubscribe = typeof unsubscribe === 'function' ? unsubscribe : null;
      } catch {
        // Download refresh subscription is optional.
      }
    }
    subscribeUiEvent('onPageContextMenu', 'pageMenuUnsubscribe', (payload) => openPageMenu(payload));
    subscribeUiEvent('onCapabilityUi', 'capabilityUiUnsubscribe', applyCapabilityUiEvent);
    subscribeUiEvent('onCapabilityNotify', 'capabilityNotifyUnsubscribe', applyCapabilityNotification);
    subscribeUiEvent('onAuthRequest', 'authRequestUnsubscribe', (payload) => {
      enqueueBrowserPrompt(() => openAuthPrompt(payload));
    });
    subscribeUiEvent('onCertificateError', 'certificateErrorUnsubscribe', (payload) => {
      enqueueBrowserPrompt(() => openCertificatePrompt(payload));
    });
    await Promise.allSettled([
      loadProfiles(),
      loadInitialTabs(),
      refreshBookmarks({ silent: true, skipRender: true }),
      loadCapabilities(),
      refreshDownloadsBadge(),
    ]);
    refreshUi();
  }

  window.__zcodeEnvBrowserUiCleanup = cleanup;

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        void init();
      },
      { once: true },
    );
  } else {
    void init();
  }
})();
