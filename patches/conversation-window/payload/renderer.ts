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

interface RestoreEntry {
  record: PublicRecord;
  projectClosed: boolean;
}

interface BridgeState {
  role: 'main' | 'conversation' | 'auxiliary';
  windowId?: number;
  record?: PublicRecord | null;
  records?: PublicRecord[];
  restored?: RestoreEntry[];
}

interface ChangedPayload {
  records?: PublicRecord[];
  restored?: RestoreEntry[];
}

interface DetachBridge {
  stateSync(): unknown;
  open(payload: unknown): Promise<{ ok?: boolean; existed?: boolean } | null>;
  focus(key: string): Promise<unknown>;
  takeBack(key: string): Promise<unknown>;
  closeSelf(): Promise<unknown>;
  setAlwaysOnTop(value: boolean): Promise<unknown>;
  reportRunning(value: boolean): void;
  reportView(value: unknown): void;
  pushSidePane?(value: unknown): void;
  onSidePane?(listener: (payload: unknown) => void): () => void;
  onChanged(listener: (payload: unknown) => void): () => void;
}

interface SidePanePayload {
  key?: string;
  workspaceKey: string;
  ownerTaskId: string;
  tabs: Record<string, unknown>[];
  removedIds?: string[];
  activeTabId?: string | null;
  reveal: boolean;
}

interface SidePaneReport {
  workspaceKey: string;
  ownerTaskId: string;
  tabs: Record<string, unknown>[];
  activeTabId: string | null;
  reveal: boolean;
}

interface RowMeta {
  workspacePath: string;
  workspaceIdentity?: string;
  sessionId: string;
  title: string;
  purpose?: string;
  remoteSessionId?: string;
}

interface RendererHost {
  buildKey(args: { workspacePath: string; workspaceIdentity?: string; taskId: string | null }): string | null;
  peekFull(key: string | null, ownerId: string | null | undefined): SnapshotView | null;
  saveFull(key: string | null, ownerId: string | null | undefined, value: SnapshotView | null): void;
  readMemory(key: string | null): {
    isSidePaneCollapsed?: boolean;
    sidePaneCollapsedByOwner?: Record<string, boolean>;
  } | null;
  getCollapsedPref(
    memory: { sidePaneCollapsedByOwner?: Record<string, boolean> } | null,
    ownerId: string | null | undefined,
  ): boolean | undefined;
  saveCollapsedPref(key: string | null, ownerId: string | null | undefined, collapsed: boolean): void;
}

interface MainViewRecord {
  workspacePath: string;
  workspaceIdentity?: string;
  taskId: string | null;
  detachedKey: string | null;
}

interface TaskLike {
  taskId?: unknown;
  workspacePath?: unknown;
  workspaceIdentity?: unknown;
  workspacePurpose?: unknown;
  title?: unknown;
}

interface DetachApi {
  isSmallWindow(): boolean;
  isMainWindow(): boolean;
  activeRecordFor(workspaceKey: string, taskId: string | null): PublicRecord | null;
  forceSidePaneOpen(
    workspacePath: string,
    workspaceIdentity: string | undefined,
    ownerId: string | null,
  ): boolean;
  detachedInfo(
    workspacePath: string | undefined,
    workspaceIdentity: string | undefined,
    taskId: string | null,
  ): {
    key: string;
    running: boolean;
    onFocus: () => void;
    onRecall: () => void;
  } | null;
  focus(key: string): void;
  interceptSelect(workspacePath: string, taskId: string, workspaceIdentity: string | undefined): boolean;
  registerSelectTask(fn: (workspacePath: string, taskId: string, identity?: string) => void): void;
  openDetach(meta: RowMeta): Promise<void>;
  takeBack(key: string): void;
  subscribe(listener: () => void): () => void;
  reportMainView(view: MainViewRecord): void;
  reportSidePane(payload: unknown): void;
  registerSidePaneApplier(fn: (payload: SidePanePayload) => boolean): () => void;
  shouldHandleUnread(target: {
    workspacePath?: unknown;
    workspaceIdentity?: unknown;
    taskId?: unknown;
  }): boolean;
  canDetachTask(task: TaskLike | null | undefined, remoteSessionId?: string): boolean;
}

