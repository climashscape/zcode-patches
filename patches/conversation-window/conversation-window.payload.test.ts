// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import preloadPayload from './payload/preload.js';
import rendererPayload from './payload/renderer.js';

type RendererHost = Parameters<typeof rendererPayload>[0];

interface PreloadApi {
  stateSync(): unknown;
  open(payload: unknown): Promise<unknown>;
  focus(key: unknown): Promise<unknown>;
  takeBack(key: unknown): Promise<unknown>;
  closeSelf(): Promise<unknown>;
  setAlwaysOnTop(value: unknown): Promise<unknown>;
  reportRunning(value: unknown): void;
  reportView(value: unknown): void;
  pushSidePane(value: unknown): void;
  onSidePane(listener: (payload: unknown) => void): () => void;
  onChanged(listener: (payload: unknown) => void): () => void;
}

interface BridgeRecord {
  key: string;
  sessionId: string;
  workspacePath: string;
  workspaceIdentity?: string;
  workspaceKey: string;
  title: string;
  running: boolean;
  snapshot: {
    sidePaneOpen: boolean;
    fullView: {
      surface: 'conversation' | 'side-pane';
      floating: 'collapsed' | 'expanded' | 'minimized';
    } | null;
  };
  projectClosed: boolean;
  windowId: number;
  mainWindowId: number;
}

interface FakeBridge {
  stateSync: ReturnType<typeof vi.fn>;
  open: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  takeBack: ReturnType<typeof vi.fn>;
  closeSelf: ReturnType<typeof vi.fn>;
  setAlwaysOnTop: ReturnType<typeof vi.fn>;
  reportRunning: ReturnType<typeof vi.fn>;
  reportView: ReturnType<typeof vi.fn>;
  pushSidePane: ReturnType<typeof vi.fn>;
  onSidePane: ReturnType<typeof vi.fn>;
  onChanged: ReturnType<typeof vi.fn>;
}

function fakeBridge(state: unknown): {
  bridge: FakeBridge;
  changed: (payload: unknown) => void;
  sidePane: (payload: unknown) => void;
} {
  let changedListener: ((payload: unknown) => void) | null = null;
  let sidePaneListener: ((payload: unknown) => void) | null = null;
  const bridge: FakeBridge = {
    stateSync: vi.fn(() => state),
    open: vi.fn(() => Promise.resolve({ ok: true, existed: false })),
    focus: vi.fn(() => Promise.resolve({ ok: true })),
    takeBack: vi.fn(() => Promise.resolve({ ok: true })),
    closeSelf: vi.fn(() => Promise.resolve({ ok: true })),
    setAlwaysOnTop: vi.fn(() => Promise.resolve({ ok: true })),
    reportRunning: vi.fn(),
    reportView: vi.fn(),
    pushSidePane: vi.fn(),
    onSidePane: vi.fn((listener: (payload: unknown) => void) => {
      sidePaneListener = listener;
      return () => undefined;
    }),
    onChanged: vi.fn((listener: (payload: unknown) => void) => {
      changedListener = listener;
      return () => undefined;
    }),
  };
  return {
    bridge,
    changed: (payload) => changedListener?.(payload),
    sidePane: (payload) => sidePaneListener?.(payload),
  };
}

const mainRecord: BridgeRecord = {
  key: '["/proj","s1"]',
  sessionId: 's1',
  workspacePath: '/proj',
  workspaceKey: '/proj',
  title: 'Chat',
  running: false,
  snapshot: {
    sidePaneOpen: true,
    fullView: { surface: 'side-pane', floating: 'expanded' },
  },
  projectClosed: false,
  windowId: 2,
  mainWindowId: 1,
};

const meta = (workspacePath: string, sessionId: string, title: string) => ({
  workspacePath,
  sessionId,
  title,
});

function pointerEvent(
  type: string,
  props: { pointerId: number; clientX: number; clientY: number; button?: number; isPrimary?: boolean },
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: props.pointerId },
    clientX: { value: props.clientX },
    clientY: { value: props.clientY },
    button: { value: props.button ?? 0 },
    isPrimary: { value: props.isPrimary ?? true },
  });
  return event;
}

