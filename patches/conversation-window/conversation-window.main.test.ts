import { afterEach, describe, expect, it, vi } from 'vitest';

import mainPayload from './payload/main.js';

type MainPayloadHost = Parameters<typeof mainPayload>[0];

interface FakeWebContents {
  id: number;
  url: string;
  sent: Array<{ channel: string; args: unknown[] }>;
  mainFrame: Record<string, never>;
  getURL(): string;
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface FakeWindow {
  id: number;
  webContents: FakeWebContents;
  destroyed: boolean;
  closeCalls: number;
  focused: boolean;
  shown: boolean;
  restored: boolean;
  minimized: boolean;
  visible: boolean;
  alwaysOnTop: boolean;
  title: string;
  close(): void;
  show(): void;
  focus(): void;
  restore(): void;
  isMinimized(): boolean;
  isVisible(): boolean;
  isDestroyed(): boolean;
  setTitle(title: string): void;
  setAlwaysOnTop(value: boolean): void;
  center(): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
}

interface FakeChild {
  pid: number;
  exited: boolean;
  once(event: string, listener: (...args: unknown[]) => void): void;
  emit(event: string, ...args: unknown[]): void;
  postMessage(message: unknown): void;
  __startup: { databaseStartupId: string };
}

interface FakeElectron {
  app: {
    on(event: string, listener: (...args: unknown[]) => void): void;
  };
  ipcMain: {
    on(channel: string, listener: (...args: unknown[]) => unknown): void;
    handle(channel: string, listener: (...args: unknown[]) => unknown): void;
  };
  BrowserWindow: {
    fromWebContents(contents: unknown): FakeWindow | null;
    fromId(id: number): FakeWindow | null;
    getAllWindows(): FakeWindow[];
  };
  emitApp(event: string, ...args: unknown[]): void;
  dispatchOn(channel: string, ...args: unknown[]): void;
  invoke(channel: string, ...args: unknown[]): unknown;
  createWindow(): FakeWindow;
  windows: FakeWindow[];
}

interface Harness {
  electron: FakeElectron;
  host: MainPayloadHost;
  hostMap: Map<number, FakeChild>;
  windowWorkspaceMap: Map<number, Set<string>>;
  windowTaskRealtimeHostIdMap: Map<number, string>;
  created: Array<{ options: Record<string, unknown>; win: FakeWindow }>;
  child: FakeChild;
  taskRealtimeBus: {
    registerHost: ReturnType<typeof vi.fn>;
    updateHostWorkspaceKeys: ReturnType<typeof vi.fn>;
  };
  disposeRemote: ReturnType<typeof vi.fn>;
  disposeHost: ReturnType<typeof vi.fn>;
  forceQuitRef: { current: boolean };
  triggerRuntime(): void;
}

function makeWindow(id: number, wcId: number): FakeWindow {
  const win: FakeWindow = {
    id,
    destroyed: false,
    closeCalls: 0,
    focused: false,
    shown: true,
    restored: false,
    minimized: false,
    visible: true,
    alwaysOnTop: false,
    title: '',
    webContents: {
      id: wcId,
      url: 'file:///app/out/renderer/index.html',
      sent: [],
      mainFrame: {},
      getURL() {
        return win.webContents.url;
      },
      send(channel: string, ...args: unknown[]) {
        win.webContents.sent.push({ channel, args });
      },
      isDestroyed() {
        return win.destroyed;
      },
    },
    close() {
      win.closeCalls += 1;
      win.destroyed = true;
    },
    show() {
      win.shown = true;
      win.visible = true;
    },
    focus() {
      win.focused = true;
    },
    restore() {
      win.restored = true;
      win.minimized = false;
    },
    isMinimized() {
      return win.minimized;
    },
    isVisible() {
      return win.visible;
    },
    isDestroyed() {
      return win.destroyed;
    },
    setTitle(title: string) {
      win.title = title;
    },
    setAlwaysOnTop(value: boolean) {
      win.alwaysOnTop = value;
    },
    center() {
      // Cosmetic for tests.
    },
    on() {
      // The official createWindow lifecycle wires window events; the tests drive them explicitly.
    },
  };
  return win;
}

function setup(flags: Record<string, boolean> = { 'conversation-window': true }): Harness {
  const appMap = new Map<string, Array<(...args: unknown[]) => void>>();
  const onMap = new Map<string, Array<(...args: unknown[]) => void>>();
  const handleMap = new Map<string, (...args: unknown[]) => unknown>();
  const windows: FakeWindow[] = [];
  let nextWindow = 1;
  let nextWc = 100;
  const electron = {
    app: {
      on(event: string, listener: (...args: unknown[]) => void) {
        const list = appMap.get(event) ?? [];
        list.push(listener);
        appMap.set(event, list);
      },
    },
    ipcMain: {
      on(channel: string, listener: (...args: unknown[]) => void) {
        const list = onMap.get(channel) ?? [];
        list.push(listener);
        onMap.set(channel, list);
      },
      handle(channel: string, listener: (...args: unknown[]) => unknown) {
        handleMap.set(channel, listener);
      },
    },
    BrowserWindow: {
      fromWebContents(contents: unknown) {
        return windows.find((win) => win.webContents === contents) ?? null;
      },
      fromId(id: number) {
        return windows.find((win) => win.id === id) ?? null;
      },
      getAllWindows() {
        return windows;
      },
    },
    emitApp(event: string, ...args: unknown[]) {
      for (const listener of appMap.get(event) ?? []) listener(...args);
    },
    dispatchOn(channel: string, ...args: unknown[]) {
      for (const listener of onMap.get(channel) ?? []) listener(...args);
    },
    invoke(channel: string, ...args: unknown[]) {
      return handleMap.get(channel)?.(...args);
    },
    createWindow() {
      const win = makeWindow(nextWindow, nextWc);
      nextWindow += 1;
      nextWc += 1;
      windows.push(win);
      return win;
    },
    windows,
  };

  const hostMap = new Map<number, FakeChild>();
  const windowWorkspaceMap = new Map<number, Set<string>>();
  const windowTaskRealtimeHostIdMap = new Map<number, string>();
  const created: Array<{ options: Record<string, unknown>; win: FakeWindow }> = [];
  const disposeRemote = vi.fn();
  const disposeHost = vi.fn();
  const taskRealtimeBus = {
    registerHost: vi.fn(),
    updateHostWorkspaceKeys: vi.fn(),
  };
  const forceQuitRef = { current: false };
  let runtimeListener: (() => void) | null = null;
  const childListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const child: FakeChild = {
    pid: 4242,
    exited: false,
    __startup: { databaseStartupId: 'db-startup-1' },
    once(event, listener) {
      const list = childListeners.get(event) ?? [];
      list.push(listener);
      childListeners.set(event, list);
    },
    emit(event, ...args) {
      for (const listener of childListeners.get(event) ?? []) listener(...args);
    },
    postMessage() {
      // Host messages are irrelevant to registry tests.
    },
  };
  const logger = { info: vi.fn(), warn: vi.fn() };
  const host = {
    require: <T>() => electron as unknown as T,
    createWindowLifecycle: (options: Record<string, unknown>) => {
      const win = electron.createWindow();
      created.push({ options, win });
      const meta = options.zpDetach as { type?: string; key?: string; host?: FakeChild } | undefined;
      const api = (
        globalThis as unknown as {
          __zcodeDetachMain?: {
            registerWindow?: (win: FakeWindow, wcId: number, id: number, meta: unknown) => void;
          };
        }
      ).__zcodeDetachMain;
      api?.registerWindow?.(win, win.webContents.id, win.id, meta);
      return win;
    },
    hostMap,
    getStartupPayload: (candidate: FakeChild) => candidate.__startup,
    logger,
    iconPath: '/icon.png',
    preloadPath: '/preload.cjs',
    forceQuitRef,
    deviceMid: 'device-mid',
    windowWorkspaceMap,
    windowTaskRealtimeHostIdMap,
    taskRealtimeBus,
    webRemoteControlManager: { disposeWindow: vi.fn(() => Promise.resolve()) },
    disposeHostProcess: disposeHost,
  } as unknown as MainPayloadHost;

  (globalThis as unknown as { __zcodePatches?: unknown }).__zcodePatches = {
    flags,
    subscribe: (listener: () => void) => {
      runtimeListener = listener;
      return () => undefined;
    },
  };
  mainPayload(host);
  return {
    electron,
    host,
    hostMap,
    windowWorkspaceMap,
    windowTaskRealtimeHostIdMap,
    created,
    child,
    taskRealtimeBus,
    disposeRemote,
    disposeHost,
    forceQuitRef,
    triggerRuntime: () => runtimeListener?.(),
  };
}

function senderEvent(win: FakeWindow, options: { wrongFrame?: boolean } = {}): Record<string, unknown> {
  return {
    sender: win.webContents,
    senderFrame: options.wrongFrame ? {} : win.webContents.mainFrame,
  };
}

function stateFor(electron: FakeElectron, win: FakeWindow): unknown {
  const event: Record<string, unknown> = { ...senderEvent(win), returnValue: undefined };
  electron.dispatchOn('zp:detach:state', event);
  return event.returnValue;
}

interface MainApi {
  registerWindow(win: FakeWindow, wcId: number, windowId: number, meta?: unknown): void;
  resolveHost(wcId: number): FakeChild | undefined;
  startupPayload(child: FakeChild): { databaseStartupId: string } | undefined;
  afterAttach(win: FakeWindow, payload: { databaseStartupId: string } | undefined): void;
  handleWindowClosed(info: {
    wcId: number;
    windowId: number;
    label: string;
    win: FakeWindow;
    options: Record<string, unknown>;
  }): boolean;
  isMainWindow(win: FakeWindow): boolean;
  isLastBusinessWindow(): boolean;
  bootstrapOverride(): Record<string, unknown>;
  rememberHostId(windowId: number, hostId: string): void;
  onWindowTabs(windowId: number, paths: unknown): void;
}

const mainApi = (): MainApi => (globalThis as unknown as { __zcodeDetachMain: MainApi }).__zcodeDetachMain;

const validPayload = {
  workspacePath: '/proj',
  sessionId: 's1',
  title: 'Chat',
  snapshot: { sidePaneOpen: true, fullView: { surface: 'conversation', floating: 'collapsed' } },
};

afterEach(() => {
  delete (globalThis as unknown as { __zcodeDetachMain?: unknown }).__zcodeDetachMain;
  delete (globalThis as unknown as { __zcodePatches?: unknown }).__zcodePatches;
});

describe('conversation-window main payload', () => {
  it('registers window types, validates senders and opens exactly one small window per conversation', () => {
    const harness = setup();
    const { electron, hostMap, child, created } = harness;
    const api = mainApi();
    const mainWin = electron.createWindow();
    const auxWin = electron.createWindow();
    electron.emitApp('browser-window-created', {}, auxWin);
    api.registerWindow(mainWin, mainWin.webContents.id, mainWin.id);
    hostMap.set(mainWin.webContents.id, child);

    expect(api.isMainWindow(mainWin)).toBe(true);
    expect(api.isMainWindow(auxWin)).toBe(false);
    expect(api.isLastBusinessWindow()).toBe(true);

    expect(stateFor(electron, mainWin)).toEqual({
      role: 'main',
      windowId: mainWin.id,
      records: [],
      restored: [],
    });
    expect(stateFor(electron, auxWin)).toMatchObject({ role: 'auxiliary', records: [] });

    const badFrameEvent = { ...senderEvent(mainWin, { wrongFrame: true }), returnValue: undefined };
    electron.dispatchOn('zp:detach:state', badFrameEvent);
    expect(badFrameEvent.returnValue).toMatchObject({ role: 'auxiliary' });

    mainWin.webContents.url = 'http://evil.example/out/renderer/index.html';
    expect(stateFor(electron, mainWin)).toMatchObject({ role: 'auxiliary' });
    mainWin.webContents.url = 'file:///app/out/renderer/index.html';

    for (const invalid of [
      { ...validPayload, remoteSessionId: 'remote' },
      { ...validPayload, workspaceIdentity: 'remote:1' },
      { ...validPayload, purpose: 'conversation' },
      { ...validPayload, sessionId: '__draft__' },
      { ...validPayload, snapshot: { sidePaneOpen: true, fullView: { surface: 'bad', floating: 'x' } } },
    ]) {
      expect(electron.invoke('zp:detach:open', senderEvent(mainWin), invalid)).toEqual({
        ok: false,
        error: 'invalid',
      });
    }
    expect(electron.invoke('zp:detach:open', senderEvent(auxWin), validPayload)).toEqual({
      ok: false,
      error: 'forbidden',
    });

    const opened = electron.invoke('zp:detach:open', senderEvent(mainWin), validPayload) as {
      ok: boolean;
      existed: boolean;
      key: string;
    };
    expect(opened).toMatchObject({ ok: true, existed: false });
    expect(created).toHaveLength(1);
    const { options, win: smallWin } = created[0]!;
    expect(options.bootstrap).toEqual({
      restoreSession: false,
      supportsSettings: false,
      initialWorkspacePath: '/proj',
      initialWorkspacePurpose: 'project',
      initialTaskId: 's1',
      windowKind: 'conversation',
    });
    expect(options.initialWindowSize).toEqual({ width: 480, height: 800, maximized: false });
    expect(options.zpDetach).toEqual({
      type: 'conversation',
      key: opened.key,
      host: child,
      workspacePath: '/proj',
      sessionId: 's1',
      title: 'Chat',
    });
    expect(api.isMainWindow(smallWin)).toBe(false);
    expect(api.isLastBusinessWindow()).toBe(false);
    expect(api.resolveHost(smallWin.webContents.id)).toBe(child);

    api.afterAttach(smallWin, child.__startup);
    expect(smallWin.webContents.sent.some((entry) => entry.channel === 'zcode:database-startup-state')).toBe(
      true,
    );

    const duplicate = electron.invoke('zp:detach:open', senderEvent(mainWin), validPayload) as {
      ok: boolean;
      existed: boolean;
    };
    expect(duplicate).toMatchObject({ ok: true, existed: true });
    expect(created).toHaveLength(1);
    expect(smallWin.focused).toBe(true);

    expect(stateFor(electron, smallWin)).toMatchObject({
      role: 'conversation',
      record: { key: opened.key, title: 'Chat' },
    });
    expect(api.startupPayload(child)).toEqual(child.__startup);

    mainWin.webContents.sent.length = 0;
    electron.dispatchOn('zp:detach:running', senderEvent(smallWin), true);
    const change = mainWin.webContents.sent.find((entry) => entry.channel === 'zp:detach:changed');
    expect(change?.args[0]).toMatchObject({
      records: [{ key: opened.key, running: true }],
    });

    electron.invoke('zp:detach:always-on-top', senderEvent(mainWin), true);
    expect(electron.invoke('zp:detach:always-on-top', senderEvent(mainWin), true)).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(electron.invoke('zp:detach:always-on-top', senderEvent(smallWin), true)).toEqual({
      ok: true,
      value: true,
    });
    expect(smallWin.alwaysOnTop).toBe(true);

    electron.dispatchOn('zp:detach:view', senderEvent(mainWin), {
      workspacePath: '/proj',
      taskId: 's1',
      detachedKey: opened.key,
    });

    expect(electron.invoke('zp:detach:focus', senderEvent(mainWin), opened.key)).toEqual({
      ok: true,
    });
    expect(electron.invoke('zp:detach:focus', senderEvent(mainWin), '["missing","x"]')).toEqual({
      ok: false,
      error: 'missing',
    });
    expect(electron.invoke('zp:detach:take-back', senderEvent(mainWin), opened.key)).toEqual({
      ok: true,
    });
    expect(smallWin.closeCalls).toBe(1);
    expect(stateFor(electron, mainWin)).toMatchObject({ records: [] });
  });

  it('keeps the shared host across main close and reattach, and forwards ready state', () => {
    const harness = setup();
    const api = mainApi();
    const mainWin = harness.electron.createWindow();
    api.registerWindow(mainWin, mainWin.webContents.id, mainWin.id);
    harness.hostMap.set(mainWin.webContents.id, harness.child);
    api.rememberHostId(mainWin.id, 'host-id-1');
    api.onWindowTabs(mainWin.id, ['/proj']);
    const opened = harness.electron.invoke('zp:detach:open', senderEvent(mainWin), validPayload) as {
      key: string;
    };
    const smallWin = harness.created[0]!.win;
    expect(api.isLastBusinessWindow()).toBe(false);

    api.onWindowTabs(mainWin.id, ['/other']);
    expect(stateFor(harness.electron, mainWin)).toMatchObject({
      records: [{ key: opened.key, projectClosed: true }],
    });
    api.onWindowTabs(mainWin.id, ['/proj']);
    expect(stateFor(harness.electron, mainWin)).toMatchObject({
      records: [{ key: opened.key, projectClosed: false }],
    });

    harness.electron.dispatchOn('zp:detach:view', senderEvent(mainWin), {
      workspacePath: '/proj',
      taskId: 's1',
      detachedKey: opened.key,
    });

    mainWin.destroyed = true;
    const retained = api.handleWindowClosed({
      wcId: mainWin.webContents.id,
      windowId: mainWin.id,
      label: 'main',
      win: mainWin,
      options: { disposeRemoteWorkspaceSessionsForWindow: harness.disposeRemote },
    });
    expect(retained).toBe(true);
    expect(harness.disposeRemote).toHaveBeenCalledWith(mainWin.webContents.id, 'main:window-closed');
    expect(harness.hostMap.get(mainWin.webContents.id)).toBe(harness.child);
    expect(api.isLastBusinessWindow()).toBe(true);
    expect(api.bootstrapOverride()).toEqual({
      initialWorkspacePath: '/proj',
      initialTaskId: 's1',
      initialWorkspacePurpose: 'project',
    });
    expect(api.bootstrapOverride()).toEqual({});

    const newMain = harness.electron.createWindow();
    api.registerWindow(newMain, newMain.webContents.id, newMain.id);
    expect(api.resolveHost(newMain.webContents.id)).toBe(harness.child);
    expect(harness.hostMap.get(newMain.webContents.id)).toBe(harness.child);
    expect(harness.hostMap.has(mainWin.webContents.id)).toBe(false);
    expect(harness.windowTaskRealtimeHostIdMap.get(newMain.id)).toBe('host-id-1');
    expect(harness.taskRealtimeBus.registerHost).toHaveBeenCalledWith({
      hostId: 'host-id-1',
      windowId: newMain.id,
      child: harness.child,
      workspaceKeys: ['/proj'],
    });
    expect(api.startupPayload(harness.child)).toEqual(harness.child.__startup);
    api.afterAttach(newMain, harness.child.__startup);
    expect(newMain.webContents.sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channel: 'zcode:database-startup-state',
          args: [
            expect.objectContaining({
              startupId: 'db-startup-1',
              phase: 'ready',
              databasePhase: 'ready',
            }),
          ],
        }),
      ]),
    );

