// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

interface MockTab {
  id: string;
  url: string;
  title: string;
  faviconUrl?: string;
  loading?: boolean;
  owner: 'user' | 'session';
  sessionId?: string;
  sessionTitle?: string;
  delivered?: boolean;
}

interface BookmarkTreeNode {
  id: string;
  title: string;
  url?: string;
  children?: BookmarkTreeNode[];
}

interface MockHistoryItem {
  url: string;
  title: string;
  visitCount: number;
  lastVisitAt: number;
}

interface MockPassword {
  id: string;
  origin: string;
  username: string;
  password: string;
  notes?: string;
}

interface MockCapability {
  id: string;
  version: string;
  name?: string;
  description?: string;
  app: unknown;
  enabled: boolean;
  status: string;
  permissions: string[];
  hasVersions?: boolean;
}

interface MockBridge {
  tabs: {
    list(): Promise<{ tabs: MockTab[]; activeTabId: string | null }>;
    create(input?: { url?: string; activate?: boolean }): Promise<MockTab>;
    close(id: string): Promise<void>;
    activate(id: string): Promise<void>;
    navigate(id: string, url: string): Promise<void>;
    back(id: string): Promise<void>;
    forward(id: string): Promise<void>;
    reload(id: string): Promise<void>;
    stop(id: string): Promise<void>;
    onChanged(cb: (payload: { tabs: MockTab[]; activeTabId: string | null }) => void): () => void;
    updateState?: (id: string, patch: Record<string, unknown>) => Promise<void>;
  };
  bookmarks: {
    getTree(): Promise<BookmarkTreeNode>;
    add(input: { parentId: string; title: string; url?: string; kind?: string }): Promise<unknown>;
    addFolder?: (input: { parentId: string; title: string }) => Promise<unknown>;
    update(id: string, patch: { title?: string; url?: string }): Promise<unknown>;
    remove(id: string): Promise<void>;
    importFirefoxHtml(html: string): Promise<void>;
    importFirefoxProfile(profileDir?: string): Promise<{ ok: boolean; imported: number; profile?: string }>;
    listFirefoxProfiles(): Promise<Array<{ name: string; path: string; isDefault: boolean }>>;
    exportHtml(): Promise<string>;
  };
  history: {
    search(query: string, limit?: number): Promise<MockHistoryItem[]>;
    remove(urlOrId: string): Promise<void>;
    clear(): Promise<void>;
    importFirefoxProfile(profileDir?: string): Promise<{ ok: boolean; imported: number }>;
  };
  passwords: {
    status(): Promise<{ unlocked: boolean }>;
    unlock(passphrase: string): Promise<{ ok: boolean; error?: string }>;
    lock(): Promise<void>;
    list(query?: string): Promise<MockPassword[]>;
    add(entry: { origin: string; username: string; password: string; notes?: string }): Promise<unknown>;
    update(id: string, patch: Partial<MockPassword>): Promise<unknown>;
    remove(id: string): Promise<void>;
    exportJson(): Promise<string>;
    importJson(text: string): Promise<void>;
    importFirefoxProfile(profileDir?: string): Promise<{ ok: boolean; imported: number; skipped: number }>;
  };
  capabilities: {
    list(): Promise<MockCapability[]>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    reload(id: string): Promise<void>;
    rollback(id: string): Promise<void>;
    remove(id: string): Promise<void>;
    readSource(id: string): Promise<{ manifest: unknown; files: Array<{ path: string; text: string }> }>;
  };
  ui: {
    getTheme(): Promise<'light' | 'dark'>;
  };
  app: {
    openSessionHere(options?: { url?: string }): Promise<{
      ok: boolean;
      canceled?: boolean;
      workspacePath?: string;
      error?: string;
    }>;
  };
}

interface MockState {
  tabs: MockTab[];
  activeTabId: string | null;
  tree: BookmarkTreeNode;
  history: MockHistoryItem[];
  passwords: MockPassword[];
  locked: boolean;
  passphrase: string;
  capabilities: MockCapability[];
  calls: Array<{ module: string; method: string; args: unknown[] }>;
  listeners: Set<(payload: { tabs: MockTab[]; activeTabId: string | null }) => void>;
  updateStateCalls: Array<{ id: string; patch: Record<string, unknown> }>;
  nextTabId: number;
  nextBookmarkId: number;
  nextPasswordId: number;
}

interface MockOptions {
  tabs?: MockTab[];
  activeTabId?: string | null;
  tree?: BookmarkTreeNode;
  history?: MockHistoryItem[];
  passwords?: MockPassword[];
  locked?: boolean;
  capabilities?: MockCapability[];
  theme?: 'light' | 'dark';
  sessionHereResult?: { ok: boolean; canceled?: boolean; workspacePath?: string; error?: string };
}

interface WindowExtras {
  zcodeEnvBrowser?: MockBridge;
  __zcodeEnvBrowserUiCleanup?: () => void;
}