function dragEndEvent(clientX: number, clientY: number): Event {
  const event = new Event('dragend', { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    screenX: { value: 0 },
    screenY: { value: 0 },
  });
  return event;
}

function rendererHost(overrides: Partial<RendererHost> = {}): {
  host: RendererHost;
  saveFull: ReturnType<typeof vi.fn>;
  saveCollapsedPref: ReturnType<typeof vi.fn>;
} {
  const memory = { sidePaneCollapsedByOwner: { s1: false }, isSidePaneCollapsed: false };
  const saveFull = vi.fn();
  const saveCollapsedPref = vi.fn();
  const host: RendererHost = {
    buildKey: ({ workspacePath, workspaceIdentity }) => workspaceIdentity?.trim() || workspacePath || null,
    peekFull: () => mainRecord.snapshot.fullView,
    saveFull,
    readMemory: () => memory,
    getCollapsedPref: (value, owner) => value?.sidePaneCollapsedByOwner?.[owner ?? ''],
    saveCollapsedPref,
    ...overrides,
  };
  return { host, saveFull, saveCollapsedPref };
}

const setBridge = (bridge: FakeBridge | undefined): void => {
  Object.defineProperty(window, 'zcodeDetach', {
    value: bridge,
    configurable: true,
    writable: true,
  });
};

afterEach(() => {
  delete (globalThis as { __zcodeDetach?: unknown }).__zcodeDetach;
  delete (globalThis as { __zcodePatches?: unknown }).__zcodePatches;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-zp-conversation-window');
  const holder = window as unknown as { zcodeDetach?: unknown };
  delete holder.zcodeDetach;
  vi.restoreAllMocks();
});

describe('conversation-window preload payload', () => {
  it('exposes the controlled bridge and preserves listener identity for removal', async () => {
    const exposed = new Map<string, PreloadApi>();
    const handlers = new Map<string, Array<(event: unknown, payload: unknown) => void>>();
    const ipcRenderer = {
      sendSync: vi.fn((channel: string) => `sync:${channel}`),
      send: vi.fn(),
      invoke: vi.fn((channel: string, ...args: unknown[]) => Promise.resolve({ channel, args })),
      on: vi.fn((channel: string, listener: (event: unknown, payload: unknown) => void) => {
        const list = handlers.get(channel) ?? [];
        list.push(listener);
        handlers.set(channel, list);
      }),
      removeListener: vi.fn((channel: string, listener: (event: unknown, payload: unknown) => void) => {
        const list = handlers.get(channel) ?? [];
        handlers.set(
          channel,
          list.filter((item) => item !== listener),
        );
      }),
    };
    preloadPayload({
      electron: {
        contextBridge: {
          exposeInMainWorld: (key: string, api: unknown) => {
            exposed.set(key, api as PreloadApi);
          },
        },
        ipcRenderer,
      },
    });

    const api = exposed.get('zcodeDetach')!;
    expect(api.stateSync()).toBe('sync:zp:detach:state');
    expect(await api.open({ sessionId: 's1' })).toEqual({
      channel: 'zp:detach:open',
      args: [{ sessionId: 's1' }],
    });
    expect(await api.focus('k')).toEqual({ channel: 'zp:detach:focus', args: ['k'] });
    expect(await api.takeBack('k')).toEqual({ channel: 'zp:detach:take-back', args: ['k'] });
    expect(await api.closeSelf()).toEqual({ channel: 'zp:detach:close-self', args: [] });
    expect(await api.setAlwaysOnTop(true)).toEqual({
      channel: 'zp:detach:always-on-top',
      args: [true],
    });
    api.reportRunning(true);
    api.reportView({ taskId: 's1' });
    api.pushSidePane({ tabs: [] });
    expect(ipcRenderer.send).toHaveBeenNthCalledWith(1, 'zp:detach:running', true);
    expect(ipcRenderer.send).toHaveBeenNthCalledWith(2, 'zp:detach:view', { taskId: 's1' });
    expect(ipcRenderer.send).toHaveBeenNthCalledWith(3, 'zp:detach:side-pane', { tabs: [] });

    const listener = vi.fn();
    const off = api.onChanged(listener);
    const registered = handlers.get('zp:detach:changed')!;
    expect(registered).toHaveLength(1);
    const wrapped = registered[0]!;
    wrapped({}, { records: [{ key: 'a' }] });
    expect(listener).toHaveBeenCalledWith({ records: [{ key: 'a' }] });
    off();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith('zp:detach:changed', wrapped);
    expect(handlers.get('zp:detach:changed')).toHaveLength(0);

    const sideListener = vi.fn();
    const offSide = api.onSidePane(sideListener);
    const sideHandlers = handlers.get('zp:detach:side-pane')!;
    expect(sideHandlers).toHaveLength(1);
    const wrappedSide = sideHandlers[0]!;
    wrappedSide({}, { tabs: [{ id: 't1' }] });
    expect(sideListener).toHaveBeenCalledWith({ tabs: [{ id: 't1' }] });
    offSide();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith('zp:detach:side-pane', wrappedSide);
    expect(handlers.get('zp:detach:side-pane')).toHaveLength(0);
  });
});

