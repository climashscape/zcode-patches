import { isAppWindow } from '../../../src/payload-kit/bridge.js';

interface WebContentsLike {
  id: number;
  getURL(): string;
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface BrowserWindowLike {
  id: number;
  webContents: WebContentsLike;
  isDestroyed(): boolean;
  close(): void;
  show(): void;
  focus(): void;
  restore(): void;
  isMinimized(): boolean;
  isVisible(): boolean;
  setTitle(title: string): void;
  setAlwaysOnTop(value: boolean): void;
  center(): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
}

interface MainElectron {
  app: {
    on(event: string, listener: (...args: unknown[]) => void): void;
  };
  ipcMain: {
    on(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => void): void;
    handle(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => unknown): void;
  };
  BrowserWindow: {
    fromWebContents(contents: WebContentsLike): BrowserWindowLike | null;
    fromId(id: number): BrowserWindowLike | null;
    getAllWindows(): BrowserWindowLike[];
  };
}

interface IpcEvent {
  sender: WebContentsLike;
  senderFrame?: unknown;
  returnValue?: unknown;
}

interface UtilityProcessLike {
  pid?: number;
  once?(event: string, listener: (...args: unknown[]) => void): void;
  postMessage?(message: unknown, transfer?: unknown[]): void;
}

interface StartupPayload {
  databaseStartupId: string;
}

interface SnapshotView {
  surface: 'conversation' | 'side-pane';
  floating: 'collapsed' | 'expanded' | 'minimized';
}

interface DetachSnapshot {
  sidePaneOpen: boolean;
  fullView: SnapshotView | null;
}

interface PublicRecord {
  key: string;
  sessionId: string;
  workspacePath: string;
  workspaceIdentity?: string;
  workspaceKey: string;
  title: string;
  running: boolean;
  snapshot: DetachSnapshot;
  projectClosed: boolean;
  windowId: number;
  mainWindowId: number;
}

interface DetachRecord extends PublicRecord {
  wcId: number;
  createdAt: number;
}

interface RestoreEntry {
  record: PublicRecord;
  projectClosed: boolean;
}

interface ViewRecord {
  workspacePath: string;
  workspaceIdentity?: string;
  taskId: string | null;
  detachedKey: string | null;
}

interface WindowRecord {
  type: 'main' | 'conversation' | 'auxiliary';
  windowId: number;
  wcId: number;
  win: BrowserWindowLike;
  key?: string;
}

interface RetainedHost {
  child: UtilityProcessLike;
  startupPayload?: StartupPayload;
  oldWcId: number;
  oldWindowId: number;
  hostId?: string;
  workspaceKeys: string[];
}

interface MainHost {
  require<T>(id: string): T;
  createWindowLifecycle: (options: Record<string, unknown>) => BrowserWindowLike;
  hostMap: Map<number, UtilityProcessLike>;
  getStartupPayload: (child: UtilityProcessLike) => StartupPayload | undefined;
  logger: {
    info(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
  };
  iconPath: string;
  preloadPath: string;
  forceQuitRef: { current: boolean };
  deviceMid: string;
  windowWorkspaceMap: Map<number, Set<string>>;
  windowTaskRealtimeHostIdMap: Map<number, string>;
  taskRealtimeBus: {
    registerHost(params: {
      hostId: string;
      windowId: number;
      child: UtilityProcessLike;
      workspaceKeys: string[];
    }): void;
    updateHostWorkspaceKeys?(hostId: string, keys: Iterable<string>): void;
  };
  webRemoteControlManager: { disposeWindow(windowId: number): Promise<void> };
  disposeHostProcess?: (...args: unknown[]) => void;
}

interface DetachMainApi {
  registerWindow(
    win: BrowserWindowLike,
    wcId: number,
    windowId: number,
    meta?: { type?: string; key?: string; host?: UtilityProcessLike },
  ): void;
  resolveHost(wcId: number): UtilityProcessLike | undefined;
  startupPayload(child: UtilityProcessLike): StartupPayload | undefined;
  afterAttach(win: BrowserWindowLike, payload: StartupPayload | undefined): void;
  handleWindowClosed(info: {
    wcId: number;
    windowId: number;
    label: string;
    win: BrowserWindowLike;
    options: Record<string, unknown>;
  }): boolean;
  isMainWindow(win: BrowserWindowLike): boolean;
  isLastBusinessWindow(): boolean;
  bootstrapOverride(): Record<string, unknown>;
  rememberHostId(windowId: number, hostId: string): void;
  onWindowTabs(windowId: number, paths: unknown): void;
}

const FLAG = 'conversation-window';

function flagEnabled(): boolean {
  const runtime = (
    globalThis as unknown as {
      __zcodePatches?: { flags?: Record<string, boolean> };
    }
  ).__zcodePatches;
  if (!runtime?.flags) return true;
  return runtime.flags[FLAG] !== false;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || trimmed.includes('\u0000')) return null;
  return trimmed;
}

function cleanOptionalText(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  return cleanText(value, max);
}

function cleanView(value: unknown): SnapshotView | null | undefined {
  if (value === null) return null;
  if (!isObject(value)) return undefined;
  const surface = value.surface;
  const floating = value.floating;
  if (surface !== 'conversation' && surface !== 'side-pane') return undefined;
  if (floating !== 'collapsed' && floating !== 'expanded' && floating !== 'minimized') {
    return undefined;
  }
  return { surface, floating };
}

function cleanSnapshot(value: unknown): DetachSnapshot | null {
  if (!isObject(value)) return null;
  if (typeof value.sidePaneOpen !== 'boolean') return null;
  const fullView = cleanView(value.fullView);
  if (fullView === undefined) return null;
  return { sidePaneOpen: value.sidePaneOpen, fullView };
}

function validateOpenPayload(value: unknown): {
  workspacePath: string;
  sessionId: string;
  title: string;
  snapshot: DetachSnapshot;
} | null {
  if (!isObject(value)) return null;
  const workspacePath = cleanText(value.workspacePath, 4096);
  const sessionId = cleanText(value.sessionId, 256);
  if (!workspacePath || !sessionId || sessionId === '__draft__') return null;
  const workspaceIdentity = cleanOptionalText(value.workspaceIdentity, 4096);
  if (workspaceIdentity) return null;
  const remoteSessionId = cleanOptionalText(value.remoteSessionId, 256);
  if (remoteSessionId) return null;
  if (typeof value.purpose === 'string' && value.purpose === 'conversation') return null;
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 500) : '';
  const snapshot = cleanSnapshot(value.snapshot);
  if (!snapshot) return null;
  return { workspacePath, sessionId, title: title || sessionId, snapshot };
}