function createMockBridge(options: MockOptions = {}) {
  const cloneTree = (node: BookmarkTreeNode): BookmarkTreeNode => {
    const copy: BookmarkTreeNode = { id: node.id, title: node.title };
    if (node.url !== undefined) copy.url = node.url;
    if (node.children) copy.children = node.children.map(cloneTree);
    return copy;
  };
  const tabs = (options.tabs ?? []).map((tab) => ({ ...tab }));
  const state: MockState = {
    tabs,
    activeTabId: options.activeTabId === undefined ? (tabs[0]?.id ?? null) : options.activeTabId,
    tree: options.tree ? cloneTree(options.tree) : { id: 'root', title: '书签', children: [] },
    history: (options.history ?? []).map((entry) => ({ ...entry })),
    passwords: (options.passwords ?? []).map((entry) => ({ ...entry })),
    locked: options.locked ?? false,
    passphrase: 'secret',
    capabilities: (options.capabilities ?? []).map((cap) => ({ ...cap, permissions: [...cap.permissions] })),
    calls: [],
    listeners: new Set(),
    updateStateCalls: [],
    nextTabId: 1,
    nextBookmarkId: 1,
    nextPasswordId: 100,
  };
  const record = (module: string, method: string, ...args: unknown[]) => {
    state.calls.push({ module, method, args });
  };
  const emit = () => {
    const payload = { tabs: state.tabs.map((tab) => ({ ...tab })), activeTabId: state.activeTabId };
    for (const listener of state.listeners) listener(payload);
  };
  const findFolder = (node: BookmarkTreeNode, id: string): BookmarkTreeNode | null => {
    if (node.id === id && Array.isArray(node.children)) return node;
    for (const child of node.children ?? []) {
      if (Array.isArray(child.children)) {
        const found = findFolder(child, id);
        if (found) return found;
      }
    }
    return null;
  };
  const findAnyNode = (node: BookmarkTreeNode, id: string): BookmarkTreeNode | null => {
    if (node.id === id) return node;
    for (const child of node.children ?? []) {
      const found = findAnyNode(child, id);
      if (found) return found;
    }
    return null;
  };
  const removeNode = (node: BookmarkTreeNode, id: string): boolean => {
    if (!node.children) return false;
    const index = node.children.findIndex((child) => child.id === id);
    if (index >= 0) {
      node.children.splice(index, 1);
      return true;
    }
    return node.children.some((child) => removeNode(child, id));
  };

  const bridge: MockBridge = {
    tabs: {
      list: () => {
        record('tabs', 'list');
        return Promise.resolve({
          tabs: state.tabs.map((tab) => ({ ...tab })),
          activeTabId: state.activeTabId,
        });
      },
      create: (input) => {
        record('tabs', 'create', input);
        const tab: MockTab = {
          id: `tab-${state.nextTabId++}`,
          url: input?.url ?? '',
          title: input?.url ? '' : '新标签页',
          owner: 'user',
          loading: false,
        };
        state.tabs.push(tab);
        if (input?.activate !== false) state.activeTabId = tab.id;
        emit();
        return Promise.resolve({ ...tab });
      },
      close: (id) => {
        record('tabs', 'close', id);
        const index = state.tabs.findIndex((tab) => tab.id === id);
        state.tabs = state.tabs.filter((tab) => tab.id !== id);
        if (state.activeTabId === id) {
          const next = state.tabs[Math.min(Math.max(index, 0), state.tabs.length - 1)];
          state.activeTabId = next ? next.id : null;
        }
        emit();
        return Promise.resolve();
      },
      activate: (id) => {
        record('tabs', 'activate', id);
        state.activeTabId = id;
        emit();
        return Promise.resolve();
      },
      navigate: (id, url) => {
        record('tabs', 'navigate', id, url);
        const tab = state.tabs.find((item) => item.id === id);
        if (tab) tab.url = url;
        emit();
        return Promise.resolve();
      },
      back: (id) => {
        record('tabs', 'back', id);
        return Promise.resolve();
      },
      forward: (id) => {
        record('tabs', 'forward', id);
        return Promise.resolve();
      },
      reload: (id) => {
        record('tabs', 'reload', id);
        return Promise.resolve();
      },
      stop: (id) => {
        record('tabs', 'stop', id);
        return Promise.resolve();
      },
      onChanged: (cb) => {
        state.listeners.add(cb);
        return () => {
          state.listeners.delete(cb);
        };
      },
      updateState: (id, patch) => {
        state.updateStateCalls.push({ id, patch: { ...patch } });
        return Promise.resolve();
      },
    },
    bookmarks: {
      getTree: () => {
        record('bookmarks', 'getTree');
        return Promise.resolve(cloneTree(state.tree));
      },
      add: (input) => {
        record('bookmarks', 'add', input);
        const parent = findFolder(state.tree, input.parentId);
        if (!parent) return Promise.reject(new Error('parent not found'));
        if (!parent.children) parent.children = [];
        const isFolder = input.kind === 'folder' || input.url === undefined;
        const node: BookmarkTreeNode = isFolder
          ? { id: `f-${state.nextBookmarkId++}`, title: input.title, children: [] }
          : { id: `b-${state.nextBookmarkId++}`, title: input.title, url: input.url };
        parent.children.push(node);
        return Promise.resolve(cloneTree(node));
      },
      addFolder: (input) => {
        record('bookmarks', 'addFolder', input);
        const parent = findFolder(state.tree, input.parentId);
        if (!parent) return Promise.reject(new Error('parent not found'));
        if (!parent.children) parent.children = [];
        const node: BookmarkTreeNode = {
          id: `f-${state.nextBookmarkId++}`,
          title: input.title,
          children: [],
        };
        parent.children.push(node);
        return Promise.resolve(cloneTree(node));
      },
      update: (id, patch) => {
        record('bookmarks', 'update', id, patch);
        const node = findAnyNode(state.tree, id);
        if (!node) return Promise.reject(new Error('node not found'));
        if (patch.title !== undefined) node.title = patch.title;
        if (patch.url !== undefined) node.url = patch.url;
        return Promise.resolve(cloneTree(node));
      },
      remove: (id) => {
        record('bookmarks', 'remove', id);
        removeNode(state.tree, id);
        return Promise.resolve();
      },
      importFirefoxHtml: (html) => {
        record('bookmarks', 'importFirefoxHtml', html);
        return Promise.resolve();
      },
      importFirefoxProfile: (profileDir) => {
        record('bookmarks', 'importFirefoxProfile', profileDir);
        return Promise.resolve({ ok: true, imported: 1, profile: '/tmp/firefox-profile' });
      },
      listFirefoxProfiles: () => {
        record('bookmarks', 'listFirefoxProfiles');
        return Promise.resolve([{ name: 'default', path: '/tmp/firefox-profile', isDefault: true }]);
      },
      exportHtml: () => {
        record('bookmarks', 'exportHtml');
        return Promise.resolve('<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p></DL><p>');
      },
    },
    history: {
      search: (query, limit) => {
        record('history', 'search', query, limit);
        const wanted = query.trim().toLowerCase();
        const matched = state.history
          .filter(
            (entry) =>
              !wanted ||
              entry.title.toLowerCase().includes(wanted) ||
              entry.url.toLowerCase().includes(wanted),
          )
          .slice()
          .sort((left, right) => right.lastVisitAt - left.lastVisitAt);
        return Promise.resolve(
          (limit === undefined ? matched : matched.slice(0, limit)).map((entry) => ({ ...entry })),
        );
      },
      remove: (urlOrId) => {
        record('history', 'remove', urlOrId);
        state.history = state.history.filter((entry) => entry.url !== urlOrId);
        return Promise.resolve();
      },
      clear: () => {
        record('history', 'clear');
        state.history = [];
        return Promise.resolve();
      },
      importFirefoxProfile: (profileDir) => {
        record('history', 'importFirefoxProfile', profileDir);
        return Promise.resolve({ ok: true, imported: 1 });
      },
    },
    passwords: {
      status: () => {
        record('passwords', 'status');
        return Promise.resolve({ unlocked: !state.locked });
      },
      unlock: (passphrase) => {
        record('passwords', 'unlock', passphrase);
        if (passphrase === state.passphrase) {
          state.locked = false;
          return Promise.resolve({ ok: true });
        }
        return Promise.resolve({ ok: false, error: '口令不正确' });
      },
      lock: () => {
        record('passwords', 'lock');
        state.locked = true;
        return Promise.resolve();
      },
      list: (query = '') => {
        record('passwords', 'list', query);
        if (state.locked) return Promise.reject(new Error('密码库已锁定'));
        const wanted = query.trim().toLowerCase();
        return Promise.resolve(
          state.passwords
            .filter(
              (entry) =>
                !wanted ||
                entry.origin.toLowerCase().includes(wanted) ||
                entry.username.toLowerCase().includes(wanted) ||
                (entry.notes ?? '').toLowerCase().includes(wanted),
            )
            .map((entry) => ({ ...entry })),
        );
      },
      add: (entry) => {
        record('passwords', 'add', entry);
        const created: MockPassword = { id: `pw-${state.nextPasswordId++}`, ...entry };
        state.passwords.push(created);
        return Promise.resolve({ ...created });
      },
      update: (id, patch) => {
        record('passwords', 'update', id, patch);
        const entry = state.passwords.find((item) => item.id === id);
        if (!entry) return Promise.reject(new Error('entry not found'));
        Object.assign(entry, patch);
        if (patch.notes === null) delete entry.notes;
        return Promise.resolve({ ...entry });
      },
      remove: (id) => {
        record('passwords', 'remove', id);
        state.passwords = state.passwords.filter((entry) => entry.id !== id);
        return Promise.resolve();
      },
      exportJson: () => {
        record('passwords', 'exportJson');
        return Promise.resolve(JSON.stringify({ schemaVersion: 1, entries: state.passwords }));
      },
      importJson: (text) => {
        record('passwords', 'importJson', text);
        const parsed = JSON.parse(text) as { entries?: MockPassword[] };
        state.passwords = (parsed.entries ?? []).map((entry) => ({ ...entry }));
        return Promise.resolve();
      },
      importFirefoxProfile: (profileDir) => {
        record('passwords', 'importFirefoxProfile', profileDir);
        if (state.locked) return Promise.reject(new Error('密码库已锁定，请先在密码页解锁'));
        return Promise.resolve({ ok: true, imported: 1, skipped: 0 });
      },
    },
    capabilities: {
      list: () => {
        record('capabilities', 'list');
        return Promise.resolve(
          state.capabilities.map((cap) => ({ ...cap, permissions: [...cap.permissions] })),
        );
      },
      setEnabled: (id, enabled) => {
        record('capabilities', 'setEnabled', id, enabled);
        const cap = state.capabilities.find((item) => item.id === id);
        if (cap) cap.enabled = enabled;
        return Promise.resolve();
      },
      reload: (id) => {
        record('capabilities', 'reload', id);
        return Promise.resolve();
      },
      rollback: (id) => {
        record('capabilities', 'rollback', id);
        return Promise.resolve();
      },
      remove: (id) => {
        record('capabilities', 'remove', id);
        state.capabilities = state.capabilities.filter((item) => item.id !== id);
        return Promise.resolve();
      },
      readSource: (id) => {
        record('capabilities', 'readSource', id);
        return Promise.resolve({
          manifest: { id, name: '<img src=x onerror=alert(1)>', permissions: ['storage'] },
          files: [{ path: 'index.js', text: 'console.log("<script>alert(1)</script>");' }],
        });
      },
    },
    ui: {
      getTheme: () => {
        record('ui', 'getTheme');
        return Promise.resolve(options.theme ?? 'light');
      },
    },
    app: {
      openSessionHere: (input) => {
        record('app', 'openSessionHere', input);
        return Promise.resolve(options.sessionHereResult ?? { ok: true, workspacePath: '/tmp/workspace' });
      },
    },
  };
  return { bridge, state };
}

