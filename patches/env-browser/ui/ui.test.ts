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
  profileId?: string;
  sessionId?: string;
  sessionTitle?: string;
  delivered?: boolean;
}

interface MockProfile {
  id: string;
  name: string;
  color: string;
  isDefault?: boolean;
  partition?: string;
}

interface MockCookie {
  domain: string;
  name: string;
  value: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
  expirationDate?: number;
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

interface MockCapabilitySetting {
  key: string;
  type?: string;
  label?: string;
  description?: string;
  default?: unknown;
  value?: unknown;
  stored?: boolean;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  step?: number;
}

interface MockCapabilityToolbarButton {
  id: string;
  label?: string;
  action: string;
  icon?: string;
  defaultVisible?: boolean;
  documentUrlPatterns?: string[];
}

interface MockCapabilityContextMenu {
  id: string;
  label?: string;
  contexts?: string[];
  action: string;
  documentUrlPatterns?: string[];
}

interface MockCapabilitySecret {
  key: string;
  label?: string;
  description?: string;
  set?: boolean;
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
  actions?: Array<{ id: string; label: string; description?: string }>;
  toolbar?: MockCapabilityToolbarButton[];
  contextMenus?: MockCapabilityContextMenu[];
  settings?: MockCapabilitySetting[];
  secrets?: MockCapabilitySecret[];
}

interface MockDownloadItem {
  id: string;
  url: string;
  filename: string;
  mime?: string;
  totalBytes?: number;
  receivedBytes?: number;
  savePath?: string;
  status: string;
  source?: string;
  startedAt?: number;
  updatedAt?: number;
  finishedAt?: number | null;
  error?: string | null;
  message?: string | null;
  capabilityId?: string | null;
  handoffId?: string | null;
}

interface MockBridge {
  tabs: {
    list(): Promise<{ tabs: MockTab[]; activeTabId: string | null }>;
    create(input?: { url?: string; activate?: boolean; profileId?: string }): Promise<MockTab>;
    close(id: string): Promise<void>;
    activate(id: string): Promise<void>;
    navigate(id: string, url: string): Promise<void>;
    back(id: string): Promise<void>;
    forward(id: string): Promise<void>;
    reload(id: string): Promise<void>;
    stop(id: string): Promise<void>;
    pageCommand?(id: string, command: string): Promise<unknown>;
    translatePage?(id: string, enabled: boolean): Promise<unknown>;
    translateSelection?(id: string): Promise<unknown>;
    onTranslateState?(listener: (state: unknown) => void): () => void;
    setProfile?(id: string, profileId: string): Promise<unknown>;
    onChanged(cb: (payload: { tabs: MockTab[]; activeTabId: string | null }) => void): () => void;
    updateState?: (id: string, patch: Record<string, unknown>) => Promise<void>;
  };
  profiles: {
    list(): Promise<{ ok: boolean; profiles: MockProfile[] }>;
    create(input: { name?: string; color?: string }): Promise<unknown>;
    rename(id: string, name: string): Promise<unknown>;
    setColor(id: string, color: string): Promise<unknown>;
    remove(id: string): Promise<unknown>;
    availableForUrl(url: string): Promise<{ ok: boolean; matches: string[] }>;
  };
  bookmarks: {
    getTree(): Promise<BookmarkTreeNode>;
    add(input: { parentId: string; title: string; url?: string; kind?: string }): Promise<unknown>;
    addFolder?: (input: { parentId: string; title: string }) => Promise<unknown>;
    update(id: string, patch: { title?: string; url?: string }): Promise<unknown>;
    remove(id: string): Promise<void>;
    move(id: string, parentId: string, index?: number): Promise<unknown>;
    importFirefoxHtml(html: string): Promise<void>;
    importFirefoxProfile(profileDir?: string): Promise<{ ok: boolean; imported: number; profile?: string }>;
    listFirefoxProfiles(): Promise<Array<{ name: string; path: string; isDefault: boolean }>>;
    exportHtml(): Promise<string>;
  };
  cookies: {
    status(profileId?: string): Promise<{
      ok: boolean;
      total: number;
      sites: Array<{ domain: string; count: number }>;
      partition: string;
      profileId?: string;
    }>;
    list(profileId?: string): Promise<{ ok: boolean; cookies: MockCookie[]; profileId?: string }>;
    add(cookie: MockCookie, profileId?: string): Promise<unknown>;
    update(original: MockCookie, patch: Partial<MockCookie>, profileId?: string): Promise<unknown>;
    remove(cookie: MockCookie, profileId?: string): Promise<unknown>;
    importFile(text: string, profileId?: string): Promise<unknown>;
    exportJson(profileId?: string): Promise<string>;
    importFirefox(profileDir?: string, profileId?: string): Promise<unknown>;
    removeSite(domain: string, profileId?: string): Promise<unknown>;
    clearAll(profileId?: string): Promise<unknown>;
    exportNetscape(profileId?: string): Promise<string>;
    backup(label?: string, profileId?: string): Promise<unknown>;
    listBackups(
      profileId?: string,
    ): Promise<{ ok: boolean; backups: Array<{ path: string; count: number }> }>;
    restoreBackup(path: string, profileId?: string): Promise<unknown>;
    deleteBackup(path: string, profileId?: string): Promise<unknown>;
    undo(profileId?: string): Promise<unknown>;
    apply(profileId?: string): Promise<unknown>;
  };
  history: {
    count(query: string): Promise<number>;
    search(query: string, limit?: number, offset?: number): Promise<MockHistoryItem[]>;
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
    execute(capabilityId: string, actionId: string, trigger?: unknown): Promise<unknown>;
    setSetting?(id: string, key: string, value: unknown): Promise<unknown>;
    setSecret?(id: string, key: string, value: string): Promise<unknown>;
    clearSecret?(id: string, key: string): Promise<unknown>;
    aiChannels?(): Promise<unknown>;
  };
  downloads?: {
    list(query?: string, limit?: number, offset?: number): Promise<unknown>;
    clearHistory(): Promise<unknown>;
    pause(id: string): Promise<unknown>;
    resume(id: string): Promise<unknown>;
    cancel(id: string): Promise<unknown>;
    retry(id: string): Promise<unknown>;
    open(id: string): Promise<unknown>;
    reveal(id: string): Promise<unknown>;
    getSettings(): Promise<unknown>;
    setSaveDir(saveDir: string): Promise<unknown>;
    chooseSaveDir(): Promise<unknown>;
    onChanged(listener: (payload: unknown) => void): () => void;
  };
  ui: {
    getTheme(): Promise<'light' | 'dark'>;
    getThemePreference?(): Promise<'light' | 'dark' | 'system' | null>;
    setThemePreference?(mode: 'light' | 'dark' | 'system'): Promise<unknown>;
    onThemeChanged(listener: (theme: 'light' | 'dark') => void): () => void;
    onPageContextMenu?(listener: (menu: unknown) => void): () => void;
    onCapabilityUi?(listener: (event: unknown) => void): () => void;
    respondAuth?(
      requestId: string,
      credentials: { username: string; password: string } | null,
    ): Promise<unknown>;
    resolveCertificateError?(requestId: string, proceed: boolean): Promise<unknown>;
    onAuthRequest?(listener: (request: unknown) => void): () => void;
    onCertificateError?(listener: (error: unknown) => void): () => void;
    favicon(url: string): Promise<string | null>;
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
  profiles: MockProfile[];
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
  profiles?: MockProfile[];
  cookies?: MockCookie[];
  profileMatches?: string[];
  tree?: BookmarkTreeNode;
  history?: MockHistoryItem[];
  passwords?: MockPassword[];
  locked?: boolean;
  capabilities?: MockCapability[];
  downloads?: MockDownloadItem[];
  downloadSettings?: { saveDir?: string; configuredSaveDir?: string; defaultSaveDir?: string };
  theme?: 'light' | 'dark';
  themePreference?: 'light' | 'dark' | 'system' | null;
  faviconData?: string | null;
  faviconResults?: Array<string | null>;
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
  const providedDefault = (options.profiles ?? []).find((profile) => profile.id === 'default');
  const defaultProfiles: MockProfile[] = [
    {
      id: 'default',
      name: '默认配置',
      color: '#4099ff',
      isDefault: true,
      partition: 'persist:zcode-embedded-browser',
      ...(providedDefault ?? {}),
    },
    ...(options.profiles ?? [])
      .filter((profile) => profile.id !== 'default')
      .map((profile) => ({ ...profile, isDefault: false })),
  ];
  const state: MockState = {
    tabs,
    activeTabId: options.activeTabId === undefined ? (tabs[0]?.id ?? null) : options.activeTabId,
    profiles: defaultProfiles,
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

  const themeListeners = new Set<(theme: 'light' | 'dark') => void>();
  const emitTheme = (theme: 'light' | 'dark'): void => {
    for (const listener of [...themeListeners]) listener(theme);
  };
  const pageMenuListeners = new Set<(menu: unknown) => void>();
  const emitPageMenu = (menu: unknown): void => {
    for (const listener of [...pageMenuListeners]) listener(menu);
  };
  const capabilityUiListeners = new Set<(event: unknown) => void>();
  const emitCapabilityUi = (event: unknown): void => {
    for (const listener of [...capabilityUiListeners]) listener(event);
  };
  const authRequestListeners = new Set<(request: unknown) => void>();
  const emitAuthRequest = (request: unknown): void => {
    for (const listener of [...authRequestListeners]) listener(request);
  };
  const certificateErrorListeners = new Set<(error: unknown) => void>();
  const emitCertificateError = (error: unknown): void => {
    for (const listener of [...certificateErrorListeners]) listener(error);
  };
  const translateStateListeners = new Set<(state: unknown) => void>();
  const emitTranslateState = (state: unknown): void => {
    for (const listener of [...translateStateListeners]) listener(state);
  };
  const downloadItems: MockDownloadItem[] = (options.downloads ?? []).map((item) => ({ ...item }));
  const downloadListeners = new Set<(payload: unknown) => void>();
  const emitDownloadsChanged = (): void => {
    for (const listener of [...downloadListeners]) listener({ changed: true });
  };
  let downloadSettings = {
    saveDir: options.downloadSettings?.saveDir ?? '/tmp/downloads',
    configuredSaveDir: options.downloadSettings?.configuredSaveDir ?? '',
    defaultSaveDir: options.downloadSettings?.defaultSaveDir ?? '/tmp/downloads',
  };
  let faviconCalls = 0;
  const cookieStore = new Map<
    string,
    { cookies: MockCookie[]; backups: Array<{ path: string; count: number }> }
  >();
  cookieStore.set('default', {
    cookies: (options.cookies ?? []).map((cookie) => ({ ...cookie })),
    backups: [],
  });
  let backupCounter = 0;
  const ensureCookieStore = (profileId?: string) => {
    const id = profileId || 'default';
    let entry = cookieStore.get(id);
    if (!entry) {
      entry = { cookies: [], backups: [] };
      cookieStore.set(id, entry);
    }
    return entry;
  };
  const partitionForProfile = (profileId?: string) =>
    !profileId || profileId === 'default'
      ? 'persist:zcode-embedded-browser'
      : `persist:zcode-env-browser-profile-${profileId}`;
  const summarizeCookies = (cookies: MockCookie[]) => {
    const counts = new Map<string, number>();
    for (const cookie of cookies) {
      const site = String(cookie.domain || '').replace(/^\./, '');
      if (!site) continue;
      counts.set(site, (counts.get(site) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([domain, count]) => ({ domain, count }))
      .sort((left, right) => right.count - left.count || left.domain.localeCompare(right.domain));
  };
  const exampleCookies = (): MockCookie[] => [
    {
      domain: '.example.com',
      name: 'sid',
      value: 'abc',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
    },
    {
      domain: '.example.com',
      name: 'pref',
      value: 'zh',
      path: '/',
      secure: true,
      httpOnly: false,
      sameSite: 'lax',
    },
  ];
  const cookieKey = (cookie: { domain?: string; path?: string; name?: string }) =>
    `${String(cookie.domain || '').toLowerCase()}\u0000${cookie.path || '/'}\u0000${String(cookie.name || '')}`;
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
        if (input?.profileId) tab.profileId = input.profileId;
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
      pageCommand: (id, command) => {
        record('tabs', 'pageCommand', id, command);
        return Promise.resolve({ ok: true });
      },
      translatePage: (id, enabled) => {
        record('tabs', 'translatePage', id, enabled);
        return Promise.resolve({ ok: true, enabled });
      },
      translateSelection: (id) => {
        record('tabs', 'translateSelection', id);
        return Promise.resolve({ ok: true });
      },
      onTranslateState: (listener) => {
        translateStateListeners.add(listener);
        return () => {
          translateStateListeners.delete(listener);
        };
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
      setProfile: (id, profileId) => {
        record('tabs', 'setProfile', id, profileId);
        const tab = state.tabs.find((item) => item.id === id);
        if (tab) tab.profileId = profileId;
        emit();
        return Promise.resolve({ ...(tab || {}) });
      },
    },
    profiles: {
      list: () => {
        record('profiles', 'list');
        return Promise.resolve({ ok: true, profiles: state.profiles.map((profile) => ({ ...profile })) });
      },
      create: (input) => {
        record('profiles', 'create', input);
        let index = state.profiles.length + 1;
        while (state.profiles.some((profile) => profile.id === `p-${index}`)) index += 1;
        const profile: MockProfile = {
          id: `p-${index}`,
          name: String(input?.name || '未命名配置'),
          color: String(input?.color || '#4099ff'),
          isDefault: false,
          partition: `persist:zcode-env-browser-profile-p-${index}`,
        };
        state.profiles.push(profile);
        return Promise.resolve({ ok: true, profile: { ...profile } });
      },
      rename: (id, name) => {
        record('profiles', 'rename', id, name);
        const profile = state.profiles.find((item) => item.id === id);
        if (!profile) return Promise.reject(new Error('profile not found'));
        profile.name = name;
        return Promise.resolve({ ok: true, profile: { ...profile } });
      },
      setColor: (id, color) => {
        record('profiles', 'setColor', id, color);
        const profile = state.profiles.find((item) => item.id === id);
        if (!profile) return Promise.reject(new Error('profile not found'));
        profile.color = color;
        return Promise.resolve({ ok: true, profile: { ...profile } });
      },
      remove: (id) => {
        record('profiles', 'remove', id);
        state.profiles = state.profiles.filter((profile) => profile.id !== id);
        state.tabs = state.tabs.filter((tab) => (tab.profileId || 'default') !== id);
        cookieStore.delete(id);
        emit();
        return Promise.resolve({ ok: true });
      },
      availableForUrl: (url) => {
        record('profiles', 'availableForUrl', url);
        return Promise.resolve({ ok: true, matches: [...(options.profileMatches ?? [])] });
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
      move: (id, parentId, index) => {
        record('bookmarks', 'move', id, parentId, index);
        const node = findAnyNode(state.tree, id);
        const parent = findFolder(state.tree, parentId);
        if (!node || !parent) return Promise.reject(new Error('node or parent not found'));
        removeNode(state.tree, id);
        if (!parent.children) parent.children = [];
        if (typeof index === 'number') parent.children.splice(index, 0, node);
        else parent.children.push(node);
        return Promise.resolve({ ok: true, node: cloneTree(node) });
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
    cookies: {
      status: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'status', id);
        const store = ensureCookieStore(id);
        return Promise.resolve({
          ok: true,
          total: store.cookies.length,
          sites: summarizeCookies(store.cookies),
          partition: partitionForProfile(id),
          profileId: id,
        });
      },
      list: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'list', id);
        return Promise.resolve({
          ok: true,
          cookies: ensureCookieStore(id).cookies.map((cookie) => ({ ...cookie })),
          profileId: id,
          partition: partitionForProfile(id),
        });
      },
      add: (cookie, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'add', cookie, id);
        const store = ensureCookieStore(id);
        store.cookies = [...store.cookies, { ...cookie }];
        return Promise.resolve({
          ok: true,
          cookie: { ...cookie },
          backup: '/tmp/backup-add',
          applied: { ok: true, reloaded: false },
        });
      },
      update: (original, patch, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'update', original, patch, id);
        const store = ensureCookieStore(id);
        const key = cookieKey(original);
        const next = { ...original, ...patch };
        store.cookies = store.cookies.map((cookie) => (cookieKey(cookie) === key ? next : cookie));
        return Promise.resolve({
          ok: true,
          cookie: next,
          backup: '/tmp/backup-update',
          applied: { ok: true, reloaded: false },
        });
      },
      remove: (cookie, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'remove', cookie, id);
        const store = ensureCookieStore(id);
        const key = cookieKey(cookie);
        const before = store.cookies.length;
        store.cookies = store.cookies.filter((item) => cookieKey(item) !== key);
        return Promise.resolve({
          ok: true,
          removed: before - store.cookies.length,
          backup: '/tmp/backup-remove',
          applied: { ok: true, reloaded: false },
        });
      },
      importFile: (text, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'importFile', text, id);
        const store = ensureCookieStore(id);
        const lines = text.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
        let imported = 0;
        for (const line of lines) {
          const parts = line.split('\t');
          if (parts.length < 7) continue;
          store.cookies.push({
            domain: parts[0] ?? '',
            path: parts[2] ?? '/',
            secure: parts[3] === 'TRUE',
            name: parts[5] ?? '',
            value: parts.slice(6).join('\t'),
          });
          imported += 1;
        }
        return Promise.resolve({
          ok: true,
          imported,
          failed: 0,
          backup: '/tmp/backup-import',
          applied: { ok: true, reloaded: false },
        });
      },
      exportJson: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'exportJson', id);
        return Promise.resolve(
          JSON.stringify(
            { schemaVersion: 1, profileId: id, cookies: ensureCookieStore(id).cookies },
            null,
            2,
          ),
        );
      },
      importFirefox: (_profileDir, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'importFirefox', _profileDir, id);
        const store = ensureCookieStore(id);
        store.cookies = exampleCookies();
        return Promise.resolve({
          ok: true,
          imported: 2,
          failed: 0,
          total: 2,
          sites: 1,
          applied: { ok: true, reloaded: true, pid: 500 },
        });
      },
      removeSite: (domain, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'removeSite', domain, id);
        const store = ensureCookieStore(id);
        const before = store.cookies.length;
        store.cookies = store.cookies.filter(
          (cookie) => String(cookie.domain || '').replace(/^\./, '') !== domain,
        );
        return Promise.resolve({
          ok: true,
          removed: before - store.cookies.length,
          applied: { ok: true, reloaded: true },
        });
      },
      clearAll: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'clearAll', id);
        ensureCookieStore(id).cookies = [];
        return Promise.resolve({
          ok: true,
          backup: '/tmp/bak',
          applied: { ok: true, reloaded: true },
        });
      },
      exportNetscape: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'exportNetscape', id);
        const cookies = ensureCookieStore(id).cookies;
        const lines = ['# Netscape HTTP Cookie File'];
        for (const cookie of cookies) {
          lines.push(
            [
              cookie.domain,
              cookie.domain.startsWith('.') ? 'TRUE' : 'FALSE',
              cookie.path || '/',
              cookie.secure ? 'TRUE' : 'FALSE',
              String(cookie.expirationDate ?? 0),
              cookie.name,
              cookie.value,
            ].join('\t'),
          );
        }
        return Promise.resolve(`${lines.join('\n')}\n`);
      },
      backup: (label, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'backup', label, id);
        const store = ensureCookieStore(id);
        const entry = { path: `/tmp/backup-${++backupCounter}`, count: store.cookies.length };
        store.backups = [...store.backups, entry];
        return Promise.resolve({ ok: true, ...entry });
      },
      listBackups: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'listBackups', id);
        return Promise.resolve({
          ok: true,
          backups: ensureCookieStore(id).backups.map((item) => ({ ...item })),
        });
      },
      restoreBackup: (path, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'restoreBackup', path, id);
        ensureCookieStore(id).cookies = exampleCookies();
        return Promise.resolve({
          ok: true,
          restored: 2,
          applied: { ok: true, reloaded: true },
        });
      },
      deleteBackup: (path, profileId) => {
        const id = profileId || 'default';
        record('cookies', 'deleteBackup', path, id);
        const store = ensureCookieStore(id);
        store.backups = store.backups.filter((backup) => backup.path !== path);
        return Promise.resolve({ ok: true, path });
      },
      undo: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'undo', id);
        ensureCookieStore(id).cookies = exampleCookies();
        return Promise.resolve({
          ok: true,
          restored: 2,
          applied: { ok: true, reloaded: true },
        });
      },
      apply: (profileId) => {
        const id = profileId || 'default';
        record('cookies', 'apply', id);
        return Promise.resolve({ ok: true, reloaded: true });
      },
    },
    history: {
      count: (query) => {
        record('history', 'count', query);
        const wanted = query.trim().toLowerCase();
        return Promise.resolve(
          state.history.filter(
            (entry) =>
              !wanted ||
              entry.title.toLowerCase().includes(wanted) ||
              entry.url.toLowerCase().includes(wanted),
          ).length,
        );
      },
      search: (query, limit, offset) => {
        record('history', 'search', query, limit, ...(offset === undefined ? [] : [offset]));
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
        const start =
          typeof offset === 'number' && Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
        const sliced =
          limit === undefined
            ? matched.slice(start)
            : matched.slice(start, start + Math.max(0, Math.floor(limit)));
        return Promise.resolve(sliced.map((entry) => ({ ...entry })));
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
      execute: (capabilityId, actionId, trigger) => {
        record(
          'capabilities',
          'execute',
          capabilityId,
          actionId,
          ...(trigger === undefined ? [] : [trigger]),
        );
        return Promise.resolve({
          ok: true,
          result:
            actionId === 'capture'
              ? { message: '已导出长截图（800×1600）' }
              : { message: '已保存为单个 HTML（1024 字节）' },
        });
      },
      setSetting: (id, key, value) => {
        record('capabilities', 'setSetting', id, key, value);
        const cap = state.capabilities.find((item) => item.id === id);
        const setting = Array.isArray(cap?.settings)
          ? cap.settings.find((item) => item && item.key === key)
          : undefined;
        const isDefault = value === null || value === undefined;
        if (setting) {
          setting.value = isDefault ? (setting.default ?? null) : value;
          setting.stored = !isDefault;
          return Promise.resolve({ ok: true, key, value: setting.value, isDefault });
        }
        return Promise.resolve({ ok: true, key, value, isDefault: true });
      },
      setSecret: (id, key, value) => {
        record('capabilities', 'setSecret', id, key, value);
        const cap = state.capabilities.find((item) => item.id === id);
        const secret = Array.isArray(cap?.secrets)
          ? cap.secrets.find((item) => item && item.key === key)
          : undefined;
        if (secret) secret.set = true;
        return Promise.resolve({ ok: true });
      },
      clearSecret: (id, key) => {
        record('capabilities', 'clearSecret', id, key);
        const cap = state.capabilities.find((item) => item.id === id);
        const secret = Array.isArray(cap?.secrets)
          ? cap.secrets.find((item) => item && item.key === key)
          : undefined;
        if (secret) secret.set = false;
        return Promise.resolve({ ok: true });
      },
      aiChannels: () => {
        record('capabilities', 'aiChannels');
        return Promise.resolve([]);
      },
    },
    downloads: {
      list: (query = '', limit = 50, offset = 0) => {
        record('downloads', 'list', query, limit, offset);
        const wanted = String(query ?? '')
          .trim()
          .toLowerCase();
        const filtered = downloadItems.filter(
          (item) =>
            !wanted ||
            item.filename.toLowerCase().includes(wanted) ||
            item.url.toLowerCase().includes(wanted) ||
            item.status.toLowerCase().includes(wanted),
        );
        const active = downloadItems.filter(
          (item) => item.status === 'downloading' || item.status === 'paused',
        ).length;
        return Promise.resolve({
          downloads: filtered.slice(offset, offset + limit).map((item) => ({ ...item })),
          total: filtered.length,
          active,
        });
      },
      clearHistory: () => {
        record('downloads', 'clearHistory');
        const before = downloadItems.length;
        for (let index = downloadItems.length - 1; index >= 0; index -= 1) {
          const status = downloadItems[index]!.status;
          if (status !== 'downloading' && status !== 'paused') downloadItems.splice(index, 1);
        }
        emitDownloadsChanged();
        return Promise.resolve({
          ok: true,
          cleared: before - downloadItems.length,
          remaining: downloadItems.length,
        });
      },
      pause: (id) => {
        record('downloads', 'pause', id);
        const item = downloadItems.find((entry) => entry.id === id);
        if (item) item.status = 'paused';
        emitDownloadsChanged();
        return Promise.resolve(item ? { ...item } : { ok: true });
      },
      resume: (id) => {
        record('downloads', 'resume', id);
        const item = downloadItems.find((entry) => entry.id === id);
        if (item) item.status = 'downloading';
        emitDownloadsChanged();
        return Promise.resolve(item ? { ...item } : { ok: true });
      },
      cancel: (id) => {
        record('downloads', 'cancel', id);
        const item = downloadItems.find((entry) => entry.id === id);
        if (item) item.status = 'cancelled';
        emitDownloadsChanged();
        return Promise.resolve(item ? { ...item } : { ok: true });
      },
      retry: (id) => {
        record('downloads', 'retry', id);
        return Promise.resolve({ ok: true });
      },
      open: (id) => {
        record('downloads', 'open', id);
        return Promise.resolve({ ok: true });
      },
      reveal: (id) => {
        record('downloads', 'reveal', id);
        return Promise.resolve({ ok: true });
      },
      getSettings: () => {
        record('downloads', 'getSettings');
        return Promise.resolve({ ...downloadSettings });
      },
      setSaveDir: (saveDir) => {
        record('downloads', 'setSaveDir', saveDir);
        const configured = String(saveDir || '').trim();
        downloadSettings = {
          ...downloadSettings,
          configuredSaveDir: configured,
          saveDir: configured || downloadSettings.defaultSaveDir,
        };
        return Promise.resolve({ ...downloadSettings });
      },
      chooseSaveDir: () => {
        record('downloads', 'chooseSaveDir');
        downloadSettings = {
          ...downloadSettings,
          saveDir: '/tmp/picked-downloads',
          configuredSaveDir: '/tmp/picked-downloads',
        };
        return Promise.resolve({ canceled: false, ...downloadSettings });
      },
      onChanged: (listener) => {
        downloadListeners.add(listener);
        return () => downloadListeners.delete(listener);
      },
    },
    ui: {
      getTheme: () => {
        record('ui', 'getTheme');
        return Promise.resolve(options.theme ?? 'light');
      },
      ...(options.themePreference === undefined
        ? {}
        : {
            getThemePreference: () => {
              record('ui', 'getThemePreference');
              return Promise.resolve(options.themePreference ?? null);
            },
            setThemePreference: (mode: 'light' | 'dark' | 'system') => {
              record('ui', 'setThemePreference', mode);
              return Promise.resolve({ ok: true, preference: mode });
            },
          }),
      onThemeChanged: (listener) => {
        themeListeners.add(listener);
        return () => themeListeners.delete(listener);
      },
      onPageContextMenu: (listener) => {
        pageMenuListeners.add(listener);
        return () => pageMenuListeners.delete(listener);
      },
      onCapabilityUi: (listener) => {
        capabilityUiListeners.add(listener);
        return () => capabilityUiListeners.delete(listener);
      },
      respondAuth: (requestId, credentials) => {
        record('ui', 'respondAuth', requestId, credentials);
        return Promise.resolve({ ok: true });
      },
      resolveCertificateError: (requestId, proceed) => {
        record('ui', 'resolveCertificateError', requestId, proceed);
        return Promise.resolve({ ok: true, proceeded: proceed });
      },
      onAuthRequest: (listener) => {
        authRequestListeners.add(listener);
        return () => authRequestListeners.delete(listener);
      },
      onCertificateError: (listener) => {
        certificateErrorListeners.add(listener);
        return () => certificateErrorListeners.delete(listener);
      },
      favicon: (url) => {
        record('ui', 'favicon', url);
        if (Array.isArray(options.faviconResults) && options.faviconResults.length > 0) {
          const index = Math.min(faviconCalls, options.faviconResults.length - 1);
          faviconCalls += 1;
          return Promise.resolve(options.faviconResults[index] ?? null);
        }
        return Promise.resolve(options.faviconData ?? null);
      },
    },
    app: {
      openSessionHere: (input) => {
        record('app', 'openSessionHere', input);
        return Promise.resolve(options.sessionHereResult ?? { ok: true, workspacePath: '/tmp/workspace' });
      },
    },
  };
  return {
    bridge,
    state,
    emitTheme,
    emitPageMenu,
    emitCapabilityUi,
    emitAuthRequest,
    emitCertificateError,
    emitTranslateState,
    emitDownloadsChanged,
  };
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
  try {
    window.localStorage.clear();
  } catch {
    // Storage is optional in minimal hosts.
  }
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

  it('顶栏按导航、标签、新建、地址栏顺序排列，会话堆叠位于标签栏最左', async () => {
    startBrowser(null);
    await settle();
    const order = Array.from(q('.topbar').children).map((node) => {
      if (node.id) return node.id;
      if (node.classList.contains('nav-group')) return 'nav-group';
      return node.className;
    });
    expect(order).toEqual([
      'nav-group',
      'tabstrip',
      'new-tab-btn',
      'address-form',
      'session-here-btn',
      'downloads-btn',
      'menu-btn',
    ]);
    expect(document.querySelector('#session-toggle')).toBeNull();
    expect(document.querySelector('#session-drawer')).toBeNull();
    expect(q('.tabstrip').firstElementChild?.id).toBe('session-stack');
    expect(q<HTMLElement>('#session-stack').hidden).toBe(true);
  });

  it('渲染用户标签、会话堆叠与持久 webview', async () => {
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
    expect(qa('#user-tabs .tab').map((node) => node.getAttribute('data-tab-id'))).toEqual(['u1', 'u2']);
    expect(qa('#user-tabs [data-tab-id="s1"]').length).toBe(0);
    expect(qa('#user-tabs [data-tab-id="s2"]').length).toBe(0);
    expect(q('[data-tab-id="u1"] .tab-close')).toBeTruthy();
    expect(q<HTMLElement>('#session-stack').hidden).toBe(false);
    expect(q('.session-stack-trigger').getAttribute('title')).toBe('会话标签（2）');
    expect(qa('#session-stack .session-chip')).toHaveLength(2);
    expect(document.querySelector('#session-count')).toBeNull();
    expect(document.querySelector('#session-drawer')).toBeNull();
    expect(document.querySelector('#drawer-backdrop')).toBeNull();

    const webviews = qa('webview');
    expect(webviews.length).toBe(1);
    const first = q<HTMLElement>('webview[data-tab-id="u1"]');
    expect(first.getAttribute('partition')).toBe('persist:zcode-embedded-browser');
    expect(first.hasAttribute('allowpopups')).toBe(true);
    expect(first.hasAttribute('nodeintegrationinsubframes')).toBe(true);
    expect(first.getAttribute('src')).toBe('https://alpha.example/');
    expect(first.classList.contains('is-active')).toBe(true);
    expect(document.querySelector('webview[data-tab-id="u2"]')).toBeNull();
    expect(document.querySelector('webview[data-tab-id="s1"]')).toBeNull();
    expect(document.querySelector('webview[data-tab-id="s2"]')).toBeNull();

    expect(qa('.session-group').length).toBe(1);
    expect(q('.session-group-title').textContent).toContain('会话甲');
    expect(qa('.session-item').length).toBe(2);
    expect(qa('.session-item .tab-close').length).toBe(0);
    expect(q('.session-item[data-session-tab-id="s2"] .tab-badge-delivered').textContent).toBe('交付');

    click(q('.session-item[data-session-tab-id="s1"]'));
    await settle();
    expect(called(state, 'tabs', 'activate')).toBe(true);
    expect(lastCall(state, 'tabs', 'activate')?.args[0]).toBe('s1');
    expect(q('#session-stack').classList.contains('is-dismissed')).toBe(true);
    expect(q<HTMLInputElement>('#address-input').value).toBe('https://session.example/one');
    const sessionWebview = q<HTMLElement>('webview[data-tab-id="s1"]');
    expect(sessionWebview.getAttribute('src')).toBe('https://session.example/one');
    expect(sessionWebview.classList.contains('is-active')).toBe(true);
    expect(first.classList.contains('is-active')).toBe(false);
    expect(q('.session-chip.is-active')).toBeTruthy();

    click(q('[data-tab-id="u2"]'));
    await settle();
    const second = q<HTMLElement>('webview[data-tab-id="u2"]');
    expect(second.getAttribute('src')).toBe('https://beta.example/');
    expect(second.classList.contains('is-active')).toBe(true);
    expect(q('webview[data-tab-id="u1"]')).toBe(first);
    expect(first.classList.contains('is-active')).toBe(false);
    expect(qa('webview').length).toBe(3);
    expect(document.querySelector('webview[data-tab-id="s2"]')).toBeNull();
  });

  it('会话标签超过三个时显示 +N 堆叠且仍可展开选择', async () => {
    const tabs = [
      { id: 'u1', url: 'https://alpha.example/', title: 'Alpha', owner: 'user' as const },
      ...['s1', 's2', 's3', 's4'].map((id, index) => ({
        id,
        url: `https://session.example/${index}`,
        title: `Session ${index + 1}`,
        owner: 'session' as const,
        sessionId: 'sess-1',
        sessionTitle: '会话甲',
      })),
    ];
    const { bridge } = createMockBridge({ tabs, activeTabId: 'u1' });
    startBrowser(bridge);
    await settle();
    expect(qa('#session-stack .session-chip')).toHaveLength(4);
    expect(q('.session-chip-more').textContent).toBe('+1');
    expect(qa('.session-item')).toHaveLength(4);
    expect(qa('#user-tabs .tab').map((node) => node.getAttribute('data-tab-id'))).toEqual(['u1']);
  });

  it('跟随主进程主题变化并可在菜单切换主题模式', async () => {
    const { bridge, emitTheme } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      theme: 'light',
    });
    startBrowser(bridge);
    await settle();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(q('#theme-toggle-label').textContent).toBe('主题：跟随系统');

    emitTheme('dark');
    await settle();
    expect(document.documentElement.dataset.theme).toBe('dark');

    click(q('#menu-btn'));
    click(q('#theme-toggle'));
    await settle();
    expect(q<HTMLElement>('#menu-popover').hidden).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(q('#theme-toggle-label').textContent).toBe('主题：浅色');

    emitTheme('dark');
    await settle();
    expect(document.documentElement.dataset.theme).toBe('light');

    click(q('#menu-btn'));
    click(q('#theme-toggle'));
    await settle();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(q('#theme-toggle-label').textContent).toBe('主题：深色');

    click(q('#menu-btn'));
    click(q('#theme-toggle'));
    await settle();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(q('#theme-toggle-label').textContent).toBe('主题：跟随系统');

    emitTheme('light');
    await settle();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('恢复主机保存的主题偏好并回写给主进程', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      theme: 'light',
      themePreference: 'dark',
    });
    startBrowser(bridge);
    await settle();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(q('#theme-toggle-label').textContent).toBe('主题：深色');
    expect(called(state, 'ui', 'getThemePreference')).toBe(true);
    expect(lastCall(state, 'ui', 'setThemePreference')?.args[0]).toBe('dark');
  });

  it('主机没有保存偏好时回落到窗口存储并同步给主进程', async () => {
    const storage = new Map<string, string>([['zcode-browser:theme-mode', 'light']]);
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
        clear: () => {
          storage.clear();
        },
      },
    });
    try {
      const { bridge, state } = createMockBridge({
        tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
        activeTabId: 'u1',
        theme: 'dark',
        themePreference: null,
      });
      startBrowser(bridge);
      await settle();
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(q('#theme-toggle-label').textContent).toBe('主题：浅色');
      expect(lastCall(state, 'ui', 'setThemePreference')?.args[0]).toBe('light');
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
      else delete (window as unknown as { localStorage?: unknown }).localStorage;
    }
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
    setInput(input, 'example.com/path');
    submitForm(form);
    await settle();
    expect(lastCall(state, 'tabs', 'navigate')?.args[1]).toBe('https://example.com/path');
    expect(q<HTMLInputElement>('#address-input').value).toBe('https://example.com/path');
    expect(qa('[data-panel="newtab"]').length).toBe(0);
    expect(q('webview[data-tab-id="tab-1"]').getAttribute('src')).toBe('https://example.com/path');

    setInput(input, 'not a url');
    submitForm(form);
    await settle();
    expect(lastCall(state, 'tabs', 'navigate')?.args[1]).toBe('https://www.bing.com/search?q=not%20a%20url');
    expect(q<HTMLElement>('#toast').hidden).toBe(true);

    setInput(input, 'javascript:alert(1)');
    submitForm(form);
    await settle();
    expect(q('#toast').textContent).toContain('不支持的协议');

    setInput(input, 'localhost:3000/path');
    submitForm(form);
    await settle();
    expect(lastCall(state, 'tabs', 'navigate')?.args[1]).toBe('http://localhost:3000/path');

    setInput(input, '天气');
    submitForm(form);
    await settle();
    expect(lastCall(state, 'tabs', 'navigate')?.args[1]).toBe(
      'https://www.bing.com/search?q=%E5%A4%A9%E6%B0%94',
    );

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

  it('菜单与书签文件夹弹层点击内容区后自动收起', async () => {
    const { bridge } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [
          { id: 'f1', title: '工具', children: [{ id: 'b1', title: 'One', url: 'https://one.example/' }] },
        ],
      },
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    expect(q<HTMLElement>('#menu-popover').hidden).toBe(false);
    expect(q<HTMLElement>('#menu-capability-section').hidden).toBe(true);
    expect(q<HTMLElement>('#menu-capability-gap').hidden).toBe(true);
    expect(q<HTMLElement>('#popover-dismiss').hidden).toBe(false);
    click(q('#popover-dismiss'));
    expect(q<HTMLElement>('#menu-popover').hidden).toBe(true);
    expect(q<HTMLElement>('#popover-dismiss').hidden).toBe(true);

    click(q('.bookmark-bar-item.is-folder'));
    expect(q<HTMLElement>('#bookmark-popover').hidden).toBe(false);
    expect(q<HTMLElement>('#popover-dismiss').hidden).toBe(false);
    click(q('#popover-dismiss'));
    expect(q<HTMLElement>('#bookmark-popover').hidden).toBe(true);
    expect(q<HTMLElement>('#popover-dismiss').hidden).toBe(true);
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

  it('host 标签快照里的 URL 变化不重写已有 webview 的 src', async () => {
    const { bridge } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
    });
    startBrowser(bridge);
    await settle();
    const webview = q<HTMLElement>('webview[data-tab-id="u1"]');
    expect(webview.getAttribute('src')).toBe('https://start.example/');

    await bridge.tabs.navigate('u1', 'https://next.example/spa');
    await settle();
    expect(q<HTMLInputElement>('#address-input').value).toBe('https://next.example/spa');
    expect(webview.getAttribute('src')).toBe('https://start.example/');
    expect(webview.dataset.appliedUrl).toBe('https://next.example/spa');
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

  it('书签管理支持多选、批量移动与拖放到文件夹', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [
          { id: 'f1', title: '工具', children: [] },
          { id: 'b1', title: 'One', url: 'https://one.example/' },
          { id: 'b2', title: 'Two', url: 'https://two.example/' },
        ],
      },
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();

    const selectRow = async (id: string): Promise<void> => {
      const box = q<HTMLInputElement>(`.list-row[data-bookmark-id="${id}"] .row-select`);
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    };
    await selectRow('b1');
    await selectRow('b2');
    expect(q('.manager-bulk-bar').textContent).toContain('已选 2 项');
    expect(q('.list-row[data-bookmark-id="b1"]').classList.contains('is-selected')).toBe(true);

    const moveButton = qa('.manager-bulk-bar .btn').find((node) => node.textContent === '移动到…');
    expect(moveButton).toBeTruthy();
    if (moveButton) click(moveButton);
    await settle();
    const targetSelect = q<HTMLSelectElement>('.modal-dialog select');
    targetSelect.value = 'f1';
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    const moveCalls = () =>
      state.calls.filter((call) => call.module === 'bookmarks' && call.method === 'move');
    expect(moveCalls().map((call) => call.args.slice(0, 2))).toEqual([
      ['b1', 'f1'],
      ['b2', 'f1'],
    ]);
    expect(q('.folder-list').textContent).not.toContain('One');

    click(qa<HTMLElement>('.folder-tree-item').find((node) => node.dataset.folderId === 'f1')!);
    await settle();
    expect(q('.folder-list').textContent).toContain('One');
    const row = q('.list-row[data-bookmark-id="b1"]');
    row.dispatchEvent(new Event('dragstart', { bubbles: true }));
    const rootTarget = qa<HTMLElement>('.folder-tree-item').find((node) => node.dataset.folderId === 'root')!;
    rootTarget.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
    rootTarget.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    await settle();
    expect(moveCalls().at(-1)?.args.slice(0, 2)).toEqual(['b1', 'root']);
  });

  it('书签、历史、密码等内部页以标签页打开而不覆盖原网页', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [{ id: 'b1', title: 'One', url: 'https://one.example/' }],
      },
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    const internal = state.tabs.find((tab) => tab.url === 'zcode://bookmarks');
    expect(internal).toBeTruthy();
    expect(state.tabs.length).toBe(2);
    expect(state.activeTabId).toBe(internal?.id);
    expect(q('.tab.is-active').textContent).toContain('书签管理');
    expect(q('#internal-panel .page[data-panel="bookmarks"]')).toBeTruthy();
    expect(q('.tab[data-tab-id="u1"]')).toBeTruthy();

    click(q('.tab[data-tab-id="u1"]'));
    await settle();
    expect(state.activeTabId).toBe('u1');
    expect(q('webview[data-tab-id="u1"]').classList.contains('is-active')).toBe(true);
    expect(document.querySelector('#internal-panel .page[data-panel="bookmarks"]')).toBeNull();

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    expect(state.tabs.length).toBe(2);
    expect(state.activeTabId).toBe(internal?.id);
    expect(q('.tab').textContent).not.toContain('https://start.example/');
  });

  it('书签支持拖拽排序、书签栏拖拽和网站图标', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [
          { id: 'f1', title: '工具', children: [] },
          { id: 'b1', title: 'One', url: 'https://one.example/path' },
          { id: 'b2', title: 'Two', url: 'https://two.example/' },
        ],
      },
    });
    startBrowser(bridge);
    await settle();
    const barItem = (url: string) =>
      qa<HTMLElement>('.bookmark-bar-item').find((node) => node.dataset.bookmarkUrl === url);
    const b1Bar = barItem('https://one.example/path');
    expect(b1Bar).toBeTruthy();
    expect(b1Bar?.querySelector('.bookmark-favicon img')?.getAttribute('src')).toBe(
      'https://one.example/favicon.ico',
    );

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    const row1 = q<HTMLElement>('.list-row[data-bookmark-id="b1"]');
    const row2 = q<HTMLElement>('.list-row[data-bookmark-id="b2"]');
    expect(row1.querySelector('.bookmark-favicon img')?.getAttribute('src')).toBe(
      'https://one.example/favicon.ico',
    );
    row2.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 300,
      height: 40,
      right: 300,
      bottom: 40,
      toJSON: () => ({}),
    });
    row1.dispatchEvent(new Event('dragstart', { bubbles: true }));
    row2.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 35 }));
    expect(row2.classList.contains('is-drop-after')).toBe(true);
    row2.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 35 }));
    await settle();
    expect(lastCall(state, 'bookmarks', 'move')?.args).toEqual(['b1', 'root', 2]);

    const barB1 = qa<HTMLElement>('.bookmark-bar-item').find(
      (node) => node.dataset.bookmarkUrl === 'https://one.example/path',
    )!;
    const barFolder = qa<HTMLElement>('.bookmark-bar-item').find(
      (node) => node.dataset.bookmarkFolderId === 'f1',
    )!;
    barFolder.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 80,
      height: 24,
      right: 80,
      bottom: 24,
      toJSON: () => ({}),
    });
    barB1.dispatchEvent(new Event('dragstart', { bubbles: true }));
    barFolder.dispatchEvent(
      new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 2, clientY: 2 }),
    );
    expect(barFolder.classList.contains('is-drop-before')).toBe(true);
    barFolder.dispatchEvent(
      new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 2, clientY: 2 }),
    );
    await settle();
    expect(lastCall(state, 'bookmarks', 'move')?.args[0]).toBe('b1');
    expect(lastCall(state, 'bookmarks', 'move')?.args[1]).toBe('root');
    expect(lastCall(state, 'bookmarks', 'move')?.args[2]).toBe(0);

    const barB2 = barItem('https://two.example/')!;
    barB2.getBoundingClientRect = () => ({
      x: 160,
      y: 0,
      top: 0,
      left: 160,
      width: 80,
      height: 24,
      right: 240,
      bottom: 24,
      toJSON: () => ({}),
    });
    barB1.dispatchEvent(new Event('dragstart', { bubbles: true }));
    barB2.dispatchEvent(
      new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 170, clientY: 2 }),
    );
    expect(barB2.classList.contains('is-drop-before')).toBe(true);
    barB2.dispatchEvent(
      new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 170, clientY: 2 }),
    );
    await settle();
    expect(lastCall(state, 'bookmarks', 'move')?.args).toEqual(['b1', 'root', 1]);

    const createdBefore = state.tabs.length;
    barB1.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await settle();
    expect(q<HTMLElement>('#page-menu').hidden).toBe(false);
    const bookmarkMenu = qa<HTMLButtonElement>('#page-menu .menu-item');
    expect(bookmarkMenu.map((node) => node.textContent?.trim())).toEqual([
      '在新标签页打开',
      '选择账号配置打开',
      '复制链接地址',
    ]);
    expect(state.tabs.length).toBe(createdBefore);
    const openBookmarkButton = bookmarkMenu.find((node) => node.textContent?.trim() === '在新标签页打开');
    if (openBookmarkButton) click(openBookmarkButton);
    await settle();
    expect(lastCall(state, 'tabs', 'create')?.args[0]).toEqual({
      url: 'https://one.example/path',
      activate: true,
    });
    expect(state.tabs.length).toBe(createdBefore + 1);
  });

  it('书签网站图标加载失败时回退到通用书签图标', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [{ id: 'b1', title: 'Example Mail', url: 'https://mail.example.com/' }],
      },
    });
    startBrowser(bridge);
    await settle();
    const wrap = q<HTMLElement>('#bookmarks-bar .bookmark-favicon');
    const img = wrap.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://mail.example.com/favicon.ico');
    img.dispatchEvent(new Event('error'));
    await settle();
    expect(wrap.querySelector('img')).toBeNull();
    expect(wrap.querySelector('svg')).toBeTruthy();
    expect(state.calls.some((call) => call.module === 'ui' && call.method === 'favicon')).toBe(true);
  });

  it('书签站内图标发现成功时使用站点数据图标替换', async () => {
    const faviconData = 'data:image/png;base64,iVBORw0KGgo=';
    const { bridge } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [{ id: 'b1', title: 'Example Mail', url: 'https://mail.example.com/' }],
      },
      faviconData,
    });
    startBrowser(bridge);
    await settle();
    const wrap = q<HTMLElement>('#bookmarks-bar .bookmark-favicon');
    const img = wrap.querySelector('img')!;
    img.dispatchEvent(new Event('error'));
    await settle();
    expect(wrap.querySelector('img')?.getAttribute('src')).toBe(faviconData);
  });

  it('书签图标发现失败后自动重试，成功时替换回图标', async () => {
    const faviconData = 'data:image/png;base64,iVBORw0KGgo=';
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [{ id: 'b1', title: 'Example Mail', url: 'https://mail.example.com/' }],
      },
      faviconResults: [null, faviconData],
    });
    startBrowser(bridge);
    await settle();
    const wrap = q<HTMLElement>('#bookmarks-bar .bookmark-favicon');
    const img = wrap.querySelector('img')!;
    img.dispatchEvent(new Event('error'));
    await settle();
    // 第一次发现落空（例如启动时网络抖动）：先显示通用图标，并保留一次稍后的自动重试。
    expect(wrap.querySelector('svg')).toBeTruthy();
    expect(state.calls.filter((call) => call.module === 'ui' && call.method === 'favicon')).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 1700));
    await settle();
    expect(wrap.querySelector('img')?.getAttribute('src')).toBe(faviconData);
    expect(state.calls.filter((call) => call.module === 'ui' && call.method === 'favicon')).toHaveLength(2);
  });

  it('多选书签拖拽到同文件夹内时按原位置落点排序', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [
          { id: 'b1', title: 'One', url: 'https://one.example/' },
          { id: 'b2', title: 'Two', url: 'https://two.example/' },
          { id: 'b3', title: 'Three', url: 'https://three.example/' },
          { id: 'b4', title: 'Four', url: 'https://four.example/' },
        ],
      },
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    for (const id of ['b1', 'b3']) {
      const box = q<HTMLInputElement>(`.list-row[data-bookmark-id="${id}"] .row-select`);
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    }
    const row1 = q<HTMLElement>('.list-row[data-bookmark-id="b1"]');
    const row4 = q<HTMLElement>('.list-row[data-bookmark-id="b4"]');
    row4.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 300,
      height: 40,
      right: 300,
      bottom: 40,
      toJSON: () => ({}),
    });
    row1.dispatchEvent(new Event('dragstart', { bubbles: true }));
    row4.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 35 }));
    row4.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 35 }));
    await settle();
    const tree = (state as unknown as { tree: { children: Array<{ id: string }> } }).tree;
    expect(tree.children.map((node) => node.id)).toEqual(['b2', 'b4', 'b1', 'b3']);
  });

  it('书签文件夹弹窗逐级展开且父级弹窗保持可见', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [
          {
            id: 'f1',
            title: '资料',
            children: [
              { id: 'b1', title: 'First', url: 'https://first.example/' },
              {
                id: 'f2',
                title: '子目录',
                children: [
                  { id: 'b2', title: 'Deep', url: 'https://deep.example/' },
                  {
                    id: 'f3',
                    title: '更深',
                    children: [{ id: 'b3', title: 'Deeper', url: 'https://deeper.example/' }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    startBrowser(bridge);
    await settle();
    click(q('.bookmark-bar-item.is-folder'));
    const root = q<HTMLElement>('#bookmark-popover');
    expect(root.hidden).toBe(false);
    expect(root.textContent).toContain('First');
    expect(root.textContent).toContain('子目录');
    expect(root.textContent).not.toContain('Deep');

    click(q<HTMLElement>('#bookmark-popover [data-bookmark-id="f2"]'));
    await settle();
    expect(root.hidden).toBe(false);
    expect(root.textContent).toContain('First');
    const level2 = q<HTMLElement>('.bookmark-popover-child');
    expect(level2.hidden).toBe(false);
    expect(level2.textContent).toContain('Deep');
    expect(level2.textContent).toContain('更深');
    expect(level2.textContent).not.toContain('Deeper');

    click(level2.querySelector<HTMLElement>('[data-bookmark-id="f3"]')!);
    await settle();
    const levels = qa<HTMLElement>('.bookmark-popover-child');
    expect(levels.length).toBe(2);
    expect(levels[0]?.hidden).toBe(false);
    expect(levels[0]?.textContent).toContain('Deep');
    expect(levels[1]?.hidden).toBe(false);
    expect(levels[1]?.textContent).toContain('Deeper');
    expect(root.hidden).toBe(false);

    click(levels[1]!.querySelector<HTMLElement>('.bookmark-menu-link')!);
    await settle();
    expect(lastCall(state, 'tabs', 'navigate')?.args[1]).toBe('https://deeper.example/');
    expect(root.hidden).toBe(true);
    expect(qa('.bookmark-popover-child').length).toBe(0);

    click(q('.bookmark-bar-item.is-folder'));
    click(q<HTMLElement>('#bookmark-popover [data-bookmark-id="f2"]'));
    expect(qa('.bookmark-popover-child').length).toBe(1);
    click(q('#content'));
    expect(root.hidden).toBe(true);
    expect(qa('.bookmark-popover-child').length).toBe(0);
  });

  it('书签栏放不下时收起尾部书签并显示更多菜单', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [
          { id: 'b1', title: 'One', url: 'https://one.example/' },
          { id: 'b2', title: 'Two', url: 'https://two.example/' },
          { id: 'b3', title: 'Three', url: 'https://three.example/' },
          {
            id: 'f1',
            title: '资料',
            children: [{ id: 'b4', title: 'Four', url: 'https://four.example/' }],
          },
        ],
      },
    });
    startBrowser(bridge);
    await settle();
    const bar = q<HTMLElement>('#bookmarks-bar');
    Object.defineProperty(bar, 'clientWidth', { configurable: true, value: 160 });
    for (const item of qa<HTMLElement>('#bookmarks-bar .bookmark-bar-item')) {
      item.getBoundingClientRect = () => ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        width: 80,
        height: 24,
        right: 80,
        bottom: 24,
        toJSON: () => ({}),
      });
    }
    const overflow = q<HTMLButtonElement>('#bookmarks-bar .bookmarks-overflow-btn');
    overflow.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 24,
      height: 24,
      right: 24,
      bottom: 24,
      toJSON: () => ({}),
    });
    window.dispatchEvent(new Event('resize'));
    const items = qa<HTMLElement>('#bookmarks-bar .bookmark-bar-item');
    expect(items[0]?.hidden).toBe(false);
    expect(items.slice(1).every((item) => item.hidden)).toBe(true);
    expect(overflow.hidden).toBe(false);
    click(overflow);
    expect(q<HTMLElement>('#bookmark-popover').hidden).toBe(false);
    expect(q('#bookmark-popover').textContent).toContain('Two');
    expect(q('#bookmark-popover').textContent).toContain('Three');

    const folder = q<HTMLElement>('#bookmark-popover [data-bookmark-id="f1"]');
    click(folder);
    await settle();
    expect(q<HTMLElement>('#bookmark-popover').hidden).toBe(false);
    expect(q('#bookmark-popover').textContent).toContain('Two');
    expect(q('#bookmark-popover').textContent).toContain('Three');
    const child = q<HTMLElement>('.bookmark-popover-child');
    expect(child.hidden).toBe(false);
    expect(child.textContent).toContain('资料');
    expect(child.textContent).toContain('Four');

    const two = q<HTMLElement>('#bookmark-popover [data-bookmark-id="b2"]');
    const three = q<HTMLElement>('#bookmark-popover [data-bookmark-id="b3"]');
    expect(two.getAttribute('draggable')).toBe('true');
    three.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 280,
      height: 24,
      right: 280,
      bottom: 24,
      toJSON: () => ({}),
    });
    two.dispatchEvent(new Event('dragstart', { bubbles: true }));
    three.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 20 }));
    expect(three.classList.contains('is-drop-after')).toBe(true);
    three.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 20 }));
    await settle();
    expect(lastCall(state, 'bookmarks', 'move')?.args).toEqual(['b2', 'root', 2]);
    expect(q<HTMLElement>('#bookmark-popover').hidden).toBe(false);
  });

  it('标签栏溢出时使用渐隐状态并在滚动到底时取消', async () => {
    const { bridge } = createMockBridge({
      tabs: [
        { id: 'u1', url: 'https://one.example/', title: 'One', owner: 'user' },
        { id: 'u2', url: 'https://two.example/', title: 'Two', owner: 'user' },
      ],
      activeTabId: 'u1',
    });
    startBrowser(bridge);
    await settle();
    const tabs = q<HTMLElement>('#user-tabs');
    Object.defineProperty(tabs, 'scrollWidth', { configurable: true, value: 600 });
    Object.defineProperty(tabs, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(tabs, 'scrollLeft', { configurable: true, writable: true, value: 0 });
    tabs.dispatchEvent(new Event('scroll'));
    expect(tabs.classList.contains('has-overflow')).toBe(true);
    expect(tabs.classList.contains('is-scroll-end')).toBe(false);
    tabs.scrollLeft = 300;
    tabs.dispatchEvent(new Event('scroll'));
    expect(tabs.classList.contains('is-scroll-end')).toBe(true);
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
    expect(lastCall(state, 'history', 'search')?.args).toEqual(['', 50, 0]);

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

  it('历史记录按分页显示，上一页下一页切换', async () => {
    const entries = Array.from({ length: 120 }, (_, index) => ({
      url: `https://p${index}.example/`,
      title: `Page ${index}`,
      visitCount: 1,
      lastVisitAt: 1767225600000 - index * 1000,
    }));
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      history: entries,
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="history"]'));
    await settle();
    expect(qa('.history-results tbody tr').length).toBe(50);
    expect(q('.pager-status').textContent).toBe('第 1 / 3 页 · 共 120 条');
    expect(lastCall(state, 'history', 'search')?.args).toEqual(['', 50, 0]);
    click(q('.pager-next'));
    await settle();
    expect(lastCall(state, 'history', 'search')?.args).toEqual(['', 50, 50]);
    expect(q('.pager-status').textContent).toBe('第 2 / 3 页 · 共 120 条');
    click(q('.pager-next'));
    await settle();
    expect(qa('.history-results tbody tr').length).toBe(20);
    expect(q('.pager-status').textContent).toBe('第 3 / 3 页 · 共 120 条');
    expect(q<HTMLButtonElement>('.pager-next').disabled).toBe(true);
    click(q('.pager-prev'));
    await settle();
    expect(q('.pager-status').textContent).toBe('第 2 / 3 页 · 共 120 条');
  });

  it('书签管理只对文件夹内容分页，文件夹树完整显示', async () => {
    const children = Array.from({ length: 60 }, (_, index) => ({
      id: `b${index}`,
      title: `Item ${index}`,
      url: `https://i${index}.example/`,
    }));
    const extraFolders = Array.from({ length: 60 }, (_, index) => ({
      id: `f-extra-${index}`,
      title: `Folder ${index}`,
      children: [],
    }));
    const { bridge } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      tree: {
        id: 'root',
        title: '书签',
        children: [{ id: 'f1', title: 'Big', children }, ...extraFolders],
      },
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="bookmarks"]'));
    await settle();
    expect(qa('.folder-tree-item').length).toBe(62);
    expect(document.querySelector('.folder-tree .pager')).toBeNull();
    click(q('.folder-tree-item[data-folder-id="f1"]'));
    await settle();
    expect(qa('.folder-list .list-row').length).toBe(50);
    expect(q('.folder-list .pager-status').textContent).toBe('第 1 / 2 页 · 共 60 条');
    click(q('.folder-list .pager-next'));
    await settle();
    expect(qa('.folder-list .list-row').length).toBe(10);
    expect(q('.folder-list .pager-status').textContent).toBe('第 2 / 2 页 · 共 60 条');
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

  it('Cookie 管理页可从 Firefox 一键导入并管理登录状态', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="cookies"]'));
    await settle();
    expect(called(state, 'cookies', 'status')).toBe(true);
    expect(called(state, 'cookies', 'list')).toBe(true);
    const cookieCard = q('.cookie-card');
    expect(cookieCard.textContent).toContain('persist:zcode-embedded-browser');

    const actionButton = (label: string) =>
      qa<HTMLButtonElement>('.cookie-actions .btn').find((node) => node.textContent?.trim() === label);
    const importButton = actionButton('从 Firefox 导入登录状态');
    expect(importButton).toBeTruthy();
    if (importButton) click(importButton);
    await settle();
    expect(called(state, 'cookies', 'importFirefox')).toBe(true);
    expect(q('.cookie-card').textContent).toContain('共 2 条凭据');
    expect(q('.cookie-card').textContent).toContain('example.com');

    const removeButton = qa<HTMLButtonElement>('.cookie-site-row .btn').find(
      (node) => node.textContent?.trim() === '退出',
    );
    expect(removeButton).toBeTruthy();
    if (removeButton) click(removeButton);
    await settle();
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(lastCall(state, 'cookies', 'removeSite')?.args[0]).toBe('example.com');
    expect(q('.cookie-card').textContent).toContain('共 0 条凭据');

    const backupButton = actionButton('备份');
    expect(backupButton).toBeTruthy();
    if (backupButton) click(backupButton);
    await settle();
    expect(called(state, 'cookies', 'backup')).toBe(true);
    expect(q('.cookie-card').textContent).toContain('备份 1 份');
    expect(lastCall(state, 'cookies', 'backup')?.args).toEqual(['手动备份', 'default']);
    const restoreButton = qa<HTMLButtonElement>('[data-cookie-backups] .btn').find(
      (node) => node.textContent?.trim() === '恢复',
    );
    expect(restoreButton).toBeTruthy();
    if (restoreButton) click(restoreButton);
    await settle();
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(called(state, 'cookies', 'restoreBackup')).toBe(true);

    const undoButton = actionButton('回滚最近备份');
    expect(undoButton).toBeTruthy();
    if (undoButton) click(undoButton);
    await settle();
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(called(state, 'cookies', 'undo')).toBe(true);

    const deleteBackupButton = qa<HTMLButtonElement>('[data-cookie-backups] .btn').find(
      (node) => node.textContent?.trim() === '删除',
    );
    expect(deleteBackupButton).toBeTruthy();
    if (deleteBackupButton) click(deleteBackupButton);
    await settle();
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    expect(q('.modal-dialog').textContent).toContain('删除后无法恢复');
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(lastCall(state, 'cookies', 'deleteBackup')?.args[0]).toBe('/tmp/backup-1');
    expect(q('.cookie-card').textContent).not.toContain('备份 1 份');
    expect(qa('[data-cookie-backups]').length).toBe(0);

    const clearButton = actionButton('清空全部登录');
    expect(clearButton).toBeTruthy();
    if (clearButton) click(clearButton);
    await settle();
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(called(state, 'cookies', 'clearAll')).toBe(true);
  });

  it('菜单可执行能力提供的页面导出动作', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      capabilities: [
        {
          id: 'save-single-html',
          version: '1.0.0',
          name: '保存为单个 HTML',
          app: { id: 'browser' },
          enabled: true,
          status: 'active',
          permissions: ['page-fetch', 'downloads'],
          actions: [{ id: 'save', label: '保存为单个 HTML' }],
        },
        {
          id: 'long-screenshot',
          version: '1.0.0',
          name: '导出页面长截图',
          app: { id: 'browser' },
          enabled: true,
          status: 'active',
          permissions: ['page-capture', 'downloads'],
          actions: [{ id: 'capture', label: '导出页面长截图' }],
        },
      ],
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    expect(q('#menu-capability-actions').textContent).toContain('保存为单个 HTML');
    expect(q<HTMLElement>('#menu-capability-section').hidden).toBe(false);
    expect(q('#menu-capability-actions').classList.contains('menu-grid')).toBe(true);
    expect(q<HTMLElement>('#menu-capability-gap').hidden).toBe(false);
    expect(q('#menu-builtin-actions').classList.contains('menu-grid')).toBe(true);
    expect(q('#menu-builtin-actions').children).toHaveLength(8);
    expect(Array.from(q('#menu-popover').children).map((node) => node.id)).toEqual([
      'menu-capability-section',
      'menu-capability-gap',
      'menu-builtin-actions',
    ]);
    click(q('#menu-popover [data-capability-action="save"]'));
    await settle();
    expect(lastCall(state, 'capabilities', 'execute')?.args).toEqual([
      'save-single-html',
      'save',
      { source: 'menu' },
    ]);
    expect(q<HTMLElement>('#menu-popover').hidden).toBe(true);
    expect(q('#toast').textContent).toContain('已保存为单个 HTML');

    click(q('#menu-btn'));
    click(q('#menu-popover [data-capability-action="capture"]'));
    await settle();
    expect(lastCall(state, 'capabilities', 'execute')?.args).toEqual([
      'long-screenshot',
      'capture',
      { source: 'menu' },
    ]);
    expect(q('#toast').textContent).toContain('800×1600');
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

describe('能力界面槽位', () => {
  it('页面右键菜单按点击目标给出内置项与能力贡献项，点击时带来源触发动作', async () => {
    const { bridge, state, emitPageMenu } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://shop.example/item', title: 'Item', owner: 'user' }],
      activeTabId: 'u1',
      capabilities: [
        {
          id: 'link-grab',
          version: '1.0.0',
          name: '链接抓取',
          app: { id: 'browser' },
          enabled: true,
          status: 'active',
          permissions: ['downloads-handoff'],
          contextMenus: [
            {
              id: 'grab-link',
              label: '用 Motrix 下载链接',
              contexts: ['link'],
              action: 'grab',
              documentUrlPatterns: ['https://shop.example/*'],
            },
            {
              id: 'grab-image',
              label: '用 Motrix 下载图片',
              contexts: ['image'],
              action: 'grab',
              documentUrlPatterns: ['*://*/*'],
            },
            {
              id: 'other-site',
              label: '仅其他站点',
              contexts: ['link'],
              action: 'grab',
              documentUrlPatterns: ['https://other.example/*'],
            },
          ],
        },
        {
          id: 'disabled-cap',
          version: '1.0.0',
          name: '停用能力',
          app: { id: 'browser' },
          enabled: false,
          status: 'disabled',
          permissions: [],
          contextMenus: [{ id: 'off', label: '停用项', contexts: ['page'], action: 'x' }],
        },
      ],
    });
    startBrowser(bridge);
    await settle();

    const webview = q<HTMLElement>('webview');
    webview.getBoundingClientRect = () => ({
      x: 12,
      y: 76,
      top: 76,
      left: 12,
      width: 900,
      height: 600,
      right: 912,
      bottom: 676,
      toJSON: () => ({}),
    });
    const menu = q<HTMLElement>('#page-menu');
    const labels = () => Array.from(menu.querySelectorAll('.page-menu-item')).map((node) => node.textContent);
    emitPageMenu({
      tabId: 'u1',
      webContentsId: 81,
      x: 20,
      y: 30,
      contextType: 'link',
      pageUrl: 'https://shop.example/item',
      frameUrl: '',
      linkUrl: 'https://cdn.example/file.zip',
      linkText: 'file.zip',
      srcUrl: '',
      mediaType: '',
      selectionText: '',
      isEditable: false,
    });
    await settle();
    expect(menu.hidden).toBe(false);
    expect(labels()).toEqual([
      '在新标签页打开链接',
      '选择账号配置打开',
      '复制链接地址',
      '用 Motrix 下载链接',
      '后退',
      '前进',
      '重新加载',
    ]);
    expect(menu.style.left).toBe('20px');
    expect(menu.style.top).toBe('30px');

    const capabilityItem = Array.from(menu.querySelectorAll<HTMLButtonElement>('.page-menu-item')).find(
      (node) => node.textContent?.trim() === '用 Motrix 下载链接',
    );
    expect(capabilityItem).toBeTruthy();
    if (capabilityItem) click(capabilityItem);
    await settle();
    expect(menu.hidden).toBe(true);
    expect(lastCall(state, 'capabilities', 'execute')?.args).toEqual([
      'link-grab',
      'grab',
      {
        source: 'context-menu',
        id: 'grab-link',
        context: {
          contextType: 'link',
          pageUrl: 'https://shop.example/item',
          frameUrl: '',
          linkUrl: 'https://cdn.example/file.zip',
          linkText: 'file.zip',
          srcUrl: '',
          mediaType: '',
          selectionText: '',
          x: 20,
          y: 30,
        },
      },
    ]);

    emitPageMenu({
      tabId: 'u1',
      webContentsId: 81,
      x: 8,
      y: 9,
      contextType: 'image',
      pageUrl: 'https://shop.example/item',
      frameUrl: '',
      linkUrl: '',
      linkText: '',
      srcUrl: 'https://cdn.example/a.png',
      mediaType: 'image',
      selectionText: '',
      isEditable: false,
    });
    await settle();
    expect(labels()).toEqual([
      '在新标签页打开图片',
      '复制图片',
      '复制图片地址',
      '用 Motrix 下载图片',
      '后退',
      '前进',
      '重新加载',
    ]);
    const copyImage = Array.from(menu.querySelectorAll<HTMLButtonElement>('.page-menu-item')).find(
      (node) => node.textContent === '复制图片',
    );
    if (copyImage) click(copyImage);
    await settle();
    expect(lastCall(state, 'tabs', 'pageCommand')?.args).toEqual(['u1', 'copy']);

    emitPageMenu({
      tabId: 'u1',
      webContentsId: 81,
      x: 1,
      y: 1,
      contextType: 'page',
      pageUrl: 'https://shop.example/item',
      frameUrl: '',
      linkUrl: '',
      linkText: '',
      srcUrl: '',
      mediaType: '',
      selectionText: '',
      isEditable: true,
    });
    await settle();
    expect(labels()).toEqual(['剪切', '复制', '粘贴', '全选', '后退', '前进', '重新加载']);

    keydown('Escape');
    expect(menu.hidden).toBe(true);
  });

  it('地址栏工具栏按页面匹配渲染能力按钮，支持隐藏、恢复与状态事件', async () => {
    const { bridge, state, emitCapabilityUi } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://www.bilibili.com/video/BV1', title: 'B', owner: 'user' }],
      activeTabId: 'u1',
      capabilities: [
        {
          id: 'dark-mode',
          version: '1.0.0',
          name: '深色模式',
          app: { id: 'browser' },
          enabled: true,
          status: 'active',
          permissions: ['storage'],
          toolbar: [
            {
              id: 'toggle',
              label: '深色模式',
              action: 'toggle',
              documentUrlPatterns: ['*://*.bilibili.com/*'],
              icon: 'data:image/svg+xml;base64,PHN2Zy8+',
            },
            {
              id: 'always',
              label: '始终深色',
              action: 'always',
              documentUrlPatterns: ['https://example.com/*'],
            },
            { id: 'optin', label: '默认隐藏', action: 'opt', defaultVisible: false },
          ],
        },
      ],
    });
    startBrowser(bridge);
    await settle();
    const toolbar = q<HTMLElement>('#cap-toolbar');
    expect(toolbar.children.length).toBe(1);
    const button = toolbar.querySelector<HTMLButtonElement>('.cap-toolbar-btn')!;
    expect(button.getAttribute('title')).toBe('深色模式');
    expect(button.querySelector('img.cap-toolbar-icon')?.getAttribute('src')).toBe(
      'data:image/svg+xml;base64,PHN2Zy8+',
    );

    click(button);
    await settle();
    expect(lastCall(state, 'capabilities', 'execute')?.args).toEqual([
      'dark-mode',
      'toggle',
      { source: 'toolbar', id: 'toggle' },
    ]);

    emitCapabilityUi({
      capabilityId: 'dark-mode',
      buttonId: 'toggle',
      state: { active: true, badge: '开', title: '深色模式：已开启' },
    });
    await settle();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.classList.contains('is-active')).toBe(true);
    expect(button.querySelector('.cap-toolbar-badge')?.textContent).toBe('开');
    expect(button.getAttribute('title')).toBe('深色模式：已开启');

    button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const hide = q<HTMLButtonElement>('#page-menu .page-menu-item');
    expect(hide.textContent).toBe('隐藏「深色模式」');
    click(hide);
    await settle();
    expect(toolbar.children.length).toBe(0);

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="capabilities"]'));
    await settle();
    const card = q('.capability-card[data-capability-id="dark-mode"]');
    const toggles = Array.from(
      card.querySelectorAll<HTMLInputElement>('.cap-settings input[type="checkbox"]'),
    );
    expect(toggles.map((node) => node.getAttribute('aria-label'))).toEqual([
      '深色模式 在工具栏显示',
      '始终深色 在工具栏显示',
      '默认隐藏 在工具栏显示',
    ]);
    expect(toggles.map((node) => node.checked)).toEqual([false, true, false]);
    toggles[0]!.checked = true;
    toggles[0]!.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    click(q('#user-tabs [data-tab-id="u1"]'));
    await settle();
    expect(q('#cap-toolbar').children.length).toBe(1);
  });

  it('能力卡片渲染设置表单与密钥输入，改动写入主进程且密钥只写不读', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://example.com/', title: 'E', owner: 'user' }],
      activeTabId: 'u1',
      capabilities: [
        {
          id: 'translate',
          version: '1.0.0',
          name: '网页翻译',
          app: { id: 'browser' },
          enabled: true,
          status: 'active',
          permissions: ['ai', 'storage'],
          settings: [
            {
              key: 'engine',
              type: 'ai-channel',
              label: '翻译渠道',
              description: '翻译请求发往所选渠道',
              default: '',
            },
            { key: 'bilingual', type: 'boolean', label: '双语对照', default: false },
            { key: 'maxBatch', type: 'number', label: '每批段落', default: 24, min: 1, max: 200, step: 1 },
            {
              key: 'mode',
              type: 'select',
              label: '模式',
              default: 'replace',
              options: [
                { value: 'replace', label: '原位替换' },
                { value: 'dual', label: '双语' },
              ],
            },
            { key: 'style', type: 'string', label: '样式', default: 'plain' },
          ],
          secrets: [{ key: 'apiKey', label: '自定义 API Key', description: '留空使用内置渠道', set: false }],
        },
      ],
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="capabilities"]'));
    await settle();
    const card = q('.capability-card[data-capability-id="translate"]');
    expect(card.textContent).toContain('翻译渠道');
    expect(card.textContent).toContain('自定义 API Key');

    const bilingual = q<HTMLInputElement>(
      '.capability-card[data-capability-id="translate"] input[aria-label="双语对照"]',
    );
    bilingual.checked = true;
    bilingual.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(lastCall(state, 'capabilities', 'setSetting')?.args).toEqual(['translate', 'bilingual', true]);

    const maxBatch = q<HTMLInputElement>(
      '.capability-card[data-capability-id="translate"] input[aria-label="每批段落"]',
    );
    setInput(maxBatch, '48');
    maxBatch.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(lastCall(state, 'capabilities', 'setSetting')?.args).toEqual(['translate', 'maxBatch', 48]);

    const mode = q<HTMLSelectElement>(
      '.capability-card[data-capability-id="translate"] select[aria-label="模式"]',
    );
    expect(Array.from(mode.options).map((option) => option.value)).toEqual(['', 'replace', 'dual']);
    mode.value = 'dual';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(lastCall(state, 'capabilities', 'setSetting')?.args).toEqual(['translate', 'mode', 'dual']);

    const batchRow = Array.from(card.querySelectorAll<HTMLElement>('.cap-setting-row')).find((row) =>
      row.textContent?.includes('每批段落'),
    );
    const reset = batchRow
      ? Array.from(batchRow.querySelectorAll<HTMLButtonElement>('button')).find(
          (node) => node.textContent === '恢复默认',
        )
      : undefined;
    expect(reset?.disabled).toBe(false);
    if (reset) click(reset);
    await settle();
    expect(lastCall(state, 'capabilities', 'setSetting')?.args).toEqual(['translate', 'maxBatch', null]);

    const secretInput = q<HTMLInputElement>(
      '.capability-card[data-capability-id="translate"] input[type="password"]',
    );
    expect(secretInput.value).toBe('');
    setInput(secretInput, 'sk-test-123');
    const secretButtons = () =>
      Array.from(
        q('.capability-card[data-capability-id="translate"]').querySelectorAll<HTMLButtonElement>(
          '.cap-secret-row .btn',
        ),
      );
    const saveSecret = secretButtons().find((node) => node.textContent === '保存');
    if (saveSecret) click(saveSecret);
    await settle();
    expect(lastCall(state, 'capabilities', 'setSecret')?.args).toEqual([
      'translate',
      'apiKey',
      'sk-test-123',
    ]);
    expect(secretInput.value).toBe('');
    expect(secretInput.getAttribute('placeholder')).toBe('已设置，留空保持不变');

    const clearSecret = secretButtons().find((node) => node.textContent === '清除');
    expect(clearSecret?.disabled).toBe(false);
    if (clearSecret) click(clearSecret);
    await settle();
    expect(lastCall(state, 'capabilities', 'clearSecret')?.args).toEqual(['translate', 'apiKey']);
    expect(secretInput.getAttribute('placeholder')).toBe('尚未设置');
  });

  it('地址栏整页翻译按钮切换状态，选区右键菜单调用翻译', async () => {
    const { bridge, state, emitTranslateState, emitPageMenu } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://example.com/a', title: 'A', owner: 'user' }],
      activeTabId: 'u1',
    });
    startBrowser(bridge);
    await settle();

    const button = q<HTMLButtonElement>('#translate-btn');
    expect(button.disabled).toBe(false);
    expect(button.classList.contains('is-active')).toBe(false);
    click(button);
    await settle();
    expect(lastCall(state, 'tabs', 'translatePage')?.args).toEqual(['u1', true]);
    expect(button.classList.contains('is-translating')).toBe(true);
    expect(button.title).toBe('正在翻译页面…');

    emitTranslateState({ tabId: 'u1', state: 'translated', progress: 2, total: 2 });
    await settle();
    expect(button.classList.contains('is-active')).toBe(true);
    expect(button.classList.contains('is-translating')).toBe(false);
    expect(button.title).toBe('显示原文');

    click(button);
    await settle();
    expect(lastCall(state, 'tabs', 'translatePage')?.args).toEqual(['u1', false]);

    emitTranslateState({ tabId: 'u1', state: 'error', error: '模型不可用' });
    await settle();
    expect(button.classList.contains('is-error')).toBe(true);
    expect(q('#toast').textContent).toBe('翻译失败：模型不可用');

    emitPageMenu({
      tabId: 'u1',
      webContentsId: 1,
      x: 10,
      y: 10,
      contextType: 'selection',
      pageUrl: 'https://example.com/a',
      frameUrl: '',
      linkUrl: '',
      linkText: '',
      srcUrl: '',
      mediaType: '',
      selectionText: 'Highlighted text',
      isEditable: false,
    });
    await settle();
    const translateItem = Array.from(q('#page-menu').querySelectorAll('.page-menu-item')).find(
      (node) => node.textContent === '翻译所选内容',
    );
    expect(translateItem).toBeTruthy();
    click(translateItem!);
    await settle();
    expect(lastCall(state, 'tabs', 'translateSelection')?.args).toEqual(['u1']);
  });
  it('默认配置的自定义颜色同步到地址栏配置徽章与站点图标', async () => {
    const { bridge } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      profiles: [{ id: 'default', name: '默认配置', color: '#747474' }],
    });
    startBrowser(bridge);
    await settle();
    const chip = q<HTMLButtonElement>('#profile-chip');
    expect(chip.style.getPropertyValue('--profile-color')).toBe('#747474');
    expect(q('.site-indicator')).toBeTruthy();
  });
  it('地址栏显示账号配置，链接与书签右键经同一配置弹窗选择并打开', async () => {
    const { bridge, state, emitPageMenu } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user', profileId: 'p-1' }],
      activeTabId: 'u1',
      profiles: [
        { id: 'p-1', name: '工作', color: '#46bf72' },
        { id: 'p-2', name: '个人', color: '#ff5c5c' },
      ],
      profileMatches: ['default', 'p-1'],
      tree: {
        id: 'root',
        title: '书签',
        children: [{ id: 'b1', title: 'Example', url: 'https://bookmark.example/page' }],
      },
    });
    startBrowser(bridge);
    await settle();
    const chip = q<HTMLButtonElement>('#profile-chip');
    expect(chip.textContent).toContain('工作');
    expect(chip.dataset.profileId).toBe('p-1');

    emitPageMenu({
      tabId: 'u1',
      webContentsId: 81,
      x: 20,
      y: 30,
      contextType: 'link',
      pageUrl: 'https://start.example/',
      frameUrl: '',
      linkUrl: 'https://cdn.example/file.zip',
      linkText: 'file.zip',
      srcUrl: '',
      mediaType: '',
      selectionText: '',
      isEditable: false,
    });
    await settle();
    const linkMenu = qa<HTMLButtonElement>('#page-menu .page-menu-item').find(
      (node) => node.textContent?.trim() === '选择账号配置打开',
    );
    expect(linkMenu).toBeTruthy();
    if (linkMenu) click(linkMenu);
    await settle();
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    expect(q('.modal-dialog').textContent).toContain('选择账号配置打开链接');
    const pickerItems = qa<HTMLButtonElement>('.profile-picker-item');
    expect(pickerItems.map((node) => node.dataset.profileId)).toEqual(['default', 'p-1', 'p-2']);
    expect(q('.profile-picker-item[data-profile-id="default"]').textContent).toContain('此站点有 Cookie');
    expect(q('.profile-picker-item[data-profile-id="p-1"]').textContent).toContain('此站点有 Cookie');
    expect(q('.profile-picker-item[data-profile-id="p-2"]').textContent).not.toContain('此站点有 Cookie');
    click(q('.profile-picker-item[data-profile-id="p-1"]'));
    await settle();
    expect(q<HTMLElement>('#modal-root').hidden).toBe(true);
    expect(lastCall(state, 'tabs', 'create')?.args[0]).toEqual({
      url: 'https://cdn.example/file.zip',
      activate: true,
      profileId: 'p-1',
    });

    const bookmarkButton = q<HTMLElement>('.bookmark-bar-item');
    bookmarkButton.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 15, clientY: 20 }),
    );
    await settle();
    const bookmarkMenu = qa<HTMLButtonElement>('#page-menu .page-menu-item').find(
      (node) => node.textContent?.trim() === '选择账号配置打开',
    );
    expect(bookmarkMenu).toBeTruthy();
    if (bookmarkMenu) click(bookmarkMenu);
    await settle();
    expect(q('.modal-dialog').textContent).toContain('选择账号配置打开书签');
    click(q('.profile-picker-item[data-profile-id="default"]'));
    await settle();
    expect(lastCall(state, 'tabs', 'create')?.args[0]).toEqual({
      url: 'https://bookmark.example/page',
      activate: true,
      profileId: 'default',
    });

    click(q('#profile-chip'));
    await settle();
    expect(q('.modal-dialog').textContent).toContain('切换账号配置');
    const activeBeforeSwitch = state.activeTabId;
    click(q('.profile-picker-item[data-profile-id="p-2"]'));
    await settle();
    expect(lastCall(state, 'tabs', 'setProfile')?.args).toEqual([activeBeforeSwitch, 'p-2']);
    expect(q<HTMLButtonElement>('#profile-chip').textContent).toContain('个人');
  });

  it('新标签页打开保存了多套账号的站点时弹出配置选择', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: '', title: '新标签页', owner: 'user', profileId: 'default' }],
      activeTabId: 'u1',
      profiles: [{ id: 'p-2', name: '小号', color: '#7b5ce5' }],
      profileMatches: ['default', 'p-2'],
    });
    startBrowser(bridge);
    await settle();
    setInput(q<HTMLInputElement>('.newtab-search-input'), 'https://site.example/login');
    submitForm(q<HTMLFormElement>('.newtab-search'));
    await settle();
    expect(q<HTMLElement>('#modal-root').hidden).toBe(false);
    expect(q('.modal-dialog').textContent).toContain('选择账号配置');
    expect(qa('.profile-picker-item').map((node) => (node as HTMLElement).dataset.profileId)).toEqual([
      'default',
      'p-2',
    ]);
    click(q('.profile-picker-item[data-profile-id="p-2"]'));
    await settle();
    expect(lastCall(state, 'tabs', 'setProfile')?.args).toEqual(['u1', 'p-2']);
    expect(lastCall(state, 'tabs', 'navigate')?.args).toEqual(['u1', 'https://site.example/login']);
  });

  it('设置页管理账号配置，Cookie 管理页按配置增删改与导入导出', async () => {
    const { bridge, state } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://start.example/', title: 'Start', owner: 'user' }],
      activeTabId: 'u1',
      profiles: [{ id: 'p-2', name: '工作', color: '#46bf72' }],
      cookies: [
        {
          domain: '.example.com',
          name: 'sid',
          value: 'abc',
          path: '/',
          secure: true,
          httpOnly: true,
          sameSite: 'lax',
        },
      ],
    });
    startBrowser(bridge);
    await settle();
    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="about"]'));
    await settle();
    expect(q('[data-profile-card]').textContent).toContain('默认配置');
    expect(q('[data-profile-card]').textContent).toContain('工作');

    click(q('[data-testid="profile-create"]'));
    await settle();
    setInput(q<HTMLInputElement>('[data-profile-field="name"]'), '购物');
    const colorInput = q<HTMLInputElement>('.color-swatch-input[value="#7b5ce5"]');
    colorInput.checked = true;
    colorInput.dispatchEvent(new Event('change', { bubbles: true }));
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'profiles', 'create')?.args[0]).toEqual({
      name: '购物',
      color: '#7b5ce5',
    });
    expect(q('[data-profile-card]').textContent).toContain('购物');

    const createdRow = qa<HTMLElement>('.profile-row').find((row) => row.textContent?.includes('购物'));
    const createdId = createdRow?.dataset.profileRow || '';
    const renameBtn = Array.from(createdRow?.querySelectorAll<HTMLButtonElement>('.btn') || []).find(
      (node) => node.textContent?.trim() === '重命名',
    );
    if (renameBtn) click(renameBtn);
    await settle();
    setInput(q<HTMLInputElement>('[data-profile-field="name"]'), '购物账号');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'profiles', 'rename')?.args).toEqual([createdId, '购物账号']);

    const recoloredRow = qa<HTMLElement>('.profile-row').find((row) => row.textContent?.includes('购物账号'));
    const colorBtn = Array.from(recoloredRow?.querySelectorAll<HTMLButtonElement>('.btn') || []).find(
      (node) => node.textContent?.trim() === '改色',
    );
    if (colorBtn) click(colorBtn);
    await settle();
    const nextColor = q<HTMLInputElement>('.color-swatch-input[value="#ff5c5c"]');
    nextColor.checked = true;
    nextColor.dispatchEvent(new Event('change', { bubbles: true }));
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'profiles', 'setColor')?.args).toEqual([createdId, '#ff5c5c']);

    const deleteRow = qa<HTMLElement>('.profile-row').find((row) => row.textContent?.includes('购物账号'));
    const deleteBtn = Array.from(deleteRow?.querySelectorAll<HTMLButtonElement>('.btn') || []).find(
      (node) => node.textContent?.trim() === '删除',
    );
    if (deleteBtn) click(deleteBtn);
    await settle();
    expect(q('.modal-dialog').textContent).toContain('登录数据');
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(lastCall(state, 'profiles', 'remove')?.args[0]).toBe(createdId);

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="cookies"]'));
    await settle();
    const card = q<HTMLElement>('.cookie-card');
    expect(card.dataset.cookieProfile).toBe('default');
    expect(card.textContent).toContain('example.com');
    expect(qa('.cookie-item-row').length).toBe(1);
    expect(q('[data-cookie-profile-option="p-2"]')).toBeTruthy();
    click(q('[data-cookie-profile-option="p-2"]'));
    await settle();
    expect(lastCall(state, 'cookies', 'status')?.args[0]).toBe('p-2');
    expect(q('.cookie-card').textContent).toContain('当前配置没有 Cookie');

    const addButton = qa<HTMLButtonElement>('.page-actions .btn').find(
      (node) => node.textContent?.trim() === '新增 Cookie',
    );
    expect(addButton).toBeTruthy();
    if (addButton) click(addButton);
    await settle();
    setInput(q<HTMLInputElement>('[data-cookie-field="domain"]'), '.example.org');
    setInput(q<HTMLInputElement>('[data-cookie-field="name"]'), 'token');
    setInput(q<HTMLInputElement>('[data-cookie-field="value"]'), 'xyz');
    q<HTMLInputElement>('[data-cookie-field="secure"]').checked = true;
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    const addedCookie = lastCall(state, 'cookies', 'add');
    expect(addedCookie?.args[1]).toBe('p-2');
    expect(addedCookie?.args[0]).toMatchObject({
      domain: '.example.org',
      name: 'token',
      value: 'xyz',
      secure: true,
    });
    expect(qa('.cookie-item-row').length).toBe(1);
    expect(q('.cookie-item-row').textContent).toContain('token');

    const editButton = qa<HTMLButtonElement>('.cookie-item-row .btn').find(
      (node) => node.textContent?.trim() === '编辑',
    );
    if (editButton) click(editButton);
    await settle();
    setInput(q<HTMLInputElement>('[data-cookie-field="value"]'), 'xyz2');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    const updatedCookie = lastCall(state, 'cookies', 'update');
    expect(updatedCookie?.args[0]).toMatchObject({ domain: '.example.org', name: 'token' });
    expect(updatedCookie?.args[1]).toMatchObject({ value: 'xyz2' });
    expect(updatedCookie?.args[2]).toBe('p-2');
    expect(q('.cookie-item-row').textContent).toContain('xyz2');

    const deleteCookieButton = qa<HTMLButtonElement>('.cookie-item-row .btn').find(
      (node) => node.textContent?.trim() === '删除',
    );
    if (deleteCookieButton) click(deleteCookieButton);
    await settle();
    click(q('.modal-footer .btn-danger-solid'));
    await settle();
    expect(lastCall(state, 'cookies', 'remove')?.args[0]).toMatchObject({
      domain: '.example.org',
      name: 'token',
    });
    expect(lastCall(state, 'cookies', 'remove')?.args[1]).toBe('p-2');
    expect(qa('.cookie-item-row').length).toBe(0);

    const exportJsonButton = qa<HTMLButtonElement>('.cookie-actions .btn').find(
      (node) => node.textContent?.trim() === '导出 JSON',
    );
    if (exportJsonButton) click(exportJsonButton);
    await settle();
    expect(lastCall(state, 'cookies', 'exportJson')?.args[0]).toBe('p-2');

    const importInput = q<HTMLInputElement>('#cookie-import-file');
    Object.defineProperty(importInput, 'files', {
      configurable: true,
      value: [
        {
          text: () =>
            Promise.resolve('# Netscape HTTP Cookie File\n.example.net\tTRUE\t/\tFALSE\t0\tsession\tvalue\n'),
        },
      ],
    });
    importInput.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    const importCall = lastCall(state, 'cookies', 'importFile');
    expect(importCall?.args[0]).toContain('.example.net');
    expect(importCall?.args[1]).toBe('p-2');
  });

  it('配置列表不可用时不会把非默认配置标签页加载进共享分区，会话标签禁用配置切换', async () => {
    const failedBridge = createMockBridge({
      tabs: [
        {
          id: 'u1',
          url: 'https://private.example/',
          title: 'Private',
          owner: 'user',
          profileId: 'p-2',
        },
      ],
      activeTabId: 'u1',
      profiles: [{ id: 'p-2', name: '工作', color: '#46bf72' }],
    });
    failedBridge.bridge.profiles.list = () => Promise.reject(new Error('profiles down'));
    startBrowser(failedBridge.bridge);
    await settle();
    expect(document.querySelector('webview[data-tab-id="u1"]')).toBeNull();
    expect(document.querySelector('webview[partition="persist:zcode-embedded-browser"]')).toBeNull();

    const sessionBridge = createMockBridge({
      tabs: [
        {
          id: 's1',
          url: 'https://session.example/',
          title: '会话',
          owner: 'session',
          sessionId: 'sess-1',
          sessionTitle: '会话任务',
        },
      ],
      activeTabId: 's1',
    });
    startBrowser(sessionBridge.bridge);
    await settle();
    expect(q<HTMLButtonElement>('#profile-chip').disabled).toBe(true);
    click(q('#profile-chip'));
    await settle();
    expect(q<HTMLElement>('#modal-root').hidden).toBe(true);
  });
});