function cleanSidePanePush(value: unknown): {
  workspaceKey: string;
  ownerTaskId: string;
  tabs: Record<string, unknown>[];
  removedIds: string[];
  activeTabId?: string | null;
  reveal: boolean;
} | null {
  if (!isObject(value)) return null;
  const workspaceKey = cleanText(value.workspaceKey, 4096);
  const ownerTaskId = cleanText(value.ownerTaskId, 256);
  if (!workspaceKey || !ownerTaskId) return null;
  if (value.tabs !== undefined && !Array.isArray(value.tabs)) return null;
  const tabs: Record<string, unknown>[] = [];
  if (Array.isArray(value.tabs)) {
    for (const raw of value.tabs.slice(0, 64)) {
      if (!isObject(raw)) continue;
      if (!cleanText(raw.id, 512) || !cleanText(raw.type, 128)) continue;
      tabs.push(raw);
    }
  }
  const removedIds: string[] = [];
  if (Array.isArray(value.removedIds)) {
    for (const raw of value.removedIds.slice(0, 64)) {
      const id = cleanText(raw, 512);
      if (id && !removedIds.includes(id)) removedIds.push(id);
    }
  }
  const hasActive =
    Object.prototype.hasOwnProperty.call(value, 'activeTabId') && value.activeTabId !== undefined;
  const activeTabId = hasActive ? activeTabIdOf(value.activeTabId) : undefined;
  if (tabs.length === 0 && removedIds.length === 0 && !activeTabId) return null;
  return {
    workspaceKey,
    ownerTaskId,
    tabs,
    removedIds,
    ...(activeTabId !== undefined ? { activeTabId } : {}),
    reveal: value.reveal !== false,
  };
}

function activeTabIdOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 512 ? trimmed : null;
}

/**
 * Main-process owner of the detached conversation window registry. It creates
 * the small window through the official createWindow chain, attaches it to the
 * same Window Host as the main window through one more service port, tracks
 * window types, keeps the shared Host alive while a small window is open, and
 * restores the conversation layout when the small window closes.
 */
export default (host: MainHost): void => {
  const electron = host.require<MainElectron>('electron');
  const { BrowserWindow, app, ipcMain } = electron;

  const windows = new Map<number, WindowRecord>();
  const byWc = new Map<number, WindowRecord>();
  const detachments = new Map<string, DetachRecord>();
  const mainViewByWin = new Map<number, ViewRecord>();
  const mainTabsByWin = new Map<number, Set<string>>();
  const mainStateSynced = new Set<number>();
  const needsReadyState = new Set<number>();
  const hostStartupPayloads = new Map<UtilityProcessLike, StartupPayload>();
  const hostIdsByWin = new Map<number, string>();
  let retainedHost: RetainedHost | null = null;
  let lastClosedMainView: ViewRecord | null = null;
  const pendingRestores: RestoreEntry[] = [];

  const log = (message: string, ...args: unknown[]): void => {
    try {
      host.logger.info(`[conversation-window] ${message}`, ...args);
    } catch {
      // Logging must never break window lifecycle.
    }
  };

  const workspaceKeyOf = (workspacePath: string, workspaceIdentity?: string): string =>
    workspaceIdentity?.trim() || workspacePath;

  const detachKey = (workspacePath: string, sessionId: string): string =>
    JSON.stringify([workspaceKeyOf(workspacePath), sessionId]);

  const publicRecord = (record: DetachRecord): PublicRecord => ({
    key: record.key,
    sessionId: record.sessionId,
    workspacePath: record.workspacePath,
    ...(record.workspaceIdentity ? { workspaceIdentity: record.workspaceIdentity } : {}),
    workspaceKey: record.workspaceKey,
    title: record.title,
    running: record.running,
    snapshot: record.snapshot,
    projectClosed: record.projectClosed,
    windowId: record.windowId,
    mainWindowId: record.mainWindowId,
  });

  const liveConversationWindows = (): WindowRecord[] =>
    [...windows.values()].filter(
      (record) => record.type === 'conversation' && record.win && !record.win.isDestroyed(),
    );

  const liveMainWindows = (): WindowRecord[] =>
    [...windows.values()].filter(
      (record) => record.type === 'main' && record.win && !record.win.isDestroyed(),
    );

  const focusWindow = (win: BrowserWindowLike | null): boolean => {
    if (!win || win.isDestroyed()) return false;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
    return true;
  };

  const broadcastChanged = (extra?: Record<string, unknown>): void => {
    const payload: Record<string, unknown> = {
      records: [...detachments.values()].map(publicRecord),
      ...(extra ?? {}),
    };
    for (const record of windows.values()) {
      if (record.type !== 'main' && record.type !== 'conversation') continue;
      const win = record.win;
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) continue;
      try {
        win.webContents.send('zp:detach:changed', payload);
      } catch {
        // A window can disappear between the check and the send.
      }
    }
  };

  const deliverRestored = (record: DetachRecord): void => {
    const entry: RestoreEntry = {
      record: publicRecord(record),
      projectClosed: record.projectClosed,
    };
    const readyMains = liveMainWindows().filter((record2) => mainStateSynced.has(record2.wcId));
    if (readyMains.length === 0) {
      pendingRestores.push(entry);
      return;
    }
    for (const main of readyMains) {
      try {
        main.win.webContents.send('zp:detach:changed', {
          records: [...detachments.values()].map(publicRecord),
          restored: [entry],
        });
      } catch {
        pendingRestores.push(entry);
      }
    }
  };

  const removeDetachment = (record: DetachRecord): void => {
    if (!detachments.delete(record.key)) return;
    deliverRestored(record);
  };

  const api: DetachMainApi = {
    registerWindow(win, wcId, windowId, meta) {
      const previous = windows.get(windowId);
      if (meta?.type === 'conversation') {
        const record: WindowRecord = {
          type: 'conversation',
          windowId,
          wcId,
          win,
          ...(typeof meta.key === 'string' ? { key: meta.key } : {}),
        };
        windows.set(windowId, record);
        byWc.set(wcId, record);
        if (meta.host) {
          host.hostMap.set(wcId, meta.host);
          needsReadyState.add(wcId);
          const payload = host.getStartupPayload(meta.host);
          if (payload) hostStartupPayloads.set(meta.host, payload);
        }
        return;
      }
      if (!previous || previous.type !== 'main') {
        const record: WindowRecord = { type: 'main', windowId, wcId, win };
        windows.set(windowId, record);
        byWc.set(wcId, record);
      } else {
        previous.wcId = wcId;
        previous.win = win;
        byWc.set(wcId, previous);
      }
      for (const detach of detachments.values()) {
        detach.mainWindowId = windowId;
      }
    },

    resolveHost(wcId) {
      const record = byWc.get(wcId);
      if (!record) return host.hostMap.get(wcId);
      if (record.type === 'conversation') return host.hostMap.get(wcId);
      if (record.type !== 'main' || !retainedHost) return host.hostMap.get(wcId);
      const retained = retainedHost;
      const child = retained.child;
      if (!child || child.pid === undefined) {
        retainedHost = null;
        return host.hostMap.get(wcId);
      }
      host.hostMap.set(wcId, child);
      if (retained.oldWcId !== wcId && host.hostMap.get(retained.oldWcId) === child) {
        host.hostMap.delete(retained.oldWcId);
      }
      const payload =
        retained.startupPayload ?? host.getStartupPayload(child) ?? hostStartupPayloads.get(child);
      if (payload) {
        retained.startupPayload = payload;
        hostStartupPayloads.set(child, payload);
      }
      if (retained.hostId) {
        hostIdsByWin.set(record.windowId, retained.hostId);
        try {
          host.windowTaskRealtimeHostIdMap.set(record.windowId, retained.hostId);
        } catch {
          // The map is only used to route task realtime updates.
        }
        const keys = retained.workspaceKeys;
        try {
          host.windowWorkspaceMap.set(record.windowId, new Set(keys));
        } catch {
          // Best effort restoration of window workspace keys.
        }
        try {
          host.taskRealtimeBus.registerHost({
            hostId: retained.hostId,
            windowId: record.windowId,
            child,
            workspaceKeys: keys,
          });
        } catch {
          // Existing realtime registration remains usable until the next sync.
        }
      }
      needsReadyState.add(wcId);
      return child;
    },

    startupPayload(child) {
      return hostStartupPayloads.get(child) ?? host.getStartupPayload(child);
    },

    afterAttach(win, payload) {
      const wcId = win.webContents.id;
      const record = byWc.get(wcId);
      if (record?.type === 'conversation') {
        host.hostMap.delete(wcId);
      }
      if (record?.type === 'main' && retainedHost && host.hostMap.get(wcId) === retainedHost.child) {
        retainedHost = null;
      }
      if (needsReadyState.delete(wcId) && payload?.databaseStartupId) {
        const now = Date.now();
        try {
          win.webContents.send('zcode:database-startup-state', {
            schemaVersion: 1,
            startupId: payload.databaseStartupId,
            attemptId: `zp-detach-${now}`,
            sequence: 1,
            startedAt: now,
            updatedAt: now,
            phase: 'ready',
            databasePhase: 'ready',
            disk: [],
          });
        } catch {
          // The window may close immediately after dom-ready.
        }
      }
    },

    handleWindowClosed(info) {
      const { wcId, windowId, options } = info;
      const record = byWc.get(wcId) ?? windows.get(windowId);
      byWc.delete(wcId);
      const current = windows.get(windowId);
      if (current && current.wcId === wcId) windows.delete(windowId);
      needsReadyState.delete(wcId);
      mainStateSynced.delete(wcId);
      if (!record) return false;
      if (record.type === 'conversation') {
        host.hostMap.delete(wcId);
        if (record.key) {
          const detach = detachments.get(record.key);
          if (detach) removeDetachment(detach);
        }
        return false;
      }
      if (record.type !== 'main') return false;
      const view = mainViewByWin.get(windowId) ?? null;
      mainViewByWin.delete(windowId);
      lastClosedMainView = view && view.detachedKey ? view : null;
      const tabs = mainTabsByWin.get(windowId);
      mainTabsByWin.delete(windowId);
      const hostId = hostIdsByWin.get(windowId);
      hostIdsByWin.delete(windowId);
      const child = host.hostMap.get(wcId);
      const quitting = Boolean(host.forceQuitRef.current);
      if (!quitting && liveConversationWindows().length > 0 && child) {
        const payload = hostStartupPayloads.get(child) ?? host.getStartupPayload(child);
        if (payload) hostStartupPayloads.set(child, payload);
        retainedHost = {
          child,
          ...(payload ? { startupPayload: payload } : {}),
          oldWcId: wcId,
          oldWindowId: windowId,
          ...(hostId ? { hostId } : {}),
          workspaceKeys: tabs ? [...tabs] : [],
        };
        if (typeof child.once === 'function') {
          child.once('exit', () => {
            if (retainedHost?.child === child) retainedHost = null;
          });
        }
        const disposeRemote = options.disposeRemoteWorkspaceSessionsForWindow;
        if (typeof disposeRemote === 'function') {
          try {
            disposeRemote(wcId, `${info.label}:window-closed`);
          } catch {
            // Remote session cleanup is best effort on local-only detaches.
          }
        }
        return true;
      }
      return false;
    },

    isMainWindow(win) {
      const record = windows.get(win.id);
      return record ? record.type === 'main' : false;
    },

    isLastBusinessWindow() {
      const count = [...windows.values()].filter(
        (record) =>
          (record.type === 'main' || record.type === 'conversation') &&
          record.win &&
          !record.win.isDestroyed(),
      ).length;
      return count <= 1;
    },

    bootstrapOverride() {
      const view = lastClosedMainView;
      if (!view || !view.detachedKey) return {};
      lastClosedMainView = null;
      return {
        initialWorkspacePath: view.workspacePath,
        ...(view.workspaceIdentity ? { initialWorkspaceIdentity: view.workspaceIdentity } : {}),
        initialTaskId: view.taskId,
        initialWorkspacePurpose: 'project',
      };
    },

    rememberHostId(windowId, hostId) {
      if (typeof hostId === 'string' && hostId) hostIdsByWin.set(windowId, hostId);
    },

    onWindowTabs(windowId, rawPaths) {
      if (!Array.isArray(rawPaths)) return;
      const record = windows.get(windowId);
      if (!record || record.type !== 'main') return;
      const paths = new Set(
        rawPaths.filter((path): path is string => typeof path === 'string' && path.length > 0),
      );
      const previous = mainTabsByWin.get(windowId);
      mainTabsByWin.set(windowId, paths);
      if (!previous) return;
      for (const detach of detachments.values()) {
        const present = paths.has(detach.workspacePath);
        if (previous.has(detach.workspacePath) && !present) {
          detach.projectClosed = true;
        } else if (present) {
          detach.projectClosed = false;
        }
      }
    },
  };

  (globalThis as unknown as { __zcodeDetachMain?: DetachMainApi }).__zcodeDetachMain = api;

  app.on('browser-window-created', (...args: unknown[]) => {
    const win = args[1] as BrowserWindowLike | undefined;
    if (!win || !win.webContents) return;
    if (!windows.has(win.id)) {
      const wcId = win.webContents.id;
      const record: WindowRecord = {
        type: 'auxiliary',
        windowId: win.id,
        wcId,
        win,
      };
      windows.set(win.id, record);
      byWc.set(wcId, record);
      win.on('closed', () => {
        const current = windows.get(win.id);
        if (current === record) windows.delete(win.id);
        if (byWc.get(wcId) === record) byWc.delete(wcId);
      });
    }
  });

  const senderContext = (
    event: IpcEvent,
    roles: readonly WindowRecord['type'][],
  ): { win: BrowserWindowLike; record: WindowRecord } | null => {
    try {
      const sender = event.sender;
      if (!sender || sender.isDestroyed()) return null;
      if (
        event.senderFrame !== undefined &&
        event.senderFrame !== (sender as unknown as { mainFrame?: unknown }).mainFrame
      ) {
        return null;
      }
      if (!isAppWindow(sender.getURL())) return null;
      const win = BrowserWindow.fromWebContents(sender);
      if (!win || win.isDestroyed()) return null;
      const record = byWc.get(sender.id) ?? windows.get(win.id);
      if (!record || !roles.includes(record.type)) return null;
      return { win, record };
    } catch {
      return null;
    }
  };

  ipcMain.on('zp:detach:state', (event) => {
    try {
      const context = senderContext(event, ['main', 'conversation']);
      if (!context) {
        event.returnValue = { role: 'auxiliary', records: [], restored: [] };
        return;
      }
      const { win, record } = context;
      if (record.type === 'main') {
        mainStateSynced.add(record.wcId);
        const restored = pendingRestores.splice(0);
        event.returnValue = {
          role: 'main',
          windowId: win.id,
          records: [...detachments.values()].map(publicRecord),
          restored,
        };
        return;
      }
      const own = record.key ? detachments.get(record.key) : undefined;
      event.returnValue = {
        role: 'conversation',
        windowId: win.id,
        record: own ? publicRecord(own) : null,
        records: [],
        restored: [],
      };
    } catch {
      event.returnValue = { role: 'auxiliary', records: [], restored: [] };
    }
  });

  ipcMain.handle('zp:detach:open', (event, payload) => {
    if (!flagEnabled()) return { ok: false, error: 'disabled' };
    const context = senderContext(event, ['main']);
    if (!context) return { ok: false, error: 'forbidden' };
    const data = validateOpenPayload(payload);
    if (!data) return { ok: false, error: 'invalid' };
    const key = detachKey(data.workspacePath, data.sessionId);
    const existing = detachments.get(key);
    if (existing) {
      const existingWin = BrowserWindow.fromId(existing.windowId);
      focusWindow(existingWin);
      return { ok: true, existed: true, key };
    }
    if (detachments.size > 0) {
      for (const record of detachments.values()) {
        if (
          record.sessionId === data.sessionId &&
          record.workspaceKey === workspaceKeyOf(data.workspacePath)
        ) {
          focusWindow(BrowserWindow.fromId(record.windowId));
          return { ok: true, existed: true, key: record.key };
        }
      }
    }
    let sourceHost = host.hostMap.get(event.sender.id);
    if (!sourceHost) {
      for (const candidate of host.hostMap.values()) {
        if (candidate && candidate.pid !== undefined) {
          sourceHost = candidate;
          break;
        }
      }
    }
    if (!sourceHost) return { ok: false, error: 'host-unavailable' };
    const startup = host.getStartupPayload(sourceHost);
    if (startup) hostStartupPayloads.set(sourceHost, startup);

    let win: BrowserWindowLike | undefined;
    try {
      win = host.createWindowLifecycle({
        iconPath: host.iconPath,
        preloadPath: host.preloadPath,
        logger: host.logger,
        forceQuitRef: host.forceQuitRef,
        handleBeforeClose: () => false,
        windowHostProcessMap: host.hostMap,
        spawnHostProcess: () => {
          throw new Error('conversation window must reuse the existing host');
        },
        disposeHostProcess: () => {},
        syncAutoUpdaterStateToWindow: () => {},
        syncReadyUpdateToWindow: () => {},
        syncPostUpdateReleaseNotesToWindow: () => {},
        webRemoteControlManager: host.webRemoteControlManager,
        disposeRemoteWorkspaceSessionsForWindow: () => {},
        reattachRemoteWorkspaceSessionsForWindow: () => {},
        bootstrap: {
          restoreSession: false,
          supportsSettings: false,
          initialWorkspacePath: data.workspacePath,
          initialWorkspacePurpose: 'project',
          initialTaskId: data.sessionId,
          windowKind: 'conversation',
        },
        agentWarmupTargets: [],
        agentSpawnFallbackCwd: data.workspacePath,
        deviceMid: host.deviceMid,
        runtimeProcessEnvFallbackPatch: {},
        currentApplicationLocale: () => 'zh-CN',
        currentReplyLanguage: () => null,
        initialWindowSize: { width: 480, height: 800, maximized: false },
        resolveBrowserViewOwner: () => undefined,
        zpDetach: {
          type: 'conversation',
          key,
          host: sourceHost,
          workspacePath: data.workspacePath,
          sessionId: data.sessionId,
          title: data.title,
        },
      });
    } catch (error) {
      log('failed to create conversation window', error);
      return { ok: false, error: 'create-failed' };
    }
    if (!win) return { ok: false, error: 'create-failed' };
    try {
      win.setTitle(data.title);
      win.on('page-title-updated', (...args: unknown[]) => {
        const event = args[0] as { preventDefault?: () => void } | undefined;
        event?.preventDefault?.();
        if (!win?.isDestroyed()) win?.setTitle(data.title);
      });
      win.center();
    } catch {
      // Window chrome tweaks are optional.
    }
    const record: DetachRecord = {
      key,
      sessionId: data.sessionId,
      workspacePath: data.workspacePath,
      workspaceKey: workspaceKeyOf(data.workspacePath),
      title: data.title,
      running: false,
      snapshot: data.snapshot,
      projectClosed: false,
      windowId: win.id,
      mainWindowId: context.win.id,
      wcId: win.webContents.id,
      createdAt: Date.now(),
    };
    detachments.set(key, record);
    const windowRecord = windows.get(win.id);
    if (windowRecord) windowRecord.key = key;
    broadcastChanged();
    return { ok: true, existed: false, key, record: publicRecord(record) };
  });

  ipcMain.handle('zp:detach:focus', (event, rawKey) => {
    if (!flagEnabled()) return { ok: false, error: 'disabled' };
    const context = senderContext(event, ['main', 'conversation']);
    if (!context) return { ok: false, error: 'forbidden' };
    const key = cleanText(rawKey, 9000);
    if (!key) return { ok: false, error: 'invalid' };
    const record = detachments.get(key);
    if (!record) return { ok: false, error: 'missing' };
    const win = BrowserWindow.fromId(record.windowId);
    const focused = focusWindow(win);
    if (!focused) removeDetachment(record);
    return { ok: focused, ...(focused ? {} : { error: 'missing' }) };
  });

  ipcMain.handle('zp:detach:take-back', (event, rawKey) => {
    if (!flagEnabled()) return { ok: false, error: 'disabled' };
    const context = senderContext(event, ['main', 'conversation']);
    if (!context) return { ok: false, error: 'forbidden' };
    const key = cleanText(rawKey, 9000);
    if (!key) return { ok: false, error: 'invalid' };
    const record = detachments.get(key);
    if (!record) return { ok: false, error: 'missing' };
    if (context.record.type === 'conversation' && context.record.key !== key) {
      return { ok: false, error: 'forbidden' };
    }
    const win = BrowserWindow.fromId(record.windowId);
    if (win && !win.isDestroyed()) {
      try {
        win.close();
      } catch {
        // Fall back to explicit cleanup below.
      }
    }
    if (detachments.has(key)) removeDetachment(record);
    return { ok: true };
  });

  ipcMain.handle('zp:detach:close-self', (event) => {
    if (!flagEnabled()) return { ok: false, error: 'disabled' };
    const context = senderContext(event, ['conversation']);
    if (!context) return { ok: false, error: 'forbidden' };
    const record = context.record.key ? detachments.get(context.record.key) : undefined;
    if (!record) return { ok: false, error: 'missing' };
    try {
      context.win.close();
    } catch {
      // Cleanup below still removes the record.
    }
    if (detachments.has(record.key)) removeDetachment(record);
    return { ok: true };
  });

  ipcMain.handle('zp:detach:always-on-top', (event, rawValue) => {
    if (!flagEnabled()) return { ok: false, error: 'disabled' };
    const context = senderContext(event, ['conversation']);
    if (!context) return { ok: false, error: 'forbidden' };
    const value = rawValue === true;
    try {
      context.win.setAlwaysOnTop(value);
    } catch {
      return { ok: false, error: 'failed' };
    }
    return { ok: true, value };
  });

  ipcMain.on('zp:detach:running', (event, rawValue) => {
    if (!flagEnabled()) return;
    const context = senderContext(event, ['conversation']);
    if (!context) return;
    const record = context.record.key ? detachments.get(context.record.key) : undefined;
    if (!record) return;
    const running = rawValue === true;
    if (record.running === running) return;
    record.running = running;
    broadcastChanged();
  });

  ipcMain.on('zp:detach:view', (event, rawView) => {
    if (!flagEnabled()) return;
    const context = senderContext(event, ['main']);
    if (!context || !isObject(rawView)) return;
    const workspacePath = cleanText(rawView.workspacePath, 4096);
    if (!workspacePath) return;
    const workspaceIdentity = cleanOptionalText(rawView.workspaceIdentity, 4096);
    const taskId = typeof rawView.taskId === 'string' && rawView.taskId.length <= 256 ? rawView.taskId : null;
    const detachedKey =
      typeof rawView.detachedKey === 'string' && rawView.detachedKey.length <= 9000
        ? rawView.detachedKey
        : null;
    mainViewByWin.set(context.win.id, {
      workspacePath,
      ...(workspaceIdentity ? { workspaceIdentity } : {}),
      taskId,
      detachedKey,
    });
  });

  ipcMain.on('zp:detach:side-pane', (event, rawPayload) => {
    if (!flagEnabled()) return;
    const context = senderContext(event, ['conversation']);
    if (!context) return;
    const record = context.record.key ? detachments.get(context.record.key) : undefined;
    if (!record) return;
    const payload = cleanSidePanePush(rawPayload);
    if (!payload) return;
    if (payload.workspaceKey !== record.workspaceKey || payload.ownerTaskId !== record.sessionId) return;
    const mainWin = BrowserWindow.fromId(record.mainWindowId);
    if (!mainWin || mainWin.isDestroyed() || mainWin.webContents.isDestroyed()) return;
    try {
      mainWin.webContents.send('zp:detach:side-pane', {
        key: record.key,
        workspaceKey: payload.workspaceKey,
        ownerTaskId: payload.ownerTaskId,
        tabs: payload.tabs,
        ...(payload.removedIds.length > 0 ? { removedIds: payload.removedIds } : {}),
        ...(payload.activeTabId !== undefined ? { activeTabId: payload.activeTabId } : {}),
        reveal: payload.reveal,
      });
    } catch {
      // The main window may close between the check and the send.
    }
  });

  const runtime = (
    globalThis as unknown as {
      __zcodePatches?: {
        subscribe?: (listener: () => void) => () => void;
      };
    }
  ).__zcodePatches;
  try {
    runtime?.subscribe?.(() => {
      if (flagEnabled()) return;
      for (const record of [...detachments.values()]) {
        const win = BrowserWindow.fromId(record.windowId);
        if (win && !win.isDestroyed()) {
          try {
            win.close();
          } catch {
            // Closing continues through the normal closed handler.
          }
        }
        if (detachments.has(record.key)) removeDetachment(record);
      }
    });
  } catch {
    // Settings subscription is optional.
  }
};
