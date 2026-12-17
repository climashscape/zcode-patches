import {
  DEFAULT_DIRECTORY_WIDTH,
  MIN_DIRECTORY_WIDTH,
  clampDirectoryWidth,
  closeTab,
  historyAvailability,
  jumpHistory,
  loadPersistedState,
  moveHistory,
  nextDirectoryWidth,
  openTab,
  pathsEqual,
  patchPersistedState,
  pathLeaf,
  recentPaths,
  togglePinTab,
  workspaceKeyOf,
  type KeyValueStorage,
  type WorkbenchState,
} from '../lib/model.js';
import { SETTING_DEFAULTS, SETTING_KEYS } from '../settings.js';
import { pickLocale, stringsFor } from '../lib/strings.js';
import { collectTreeSnapshot, createDomEnhancer, rowPath, type DomEnhancer } from './dom.js';
import type { QuickOpenCacheEntry } from './quickopen.js';
import type {
  CodeSourceLike,
  Element,
  FileManagerTargetLike,
  HostReact,
  PanelArgs,
  TreeController,
  WorkbenchHost,
} from './types.js';
import type { ViewKit } from './view.js';

export interface PanelResult {
  headerNav: Element | null;
  tabBar: Element | null;
  statusBar: Element | null;
  overlay: Element | null;
  onDirectoryResize: () => void;
}

interface PanelActions {
  openPath(path: string, options?: { pin?: boolean; recordHistory?: boolean }): void;
  selectTab(path: string): void;
  closeTab(path: string): void;
  togglePin(path: string): void;
  moveHistory(delta: number): void;
  jumpHistory(index: number): void;
  revealPath(path: string, options?: { directory?: boolean }): Promise<boolean>;
  collapseAll(): void;
  resizeDirectory(delta: number): void;
  openQuickOpen(): void;
  closeQuickOpen(): void;
  chooseQuickOpen(path: string, pin: boolean): void;
}

interface QuickOpenComponentProps {
  strings: ReturnType<typeof stringsFor>;
  workspaceKey: string;
  workspacePath: string;
  recentPaths: readonly string[];
  limit: number;
  cacheRef: { current: QuickOpenCacheEntry | null };
  getService: (workspaceKey: string) => unknown;
  renderFileIcon: (path: string, kind?: 'file' | 'directory') => Element;
  onChoose: (path: string, pin: boolean) => void;
  onClose: () => void;
}

interface PanelRuntimeHelpers {
  storage: () => KeyValueStorage | null;
  enabled: () => boolean;
  persistEnabled: () => boolean;
  historyLimit: () => number;
  quickOpenLimit: () => number;
  readBoolean: (key: string, fallback: boolean) => boolean;
  controllers: Map<string, TreeController>;
  services: Map<string, unknown>;
}