const uiDir = join(process.cwd(), 'patches/env-browser/ui');
const browserHtml = readFileSync(join(uiDir, 'browser.html'), 'utf8');
const browserJs = readFileSync(join(uiDir, 'browser.js'), 'utf8');
const bodyMatch = /<body[^>]*>([\s\S]*)<\/body>/i.exec(browserHtml);
if (!bodyMatch || !bodyMatch[1]) throw new Error('browser.html body not found');
const browserBody = bodyMatch[1];

function windowExtras(): WindowExtras {
  return window as unknown as WindowExtras;
}

function cleanupBrowser() {
  const extras = windowExtras();
  if (typeof extras.__zcodeEnvBrowserUiCleanup === 'function') {
    try {
      extras.__zcodeEnvBrowserUiCleanup();
    } catch {
      // ignore
    }
  }
  delete extras.__zcodeEnvBrowserUiCleanup;
  delete extras.zcodeEnvBrowser;
}

function startBrowser(bridge?: MockBridge | null): void {
  cleanupBrowser();
  document.body.innerHTML = browserBody;
  document.documentElement.removeAttribute('data-theme');
  if (bridge) windowExtras().zcodeEnvBrowser = bridge;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function(browserJs)();
}

async function settle(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function q<T extends Element>(selector: string): T {
  const node = document.querySelector(selector);
  if (!node) throw new Error(`missing selector: ${selector}`);
  return node as T;
}

function qa<T extends Element = Element>(selector: string): T[] {
  return Array.from(document.querySelectorAll<T>(selector));
}

function click(node: Element): void {
  node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function setInput(node: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  node.value = value;
  node.dispatchEvent(new Event('input', { bubbles: true }));
}

function submitForm(form: HTMLFormElement): void {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

function emit(target: EventTarget, type: string, props: Record<string, unknown> = {}): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
  target.dispatchEvent(event);
}

function keydown(key: string, init: KeyboardEventInit = {}): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
}

function called(state: MockState, module: string, method: string): boolean {
  return state.calls.some((call) => call.module === module && call.method === method);
}

function lastCall(state: MockState, module: string, method: string) {
  const matches = state.calls.filter((call) => call.module === module && call.method === method);
  return matches[matches.length - 1];
}

beforeEach(() => {
  cleanupBrowser();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-theme');
});

describe('独立浏览器界面', () => {
  it('主进程桥缺失时显示只读提示且不崩溃', async () => {
    startBrowser(null);
    await settle();
    const banner = q<HTMLElement>('#disconnected-banner');
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain('未连接主进程');
    expect(q('[data-panel="disconnected"]').textContent).toContain('未连接主进程');
    expect(q<HTMLInputElement>('#address-input').disabled).toBe(true);
    expect(q<HTMLButtonElement>('#new-tab-btn').disabled).toBe(true);
    expect(qa('webview').length).toBe(0);
    keydown('t', { ctrlKey: true });
    await settle();
    expect(q('[data-panel="disconnected"]')).toBeTruthy();
  });

  it('渲染用户标签、交付标记、会话抽屉与持久 webview', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [
        { id: 'u1', url: 'https://alpha.example/', title: 'Alpha', owner: 'user' },
        { id: 'u2', url: 'https://beta.example/', title: 'Beta', owner: 'user' },
        {
          id: 's1',
          url: 'https://session.example/one',
          title: 'Session One',
          owner: 'session',
          sessionId: 'sess-1',
          sessionTitle: '会话甲',
        },
        {
          id: 's2',
          url: 'https://session.example/two',
          title: 'Session Two',
          owner: 'session',
          sessionId: 'sess-1',
          sessionTitle: '会话甲',
          delivered: true,
        },
      ],
      activeTabId: 'u1',
      theme: 'dark',
    });
    startBrowser(bridge);
    await settle();

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(qa('#user-tabs .tab').map((node) => node.getAttribute('data-tab-id'))).toEqual(['u1', 'u2', 's2']);
    expect(q('[data-tab-id="s2"] .tab-badge-delivered').textContent).toBe('交付');
    expect(qa('#user-tabs [data-tab-id="s1"]').length).toBe(0);
    expect(q('[data-tab-id="u1"] .tab-close')).toBeTruthy();
    expect(qa('[data-tab-id="s2"] .tab-close').length).toBe(0);
    expect(q('#session-count').textContent).toBe('2');

    const webviews = qa('webview');
    expect(webviews.length).toBe(4);
    const first = q<HTMLElement>('webview[data-tab-id="u1"]');
    expect(first.getAttribute('partition')).toBe('persist:zcode-embedded-browser');
    expect(first.hasAttribute('allowpopups')).toBe(true);
    expect(first.hasAttribute('nodeintegrationinsubframes')).toBe(true);
    expect(first.getAttribute('src')).toBe('https://alpha.example/');
    expect(first.classList.contains('is-active')).toBe(true);
    expect(q('webview[data-tab-id="u2"]').classList.contains('is-active')).toBe(false);

    click(q('#session-toggle'));
    expect(q<HTMLElement>('#session-drawer').hidden).toBe(false);
    expect(qa('.session-group').length).toBe(1);
    expect(q('.session-group-title').textContent).toContain('会话甲');
    expect(qa('.session-item').length).toBe(2);
    expect(qa('.session-item .tab-close').length).toBe(0);

    click(q('.session-item[data-session-tab-id="s1"]'));
    await settle();
    expect(called(state, 'tabs', 'activate')).toBe(true);
    expect(lastCall(state, 'tabs', 'activate')?.args[0]).toBe('s1');
    expect(q<HTMLElement>('#session-drawer').hidden).toBe(true);
    expect(q<HTMLInputElement>('#address-input').value).toBe('https://session.example/one');
    expect(q('webview[data-tab-id="s1"]').classList.contains('is-active')).toBe(true);

    click(q('[data-tab-id="u2"]'));
    await settle();
    expect(q('webview[data-tab-id="u2"]').classList.contains('is-active')).toBe(true);
    expect(q('webview[data-tab-id="u1"]')).toBe(first);
    expect(qa('webview').length).toBe(4);
  });

  it('新建标签、地址校验、回车导航与基础快捷键', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      history: [
        { url: 'https://recent.example/', title: 'Recent', visitCount: 2, lastVisitAt: 1767225600000 },
      ],
    });
    startBrowser(bridge);
    await settle();

    click(q('#new-tab-btn'));
    await settle();
    expect(called(state, 'tabs', 'create')).toBe(true);
    expect(called(state, 'history', 'search')).toBe(true);
    expect(lastCall(state, 'history', 'search')?.args).toEqual(['', 8]);
    expect(q('[data-panel="newtab"]')).toBeTruthy();
    expect(q<HTMLInputElement>('#address-input').value).toBe('');
    expect(qa('webview').length).toBe(1);
    expect(qa('.quick-card').length).toBeGreaterThan(0);
    expect(q('.recent-item').textContent).toContain('Recent');

    const form = q<HTMLFormElement>('#address-form');
    const input = q<HTMLInputElement>('#address-input');
    setInput(input, 'not a url');
    submitForm(form);
    await settle();
    expect(q<HTMLElement>('#toast').hidden).toBe(false);
    expect(q('#toast').textContent).toContain('地址格式无效');
    expect(called(state, 'tabs', 'navigate')).toBe(false);

    setInput(input, 'example.com/path');
    submitForm(form);
    await settle();
    expect(lastCall(state, 'tabs', 'navigate')?.args[1]).toBe('https://example.com/path');
    expect(q<HTMLInputElement>('#address-input').value).toBe('https://example.com/path');
    expect(qa('[data-panel="newtab"]').length).toBe(0);
    expect(q('webview[data-tab-id="tab-1"]').getAttribute('src')).toBe('https://example.com/path');

    keydown('l', { ctrlKey: true });
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);

    keydown('t', { ctrlKey: true });
    await settle();
    expect(state.tabs.length).toBe(3);
    keydown('w', { ctrlKey: true });
    await settle();
    expect(lastCall(state, 'tabs', 'close')?.args[0]).toBe('tab-2');
    expect(state.tabs.length).toBe(2);
    expect(state.activeTabId).toBe('tab-1');

    keydown('Tab', { ctrlKey: true });
    await settle();
    expect(lastCall(state, 'tabs', 'activate')?.args[0]).toBe('u1');
  });

  it('就此开会话按钮调用 app.openSessionHere 并提示成功、取消与失败', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://here.example/page', title: 'Here', owner: 'user' }],
      activeTabId: 'u1',
    });
    startBrowser(bridge);
    await settle();
    const button = q<HTMLButtonElement>('#session-here-btn');
    expect(button.textContent).toBe('就此开会话');
    expect(button.disabled).toBe(false);
    click(button);
    await settle();
    expect(lastCall(state, 'app', 'openSessionHere')?.args[0]).toEqual({
      url: 'https://here.example/page',
    });
    expect(q<HTMLElement>('#toast').hidden).toBe(false);
    expect(q('#toast').textContent).toBe('已在 ZCode 打开工作区草稿');

    const canceled = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://here.example/page', title: 'Here', owner: 'user' }],
      activeTabId: 'u1',
      sessionHereResult: { ok: false, canceled: true },
    });
    startBrowser(canceled.bridge);
    await settle();
    click(q('#session-here-btn'));
    await settle();
    expect(called(canceled.state, 'app', 'openSessionHere')).toBe(true);
    expect(q<HTMLElement>('#toast').hidden).toBe(true);

    const failed = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://here.example/page', title: 'Here', owner: 'user' }],
      activeTabId: 'u1',
      sessionHereResult: { ok: false, error: '缺少可执行文件' },
    });
    startBrowser(failed.bridge);
    await settle();
    click(q('#session-here-btn'));
    await settle();
    expect(q<HTMLElement>('#toast').hidden).toBe(false);
    expect(q('#toast').textContent).toContain('缺少可执行文件');
  });

  it('webview 事件同步标题、地址、加载状态并经 updateState 回报', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://event.example/', title: 'Event', owner: 'user' }],
      activeTabId: 'u1',
    });
    startBrowser(bridge);
    await settle();
    const webview = q<HTMLElement>('webview[data-tab-id="u1"]');

    emit(webview, 'did-start-loading');
    expect(q<HTMLElement>('#reload-btn').dataset.mode).toBe('stop');
    expect(q('[data-tab-id="u1"] .tab-spinner')).toBeTruthy();
    expect(state.updateStateCalls[state.updateStateCalls.length - 1]?.patch).toEqual({ loading: true });

    emit(webview, 'page-title-updated', { title: '新标题 <b>x</b>' });
    expect(q('[data-tab-id="u1"] .tab-title').textContent).toBe('新标题 <b>x</b>');
    expect(document.querySelector('[data-tab-id="u1"] .tab-title b')).toBeNull();
    expect(state.updateStateCalls[state.updateStateCalls.length - 1]?.patch).toEqual({
      title: '新标题 <b>x</b>',
    });

    emit(webview, 'page-favicon-updated', { favicons: ['https://event.example/favicon.ico'] });
    expect(q<HTMLImageElement>('[data-tab-id="u1"] .favicon img').getAttribute('src')).toContain(
      'https://event.example/favicon.ico',
    );

    emit(webview, 'did-navigate', { url: 'https://event.example/next' });
    expect(q<HTMLInputElement>('#address-input').value).toBe('https://event.example/next');
    expect(q<HTMLElement>('#reload-btn').dataset.mode).toBe('reload');

    emit(webview, 'did-fail-load', {
      errorCode: -105,
      errorDescription: 'NAME_NOT_RESOLVED',
      validatedURL: 'https://event.example/next',
      isMainFrame: true,
    });
    expect(q('#toast').textContent).toContain('NAME_NOT_RESOLVED');

    delete bridge.tabs.updateState;
    emit(webview, 'page-title-updated', { title: '本地乐观标题' });
    expect(q('[data-tab-id="u1"] .tab-title').textContent).toBe('本地乐观标题');
  });

  it('书签栏、星标切换、文件夹弹层与书签管理器 CRUD', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://example.com/', title: 'Example', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [
          { id: 'b1', title: 'Example', url: 'https://example.com/' },
          {
            id: 'f1',
            title: '工具',
            children: [{ id: 'b2', title: 'Docs', url: 'https://docs.example/' }],
          },
        ],
      },
    });
    startBrowser(bridge);
    await settle();
    expect(qa('#bookmarks-bar .bookmark-bar-item').length).toBe(2);
    expect(q<HTMLButtonElement>('#star-btn').classList.contains('active')).toBe(true);

    click(q('#star-btn'));
    await settle();
    expect(lastCall(state, 'bookmarks', 'remove')?.args[0]).toBe('b1');
    expect(q<HTMLButtonElement>('#star-btn').classList.contains('active')).toBe(false);

    click(q('#star-btn'));
    await settle();
    const added = lastCall(state, 'bookmarks', 'add')?.args[0] as {
      parentId: string;
      title: string;
      url: string;
    };
    expect(added).toEqual({ parentId: 'root', title: 'Example', url: 'https://example.com/' });
    expect(q<HTMLButtonElement>('#star-btn').classList.contains('active')).toBe(true);

    click(q('.bookmark-bar-item.is-folder'));
    expect(q<HTMLElement>('#bookmark-popover').hidden).toBe(false);
    expect(q('#bookmark-popover').textContent).toContain('Docs');
    click(q('.bookmark-menu-link'));
    await settle();
    expect(lastCall(state, 'tabs', 'navigate')?.args[1]).toBe('https://docs.example/');
    expect(q<HTMLElement>('#bookmark-popover').hidden).toBe(true);

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    expect(q('[data-panel="bookmarks"]')).toBeTruthy();
    expect(q('.folder-tree').textContent).toContain('工具');

    const newFolderButton = qa('.page-actions .btn').find((node) => node.textContent?.includes('新建文件夹'));
    expect(newFolderButton).toBeTruthy();
    if (newFolderButton) click(newFolderButton);
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    const folderName = q<HTMLInputElement>('.modal-dialog input.input');
    setInput(folderName, '新文件夹');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    const folderCall = lastCall(state, 'bookmarks', 'addFolder')?.args[0] as {
      parentId: string;
      title: string;
    };
    expect(folderCall).toEqual({ parentId: 'root', title: '新文件夹' });
    expect(q<HTMLElement>('#modal-root').hidden).toBe(true);
    expect(q('.folder-list').textContent).toContain('新文件夹');

    const folderTreeItems = qa('.folder-tree-item');
    const toolsItem = folderTreeItems.find((node) => node.textContent?.includes('工具'));
    expect(toolsItem).toBeTruthy();
    if (toolsItem) click(toolsItem);
    const editButton = qa('.list-row[data-bookmark-id="b2"] .btn').find(
      (node) => node.textContent === '编辑',
    );
    expect(editButton).toBeTruthy();
    if (editButton) click(editButton);
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    const titleInput = q<HTMLInputElement>('.modal-dialog input.input');
    setInput(titleInput, 'Docs 2');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'bookmarks', 'update')?.args).toEqual([
      'b2',
      { title: 'Docs 2', url: 'https://docs.example/' },
    ]);

    const deleteButton = qa('.list-row[data-bookmark-id="b2"] .btn').find(
      (node) => node.textContent === '删除',
    );
    expect(deleteButton).toBeTruthy();
    if (deleteButton) click(deleteButton);
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(lastCall(state, 'bookmarks', 'remove')?.args[0]).toBe('b2');
  });

  it('历史记录搜索、删除单条与确认清空', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      history: [
        { url: 'https://a.example/', title: 'Alpha', visitCount: 3, lastVisitAt: 1767225600000 },
        { url: 'https://b.example/', title: 'Beta', visitCount: 1, lastVisitAt: 1767225700000 },
      ],
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="history"]'));
    await settle();
    expect(qa('.history-results tbody tr').length).toBe(2);
    expect(lastCall(state, 'history', 'search')?.args).toEqual(['', 200]);

    const search = q<HTMLInputElement>('.password-search input');
    setInput(search, 'beta');
    await new Promise((resolve) => setTimeout(resolve, 220));
    await settle();
    expect(qa('.history-results tbody tr').length).toBe(1);
    expect(q('.history-results tbody tr').textContent).toContain('Beta');

    const deleteBtn = q('.history-results tbody tr .btn');
    click(deleteBtn);
    await settle();
    expect(lastCall(state, 'history', 'remove')?.args[0]).toBe('https://b.example/');
    expect(q('.history-results').textContent).toContain('没有匹配的历史记录');

    setInput(search, '');
    await new Promise((resolve) => setTimeout(resolve, 220));
    await settle();
    click(q('.page-actions .btn-danger'));
    expect(q('.modal-dialog').textContent).toContain('清空全部历史记录');
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(called(state, 'history', 'clear')).toBe(true);
    expect(q('.history-results').textContent).toContain('暂无历史记录');
  });

  it('密码库解锁、掩码切换、新增与锁定', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      locked: true,
      passwords: [
        { id: 'p1', origin: 'https://site.example', username: 'alice', password: 'pw123', notes: '备注 <b>' },
      ],
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="passwords"]'));
    await settle();
    expect(q('.locked-card').textContent).toContain('密码库已锁定');
    const unlockForm = q<HTMLFormElement>('.unlock-form');
    const passInput = q<HTMLInputElement>('.unlock-form input');
    passInput.value = 'bad';
    submitForm(unlockForm);
    await settle();
    expect(q('.locked-card').textContent).toContain('口令不正确');

    passInput.value = 'secret';
    submitForm(unlockForm);
    await settle();
    expect(called(state, 'passwords', 'unlock')).toBe(true);
    expect(qa('.password-results tbody tr').length).toBe(1);
    expect(q('.password-results tbody tr').textContent).toContain('••••••••');
    expect(q('.password-results tbody tr').textContent).toContain('备注 <b>');

    const showBtn = qa('.password-results tbody tr .btn').find((node) => node.textContent === '显示');
    expect(showBtn).toBeTruthy();
    if (showBtn) click(showBtn);
    expect(q('.password-results tbody tr').textContent).toContain('pw123');
    const hideBtn = qa('.password-results tbody tr .btn').find((node) => node.textContent === '隐藏');
    if (hideBtn) click(hideBtn);
    expect(q('.password-results tbody tr').textContent).toContain('••••••••');

    const addBtn = qa('.page-actions .btn').find((node) => node.textContent?.includes('新增密码'));
    expect(addBtn).toBeTruthy();
    if (addBtn) click(addBtn);
    const inputs = qa<HTMLInputElement>('.modal-dialog input.input');
    setInput(inputs[0]!, 'https://new.example');
    setInput(inputs[1]!, 'bob');
    setInput(inputs[2]!, 'pw456');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'passwords', 'add')?.args[0]).toEqual({
      origin: 'https://new.example',
      username: 'bob',
      password: 'pw456',
    });
    expect(qa('.password-results tbody tr').length).toBe(2);

    const exportBtn = qa('.page-actions .btn').find((node) => node.textContent === '导出 JSON');
    if (exportBtn) click(exportBtn);
    await settle();
    expect(called(state, 'passwords', 'exportJson')).toBe(true);
    expect(q<HTMLTextAreaElement>('.modal-dialog textarea').value).toContain('alice');
    click(q('.modal-header .icon-btn'));
    expect(q<HTMLElement>('#modal-root').hidden).toBe(true);

    const lockBtn = qa('.page-actions .btn').find((node) => node.textContent === '锁定');
    if (lockBtn) click(lockBtn);
    await settle();
    expect(called(state, 'passwords', 'lock')).toBe(true);
    expect(q('.locked-card')).toBeTruthy();
  });

  it('能力列表开关、回滚禁用、源码弹层转义与删除', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      capabilities: [
        {
          id: 'cap-1',
          version: '1.2.0',
          name: '示例能力 <img src=x>',
          description: '能力描述',
          app: 'zcode',
          enabled: true,
          status: 'active',
          permissions: ['storage', 'clipboard'],
          hasVersions: true,
        },
        {
          id: 'cap-2',
          version: '0.1.0',
          name: '无版本能力',
          app: { name: 'Browser' },
          enabled: false,
          status: 'disabled',
          permissions: [],
          hasVersions: false,
        },
      ],
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="capabilities"]'));
    await settle();
    expect(qa('.capability-card').length).toBe(2);
    const card1 = q('.capability-card[data-capability-id="cap-1"]');
    expect(card1.querySelector('.cap-name')?.textContent).toBe('示例能力 <img src=x>');
    expect(card1.querySelector('.cap-name img')).toBeNull();
    expect(card1.textContent).toContain('storage');
    expect(card1.textContent).toContain('clipboard');
    expect(card1.textContent).toContain('应用：zcode');

    const card2 = q('.capability-card[data-capability-id="cap-2"]');
    const rollbackBtn = qa<HTMLButtonElement>('.capability-card[data-capability-id="cap-2"] .btn').find(
      (node) => node.textContent === '回滚',
    );
    expect(rollbackBtn?.disabled).toBe(true);
    expect(card2.textContent).toContain('应用：Browser');

    const checkbox = q<HTMLInputElement>(
      '.capability-card[data-capability-id="cap-1"] input[type="checkbox"]',
    );
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(lastCall(state, 'capabilities', 'setEnabled')?.args).toEqual(['cap-1', false]);
    expect(
      q<HTMLInputElement>('.capability-card[data-capability-id="cap-1"] input[type="checkbox"]').checked,
    ).toBe(false);

    const reloadBtn = qa('.capability-card[data-capability-id="cap-1"] .btn').find(
      (node) => node.textContent === '重载',
    );
    if (reloadBtn) click(reloadBtn);
    await settle();
    expect(lastCall(state, 'capabilities', 'reload')?.args[0]).toBe('cap-1');
    const rollbackBtn1 = qa('.capability-card[data-capability-id="cap-1"] .btn').find(
      (node) => node.textContent === '回滚',
    );
    expect(rollbackBtn1).toBeTruthy();
    if (rollbackBtn1) click(rollbackBtn1);
    await settle();
    expect(lastCall(state, 'capabilities', 'rollback')?.args[0]).toBe('cap-1');

    const sourceBtn = qa('.capability-card[data-capability-id="cap-1"] .btn').find(
      (node) => node.textContent === '查看源码',
    );
    if (sourceBtn) click(sourceBtn);
    await settle();
    expect(called(state, 'capabilities', 'readSource')).toBe(true);
    const modal = q<HTMLElement>('.modal-dialog');
    expect(modal.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(modal.textContent).toContain('console.log');
    expect(modal.querySelector('.source-pre img')).toBeNull();
    expect(modal.querySelector('.source-pre script')).toBeNull();
    click(modal.querySelector('.modal-header .icon-btn') as Element);
    expect(q<HTMLElement>('#modal-root').hidden).toBe(true);

    const deleteBtn = qa('.capability-card[data-capability-id="cap-2"] .btn').find(
      (node) => node.textContent === '删除',
    );
    if (deleteBtn) click(deleteBtn);
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(lastCall(state, 'capabilities', 'remove')?.args[0]).toBe('cap-2');
    expect(qa('.capability-card').length).toBe(1);
  });

  it('空根书签可加载，书签导入导出与无 addFolder 回退可用', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: { id: 'root', title: '空书签' },
    });
    startBrowser(bridge);
    await settle();
    expect(q('#bookmarks-bar').textContent).toContain('暂无书签');
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    expect(q('[data-panel="bookmarks"]').textContent).toContain('此文件夹为空');
    expect(q('.folder-tree').textContent).toContain('空书签');

    const file = new File(['<html><body>imported</body></html>'], 'bookmarks.html', { type: 'text/html' });
    const fileInput = q<HTMLInputElement>('#bookmark-import-file');
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(lastCall(state, 'bookmarks', 'importFirefoxHtml')?.args[0]).toBe(
      '<html><body>imported</body></html>',
    );
    expect(q('#toast').textContent).toContain('已导入');

    const exportBtn = qa('.page-actions .btn').find((node) => node.textContent === '导出 HTML');
    expect(exportBtn).toBeTruthy();
    if (exportBtn) click(exportBtn);
    await settle();
    expect(called(state, 'bookmarks', 'exportHtml')).toBe(true);
    if (!q<HTMLElement>('#modal-root').hidden) {
      expect(q<HTMLTextAreaElement>('.modal-dialog textarea').value).toContain('NETSCAPE');
      click(q('.modal-header .icon-btn'));
    }

    delete bridge.bookmarks.addFolder;
    const newFolderBtn = qa('.page-actions .btn').find((node) => node.textContent?.includes('新建文件夹'));
    expect(newFolderBtn).toBeTruthy();
    if (newFolderBtn) click(newFolderBtn);
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    setInput(q<HTMLInputElement>('.modal-dialog input.input'), '回退目录');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'bookmarks', 'add')?.args[0]).toEqual({
      parentId: 'root',
      title: '回退目录',
      kind: 'folder',
    });
  });

  it('密码条目编辑、删除与 JSON 导入可用', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      locked: false,
      passwords: [
        { id: 'p1', origin: 'https://site.example', username: 'alice', password: 'pw123', notes: 'note' },
      ],
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="passwords"]'));
    await settle();

    const editBtn = qa('.password-results tbody tr .btn').find((node) => node.textContent === '编辑');
    expect(editBtn).toBeTruthy();
    if (editBtn) click(editBtn);
    const inputs = qa<HTMLInputElement>('.modal-dialog input.input');
    expect(inputs[0]?.value).toBe('https://site.example');
    setInput(inputs[1]!, 'alice2');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'passwords', 'update')?.args[0]).toBe('p1');
    expect(q('.password-results tbody tr').textContent).toContain('alice2');

    const deleteBtn = qa('.password-results tbody tr .btn').find((node) => node.textContent === '删除');
    expect(deleteBtn).toBeTruthy();
    if (deleteBtn) click(deleteBtn);
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(lastCall(state, 'passwords', 'remove')?.args[0]).toBe('p1');
    expect(q('.password-results').textContent).toContain('暂无密码条目');

    const importBtn = qa('.page-actions .btn').find((node) => node.textContent === '导入 JSON');
    expect(importBtn).toBeTruthy();
    if (importBtn) click(importBtn);
    const area = q<HTMLTextAreaElement>('.modal-dialog textarea');
    setInput(
      area,
      JSON.stringify({
        schemaVersion: 1,
        entries: [
          { id: 'p9', origin: 'https://import.example', username: 'carol', password: 'pw9', notes: '' },
        ],
      }),
    );
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'passwords', 'importJson')?.args[0]).toContain('import.example');
    expect(q('.password-results tbody tr').textContent).toContain('https://import.example');
  });

  it('书签、历史与密码页可从 Firefox 本地配置导入', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      locked: false,
      tree: { id: 'root', title: '书签' },
      history: [{ url: 'https://old.example/', title: 'Old', visitCount: 1, lastVisitAt: 1 }],
    });
    startBrowser(bridge);
    await settle();

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    const bookmarksImport = qa('.page-actions .btn').find((node) => node.textContent === '从 Firefox 导入');
    expect(bookmarksImport).toBeTruthy();
    if (bookmarksImport) click(bookmarksImport);
    await settle();
    expect(called(state, 'bookmarks', 'importFirefoxProfile')).toBe(true);
    expect(q('#toast').textContent).toContain('已导入 1 条书签');

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="history"]'));
    await settle();
    const historyImport = qa('.page-actions .btn').find((node) => node.textContent === '从 Firefox 导入');
    expect(historyImport).toBeTruthy();
    if (historyImport) click(historyImport);
    await settle();
    expect(called(state, 'history', 'importFirefoxProfile')).toBe(true);
    expect(q('#toast').textContent).toContain('已导入 1 条历史记录');

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="passwords"]'));
    await settle();
    const passwordsImport = qa('.page-actions .btn').find((node) => node.textContent === '从 Firefox 导入');
    expect(passwordsImport).toBeTruthy();
    if (passwordsImport) click(passwordsImport);
    await settle();
    expect(called(state, 'passwords', 'importFirefoxProfile')).toBe(true);
    expect(q('#toast').textContent).toContain('已导入 1 条密码');
  });
});
