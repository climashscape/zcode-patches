/** Shared IPC channel names and plain data types for the env-browser payloads. */

export const ENV_BROWSER_UNIT = 'env-browser';

export const ENV_BROWSER_IPC = {
  call: 'zp:env-browser:call',
  tabsChanged: 'zp:env-browser:tabs-changed',
  capRequest: 'zp:env-browser:cap-request',
  open: 'zp:env-browser:open',
  status: 'zp:env-browser:status',
  openSessionRequest: 'zp:env-browser:open-session',
  autofill: 'zp:env-browser:autofill',
  autofillSave: 'zp:env-browser:autofill-save',
  themeChanged: 'zp:env-browser:theme-changed',
} as const;

/** Arg passed to the ZCode executable to open a workspace/session from the browser. */
export const ENV_BROWSER_HANDOFF_ARG = '--zcode-env-browser-open=';

/** Handoff payload sent from the standalone browser to the ZCode main process. */
export interface EnvBrowserOpenSessionHandoff {
  workspacePath: string;
  workspaceIdentity?: string;
  taskId?: string;
  prompt?: string;
  url?: string;
}

export type TabOwner = 'user' | 'session';

export interface EnvBrowserTabInfo {
  id: string;
  url: string;
  title: string;
  faviconUrl?: string;
  loading: boolean;
  owner: TabOwner;
  sessionId?: string;
  sessionTitle?: string;
  delivered?: boolean;
}

export interface EnvBrowserTabsPayload {
  tabs: EnvBrowserTabInfo[];
  activeTabId: string | null;
}

export interface EnvBrowserRequest {
  module: string;
  method: string;
  args: unknown[];
}

export interface EnvBrowserCapabilityRequest {
  token?: unknown;
  capabilityId?: unknown;
  manifestId?: unknown;
  entryId?: unknown;
  channel?: unknown;
  payload?: unknown;
}

export interface EnvBrowserCapabilityFailure {
  ok: false;
  error: { code: string; message: string };
}

export interface EnvBrowserCapabilitySuccess {
  ok: true;
  [key: string]: unknown;
}

export type EnvBrowserCapabilityResponse = EnvBrowserCapabilitySuccess | EnvBrowserCapabilityFailure;

/** Shape exposed on `window.zcodeEnvBrowser` by the window preload payload. */
export interface EnvBrowserBridge {
  tabs: {
    list(): Promise<unknown>;
    create(options?: unknown): Promise<unknown>;
    close(id: string): Promise<unknown>;
    activate(id: string): Promise<unknown>;
    navigate(id: string, url: string): Promise<unknown>;
    back(id: string): Promise<unknown>;
    forward(id: string): Promise<unknown>;
    reload(id: string): Promise<unknown>;
    stop(id: string): Promise<unknown>;
    updateState(id: string, patch: unknown): Promise<unknown>;
    attachGuest(id: string, webContentsId: number): Promise<unknown>;
    onChanged(listener: (payload: unknown) => void): () => void;
  };
  bookmarks: {
    getTree(): Promise<unknown>;
    add(input: unknown): Promise<unknown>;
    addFolder(input: unknown): Promise<unknown>;
    update(id: string, patch: unknown): Promise<unknown>;
    remove(id: string): Promise<unknown>;
    move(id: string, parentId: string, index?: number): Promise<unknown>;
    importFirefoxHtml(htmlText: string): Promise<unknown>;
    exportHtml(): Promise<unknown>;
  };
  cookies: {
    status(): Promise<unknown>;
    importFirefox(profileDir?: string): Promise<unknown>;
    removeSite(domain: string): Promise<unknown>;
    clearAll(): Promise<unknown>;
    exportNetscape(): Promise<unknown>;
    backup(label?: string): Promise<unknown>;
    listBackups(): Promise<unknown>;
    restoreBackup(path: string): Promise<unknown>;
    deleteBackup(path: string): Promise<unknown>;
    undo(): Promise<unknown>;
    apply(): Promise<unknown>;
  };
  history: {
    search(query: string, limit?: number): Promise<unknown>;
    remove(urlOrId: string): Promise<unknown>;
    clear(): Promise<unknown>;
  };
  passwords: {
    status(): Promise<unknown>;
    unlock(passphrase: string): Promise<unknown>;
    lock(): Promise<unknown>;
    list(query?: string): Promise<unknown>;
    add(entry: unknown): Promise<unknown>;
    update(id: string, patch: unknown): Promise<unknown>;
    remove(id: string): Promise<unknown>;
    exportJson(): Promise<unknown>;
    importJson(text: string): Promise<unknown>;
  };
  capabilities: {
    list(): Promise<unknown>;
    setEnabled(id: string, enabled: boolean): Promise<unknown>;
    reload(id: string): Promise<unknown>;
    rollback(id: string): Promise<unknown>;
    remove(id: string): Promise<unknown>;
    readSource(id: string): Promise<unknown>;
    execute(capabilityId: string, actionId: string): Promise<unknown>;
  };
  ui: {
    getTheme(): Promise<unknown>;
    onThemeChanged(listener: (theme: unknown) => void): () => void;
    favicon(url: string): Promise<unknown>;
    openExternal(url: string): Promise<unknown>;
  };
}

/** Shape exposed on `window.zcodeEnvBrowserApp` in the ZCode main window. */
export interface EnvBrowserAppBridge {
  open(): Promise<unknown>;
  status(): Promise<unknown>;
}

/** Minimal global controller published by the main payload for sibling units. */
export interface EnvBrowserGlobal {
  root?: string;
  openWindow(): unknown;
  closeWindow(): void;
  hasLiveWindow(): boolean;
  getWindow(): unknown;
  ready?: Promise<void>;
}