function flagEnabled(): boolean {
  const runtime = (
    globalThis as unknown as {
      __zcodePatches?: { flags?: Record<string, boolean> };
    }
  ).__zcodePatches;
  if (!runtime?.flags) return true;
  return runtime.flags['conversation-window'] !== false;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanTabs(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (tab): tab is Record<string, unknown> =>
        isObject(tab) && typeof tab.id === 'string' && typeof tab.type === 'string',
    )
    .slice(0, 64);
}

function cleanRemovedIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const raw of value.slice(0, 64)) {
    if (typeof raw === 'string' && raw && raw.length <= 512 && !ids.includes(raw)) ids.push(raw);
  }
  return ids;
}

/** Full scoped snapshot as reported by the small window before it is diffed. */
function cleanSidePaneReport(value: unknown): SidePaneReport | null {
  if (!isObject(value)) return null;
  const workspaceKey = typeof value.workspaceKey === 'string' ? value.workspaceKey : '';
  const ownerTaskId = typeof value.ownerTaskId === 'string' ? value.ownerTaskId : '';
  if (!workspaceKey || !ownerTaskId || !Array.isArray(value.tabs)) return null;
  return {
    workspaceKey,
    ownerTaskId,
    tabs: cleanTabs(value.tabs),
    activeTabId: typeof value.activeTabId === 'string' && value.activeTabId ? value.activeTabId : null,
    reveal: value.reveal !== false,
  };
}

/** Delta payload carried from the small window to the main window. */
function cleanSidePanePayload(value: unknown): SidePanePayload | null {
  if (!isObject(value)) return null;
  const workspaceKey = typeof value.workspaceKey === 'string' ? value.workspaceKey : '';
  const ownerTaskId = typeof value.ownerTaskId === 'string' ? value.ownerTaskId : '';
  if (!workspaceKey || !ownerTaskId) return null;
  const tabs = cleanTabs(value.tabs);
  const removedIds = cleanRemovedIds(value.removedIds);
  const hasActive =
    Object.prototype.hasOwnProperty.call(value, 'activeTabId') && value.activeTabId !== undefined;
  let activeTabId: string | null | undefined;
  if (hasActive) {
    activeTabId = typeof value.activeTabId === 'string' && value.activeTabId ? value.activeTabId : null;
  }
  if (tabs.length === 0 && removedIds.length === 0 && !activeTabId) return null;
  const key = typeof value.key === 'string' && value.key ? value.key : undefined;
  return {
    ...(key ? { key } : {}),
    workspaceKey,
    ownerTaskId,
    tabs,
    ...(removedIds.length > 0 ? { removedIds } : {}),
    ...(activeTabId !== undefined ? { activeTabId } : {}),
    reveal: value.reveal !== false,
  };
}

/**
 * Renderer side of the detached conversation window feature: mirrors the main
 * process registry, seeds and restores the side pane memory snapshots, drives
 * the task row drag / context menu entry, and owns the small window chrome.
 */
