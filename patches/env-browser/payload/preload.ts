import {
  ENV_BROWSER_IPC,
  type EnvBrowserActionTrigger,
  type EnvBrowserAuthRequest,
  type EnvBrowserCapabilityNotification,
  type EnvBrowserCertificateError,
  type EnvBrowserPageContextMenu,
  type EnvBrowserTranslationState,
  type PageEditCommand,
} from './protocol.js';

export interface PreloadElectronLike {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    send?(channel: string, ...args: unknown[]): void;
    on?(channel: string, listener: (...args: unknown[]) => void): unknown;
    removeListener?(channel: string, listener: (...args: unknown[]) => void): unknown;
    off?(channel: string, listener: (...args: unknown[]) => void): unknown;
  };
}

const SIDE_PANE_REPORT_CHANNEL = 'zp:env-browser:side-pane-report';

export interface PreloadHost {
  electron: PreloadElectronLike;
}

/**
 * Preload for both the standalone browser window and the ZCode app window.
 * Exposes the full `window.zcodeEnvBrowser` UI bridge and the optional
 * `window.zcodeEnvBrowserApp` open/status bridge. Every method is a thin
 * `zp:env-browser:call` invoke; errors from invoke surface as rejections.
 */
export default function preloadPayload(host: PreloadHost, _data?: unknown): void {
  const { contextBridge, ipcRenderer } = host.electron;

  const call = (module: string, method: string, ...args: unknown[]): Promise<unknown> =>
    ipcRenderer.invoke(ENV_BROWSER_IPC.call, { module, method, args });

  const openSessionCallbacks = new Set<(payload: unknown) => void>();
  const pendingOpenSessionRequests: unknown[] = [];
  const dispatchOpenSessionRequest = (payload: unknown): void => {
    if (openSessionCallbacks.size === 0) {
      pendingOpenSessionRequests.push(payload);
      if (pendingOpenSessionRequests.length > 20) pendingOpenSessionRequests.shift();
      return;
    }
    for (const callback of [...openSessionCallbacks]) {
      try {
        callback(payload);
      } catch {
        // One listener failing must not block the others.
      }
    }
  };
  if (typeof ipcRenderer.on === 'function') {
    try {
      ipcRenderer.on(ENV_BROWSER_IPC.openSessionRequest, (_event: unknown, payload: unknown) => {
        dispatchOpenSessionRequest(payload);
      });
    } catch {
      // Missing IPC listener support keeps the window bridge read-only.
    }
  }

  /** Subscribe to one main → window channel; the returned function removes exactly that listener. */
  const onChannel = (channel: string, listener: (payload: unknown) => void): (() => void) => {
    if (typeof listener !== 'function' || typeof ipcRenderer.on !== 'function') return () => {};
    const handler = (...args: unknown[]): void => {
      listener(args.length >= 2 ? args[1] : args[0]);
    };
    try {
      ipcRenderer.on(channel, handler);
    } catch {
      return () => {};
    }
    return () => {
      if (typeof ipcRenderer.removeListener === 'function') {
        ipcRenderer.removeListener(channel, handler);
      } else if (typeof ipcRenderer.off === 'function') {
        ipcRenderer.off(channel, handler);
      }
    };
  };

  const onTabsChanged = (listener: (payload: unknown) => void): (() => void) =>
    onChannel(ENV_BROWSER_IPC.tabsChanged, listener);

  const bridge = {
    tabs: {
      list: (): Promise<unknown> => call('tabs', 'list'),
      create: (options?: unknown): Promise<unknown> => call('tabs', 'create', options),
      close: (id: string): Promise<unknown> => call('tabs', 'close', id),
      activate: (id: string): Promise<unknown> => call('tabs', 'activate', id),
      navigate: (id: string, url: string): Promise<unknown> => call('tabs', 'navigate', id, url),
      back: (id: string): Promise<unknown> => call('tabs', 'back', id),
      forward: (id: string): Promise<unknown> => call('tabs', 'forward', id),
      reload: (id: string): Promise<unknown> => call('tabs', 'reload', id),
      stop: (id: string): Promise<unknown> => call('tabs', 'stop', id),
      updateState: (id: string, patch: unknown): Promise<unknown> => call('tabs', 'updateState', id, patch),
      setProfile: (id: string, profileId: string): Promise<unknown> =>
        call('tabs', 'setProfile', id, profileId),
      attachGuest: (id: string, webContentsId: number): Promise<unknown> =>
        call('tabs', 'attachGuest', id, webContentsId),
      pageCommand: (id: string, command: PageEditCommand): Promise<unknown> =>
        call('tabs', 'pageCommand', id, command),
      translatePage: (id: string, enabled: boolean): Promise<unknown> =>
        call('tabs', 'translatePage', id, enabled),
      translateSelection: (id: string): Promise<unknown> => call('tabs', 'translateSelection', id),
      onTranslateState: (listener: (state: EnvBrowserTranslationState) => void): (() => void) =>
        onChannel(ENV_BROWSER_IPC.translateState, (payload) => {
          listener(payload as EnvBrowserTranslationState);
        }),
      onChanged: onTabsChanged,
    },
    profiles: {
      list: (): Promise<unknown> => call('profiles', 'list'),
      create: (input: unknown): Promise<unknown> => call('profiles', 'create', input),
      rename: (id: string, name: string): Promise<unknown> => call('profiles', 'rename', id, name),
      setColor: (id: string, color: string): Promise<unknown> => call('profiles', 'setColor', id, color),
      remove: (id: string): Promise<unknown> => call('profiles', 'remove', id),
      availableForUrl: (url: string): Promise<unknown> => call('profiles', 'availableForUrl', url),
    },
    bookmarks: {
      getTree: (): Promise<unknown> => call('bookmarks', 'getTree'),
      add: (input: unknown): Promise<unknown> => call('bookmarks', 'add', input),
      addFolder: (input: unknown): Promise<unknown> => call('bookmarks', 'addFolder', input),
      update: (id: string, patch: unknown): Promise<unknown> => call('bookmarks', 'update', id, patch),
      remove: (id: string): Promise<unknown> => call('bookmarks', 'remove', id),
      move: (id: string, parentId: string, index?: number): Promise<unknown> =>
        call('bookmarks', 'move', id, parentId, index),
      importFirefoxHtml: (htmlText: string): Promise<unknown> =>
        call('bookmarks', 'importFirefoxHtml', htmlText),
      importFirefoxProfile: (profileDir?: string): Promise<unknown> =>
        call('bookmarks', 'importFirefoxProfile', profileDir),
      listFirefoxProfiles: (): Promise<unknown> => call('bookmarks', 'listFirefoxProfiles'),
      exportHtml: (): Promise<unknown> => call('bookmarks', 'exportHtml'),
    },
    cookies: {
      status: (profileId?: string): Promise<unknown> => call('cookies', 'status', profileId),
      list: (profileId?: string): Promise<unknown> => call('cookies', 'list', profileId),
      add: (cookie: unknown, profileId?: string): Promise<unknown> =>
        call('cookies', 'add', cookie, profileId),
      update: (original: unknown, patch: unknown, profileId?: string): Promise<unknown> =>
        call('cookies', 'update', original, patch, profileId),
      remove: (cookie: unknown, profileId?: string): Promise<unknown> =>
        call('cookies', 'remove', cookie, profileId),
      importFile: (text: string, profileId?: string): Promise<unknown> =>
        call('cookies', 'importFile', text, profileId),
      exportJson: (profileId?: string): Promise<unknown> => call('cookies', 'exportJson', profileId),
      importFirefox: (profileDir?: string, profileId?: string): Promise<unknown> =>
        call('cookies', 'importFirefox', profileDir, profileId),
      removeSite: (domain: string, profileId?: string): Promise<unknown> =>
        call('cookies', 'removeSite', domain, profileId),
      clearAll: (profileId?: string): Promise<unknown> => call('cookies', 'clearAll', profileId),
      exportNetscape: (profileId?: string): Promise<unknown> => call('cookies', 'exportNetscape', profileId),
      backup: (label?: string, profileId?: string): Promise<unknown> =>
        call('cookies', 'backup', label, profileId),
      listBackups: (profileId?: string): Promise<unknown> => call('cookies', 'listBackups', profileId),
      restoreBackup: (path: string, profileId?: string): Promise<unknown> =>
        call('cookies', 'restoreBackup', path, profileId),
      deleteBackup: (path: string, profileId?: string): Promise<unknown> =>
        call('cookies', 'deleteBackup', path, profileId),
      undo: (profileId?: string): Promise<unknown> => call('cookies', 'undo', profileId),
      apply: (profileId?: string): Promise<unknown> => call('cookies', 'apply', profileId),
    },
    history: {
      count: (query: string): Promise<unknown> => call('history', 'count', query),
      search: (query: string, limit?: number, offset?: number): Promise<unknown> =>
        call('history', 'search', query, limit, offset),
      remove: (urlOrId: string): Promise<unknown> => call('history', 'remove', urlOrId),
      clear: (): Promise<unknown> => call('history', 'clear'),
      importFirefoxProfile: (profileDir?: string): Promise<unknown> =>
        call('history', 'importFirefoxProfile', profileDir),
    },
    passwords: {
      status: (): Promise<unknown> => call('passwords', 'status'),
      unlock: (passphrase: string): Promise<unknown> => call('passwords', 'unlock', passphrase),
      lock: (): Promise<unknown> => call('passwords', 'lock'),
      list: (query?: string): Promise<unknown> => call('passwords', 'list', query),
      add: (entry: unknown): Promise<unknown> => call('passwords', 'add', entry),
      update: (id: string, patch: unknown): Promise<unknown> => call('passwords', 'update', id, patch),
      remove: (id: string): Promise<unknown> => call('passwords', 'remove', id),
      exportJson: (): Promise<unknown> => call('passwords', 'exportJson'),
      importJson: (text: string): Promise<unknown> => call('passwords', 'importJson', text),
      importFirefoxProfile: (profileDir?: string): Promise<unknown> =>
        call('passwords', 'importFirefoxProfile', profileDir),
    },
    capabilities: {
      list: (): Promise<unknown> => call('capabilities', 'list'),
      setEnabled: (id: string, enabled: boolean): Promise<unknown> =>
        call('capabilities', 'setEnabled', id, enabled),
      reload: (id: string): Promise<unknown> => call('capabilities', 'reload', id),
      rollback: (id: string): Promise<unknown> => call('capabilities', 'rollback', id),
      remove: (id: string): Promise<unknown> => call('capabilities', 'remove', id),
      readSource: (id: string): Promise<unknown> => call('capabilities', 'readSource', id),
      execute: (
        capabilityId: string,
        actionId: string,
        trigger?: EnvBrowserActionTrigger,
      ): Promise<unknown> => call('capabilities', 'execute', capabilityId, actionId, trigger),
      setSetting: (id: string, key: string, value: unknown): Promise<unknown> =>
        call('capabilities', 'setSetting', id, key, value),
      setSecret: (id: string, key: string, value: string): Promise<unknown> =>
        call('capabilities', 'setSecret', id, key, value),
      clearSecret: (id: string, key: string): Promise<unknown> =>
        call('capabilities', 'clearSecret', id, key),
      aiChannels: (): Promise<unknown> => call('capabilities', 'aiChannels'),
    },
    downloads: {
      list: (query?: string, limit?: number, offset?: number): Promise<unknown> =>
        call('downloads', 'list', query, limit, offset),
      clearHistory: (): Promise<unknown> => call('downloads', 'clearHistory'),
      pause: (id: string): Promise<unknown> => call('downloads', 'pause', id),
      resume: (id: string): Promise<unknown> => call('downloads', 'resume', id),
      cancel: (id: string): Promise<unknown> => call('downloads', 'cancel', id),
      retry: (id: string): Promise<unknown> => call('downloads', 'retry', id),
      open: (id: string): Promise<unknown> => call('downloads', 'open', id),
      reveal: (id: string): Promise<unknown> => call('downloads', 'reveal', id),
      getSettings: (): Promise<unknown> => call('downloads', 'getSettings'),
      setSaveDir: (saveDir: string): Promise<unknown> => call('downloads', 'setSaveDir', saveDir),
      chooseSaveDir: (): Promise<unknown> => call('downloads', 'chooseSaveDir'),
      onChanged: (listener: (payload: unknown) => void): (() => void) =>
        onChannel(ENV_BROWSER_IPC.downloadsChanged, (payload) => listener(payload)),
    },
    ui: {
      getTheme: (): Promise<unknown> => call('ui', 'getTheme'),
      getThemePreference: (): Promise<unknown> => call('ui', 'getThemePreference'),
      setThemePreference: (mode: 'light' | 'dark' | 'system'): Promise<unknown> =>
        call('ui', 'setThemePreference', mode),
      onThemeChanged: (callback: (theme: unknown) => void): (() => void) =>
        onChannel(ENV_BROWSER_IPC.themeChanged, (payload) => {
          const value =
            payload && typeof payload === 'object' ? (payload as { theme?: unknown }).theme : payload;
          if (value === 'light' || value === 'dark') callback(value);
        }),
      onPageContextMenu: (listener: (menu: EnvBrowserPageContextMenu) => void): (() => void) =>
        onChannel(ENV_BROWSER_IPC.pageContextMenu, (payload) => {
          listener(payload as EnvBrowserPageContextMenu);
        }),
      onCapabilityUi: (listener: (event: unknown) => void): (() => void) =>
        onChannel(ENV_BROWSER_IPC.capabilityUi, listener),
      onCapabilityNotify: (
        listener: (notification: EnvBrowserCapabilityNotification) => void,
      ): (() => void) =>
        onChannel(ENV_BROWSER_IPC.capabilityNotify, (payload) => {
          listener(payload as EnvBrowserCapabilityNotification);
        }),
      respondAuth: (
        requestId: string,
        credentials: { username: string; password: string } | null,
      ): Promise<unknown> => call('ui', 'respondAuth', requestId, credentials),
      resolveCertificateError: (requestId: string, proceed: boolean): Promise<unknown> =>
        call('ui', 'resolveCertificateError', requestId, proceed),
      onAuthRequest: (listener: (request: EnvBrowserAuthRequest) => void): (() => void) =>
        onChannel(ENV_BROWSER_IPC.authRequest, (payload) => {
          listener(payload as EnvBrowserAuthRequest);
        }),
      onCertificateError: (listener: (error: EnvBrowserCertificateError) => void): (() => void) =>
        onChannel(ENV_BROWSER_IPC.certificateError, (payload) => {
          listener(payload as EnvBrowserCertificateError);
        }),
      favicon: (url: string): Promise<unknown> => call('ui', 'favicon', url),
      openExternal: (url: string): Promise<unknown> => call('ui', 'openExternal', url),
    },
    app: {
      listWorkspaces: (): Promise<unknown> => call('app', 'listWorkspaces'),
      listSessions: (workspacePath: unknown): Promise<unknown> => call('app', 'listSessions', workspacePath),
      openSessionHere: (options?: unknown): Promise<unknown> => call('app', 'openSessionHere', options),
    },
  };

  contextBridge.exposeInMainWorld('zcodeEnvBrowser', bridge);
  contextBridge.exposeInMainWorld('zcodeEnvBrowserApp', {
    open: (): Promise<unknown> => ipcRenderer.invoke(ENV_BROWSER_IPC.open),
    status: (): Promise<unknown> => ipcRenderer.invoke(ENV_BROWSER_IPC.status),
    onOpenSessionRequest: (callback: (payload: unknown) => void): (() => void) => {
      if (typeof callback !== 'function') return () => {};
      openSessionCallbacks.add(callback);
      while (pendingOpenSessionRequests.length > 0) {
        const item = pendingOpenSessionRequests.shift();
        try {
          callback(item);
        } catch {
          // Isolate listener errors.
        }
      }
      return () => {
        openSessionCallbacks.delete(callback);
      };
    },
    reportSidePane: (payload: unknown): void => {
      try {
        if (typeof ipcRenderer.send === 'function') {
          ipcRenderer.send(SIDE_PANE_REPORT_CHANNEL, payload);
        }
      } catch {
        // Side pane reporting is advisory.
      }
    },
  });
}
