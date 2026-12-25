import { ENV_BROWSER_IPC } from './protocol.js';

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

  const onTabsChanged = (listener: (payload: unknown) => void): (() => void) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (...args: unknown[]): void => {
      const payload = args.length >= 2 ? args[1] : args[0];
      listener(payload);
    };
    if (typeof ipcRenderer.on === 'function') ipcRenderer.on(ENV_BROWSER_IPC.tabsChanged, handler);
    return () => {
      if (typeof ipcRenderer.removeListener === 'function') {
        ipcRenderer.removeListener(ENV_BROWSER_IPC.tabsChanged, handler);
      } else if (typeof ipcRenderer.off === 'function') {
        ipcRenderer.off(ENV_BROWSER_IPC.tabsChanged, handler);
      }
    };
  };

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
      attachGuest: (id: string, webContentsId: number): Promise<unknown> =>
        call('tabs', 'attachGuest', id, webContentsId),
      onChanged: onTabsChanged,
    },
    bookmarks: {
      getTree: (): Promise<unknown> => call('bookmarks', 'getTree'),
      add: (input: unknown): Promise<unknown> => call('bookmarks', 'add', input),
      addFolder: (input: unknown): Promise<unknown> => call('bookmarks', 'addFolder', input),
      update: (id: string, patch: unknown): Promise<unknown> => call('bookmarks', 'update', id, patch),
      remove: (id: string): Promise<unknown> => call('bookmarks', 'remove', id),
      importFirefoxHtml: (htmlText: string): Promise<unknown> =>
        call('bookmarks', 'importFirefoxHtml', htmlText),
      importFirefoxProfile: (profileDir?: string): Promise<unknown> =>
        call('bookmarks', 'importFirefoxProfile', profileDir),
      listFirefoxProfiles: (): Promise<unknown> => call('bookmarks', 'listFirefoxProfiles'),
      exportHtml: (): Promise<unknown> => call('bookmarks', 'exportHtml'),
    },
    history: {
      search: (query: string, limit?: number): Promise<unknown> => call('history', 'search', query, limit),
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
    },
    ui: {
      getTheme: (): Promise<unknown> => call('ui', 'getTheme'),
      openExternal: (url: string): Promise<unknown> => call('ui', 'openExternal', url),
    },
    app: {
      openSessionHere: (options?: unknown): Promise<unknown> => call('app', 'openSessionHere', options),
    },
  };

  contextBridge.exposeInMainWorld('zcodeEnvBrowser', bridge);
  contextBridge.exposeInMainWorld('zcodeEnvBrowserApp', {
    open: (): Promise<unknown> => ipcRenderer.invoke(ENV_BROWSER_IPC.open),
    status: (): Promise<unknown> => ipcRenderer.invoke(ENV_BROWSER_IPC.status),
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