export default (host: RendererHost): void => {
  if (!flagEnabled()) return;
  const bridge = (window as unknown as { zcodeDetach?: DetachBridge }).zcodeDetach;
  if (!bridge) return;

  let state: BridgeState;
  try {
    const raw = bridge.stateSync();
    state = isObject(raw)
      ? (raw as unknown as BridgeState)
      : { role: 'auxiliary', records: [], restored: [] };
  } catch {
    state = { role: 'auxiliary', records: [], restored: [] };
  }
  const isSmall = state.role === 'conversation';
  const isMain = state.role === 'main';
  const listeners = new Set<() => void>();
  let records = new Map<string, PublicRecord>();
  let selfRecord: PublicRecord | null = state.record ?? null;
  let selector: ((workspacePath: string, taskId: string, identity?: string) => void) | null = null;
  let selectBypass = 0;
  let lastReportedView = '';
  let lastMainView: MainViewRecord | null = null;
  const pendingOpenKeys = new Set<string>();
  const sidePaneAppliers = new Set<(payload: SidePanePayload) => boolean>();
  const pendingSidePane: SidePanePayload[] = [];
  const lastSidePaneReports = new Map<string, { tabs: Map<string, string>; activeTabId: string | null }>();

  const flushPendingSidePane = (): void => {
    if (!isMain) return;
    for (const payload of [...pendingSidePane]) {
      for (const applier of [...sidePaneAppliers]) {
        let consumed = false;
        try {
          consumed = applier(payload) === true;
        } catch {
          consumed = false;
        }
        if (!consumed) continue;
        const index = pendingSidePane.indexOf(payload);
        if (index >= 0) pendingSidePane.splice(index, 1);
        break;
      }
    }
  };

  const deliverSidePane = (raw: unknown): void => {
    const payload = cleanSidePanePayload(raw);
    if (!payload) return;
    for (const applier of [...sidePaneAppliers]) {
      try {
        if (applier(payload) === true) return;
      } catch {
        // Try the next applier; a broken view must not swallow the request.
      }
    }
    pendingSidePane.push(payload);
    while (pendingSidePane.length > 16) pendingSidePane.shift();
  };

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A hook listener must not break the registry update.
      }
    }
  };

  const memoryKeyOf = (record: PublicRecord): string | null =>
    host.buildKey({
      workspacePath: record.workspacePath,
      workspaceIdentity: record.workspaceIdentity,
      taskId: record.sessionId,
    });

  const seedFromRecord = (record: PublicRecord): void => {
    if (!isMain) return;
    const key = memoryKeyOf(record);
    if (!key) return;
    host.saveFull(key, record.sessionId, record.snapshot.fullView);
    host.saveCollapsedPref(key, record.sessionId, !record.snapshot.sidePaneOpen);
  };

  const restoreEntry = (entry: RestoreEntry): void => {
    if (!isMain || !entry || !isObject(entry.record)) return;
    const record = entry.record;
    const key = memoryKeyOf(record);
    if (!key) return;
    if (entry.projectClosed) {
      host.saveFull(key, record.sessionId, null);
      host.saveCollapsedPref(key, record.sessionId, true);
      return;
    }
    host.saveFull(key, record.sessionId, record.snapshot.fullView);
    host.saveCollapsedPref(key, record.sessionId, !record.snapshot.sidePaneOpen);
  };

  const acceptRecords = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    const next = new Map<string, PublicRecord>();
    for (const item of list) {
      if (!isObject(item) || typeof item.key !== 'string') continue;
      next.set(item.key, item as unknown as PublicRecord);
    }
    records = next;
    if (isSmall && selfRecord) selfRecord = records.get(selfRecord.key) ?? selfRecord;
  };

  if (Array.isArray(state.records)) {
    acceptRecords(state.records);
    if (isMain) {
      for (const record of records.values()) seedFromRecord(record);
    }
  }
  if (Array.isArray(state.restored) && isMain) {
    for (const entry of state.restored) restoreEntry(entry);
  }

  const applyChanged = (payload: unknown): void => {
    if (!isObject(payload)) return;
    const changed = payload as ChangedPayload;
    if (changed.records !== undefined) acceptRecords(changed.records);
    if (isMain && Array.isArray(changed.restored)) {
      for (const entry of changed.restored) restoreEntry(entry);
    }
    if (isSmall) updateTitle();
    notify();
  };

  try {
    bridge.onChanged(applyChanged);
  } catch {
    // The bridge stays usable even if the change subscription fails.
  }

  if (isMain) {
    try {
      bridge.onSidePane?.((payload) => {
        if (flagEnabled()) deliverSidePane(payload);
      });
    } catch {
      // The small window can still create its own tabs without this subscription.
    }
  }

  const activeRecordFor = (workspaceKey: string, taskId: string | null): PublicRecord | null => {
    if (!isMain || !workspaceKey || !taskId) return null;
    for (const record of records.values()) {
      if (record.workspaceKey === workspaceKey && record.sessionId === taskId) return record;
    }
    return null;
  };

  const isViewingDetached = (record: PublicRecord): boolean => {
    const view = lastMainView;
    if (!view || view.detachedKey !== record.key || view.taskId !== record.sessionId) return false;
    const viewWorkspaceKey = view.workspaceIdentity?.trim() || view.workspacePath;
    return viewWorkspaceKey === record.workspaceKey;
  };

  const eligibleMeta = (meta: RowMeta | null | undefined): meta is RowMeta => {
    if (!meta || typeof meta !== 'object') return false;
    if (typeof meta.workspacePath !== 'string' || !meta.workspacePath.trim()) return false;
    if (typeof meta.sessionId !== 'string' || !meta.sessionId.trim()) return false;
    if (meta.sessionId === '__draft__') return false;
    if (typeof meta.workspaceIdentity === 'string' && meta.workspaceIdentity.trim()) return false;
    if (typeof meta.remoteSessionId === 'string' && meta.remoteSessionId.trim()) return false;
    if (meta.purpose === 'conversation') return false;
    return true;
  };

  const canDetachTask = (task: TaskLike | null | undefined, remoteSessionId?: string): boolean => {
    if (!flagEnabled() || !isMain) return false;
    if (!task || typeof task !== 'object') return false;
    if (typeof remoteSessionId === 'string' && remoteSessionId.trim()) return false;
    const meta: RowMeta = {
      workspacePath: typeof task.workspacePath === 'string' ? task.workspacePath : '',
      ...(typeof task.workspaceIdentity === 'string' ? { workspaceIdentity: task.workspaceIdentity } : {}),
      sessionId: typeof task.taskId === 'string' ? task.taskId : '',
      title: typeof task.title === 'string' ? task.title : '',
      ...(typeof task.workspacePurpose === 'string' ? { purpose: task.workspacePurpose } : {}),
    };
    return eligibleMeta(meta);
  };

  const snapshotFor = (meta: RowMeta): DetachSnapshot => {
    const key = host.buildKey({
      workspacePath: meta.workspacePath,
      workspaceIdentity: meta.workspaceIdentity,
      taskId: meta.sessionId,
    });
    const memory = host.readMemory(key);
    const full = host.peekFull(key, meta.sessionId);
    const pref = host.getCollapsedPref(memory, meta.sessionId);
    const collapsed = typeof pref === 'boolean' ? pref : memory?.isSidePaneCollapsed !== false;
    return {
      sidePaneOpen: !collapsed,
      fullView: full
        ? {
            surface: full.surface === 'conversation' ? 'conversation' : 'side-pane',
            floating: full.floating,
          }
        : null,
    };
  };

  const selectTaskForDetach = (meta: RowMeta): void => {
    if (!selector) return;
    selectBypass += 1;
    try {
      selector(meta.workspacePath, meta.sessionId, meta.workspaceIdentity);
    } catch {
      // Selection failure leaves the detached window usable on its own.
    } finally {
      selectBypass -= 1;
    }
  };

  const openDetach = async (meta: RowMeta): Promise<void> => {
    if (!flagEnabled() || !isMain || !eligibleMeta(meta)) return;
    const workspaceKey = meta.workspaceIdentity?.trim() || meta.workspacePath;
    const existing = activeRecordFor(workspaceKey, meta.sessionId);
    if (existing) {
      void bridge.focus(existing.key);
      // Re-entering from another conversation must show the same detached full-view
      // surface as the initial open, not just bring the small window forward.
      if (!isViewingDetached(existing)) selectTaskForDetach(meta);
      return;
    }
    const pendingKey = JSON.stringify([workspaceKey, meta.sessionId]);
    if (pendingOpenKeys.has(pendingKey)) return;
    pendingOpenKeys.add(pendingKey);
    try {
      const payload = {
        workspacePath: meta.workspacePath,
        ...(meta.workspaceIdentity ? { workspaceIdentity: meta.workspaceIdentity } : {}),
        ...(meta.remoteSessionId ? { remoteSessionId: meta.remoteSessionId } : {}),
        ...(meta.purpose ? { purpose: meta.purpose } : {}),
        sessionId: meta.sessionId,
        title: meta.title || meta.sessionId,
        snapshot: snapshotFor(meta),
      };
      let result: { ok?: boolean; existed?: boolean } | null = null;
      try {
        result = await bridge.open(payload);
      } catch {
        result = null;
      }
      if (!result?.ok || result.existed) return;
      selectTaskForDetach(meta);
    } finally {
      pendingOpenKeys.delete(pendingKey);
    }
  };

  const api: DetachApi = {
    isSmallWindow: () => isSmall,
    isMainWindow: () => isMain,
    activeRecordFor,
    forceSidePaneOpen(workspacePath, workspaceIdentity, ownerId) {
      if (!flagEnabled()) return false;
      if (isSmall) return true;
      if (!isMain || !workspacePath || !ownerId) return false;
      const workspaceKey = workspaceIdentity?.trim() || workspacePath;
      return Boolean(activeRecordFor(workspaceKey, ownerId));
    },
    detachedInfo(workspacePath, workspaceIdentity, taskId) {
      if (!isMain || !workspacePath || !taskId) return null;
      const workspaceKey = workspaceIdentity?.trim() || workspacePath;
      const record = activeRecordFor(workspaceKey, taskId);
      if (!record) return null;
      return {
        key: record.key,
        running: record.running,
        onFocus: () => {
          void bridge.focus(record.key);
        },
        onRecall: () => {
          void bridge.takeBack(record.key);
        },
      };
    },
    focus(key) {
      void bridge.focus(key);
    },
    interceptSelect(workspacePath, taskId, workspaceIdentity) {
      if (!flagEnabled() || !isMain || selectBypass > 0) return false;
      if (!workspacePath || !taskId) return false;
      const workspaceKey = workspaceIdentity?.trim() || workspacePath;
      const record = activeRecordFor(workspaceKey, taskId);
      if (!record) return false;
      void bridge.focus(record.key);
      // Only swallow the selection when the main window already shows this
      // record's detached full-view surface. Otherwise let the host complete
      // the switch so the main window re-enters that surface.
      return isViewingDetached(record);
    },
    registerSelectTask(fn) {
      if (typeof fn === 'function') selector = fn;
    },
    openDetach,
    takeBack(key) {
      void bridge.takeBack(key);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reportMainView(view) {
      if (!isMain || !flagEnabled()) return;
      const normalized = {
        workspacePath: view.workspacePath,
        ...(view.workspaceIdentity ? { workspaceIdentity: view.workspaceIdentity } : {}),
        taskId: view.taskId,
        detachedKey: view.detachedKey,
      };
      const serialized = JSON.stringify(normalized);
      if (serialized === lastReportedView) return;
      lastReportedView = serialized;
      lastMainView = normalized;
      try {
        bridge.reportView(normalized);
      } catch {
        // View reporting is advisory.
      }
      flushPendingSidePane();
    },
    reportSidePane(payload) {
      if (!flagEnabled() || !isSmall) return;
      const data = cleanSidePaneReport(payload);
      if (!data) return;
      // Forward changed/removed tabs for this scope, plus the active tab on
      // every report. The main window can close tabs independently, so an
      // unchanged non-active tab must not be resent, but clicking the active
      // tab again has to reopen it there even when the local state is equal.
      const scopeKey = JSON.stringify([data.workspaceKey, data.ownerTaskId]);
      const previous = lastSidePaneReports.get(scopeKey);
      const currentTabs = new Map<string, { tab: Record<string, unknown>; signature: string }>();
      for (const tab of data.tabs) {
        const id = tab.id;
        if (typeof id !== 'string') continue;
        currentTabs.set(id, { tab, signature: JSON.stringify(tab) });
      }
      const tabs: Record<string, unknown>[] = [];
      for (const [id, entry] of currentTabs) {
        if (previous?.tabs.get(id) !== entry.signature) tabs.push(entry.tab);
      }
      const removedIds: string[] = [];
      if (previous) {
        for (const id of previous.tabs.keys()) {
          if (!currentTabs.has(id)) removedIds.push(id);
        }
      }
      const activeTabId = data.activeTabId;
      const activeTab = activeTabId ? currentTabs.get(activeTabId) : undefined;
      if (activeTab && !tabs.some((tab) => tab.id === activeTabId)) tabs.push(activeTab.tab);
      lastSidePaneReports.set(scopeKey, {
        tabs: new Map([...currentTabs].map(([id, entry]) => [id, entry.signature])),
        activeTabId,
      });
      if (tabs.length === 0 && removedIds.length === 0 && !activeTabId) return;
      try {
        bridge.pushSidePane?.({
          workspaceKey: data.workspaceKey,
          ownerTaskId: data.ownerTaskId,
          tabs,
          ...(removedIds.length > 0 ? { removedIds } : {}),
          ...(activeTabId ? { activeTabId } : {}),
          reveal: data.reveal,
        });
      } catch {
        // Rendering stays usable if the bridge disappears.
      }
    },
    registerSidePaneApplier(fn) {
      if (!flagEnabled() || !isMain || typeof fn !== 'function') return () => undefined;
      sidePaneAppliers.add(fn);
      flushPendingSidePane();
      return () => {
        sidePaneAppliers.delete(fn);
      };
    },
    shouldHandleUnread(target) {
      if (!flagEnabled()) return true;
      if (!target || typeof target.workspacePath !== 'string' || typeof target.taskId !== 'string') {
        return true;
      }
      const workspaceKey =
        (typeof target.workspaceIdentity === 'string' && target.workspaceIdentity.trim()) ||
        target.workspacePath;
      if (isSmall) {
        return (
          Boolean(selfRecord) &&
          selfRecord!.workspaceKey === workspaceKey &&
          selfRecord!.sessionId === target.taskId
        );
      }
      if (isMain) return !activeRecordFor(workspaceKey, target.taskId);
      return true;
    },
    canDetachTask,
  };

  (globalThis as unknown as { __zcodeDetach?: DetachApi }).__zcodeDetach = api;

  // ---- Small window chrome -------------------------------------------------
  let titleElement: HTMLElement | null = null;
  let lastRunning = false;
  let runningTimer: ReturnType<typeof setTimeout> | null = null;

  function currentTitle(): string {
    return selfRecord?.title || (isSmall ? 'ZCode' : '');
  }

  function updateTitle(): void {
    if (!isSmall) return;
    const title = currentTitle();
    if (titleElement && titleElement.textContent !== title) {
      titleElement.textContent = title;
      titleElement.title = title;
    }
    try {
      if (title) document.title = title;
    } catch {
      // Document title is cosmetic.
    }
  }

  function createTitlebar(): void {
    if (!isSmall || document.getElementById('zp-conversation-titlebar')) return;
    const bar = document.createElement('div');
    bar.id = 'zp-conversation-titlebar';
    bar.setAttribute('data-zp-detached-titlebar', '');
    const title = document.createElement('div');
    title.className = 'zp-detached-title';
    title.textContent = currentTitle();
    title.title = currentTitle();
    titleElement = title;
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'zp-detached-btn';
    pin.setAttribute('data-zp-titlebar-pin', '');
    pin.setAttribute('aria-label', '置顶');
    pin.setAttribute('aria-pressed', 'false');
    pin.title = '置顶';
    pin.innerHTML =
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1z"/></svg>';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'zp-detached-btn zp-detached-close';
    close.setAttribute('data-zp-titlebar-close', '');
    close.setAttribute('aria-label', '关闭');
    close.title = '关闭';
    close.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    let pinned = false;
    pin.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      pinned = !pinned;
      pin.setAttribute('aria-pressed', pinned ? 'true' : 'false');
      void bridge!.setAlwaysOnTop(pinned);
    });
    close.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void bridge!.closeSelf();
    });
    bar.append(title, pin, close);
    document.body.append(bar);
    updateTitle();
  }

  function watchRunning(): void {
    if (!isSmall) return;
    const read = (): boolean => {
      const hostNode = document.querySelector('[data-side-pane-full-view-host]');
      return Boolean(hostNode && hostNode.getAttribute('data-running') === 'true');
    };
    const report = (): void => {
      const running = read();
      if (running === lastRunning) return;
      lastRunning = running;
      try {
        bridge!.reportRunning(running);
      } catch {
        // Running state is advisory; the next mutation retries it.
      }
    };
    const schedule = (): void => {
      if (runningTimer !== null) clearTimeout(runningTimer);
      runningTimer = setTimeout(() => {
        runningTimer = null;
        report();
      }, 40);
    };
    try {
      const observer = new MutationObserver(schedule);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-running'],
      });
    } catch {
      // Without observer support the initial report still runs.
    }
    setTimeout(report, 200);
  }

  if (isSmall) {
    document.documentElement.setAttribute('data-zp-conversation-window', '');
    if (document.body) createTitlebar();
    else document.addEventListener('DOMContentLoaded', createTitlebar, { once: true });
    watchRunning();
  }

  // ---- Main window task rows ----------------------------------------------
  if (!isMain) return;

  const readRowMeta = (row: Element | null): RowMeta | null => {
    if (!row) return null;
    const raw = row.getAttribute('data-zp-detach');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isObject(parsed)) return null;
      const meta: RowMeta = {
        workspacePath: typeof parsed.workspacePath === 'string' ? parsed.workspacePath : '',
        ...(typeof parsed.workspaceIdentity === 'string'
          ? { workspaceIdentity: parsed.workspaceIdentity }
          : {}),
        sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : '',
        title: typeof parsed.title === 'string' ? parsed.title : '',
        ...(typeof parsed.purpose === 'string' ? { purpose: parsed.purpose } : {}),
        ...(typeof parsed.remoteSessionId === 'string' ? { remoteSessionId: parsed.remoteSessionId } : {}),
      };
      return eligibleMeta(meta) ? meta : null;
    } catch {
      return null;
    }
  };

  const closestTaskRow = (target: EventTarget | null): Element | null => {
    if (!(target instanceof Node)) return null;
    const element = target instanceof HTMLElement ? target : target.parentElement;
    return element ? element.closest('[data-zp-detach], [data-testid^="task-item-"]') : null;
  };

  let contextMeta: RowMeta | null = null;
  let contextAt = 0;

  const closeRadixMenu = (menu: Element | null): void => {
    if (!menu) return;
    try {
      const event = new Event('keydown', { bubbles: true });
      Object.defineProperty(event, 'key', { value: 'Escape' });
      menu.dispatchEvent(event);
    } catch {
      // Menu closing is cosmetic; the detach action already ran.
    }
    try {
      const outside = new Event('pointerdown', { bubbles: true });
      document.body.dispatchEvent(outside);
    } catch {
      // Ignore.
    }
  };

  const insertMenuItem = (menu: Element, meta: RowMeta): void => {
    if (menu.querySelector('[data-zp-detach-menu="true"]')) return;
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '-1');
    item.setAttribute('data-zp-detach-menu', 'true');
    item.className = 'zp-detach-menu-item';
    item.textContent = '在独立窗口打开';
    const activate = (event: Event): void => {
      event.preventDefault();
      event.stopPropagation();
      contextMeta = null;
      closeRadixMenu(menu);
      void openDetach(meta);
    };
    item.addEventListener('click', activate);
    item.addEventListener('pointerdown', (event) => event.stopPropagation());
    item.addEventListener('keydown', (event) => {
      const key = (event as unknown as { key?: string }).key;
      if (key === 'Enter' || key === ' ') activate(event);
    });
    const separator = menu.querySelector('[role="separator"]');
    if (separator && separator.parentElement === menu) {
      separator.after(item);
    } else {
      menu.append(item);
    }
  };

  document.addEventListener(
    'contextmenu',
    (event) => {
      const row = closestTaskRow(event.target);
      const meta = readRowMeta(row);
      if (!meta) {
        contextMeta = null;
        return;
      }
      contextMeta = meta;
      contextAt = Date.now();
    },
    true,
  );

  const menuObserver = new MutationObserver((mutations) => {
    if (!contextMeta || Date.now() - contextAt > 2000) return;
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        const candidates = [
          ...(node.matches('[role="menu"], [data-radix-menu-content]') ? [node] : []),
          ...node.querySelectorAll('[role="menu"], [data-radix-menu-content]'),
        ];
        for (const menu of candidates) {
          if (!menu.querySelector('[role="menuitem"]')) continue;
          insertMenuItem(menu, contextMeta);
          return;
        }
      }
    }
  });
  try {
    menuObserver.observe(document.body, { childList: true, subtree: true });
  } catch {
    // The context menu augmentation is optional.
  }

  // Native drag-out: the row already carries HTML5 drag for projects/split
  // moves; ending the drag outside the BrowserWindow detaches the session.
  const pointOutside = (event: {
    clientX?: unknown;
    clientY?: unknown;
    screenX?: unknown;
    screenY?: unknown;
  }): boolean => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const cx = typeof event.clientX === 'number' ? event.clientX : Number.NaN;
    const cy = typeof event.clientY === 'number' ? event.clientY : Number.NaN;
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      if (cx < 0 || cy < 0 || cx > width || cy > height) return true;
    }
    const sx = typeof event.screenX === 'number' ? event.screenX : Number.NaN;
    const sy = typeof event.screenY === 'number' ? event.screenY : Number.NaN;
    if (Number.isFinite(sx) && Number.isFinite(sy) && (sx !== 0 || sy !== 0)) {
      const left = window.screenX;
      const top = window.screenY;
      if (
        sx < left - 1 ||
        sy < top - 1 ||
        sx > left + window.outerWidth + 1 ||
        sy > top + window.outerHeight + 1
      ) {
        return true;
      }
    }
    return false;
  };

  let dragMeta: RowMeta | null = null;
  let dragRow: Element | null = null;
  let dragLastOutside = false;

  // Grouped task rows use pointer-driven reordering rather than native HTML5
  // drag, so track pressed pointer movement on those rows directly.
  let pointerDrag: {
    meta: RowMeta;
    row: Element;
    pointerId: number;
    lastOutside: boolean;
  } | null = null;

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('button, a, input, textarea, select, [role="menu"]'));
  };

  const finishPointerDrag = (event: PointerEvent, cancelled: boolean): void => {
    const drag = pointerDrag;
    if (!drag) return;
    if (event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
    pointerDrag = null;
    drag.row.classList.remove('zp-detach-dragging');
    try {
      if (drag.row.hasPointerCapture?.(drag.pointerId)) drag.row.releasePointerCapture(drag.pointerId);
    } catch {
      // Pointer capture may already be gone.
    }
    if (!cancelled && (pointOutside(event) || drag.lastOutside)) {
      void openDetach(drag.meta);
    }
  };

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      if (isInteractiveTarget(event.target)) return;
      const row = closestTaskRow(event.target);
      if (!row || row.getAttribute('draggable') === 'true') return;
      const meta = readRowMeta(row);
      if (!meta) return;
      pointerDrag = {
        meta,
        row,
        pointerId: event.pointerId,
        lastOutside: pointOutside(event),
      };
      row.classList.add('zp-detach-dragging');
      try {
        row.setPointerCapture?.(event.pointerId);
      } catch {
        // Without capture the trailing pointerup may arrive only inside the window.
      }
    },
    true,
  );

  document.addEventListener(
    'pointermove',
    (event) => {
      if (!pointerDrag || event.pointerId !== pointerDrag.pointerId) return;
      if (pointOutside(event)) pointerDrag.lastOutside = true;
    },
    true,
  );

  document.addEventListener(
    'pointerup',
    (event) => {
      finishPointerDrag(event, false);
    },
    true,
  );

  document.addEventListener(
    'pointercancel',
    (event) => {
      finishPointerDrag(event, true);
    },
    true,
  );

  document.addEventListener(
    'dragstart',
    (event) => {
      const row = closestTaskRow(event.target);
      const meta = readRowMeta(row);
      dragMeta = meta;
      dragRow = row;
      dragLastOutside = false;
      if (row && meta) row.classList.add('zp-detach-dragging');
    },
    true,
  );

  document.addEventListener(
    'drag',
    (event) => {
      if (!dragMeta) return;
      if (pointOutside(event)) dragLastOutside = true;
    },
    true,
  );

  document.addEventListener(
    'dragover',
    (event) => {
      if (!dragMeta) return;
      if (pointOutside(event)) dragLastOutside = true;
    },
    true,
  );

  document.addEventListener(
    'dragleave',
    (event) => {
      if (!dragMeta) return;
      const related = (event as unknown as { relatedTarget?: unknown }).relatedTarget;
      if (!related) dragLastOutside = true;
    },
    true,
  );

  document.addEventListener(
    'dragend',
    (event) => {
      const meta = dragMeta;
      const row = dragRow;
      dragMeta = null;
      dragRow = null;
      const lastOutside = dragLastOutside;
      dragLastOutside = false;
      if (row) row.classList.remove('zp-detach-dragging');
      if (!meta) return;
      const effect = event.dataTransfer ? event.dataTransfer.dropEffect : 'none';
      const outside =
        pointOutside(event) ||
        (lastOutside && effect === 'none') ||
        (event.clientX === 0 && event.clientY === 0 && effect === 'none');
      if (outside) void openDetach(meta);
    },
    true,
  );
};