export function createPanelHook(
  host: WorkbenchHost,
  React: HostReact,
  view: ViewKit,
  QuickOpenComponent: (props: QuickOpenComponentProps) => Element,
  useFlag: () => boolean,
  helpers: PanelRuntimeHelpers,
): (args: PanelArgs) => PanelResult {
  const element = (type: unknown, props: Record<string, unknown>, key?: unknown): Element =>
    key === undefined ? host.jsx.jsx(type, props) : host.jsx.jsx(type, props, key);

  return function usePanel(args: PanelArgs): PanelResult {
    const enabled = useFlag();
    const workspaceKey = workspaceKeyOf(args.target);
    const workspacePath = args.target.workspacePath;
    const [state, setState] = React.useState<WorkbenchState>(() =>
      loadPersistedState(helpers.storage(), workspaceKey, helpers.persistEnabled()),
    );
    const [quickOpenOpen, setQuickOpenOpen] = React.useState(false);
    const latestRef = React.useRef({
      args,
      state,
      enabled,
      workspaceKey,
      workspacePath,
      quickOpenOpen,
    });
    latestRef.current = { args, state, enabled, workspaceKey, workspacePath, quickOpenOpen };
    const previousKeyRef = React.useRef<string | null>(null);
    const lastSourceRef = React.useRef<string | null>(null);
    const pendingRef = React.useRef<{ path: string; at: number } | null>(null);
    const pendingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const quickOpenCacheRef = React.useRef<QuickOpenCacheEntry | null>(null);
    const domEnhancerRef = React.useRef<DomEnhancer | null>(null);
    const resizeSaveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const flashTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const actionsRef = React.useRef<PanelActions | null>(null);

    const commit = (next: WorkbenchState): void => {
      const current = latestRef.current;
      current.state = next;
      setState(next);
      if (current.enabled && helpers.persistEnabled()) {
        patchPersistedState(
          helpers.storage(),
          current.workspaceKey,
          {
            tabs: next.tabs,
            activeTabPath: next.activeTabPath,
            history: next.history,
            historyIndex: next.historyIndex,
          },
          true,
        );
      }
    };

    const makeSource = (path: string, target: FileManagerTargetLike): CodeSourceLike => {
      const source: CodeSourceLike = {
        type: 'file',
        path,
        title: pathLeaf(path),
        workspacePath: target.workspacePath,
      };
      if (target.workspaceIdentity) source.workspaceIdentity = target.workspaceIdentity;
      if (target.workspaceRemoteSessionId) {
        source.workspaceRemoteSessionId = target.workspaceRemoteSessionId;
      }
      return source;
    };

    const sendNavigate = (path: string, nextState?: WorkbenchState): void => {
      const current = latestRef.current;
      if (nextState) commit(nextState);
      const sourcePath = current.args.source?.path?.trim() ?? '';
      if (!sourcePath || !pathsEqual(sourcePath, path)) {
        pendingRef.current = { path, at: Date.now() };
        if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = setTimeout(() => {
          const pending = pendingRef.current;
          if (pending && pathsEqual(pending.path, path)) pendingRef.current = null;
        }, 1600);
      }
      if (current.args.mobileOverlay || current.args.isNarrow) {
        current.args.setCompactOverride(false);
      }
      current.args.onNavigate(makeSource(path, current.args.target));
    };

    const flashRow = (path: string): void => {
      const panel = latestRef.current.args.containerRef.current;
      if (!panel) return;
      const snapshot = collectTreeSnapshot(panel);
      if (!snapshot) return;
      const row = snapshot.mainRows.find((candidate) => {
        const candidatePath = rowPath(candidate);
        return candidatePath !== null && pathsEqual(candidatePath, path);
      });
      if (!row) return;
      row.setAttribute('data-zp-fnb-reveal', 'true');
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => row.removeAttribute('data-zp-fnb-reveal'), 1500);
    };

    const saveDirectoryWidth = (): void => {
      const current = latestRef.current;
      if (!current.enabled || !helpers.persistEnabled()) return;
      const panel = current.args.containerRef.current;
      const directory = panel?.querySelector<HTMLElement>('[data-panel][id="directory"]');
      const width = directory?.getBoundingClientRect().width ?? 0;
      if (width >= MIN_DIRECTORY_WIDTH) {
        patchPersistedState(
          helpers.storage(),
          current.workspaceKey,
          { directoryWidthPx: Math.round(width) },
          true,
        );
      }
    };

    actionsRef.current = {
      openPath: (path, options = {}) => {
        const current = latestRef.current;
        if (!current.enabled || !path) return;
        const next = openTab(current.state, path, {
          pin: options.pin === true,
          recordHistory: options.recordHistory !== false,
          historyLimit: helpers.historyLimit(),
        });
        sendNavigate(next.activeTabPath ?? path, next);
      },
      selectTab: (path) => {
        const current = latestRef.current;
        if (!current.enabled) return;
        const tab = current.state.tabs.find((entry) => pathsEqual(entry.path, path));
        if (!tab) return;
        const next = openTab(current.state, tab.path, {
          pin: tab.pinned,
          recordHistory: true,
          historyLimit: helpers.historyLimit(),
        });
        sendNavigate(next.activeTabPath ?? path, next);
      },
      closeTab: (path) => {
        const current = latestRef.current;
        if (!current.enabled) return;
        const next = closeTab(current.state, path);
        commit(next);
        const active = next.activeTabPath;
        if (active && (!current.args.source?.path || !pathsEqual(current.args.source.path, active))) {
          const tab = next.tabs.find((entry) => pathsEqual(entry.path, active));
          const withActive = openTab(next, active, {
            pin: tab?.pinned === true,
            recordHistory: false,
          });
          sendNavigate(active, withActive);
        }
      },
      togglePin: (path) => {
        const current = latestRef.current;
        if (!current.enabled) return;
        const next = togglePinTab(current.state, path);
        commit(next);
        const active = next.activeTabPath;
        if (active && (!current.args.source?.path || !pathsEqual(current.args.source.path, active))) {
          const tab = next.tabs.find((entry) => pathsEqual(entry.path, active));
          const withActive = openTab(next, active, {
            pin: tab?.pinned === true,
            recordHistory: false,
          });
          sendNavigate(active, withActive);
        }
      },
      moveHistory: (delta) => {
        const current = latestRef.current;
        if (!current.enabled) return;
        const moved = moveHistory(current.state, delta);
        if (!moved.path) return;
        const next = openTab(moved.state, moved.path, { pin: false, recordHistory: false });
        sendNavigate(moved.path, next);
      },
      jumpHistory: (index) => {
        const current = latestRef.current;
        if (!current.enabled) return;
        const moved = jumpHistory(current.state, index);
        if (!moved.path) return;
        const next = openTab(moved.state, moved.path, { pin: false, recordHistory: false });
        sendNavigate(moved.path, next);
      },
      revealPath: async (path, options = {}) => {
        const current = latestRef.current;
        if (!current.enabled || !path) return false;
        const panel = current.args.containerRef.current;
        const toggle = panel?.querySelector<HTMLButtonElement>('button[aria-expanded]');
        if (!pathsEqual(path, current.workspacePath) && toggle?.getAttribute('aria-expanded') === 'false') {
          toggle.click();
        }
        if (pathsEqual(path, current.workspacePath)) {
          const fallback = domEnhancerRef.current;
          return fallback ? fallback.revealInDom(path, options) : false;
        }
        const controller = helpers.controllers.get(current.workspaceKey);
        if (controller) {
          try {
            const revealed = await controller.reveal(path, options);
            if (revealed) {
              flashRow(path);
              return true;
            }
          } catch {
            // Fall through to the DOM path.
          }
        }
        const fallback = domEnhancerRef.current;
        if (fallback) return fallback.revealInDom(path, options);
        return false;
      },
      collapseAll: () => {
        const current = latestRef.current;
        if (!current.enabled) return;
        helpers.controllers.get(current.workspaceKey)?.collapseAll();
      },
      resizeDirectory: (delta) => {
        const current = latestRef.current;
        if (!current.enabled) return;
        const panel = current.args.containerRef.current;
        if (!panel) return;
        const directory = panel.querySelector<HTMLElement>('[data-panel][id="directory"]');
        const currentWidth = directory?.getBoundingClientRect().width ?? DEFAULT_DIRECTORY_WIDTH;
        const containerWidth = panel.getBoundingClientRect().width;
        const nextWidth = nextDirectoryWidth(currentWidth, delta, containerWidth);
        current.args.directoryPanelRef.current?.resize?.(`${nextWidth}px`);
        if (resizeSaveTimer.current) clearTimeout(resizeSaveTimer.current);
        resizeSaveTimer.current = setTimeout(() => saveDirectoryWidth(), 40);
      },
      openQuickOpen: () => {
        const current = latestRef.current;
        if (!current.enabled) return;
        latestRef.current.quickOpenOpen = true;
        setQuickOpenOpen(true);
      },
      closeQuickOpen: () => {
        latestRef.current.quickOpenOpen = false;
        quickOpenCacheRef.current = null;
        setQuickOpenOpen(false);
      },
      chooseQuickOpen: (path, pin) => {
        latestRef.current.quickOpenOpen = false;
        quickOpenCacheRef.current = null;
        setQuickOpenOpen(false);
        actionsRef.current?.openPath(path, { pin, recordHistory: true });
      },
    };

    React.useEffect(() => {
      if (previousKeyRef.current === workspaceKey) return;
      previousKeyRef.current = workspaceKey;
      const loaded = loadPersistedState(helpers.storage(), workspaceKey, helpers.persistEnabled());
      latestRef.current.state = loaded;
      setState(loaded);
      latestRef.current.quickOpenOpen = false;
      setQuickOpenOpen(false);
      if (!latestRef.current.enabled) return;
      const sourcePath = latestRef.current.args.source?.path?.trim() ?? '';
      if (sourcePath) return;
      const active =
        loaded.tabs.find((tab) => pathsEqual(tab.path, loaded.activeTabPath ?? '')) ?? loaded.tabs[0];
      if (!active) return;
      const current = latestRef.current;
      pendingRef.current = { path: active.path, at: Date.now() };
      if (current.args.mobileOverlay || current.args.isNarrow) {
        current.args.setCompactOverride(false);
      }
      current.args.onNavigate(makeSource(active.path, current.args.target));
    }, [enabled, workspaceKey]);

    React.useEffect(() => {
      const raw = latestRef.current.args.source?.path?.trim() ?? '';
      if (!raw) {
        lastSourceRef.current = null;
        return;
      }
      if (lastSourceRef.current === raw) return;
      lastSourceRef.current = raw;
      const pending = pendingRef.current;
      if (pending && pathsEqual(pending.path, raw) && Date.now() - pending.at < 2000) {
        pendingRef.current = null;
        return;
      }
      pendingRef.current = null;
      if (!latestRef.current.enabled) return;
      const current = latestRef.current;
      const next = openTab(current.state, raw, {
        pin: false,
        recordHistory: true,
        historyLimit: helpers.historyLimit(),
      });
      commit(next);
    }, [args.source?.path]);

    React.useEffect(() => {
      if (!enabled) return undefined;
      const enhancer = createDomEnhancer({
        panelRef: args.containerRef,
        getWorkspacePath: () => latestRef.current.workspacePath,
        getActivePath: () => latestRef.current.args.source?.path?.trim() ?? null,
        isEnabled: () => latestRef.current.enabled,
        isQuickOpenOpen: () => latestRef.current.quickOpenOpen,
        openQuickOpen: () => actionsRef.current?.openQuickOpen(),
        moveHistory: (delta) => actionsRef.current?.moveHistory(delta),
        revealPath: async (path, options) => (await actionsRef.current?.revealPath(path, options)) ?? false,
        resizeDirectory: (delta) => actionsRef.current?.resizeDirectory(delta),
        highlightCurrentLine: () =>
          latestRef.current.enabled &&
          helpers.readBoolean(
            SETTING_KEYS.previewHighlightCurrentLine,
            SETTING_DEFAULTS.previewHighlightCurrentLine,
          ),
      });
      domEnhancerRef.current = enhancer;
      const dispose = enhancer.mount();
      return () => {
        dispose();
        enhancer.cleanup();
        if (domEnhancerRef.current === enhancer) domEnhancerRef.current = null;
      };
    }, [enabled, workspaceKey]);

    React.useEffect(() => {
      if (!enabled || !args.showNavigation || args.mobileOverlay || args.isNarrow) {
        return undefined;
      }
      const saved = loadPersistedState(
        helpers.storage(),
        workspaceKey,
        helpers.persistEnabled(),
      ).directoryWidthPx;
      if (!saved) return undefined;
      const timer = setTimeout(() => {
        const current = latestRef.current;
        if (!current.enabled) return;
        const panel = current.args.containerRef.current;
        if (!panel) return;
        const containerWidth = panel.getBoundingClientRect().width;
        const width = clampDirectoryWidth(containerWidth, saved);
        current.args.directoryPanelRef.current?.resize?.(`${width}px`);
      }, 120);
      return () => clearTimeout(timer);
    }, [enabled, workspaceKey, args.showNavigation, args.layoutEpoch, args.mobileOverlay, args.isNarrow]);

    React.useEffect(
      () => () => {
        if (resizeSaveTimer.current) clearTimeout(resizeSaveTimer.current);
        if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
        if (flashTimer.current) clearTimeout(flashTimer.current);
      },
      [],
    );

    const strings = stringsFor(pickLocale(args.intl?.locale));
    const availability = historyAvailability(state);
    const headerNav =
      enabled && args.canNavigate
        ? element(view.HeaderNav, {
            strings,
            history: state.history,
            historyIndex: state.historyIndex,
            canBack: availability.canBack,
            canForward: availability.canForward,
            canReveal: Boolean(args.source?.path),
            onBack: () => actionsRef.current?.moveHistory(-1),
            onForward: () => actionsRef.current?.moveHistory(1),
            onJumpHistory: (index: number) => actionsRef.current?.jumpHistory(index),
            onReveal: () => {
              const path = latestRef.current.args.source?.path;
              if (path) void actionsRef.current?.revealPath(path, { directory: false });
            },
            onCollapseAll: () => actionsRef.current?.collapseAll(),
          })
        : null;

    const tabBar =
      enabled && state.tabs.length > 0
        ? element(view.TabBar, {
            strings,
            tabs: state.tabs,
            activePath: state.activeTabPath,
            onSelect: (path: string) => actionsRef.current?.selectTab(path),
            onClose: (path: string) => actionsRef.current?.closeTab(path),
            onTogglePin: (path: string) => actionsRef.current?.togglePin(path),
          })
        : null;

    const statusBar = enabled ? element(view.StatusBar, { strings, source: args.source }) : null;
    const overlay =
      enabled && quickOpenOpen
        ? element(QuickOpenComponent, {
            strings,
            workspaceKey,
            workspacePath,
            recentPaths: recentPaths(state, 10),
            limit: helpers.quickOpenLimit(),
            cacheRef: quickOpenCacheRef,
            getService: (key: string) => helpers.services.get(key),
            renderFileIcon: view.renderFileIcon,
            onChoose: (path: string, pin: boolean) => actionsRef.current?.chooseQuickOpen(path, pin),
            onClose: () => actionsRef.current?.closeQuickOpen(),
          })
        : null;

    const onDirectoryResize = (): void => {
      if (resizeSaveTimer.current) clearTimeout(resizeSaveTimer.current);
      resizeSaveTimer.current = setTimeout(() => saveDirectoryWidth(), 180);
    };

    return { headerNav, tabBar, statusBar, overlay, onDirectoryResize };
  };
}
