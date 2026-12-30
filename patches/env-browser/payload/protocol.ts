/** Shared IPC channel names and plain data types for the env-browser payloads. */

export const ENV_BROWSER_UNIT = 'env-browser';

/**
 * Isolated world for capability page scripts. Fixed id, never 0 (main world)
 * or 999 (preload world); every frame and document reuses the same id.
 */
export const CAPABILITY_WORLD_ID = 4242;

/** Scheme that serves capability package assets in the standalone runtime. */
export const CAPABILITY_SCHEME = 'zcode-cap';
export const CAPABILITY_SCHEME_HOST = 'cap';

export const ENV_BROWSER_IPC = {
  call: 'zp:env-browser:call',
  tabsChanged: 'zp:env-browser:tabs-changed',
  capRequest: 'zp:env-browser:cap-request',
  open: 'zp:env-browser:open',
  status: 'zp:env-browser:status',
  openSessionRequest: 'zp:env-browser:open-session',
  autofill: 'zp:env-browser:autofill',
  autofillSave: 'zp:env-browser:autofill-save',
  /** Guest preload → main: software WebAuthn authenticator request (create/get). */
  passkey: 'zp:env-browser:passkey',
  themeChanged: 'zp:env-browser:theme-changed',
  /** Main → guest preload: the browser theme the page should mirror. */
  siteTheme: 'zp:env-browser:site-theme',
  /** Main → window: a right-click on a guest page, rendered by the window as the page menu. */
  pageContextMenu: 'zp:env-browser:page-context-menu',
  /** Main → window: a capability changed one of its toolbar buttons through `cap.ui.setState`. */
  capabilityUi: 'zp:env-browser:capability-ui',
  /** Main → window: a capability asked for a toast through `cap.notify`. */
  capabilityNotify: 'zp:env-browser:capability-notify',
  /** Main → guest preload: an event for one capability grant (theme, storage). */
  capEvent: 'zp:env-browser:cap-event',
  /** Guest preload → main: translation request (selection or page batch). */
  guestTranslate: 'zp:env-browser:guest-translate',
  /** Guest preload → main: translation progress/state reports. */
  guestTranslateEvent: 'zp:env-browser:guest-translate-event',
  /** Main → guest preload: start or restore full-page translation. */
  pageTranslate: 'zp:env-browser:page-translate',
  /** Main → window: translation state for a tab. */
  translateState: 'zp:env-browser:translate-state',
  /** Main → window: the download list changed (progress, finish, handoff, history). */
  downloadsChanged: 'zp:env-browser:downloads-changed',
  /** Main → window: a guest page requested HTTP authentication credentials. */
  authRequest: 'zp:env-browser:auth-request',
  /** Main → window: a guest page hit a TLS certificate error. */
  certificateError: 'zp:env-browser:certificate-error',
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

/** Built-in profile sharing login state with the embedded ZCode browser. */
export const DEFAULT_BROWSER_PROFILE_ID = 'default';

/** One account profile with its own login state. */
export interface EnvBrowserProfileInfo {
  id: string;
  name: string;
  color: string;
  isDefault?: boolean;
  partition?: string;
}

export interface EnvBrowserTabInfo {
  id: string;
  url: string;
  title: string;
  faviconUrl?: string;
  loading: boolean;
  owner: TabOwner;
  profileId?: string;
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

export type PageMenuContextType = 'page' | 'link' | 'image' | 'video' | 'audio' | 'selection' | 'frame';

/** Plain description of a guest right-click; the window renders it as the page menu. */
export interface EnvBrowserPageContextMenu {
  tabId: string;
  webContentsId: number;
  x: number;
  y: number;
  contextType: PageMenuContextType;
  pageUrl: string;
  frameUrl: string;
  linkUrl: string;
  linkText: string;
  srcUrl: string;
  mediaType: string;
  selectionText: string;
  isEditable: boolean;
}

/** Capability context-menu entries and toolbar buttons live in the capability view. */
export interface EnvBrowserCapabilityNotification {
  capabilityId: string;
  message: string;
  kind?: 'info' | 'error';
}

/** HTTP authentication challenge raised by a guest page. */
export interface EnvBrowserAuthRequest {
  id: string;
  tabId?: string;
  url: string;
  host: string;
  port?: number;
  realm: string;
  scheme: string;
  isProxy: boolean;
}

/** TLS certificate verification failure raised by a guest page. */
export interface EnvBrowserCertificateError {
  id: string;
  tabId?: string;
  url: string;
  error: string;
  subjectName?: string;
  issuerName?: string;
}

/** Edit commands the window can run in a guest from the page menu. */
export const PAGE_EDIT_COMMANDS = ['cut', 'copy', 'paste', 'selectAll'] as const;
export type PageEditCommand = (typeof PAGE_EDIT_COMMANDS)[number];

export type TranslationTabStatus = 'idle' | 'translating' | 'translated' | 'error';

/** Translation state the window uses for the address-bar button. */
export interface EnvBrowserTranslationState {
  tabId: string;
  state: TranslationTabStatus;
  progress?: number;
  total?: number;
  error?: string;
}

/** Guest preload → main translation result payloads. */
export interface EnvBrowserTranslationSuccess {
  ok: true;
  text?: string;
  translations?: Array<{ id: string; text: string }>;
  model?: string;
  channel?: string;
}

export interface EnvBrowserTranslationFailure {
  ok: false;
  error: { code: string; message: string };
}

export type EnvBrowserTranslationResponse = EnvBrowserTranslationSuccess | EnvBrowserTranslationFailure;

/** Third argument of `capabilities.execute`; tells the action which UI slot started it. */
export interface EnvBrowserActionTrigger {
  source: 'menu' | 'toolbar' | 'context-menu';
  id?: string;
  context?: Record<string, unknown>;
}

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
    setProfile(id: string, profileId: string): Promise<unknown>;
    attachGuest(id: string, webContentsId: number): Promise<unknown>;
    /** Run an edit command (cut/copy/paste/selectAll) inside the guest page. */
    pageCommand(id: string, command: PageEditCommand): Promise<unknown>;
    /** Start or restore full-page translation in a guest page. */
    translatePage(id: string, enabled: boolean): Promise<unknown>;
    /** Ask a guest page to translate its current text selection. */
    translateSelection(id: string): Promise<unknown>;
    /** Translation progress, completion and failure events for tabs. */
    onTranslateState(listener: (state: EnvBrowserTranslationState) => void): () => void;
    onChanged(listener: (payload: unknown) => void): () => void;
  };
  profiles: {
    list(): Promise<unknown>;
    create(input: unknown): Promise<unknown>;
    rename(id: string, name: string): Promise<unknown>;
    setColor(id: string, color: string): Promise<unknown>;
    remove(id: string): Promise<unknown>;
    availableForUrl(url: string): Promise<unknown>;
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
    status(profileId?: string): Promise<unknown>;
    list(profileId?: string): Promise<unknown>;
    add(cookie: unknown, profileId?: string): Promise<unknown>;
    update(original: unknown, patch: unknown, profileId?: string): Promise<unknown>;
    remove(cookie: unknown, profileId?: string): Promise<unknown>;
    importFile(text: string, profileId?: string): Promise<unknown>;
    exportJson(profileId?: string): Promise<unknown>;
    importFirefox(profileDir?: string, profileId?: string): Promise<unknown>;
    removeSite(domain: string, profileId?: string): Promise<unknown>;
    clearAll(profileId?: string): Promise<unknown>;
    exportNetscape(profileId?: string): Promise<unknown>;
    backup(label?: string, profileId?: string): Promise<unknown>;
    listBackups(profileId?: string): Promise<unknown>;
    restoreBackup(path: string, profileId?: string): Promise<unknown>;
    deleteBackup(path: string, profileId?: string): Promise<unknown>;
    undo(profileId?: string): Promise<unknown>;
    apply(profileId?: string): Promise<unknown>;
  };
  history: {
    count(query: string): Promise<unknown>;
    search(query: string, limit?: number, offset?: number): Promise<unknown>;
    remove(urlOrId: string): Promise<unknown>;
    clear(): Promise<unknown>;
    importFirefoxProfile(profileDir?: string): Promise<unknown>;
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
    execute(capabilityId: string, actionId: string, trigger?: EnvBrowserActionTrigger): Promise<unknown>;
    setSetting(id: string, key: string, value: unknown): Promise<unknown>;
    setSecret(id: string, key: string, value: string): Promise<unknown>;
    clearSecret(id: string, key: string): Promise<unknown>;
    aiChannels(): Promise<unknown>;
  };
  downloads: {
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
    getTheme(): Promise<unknown>;
    getThemePreference(): Promise<unknown>;
    setThemePreference(mode: 'light' | 'dark' | 'system'): Promise<unknown>;
    onThemeChanged(listener: (theme: unknown) => void): () => void;
    onPageContextMenu(listener: (menu: EnvBrowserPageContextMenu) => void): () => void;
    onCapabilityUi(listener: (event: unknown) => void): () => void;
    onCapabilityNotify(listener: (notification: EnvBrowserCapabilityNotification) => void): () => void;
    /** Answer a pending HTTP authentication request; null cancels it. */
    respondAuth(
      requestId: string,
      credentials: { username: string; password: string } | null,
    ): Promise<unknown>;
    /** Allow or reject a pending TLS certificate error for this session. */
    resolveCertificateError(requestId: string, proceed: boolean): Promise<unknown>;
    onAuthRequest(listener: (request: EnvBrowserAuthRequest) => void): () => void;
    onCertificateError(listener: (error: EnvBrowserCertificateError) => void): () => void;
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