describe('下载界面', () => {
  it('显示工具栏下载弹层、下载页、搜索、操作与保存位置设置', async () => {
    const { bridge, state, emitDownloadsChanged } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://example.com/', title: 'Example', owner: 'user' }],
      activeTabId: 'u1',
      downloads: [
        {
          id: 'd1',
          url: 'https://cdn.example/file.zip',
          filename: 'file.zip',
          totalBytes: 1000,
          receivedBytes: 400,
          savePath: '/tmp/downloads/file.zip',
          status: 'downloading',
          startedAt: 1_700_000_000_000,
        },
        {
          id: 'd2',
          url: 'https://cdn.example/report.pdf',
          filename: 'report.pdf',
          totalBytes: 2000,
          receivedBytes: 2000,
          savePath: '/tmp/downloads/report.pdf',
          status: 'completed',
          startedAt: 1_700_000_100_000,
        },
      ],
    });
    startBrowser(bridge);
    await settle();

    expect(q<HTMLButtonElement>('#downloads-btn').disabled).toBe(false);
    expect(q<HTMLElement>('#downloads-badge').hidden).toBe(false);
    expect(q('#downloads-badge').textContent).toBe('1');

    click(q('#downloads-btn'));
    await settle();
    expect(q<HTMLElement>('#downloads-popover').hidden).toBe(false);
    expect(q('#downloads-popover').textContent).toContain('file.zip');
    expect(q('#downloads-popover').textContent).toContain('下载中');
    expect(q('#downloads-popover').textContent).toContain('40%');

    click(q('#downloads-popover .download-item[data-download-id="d1"] button'));
    await settle();
    expect(lastCall(state, 'downloads', 'pause')?.args).toEqual(['d1']);

    click(q('#downloads-popover .downloads-popover-foot button'));
    await settle();
    expect(q('.page[data-panel="downloads"]')).toBeTruthy();
    expect(q('[data-downloads-results]').textContent).toContain('report.pdf');
    expect(q('[data-downloads-results]').textContent).toContain('已完成');

    const search = q<HTMLInputElement>('.page[data-panel="downloads"] input[type="search"]');
    setInput(search, 'report');
    await new Promise((resolve) => setTimeout(resolve, 220));
    await settle();
    expect(q('[data-downloads-results]').textContent).toContain('report.pdf');
    expect(q('[data-downloads-results]').textContent).not.toContain('file.zip');
    expect(lastCall(state, 'downloads', 'list')?.args).toEqual(['report', 50, 0]);

    const actions = Array.from(
      q('[data-downloads-results] tr[data-download-id="d2"]').querySelectorAll<HTMLButtonElement>('button'),
    );
    const openButton = actions.find((node) => node.textContent === '打开');
    const revealButton = actions.find((node) => node.textContent === '所在目录');
    expect(openButton).toBeTruthy();
    expect(revealButton).toBeTruthy();
    if (openButton) click(openButton);
    if (revealButton) click(revealButton);
    await settle();
    expect(lastCall(state, 'downloads', 'open')?.args).toEqual(['d2']);
    expect(lastCall(state, 'downloads', 'reveal')?.args).toEqual(['d2']);

    const clearButton = Array.from(
      q('.page[data-panel="downloads"] .page-actions').querySelectorAll<HTMLButtonElement>('button'),
    ).find((node) => node.textContent === '清空记录');
    expect(clearButton).toBeTruthy();
    if (clearButton) click(clearButton);
    await settle();
    const confirm = Array.from(q('.modal-root').querySelectorAll<HTMLButtonElement>('button')).find(
      (node) => node.textContent === '清空',
    );
    expect(confirm).toBeTruthy();
    if (confirm) click(confirm);
    await settle();
    expect(called(state, 'downloads', 'clearHistory')).toBe(true);

    emitDownloadsChanged();
    await settle();

    click(q('#menu-btn'));
    click(q('#menu-popover [data-panel="about"]'));
    await settle();
    const card = Array.from(document.querySelectorAll<HTMLElement>('.about-card')).find((node) =>
      node.textContent?.includes('保存位置'),
    );
    expect(card).toBeTruthy();
    const dirInput = card?.querySelector<HTMLInputElement>('input[aria-label="下载保存位置"]');
    expect(dirInput?.value).toBe('/tmp/downloads');
    const buttons = Array.from(card?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const choose = buttons.find((node) => node.textContent === '选择目录…');
    expect(choose).toBeTruthy();
    if (choose) click(choose);
    await settle();
    expect(called(state, 'downloads', 'chooseSaveDir')).toBe(true);
    const nextInput = document.querySelector<HTMLInputElement>('input[aria-label="下载保存位置"]');
    expect(nextInput?.value).toBe('/tmp/picked-downloads');
  });
});