describe('conversation-window renderer payload', () => {
  it('tracks detached records, focuses existing windows, augments rows and opens new windows', async () => {
    const { bridge, changed } = fakeBridge({
      role: 'main',
      windowId: 1,
      records: [mainRecord],
      restored: [],
    });
    setBridge(bridge);
    const { host, saveFull, saveCollapsedPref } = rendererHost();
    rendererPayload(host);
    const api = (globalThis as { __zcodeDetach?: Record<string, (...args: unknown[]) => unknown> })
      .__zcodeDetach!;
    expect(api).toBeTruthy();

    // Initial registry snapshot seeds the side-pane memory and reports the role.
    expect(saveFull).toHaveBeenCalledWith('/proj', 's1', mainRecord.snapshot.fullView);
    expect(saveCollapsedPref).toHaveBeenCalledWith('/proj', 's1', false);

    expect(api.interceptSelect!('/proj', 's1', undefined)).toBe(false);
    expect(bridge.focus).toHaveBeenCalledWith(mainRecord.key);
    expect(api.interceptSelect!('/other', 's1', undefined)).toBe(false);
    expect(api.forceSidePaneOpen!('/proj', undefined, 's1')).toBe(true);
    expect(api.forceSidePaneOpen!('/other', undefined, 's1')).toBe(false);
    expect(api.activeRecordFor!('/proj', 's1')).toMatchObject({ key: mainRecord.key });
    expect(api.shouldHandleUnread!({ workspacePath: '/proj', taskId: 's1' })).toBe(false);
    expect(api.shouldHandleUnread!({ workspacePath: '/proj', taskId: 's2' })).toBe(true);

    const info = api.detachedInfo!('/proj', undefined, 's1') as {
      key: string;
      running: boolean;
      onFocus: () => void;
      onRecall: () => void;
    };
    expect(info.key).toBe(mainRecord.key);
    expect(info.running).toBe(false);
    info.onFocus();
    expect(bridge.focus).toHaveBeenLastCalledWith(mainRecord.key);
    info.onRecall();
    expect(bridge.takeBack).toHaveBeenCalledWith(mainRecord.key);

    expect(api.canDetachTask!({ workspacePath: '/proj', taskId: 's2', title: 'x' }, undefined)).toBe(true);
    expect(api.canDetachTask!({ workspacePath: '/proj', taskId: '__draft__', title: 'x' }, undefined)).toBe(
      false,
    );
    expect(
      api.canDetachTask!({ workspacePath: '/proj', workspaceIdentity: 'remote:1', taskId: 's2' }, undefined),
    ).toBe(false);
    expect(api.canDetachTask!({ workspacePath: '/proj', taskId: 's2' }, 'remote-session')).toBe(false);
    expect(
      api.canDetachTask!(
        { workspacePath: '/proj', workspacePurpose: 'conversation', taskId: 's2' },
        undefined,
      ),
    ).toBe(false);

    api.reportMainView!({ workspacePath: '/proj', taskId: 's1', detachedKey: mainRecord.key });
    api.reportMainView!({ workspacePath: '/proj', taskId: 's1', detachedKey: mainRecord.key });
    expect(bridge.reportView).toHaveBeenCalledTimes(1);
    // Once the main window shows the detached full-view surface, selecting the
    // same conversation only focuses the small window.
    expect(api.interceptSelect!('/proj', 's1', undefined)).toBe(true);
    // After switching to another conversation, selecting it again lets the host
    // switch back so the main window re-enters the detached full-view surface.
    api.reportMainView!({ workspacePath: '/proj', taskId: 's2', detachedKey: null });
    expect(api.interceptSelect!('/proj', 's1', undefined)).toBe(false);
    api.reportMainView!({ workspacePath: '/proj', taskId: 's1', detachedKey: mainRecord.key });

    const selected: unknown[][] = [];
    api.registerSelectTask!((workspacePath: string, taskId: string, identity?: string) => {
      selected.push([workspacePath, taskId, identity]);
    });

    // Existing records are focused instead of opening a duplicate while the
    // main window already shows that conversation's detached surface.
    await api.openDetach!(meta('/proj', 's1', 'Chat'));
    expect(bridge.focus).toHaveBeenCalledWith(mainRecord.key);
    expect(bridge.open).not.toHaveBeenCalled();
    expect(selected).toEqual([]);

    // Re-entering an existing detached conversation from another one also asks
    // the main window to show its detached full-view surface again.
    api.reportMainView!({ workspacePath: '/proj', taskId: 's2', detachedKey: null });
    await api.openDetach!(meta('/proj', 's1', 'Chat'));
    expect(selected).toEqual([['/proj', 's1', undefined]]);
    selected.length = 0;

    await api.openDetach!(meta('/proj', 's2', 'New chat'));
    expect(bridge.open).toHaveBeenCalledWith({
      workspacePath: '/proj',
      sessionId: 's2',
      title: 'New chat',
      snapshot: mainRecord.snapshot,
    });
    expect(selected).toEqual([['/proj', 's2', undefined]]);

    bridge.open.mockResolvedValueOnce({ ok: true, existed: true });
    await api.openDetach!(meta('/proj', 's3', 'Third'));
    expect(selected).toHaveLength(1);

    // Restored broadcasts write the layout back (or clear it when the project closed).
    changed({ records: [], restored: [{ record: mainRecord, projectClosed: false }] });
    expect(saveFull).toHaveBeenLastCalledWith('/proj', 's1', mainRecord.snapshot.fullView);
    expect(saveCollapsedPref).toHaveBeenLastCalledWith('/proj', 's1', false);
    changed({ records: [], restored: [{ record: mainRecord, projectClosed: true }] });
    expect(saveFull).toHaveBeenLastCalledWith('/proj', 's1', null);
    expect(saveCollapsedPref).toHaveBeenLastCalledWith('/proj', 's1', true);

    // Context menu augmentation opens the detach action.
    const menuRow = document.createElement('li');
    menuRow.setAttribute('data-testid', 'task-item-s4');
    menuRow.setAttribute('data-zp-detach', JSON.stringify(meta('/proj', 's4', 'Menu row')));
    document.body.append(menuRow);
    menuRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    menu.append(item);
    document.body.append(menu);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const injected = menu.querySelector<HTMLElement>('[data-zp-detach-menu="true"]');
    expect(injected?.textContent).toBe('在独立窗口打开');
    injected!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(bridge.open).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 's4' }));

    // Native HTML5 drag out of the window.
    const dragRow = document.createElement('li');
    dragRow.setAttribute('data-testid', 'task-item-s5');
    dragRow.setAttribute('data-zp-detach', JSON.stringify(meta('/proj', 's5', 'Drag row')));
    document.body.append(dragRow);
    dragRow.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    document.dispatchEvent(dragEndEvent(-30, 10));
    expect(bridge.open).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 's5' }));

    // Pointer drag on grouped rows exits the window and detaches too.
    const groupedRow = document.createElement('div');
    groupedRow.setAttribute('data-grouped-task-key', 'g1');
    groupedRow.setAttribute('data-zp-detach', JSON.stringify(meta('/proj', 's6', 'Grouped row')));
    document.body.append(groupedRow);
    groupedRow.dispatchEvent(pointerEvent('pointerdown', { pointerId: 7, clientX: 20, clientY: 20 }));
    groupedRow.dispatchEvent(pointerEvent('pointermove', { pointerId: 7, clientX: -5, clientY: 22 }));
    groupedRow.dispatchEvent(
      pointerEvent('pointerup', { pointerId: 7, clientX: -12, clientY: 22, button: 0 }),
    );
    expect(bridge.open).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 's6' }));
    expect(groupedRow.classList.contains('zp-detach-dragging')).toBe(false);
  });

  it('builds the small window titlebar, running indicator and title updates', async () => {
    document.body.innerHTML = '';
    const smallRecord: BridgeRecord = { ...mainRecord, title: 'Small chat', windowId: 2 };
    const { bridge, changed } = fakeBridge({
      role: 'conversation',
      windowId: 2,
      record: smallRecord,
      records: [],
    });
    setBridge(bridge);
    rendererPayload(rendererHost().host);
    const api = (globalThis as { __zcodeDetach?: Record<string, (...args: unknown[]) => unknown> })
      .__zcodeDetach!;
    expect(api.shouldHandleUnread!({ workspacePath: '/proj', taskId: 's1' })).toBe(true);
    expect(api.shouldHandleUnread!({ workspacePath: '/proj', taskId: 's2' })).toBe(false);

    expect(document.documentElement.hasAttribute('data-zp-conversation-window')).toBe(true);
    const bar = document.getElementById('zp-conversation-titlebar')!;
    expect(bar).toBeTruthy();
    expect(bar.querySelector('.zp-detached-title')?.textContent).toBe('Small chat');
    expect(document.title).toBe('Small chat');

    const pin = bar.querySelector<HTMLButtonElement>('[data-zp-titlebar-pin]')!;
    expect(pin.getAttribute('aria-pressed')).toBe('false');
    pin.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(pin.getAttribute('aria-pressed')).toBe('true');
    expect(bridge.setAlwaysOnTop).toHaveBeenCalledWith(true);
    pin.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(pin.getAttribute('aria-pressed')).toBe('false');
    expect(bridge.setAlwaysOnTop).toHaveBeenCalledWith(false);

    bar
      .querySelector<HTMLButtonElement>('[data-zp-titlebar-close]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(bridge.closeSelf).toHaveBeenCalledTimes(1);

    const hostNode = document.createElement('div');
    hostNode.setAttribute('data-side-pane-full-view-host', 'conversation');
    hostNode.setAttribute('data-running', 'true');
    document.body.append(hostNode);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(bridge.reportRunning).toHaveBeenLastCalledWith(true);
    hostNode.setAttribute('data-running', 'false');
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(bridge.reportRunning).toHaveBeenLastCalledWith(false);

    changed({
      records: [{ ...smallRecord, title: 'Renamed chat' }],
      restored: [],
    });
    expect(bar.querySelector('.zp-detached-title')?.textContent).toBe('Renamed chat');
    expect(document.title).toBe('Renamed chat');
  });

  it('forwards side pane tabs from the small window to the main process', () => {
    document.body.innerHTML = '';
    const { bridge } = fakeBridge({
      role: 'conversation',
      windowId: 2,
      record: mainRecord,
      records: [mainRecord],
    });
    setBridge(bridge);
    rendererPayload(rendererHost().host);
    const api = (globalThis as unknown as { __zcodeDetach?: { reportSidePane?: (value: unknown) => void } })
      .__zcodeDetach!;
    api.reportSidePane!({
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [{ id: 'tab-1', type: 'code-viewer' }],
      activeTabId: 'tab-1',
    });
    expect(bridge.pushSidePane).toHaveBeenCalledWith({
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [{ id: 'tab-1', type: 'code-viewer' }],
      activeTabId: 'tab-1',
      reveal: true,
    });
  });

  it('forwards only side pane deltas so tabs closed in the main window stay closed', () => {
    document.body.innerHTML = '';
    const { bridge } = fakeBridge({
      role: 'conversation',
      windowId: 2,
      record: mainRecord,
      records: [mainRecord],
    });
    setBridge(bridge);
    rendererPayload(rendererHost().host);
    const api = (globalThis as unknown as { __zcodeDetach?: { reportSidePane?: (value: unknown) => void } })
      .__zcodeDetach!;
    const tab1 = { id: 'tab-1', type: 'code-viewer' };
    const tab2 = { id: 'tab-2', type: 'code-viewer' };
    api.reportSidePane!({ workspaceKey: '/proj', ownerTaskId: 's1', tabs: [tab1], activeTabId: 'tab-1' });
    bridge.pushSidePane.mockClear();
    api.reportSidePane!({
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [tab1, tab2],
      activeTabId: 'tab-2',
    });
    expect(bridge.pushSidePane).toHaveBeenCalledWith({
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [tab2],
      activeTabId: 'tab-2',
      reveal: true,
    });
    bridge.pushSidePane.mockClear();
    api.reportSidePane!({ workspaceKey: '/proj', ownerTaskId: 's1', tabs: [tab2], activeTabId: 'tab-2' });
    expect(bridge.pushSidePane).toHaveBeenCalledWith({
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [tab2],
      removedIds: ['tab-1'],
      activeTabId: 'tab-2',
      reveal: true,
    });
    // Clicking the same active file again must re-send it so the main window
    // can reopen it after having closed that tab in the meantime.
    bridge.pushSidePane.mockClear();
    api.reportSidePane!({ workspaceKey: '/proj', ownerTaskId: 's1', tabs: [tab2], activeTabId: 'tab-2' });
    expect(bridge.pushSidePane).toHaveBeenCalledWith({
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [tab2],
      activeTabId: 'tab-2',
      reveal: true,
    });
  });

  it('queues side pane tabs in the main window until its panel registers', () => {
    document.body.innerHTML = '';
    const { bridge, sidePane } = fakeBridge({
      role: 'main',
      windowId: 1,
      records: [mainRecord],
      restored: [],
    });
    setBridge(bridge);
    rendererPayload(rendererHost().host);
    const api = (
      globalThis as unknown as {
        __zcodeDetach?: {
          reportSidePane?: (value: unknown) => void;
          registerSidePaneApplier?: (fn: (payload: unknown) => boolean) => () => void;
        };
      }
    ).__zcodeDetach!;
    const payload = {
      key: mainRecord.key,
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [{ id: 'tab-2', type: 'git' }],
      activeTabId: 'tab-2',
      reveal: true,
    };
    sidePane(payload);
    const applier = vi.fn(() => true);
    const off = api.registerSidePaneApplier!(applier);
    expect(applier).toHaveBeenCalledWith(payload);
    off();
    api.reportSidePane!({ workspaceKey: '/proj', ownerTaskId: 's1', tabs: [{ id: 'x', type: 'git' }] });
    expect(bridge.pushSidePane).not.toHaveBeenCalled();
  });

  it('stays out of the way when the feature flag is off', () => {
    const stateSync = vi.fn();
    setBridge({ ...fakeBridge(null).bridge, stateSync });
    (globalThis as { __zcodePatches?: unknown }).__zcodePatches = {
      flags: { 'conversation-window': false },
    };
    rendererPayload(rendererHost().host);
    expect(stateSync).not.toHaveBeenCalled();
    expect((globalThis as { __zcodeDetach?: unknown }).__zcodeDetach).toBeUndefined();
  });
});