    expect(stateFor(harness.electron, newMain)).toMatchObject({
      role: 'main',
      records: [{ key: opened.key }],
    });
    newMain.webContents.sent.length = 0;
    const conversationClosed = api.handleWindowClosed({
      wcId: smallWin.webContents.id,
      windowId: smallWin.id,
      label: 'conversation',
      win: smallWin,
      options: {},
    });
    expect(conversationClosed).toBe(false);
    const restore = newMain.webContents.sent.find((entry) => entry.channel === 'zp:detach:changed');
    expect(restore?.args[0]).toMatchObject({
      records: [],
      restored: [
        {
          projectClosed: false,
          record: { key: opened.key, workspacePath: '/proj', sessionId: 's1' },
        },
      ],
    });
  });

  it('closes open conversation windows when the feature is disabled at runtime', () => {
    const harness = setup();
    const api = mainApi();
    const mainWin = harness.electron.createWindow();
    api.registerWindow(mainWin, mainWin.webContents.id, mainWin.id);
    harness.hostMap.set(mainWin.webContents.id, harness.child);
    harness.electron.invoke('zp:detach:open', senderEvent(mainWin), validPayload);
    expect(harness.created).toHaveLength(1);
    const smallWin = harness.created[0]!.win;

    (globalThis as unknown as { __zcodePatches: { flags: Record<string, boolean> } }).__zcodePatches.flags[
      'conversation-window'
    ] = false;
    harness.triggerRuntime();
    expect(smallWin.closeCalls).toBe(1);
    expect(harness.electron.invoke('zp:detach:open', senderEvent(mainWin), validPayload)).toEqual({
      ok: false,
      error: 'disabled',
    });
  });

  it('forwards side pane tab pushes from the small window to its main window', () => {
    const harness = setup();
    const api = mainApi();
    const mainWin = harness.electron.createWindow();
    api.registerWindow(mainWin, mainWin.webContents.id, mainWin.id);
    harness.hostMap.set(mainWin.webContents.id, harness.child);
    const opened = harness.electron.invoke('zp:detach:open', senderEvent(mainWin), validPayload) as {
      ok: boolean;
      key: string;
    };
    const smallWin = harness.created[0]!.win;
    mainWin.webContents.sent.length = 0;
    const payload = {
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [{ id: 'tab-1', type: 'git' }],
      activeTabId: 'tab-1',
      reveal: true,
    };
    harness.electron.dispatchOn('zp:detach:side-pane', senderEvent(smallWin), payload);
    const delivered = mainWin.webContents.sent.find((entry) => entry.channel === 'zp:detach:side-pane');
    expect(delivered?.args[0]).toMatchObject({
      key: opened.key,
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: payload.tabs,
      activeTabId: 'tab-1',
      reveal: true,
    });

    mainWin.webContents.sent.length = 0;
    harness.electron.dispatchOn('zp:detach:side-pane', senderEvent(smallWin, { wrongFrame: true }), payload);
    harness.electron.dispatchOn('zp:detach:side-pane', senderEvent(mainWin), payload);
    harness.electron.dispatchOn('zp:detach:side-pane', senderEvent(smallWin), {
      ...payload,
      ownerTaskId: 'other',
    });
    expect(mainWin.webContents.sent.filter((entry) => entry.channel === 'zp:detach:side-pane')).toHaveLength(
      0,
    );
  });

  it('forwards side pane tab deltas without inventing an active tab', () => {
    const harness = setup();
    const api = mainApi();
    const mainWin = harness.electron.createWindow();
    api.registerWindow(mainWin, mainWin.webContents.id, mainWin.id);
    harness.hostMap.set(mainWin.webContents.id, harness.child);
    const opened = harness.electron.invoke('zp:detach:open', senderEvent(mainWin), validPayload) as {
      ok: boolean;
      key: string;
    };
    const smallWin = harness.created[0]!.win;
    mainWin.webContents.sent.length = 0;
    harness.electron.dispatchOn('zp:detach:side-pane', senderEvent(smallWin), {
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [],
      removedIds: ['tab-1', 'tab-1'],
      reveal: true,
    });
    const delivered = mainWin.webContents.sent.find((entry) => entry.channel === 'zp:detach:side-pane');
    expect(delivered?.args[0]).toEqual({
      key: opened.key,
      workspaceKey: '/proj',
      ownerTaskId: 's1',
      tabs: [],
      removedIds: ['tab-1'],
      reveal: true,
    });
  });
});