describe('浏览器认证与证书提示', () => {
  it('HTTP 认证挑战弹出登录框，提交与取消都回传主进程', async () => {
    const { bridge, state, emitAuthRequest } = createMockBridge();
    startBrowser(bridge);
    await settle();

    emitAuthRequest({
      id: 'auth:1',
      host: 'localhost',
      port: 47990,
      realm: 'Sunshine Gamestream Host',
      scheme: 'basic',
      isProxy: false,
      url: 'https://localhost:47990/',
    });
    await settle();
    const dialog = q('.modal-dialog');
    expect(dialog.textContent).toContain('需要登录');
    expect(dialog.textContent).toContain('localhost:47990 · Sunshine Gamestream Host');
    const inputs = qa<HTMLInputElement>('.modal-dialog input');
    expect(inputs.map((node) => node.type)).toEqual(['text', 'password']);
    setInput(inputs[0]!, 'climashscape');
    setInput(inputs[1]!, 'pw');
    submitForm(q<HTMLFormElement>('.modal-dialog form'));
    await settle();
    expect(lastCall(state, 'ui', 'respondAuth')?.args).toEqual([
      'auth:1',
      { username: 'climashscape', password: 'pw' },
    ]);
    expect(document.querySelector('.modal-dialog')).toBeNull();

    emitAuthRequest({
      id: 'auth:2',
      host: 'localhost',
      port: 47990,
      realm: '',
      scheme: 'basic',
      isProxy: false,
      url: '',
    });
    await settle();
    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('.modal-footer button')).find(
      (node) => node.textContent === '取消',
    );
    expect(cancel).toBeTruthy();
    if (cancel) click(cancel);
    await settle();
    expect(lastCall(state, 'ui', 'respondAuth')?.args).toEqual(['auth:2', null]);
  });

  it('证书错误弹确认框，只有继续前往才放行', async () => {
    const { bridge, state, emitCertificateError } = createMockBridge();
    startBrowser(bridge);
    await settle();

    emitCertificateError({
      id: 'cert:1',
      url: 'https://localhost:47990/',
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      subjectName: 'localhost',
      issuerName: 'Sunshine Local CA',
    });
    await settle();
    const dialog = q('.modal-dialog');
    expect(dialog.textContent).toContain('证书错误');
    expect(dialog.textContent).toContain('ERR_CERT_AUTHORITY_INVALID');
    expect(dialog.textContent).toContain('Sunshine Local CA');
    const proceed = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((node) =>
      node.textContent?.includes('继续前往'),
    );
    expect(proceed).toBeTruthy();
    if (proceed) click(proceed);
    await settle();
    expect(lastCall(state, 'ui', 'resolveCertificateError')?.args).toEqual(['cert:1', true]);
    expect(document.querySelector('.modal-dialog')).toBeNull();

    emitCertificateError({
      id: 'cert:2',
      url: 'https://other.example/',
      error: 'net::ERR_CERT_DATE_INVALID',
    });
    await settle();
    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('.modal-footer button')).find(
      (node) => node.textContent === '取消',
    );
    expect(cancel).toBeTruthy();
    if (cancel) click(cancel);
    await settle();
    expect(lastCall(state, 'ui', 'resolveCertificateError')?.args).toEqual(['cert:2', false]);
  });

  it('证书错误导致的加载失败不再弹重复的错误提示', async () => {
    const { bridge } = createMockBridge({
      tabs: [{ id: 'u1', url: 'https://bad.example/', title: '', owner: 'user' }],
    });
    startBrowser(bridge);
    await settle();
    const webview = q<HTMLElement>('webview[data-tab-id="u1"]');
    emit(webview, 'did-fail-load', {
      errorCode: -202,
      errorDescription: 'ERR_CERT_AUTHORITY_INVALID',
      isMainFrame: true,
    });
    await settle();
    expect(q<HTMLElement>('#toast').hidden).toBe(true);
    emit(webview, 'did-fail-load', {
      errorCode: -105,
      errorDescription: 'ERR_NAME_NOT_RESOLVED',
      isMainFrame: true,
    });
    await settle();
    expect(q<HTMLElement>('#toast').hidden).toBe(false);
  });
});
