import {
  DEFAULT_DIRECTORY_WIDTH,
  ancestorDirectories,
  directoryChildDepth,
  directoryClosure,
  loadPersistedState,
  patchPersistedState,
  pathsEqual,
  relativePathOf,
  type KeyValueStorage,
} from '../lib/model.js';
import { SETTING_DEFAULTS, SETTING_KEYS } from '../settings.js';
import { createPanelHook, type PanelResult } from './panel.js';
import { createQuickOpenModal } from './quickopen.js';
import { createViewKit } from './view.js';
import type { PanelArgs, TreeContextArgs, TreeController, WorkbenchHost } from './types.js';

interface FileNavRuntimeApi {
  usePanel(args: PanelArgs): PanelResult;
  useTreeContext(args: TreeContextArgs): void;
  registerWorkspaceService(workspaceKey: string, service: unknown): void;
  expandedSet(workspaceKey: string, workspacePath: string): Set<string> | undefined;
  saveExpanded(workspaceKey: string, workspacePath: string, directories: Set<string>): void;
  restoreExpanded(
    load: (path: string) => Promise<unknown>,
    workspaceKey: string,
    workspacePath: string,
  ): Promise<void>;
  previewDefaultWrap(inPanel: boolean): boolean | undefined;
  previewSettings(settings: unknown, inPanel: boolean): unknown;
  readonly directoryDefaultSize: string | undefined;
  readonly sidePaneDefaultSize: string | undefined;
  readonly conversationColumnDefaultSize: string | undefined;
}

declare global {
  var __zcodePatchesFileNavWb: FileNavRuntimeApi | undefined;
}

const UNIT_ID = 'file-nav-workbench';

const workspaceServices = new Map<string, unknown>();
const treeControllers = new Map<string, TreeController>();

function storage(): KeyValueStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isEnabled(): boolean {
  return globalThis.__zcodePatches?.flags?.[UNIT_ID] === true;
}

function readBoolean(key: string, fallback: boolean): boolean {
  const values = globalThis.__zcodePatches?.values as Record<string, unknown> | undefined;
  const raw = values?.[key];
  return typeof raw === 'boolean' ? raw : fallback;
}

function readNumber(key: string, fallback: number, min: number, max: number): number {
  const values = globalThis.__zcodePatches?.values as Record<string, unknown> | undefined;
  const raw = values?.[key];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function persistEnabled(): boolean {
  return readBoolean(SETTING_KEYS.persistWorkspaceState, SETTING_DEFAULTS.persistWorkspaceState);
}

function historyLimit(): number {
  return readNumber(SETTING_KEYS.historyLimit, SETTING_DEFAULTS.historyLimit, 1, 50);
}

function quickOpenLimit(): number {
  return readNumber(SETTING_KEYS.quickOpenLimit, SETTING_DEFAULTS.quickOpenLimit, 10, 200);
}

function createRuntime(host: WorkbenchHost): FileNavRuntimeApi {
  const React = host.React;
  const view = createViewKit(host, React);
  const QuickOpenModal = createQuickOpenModal(host, React, view.renderFileIcon);

  const useFlag = (): boolean => {
    const [enabled, setEnabled] = React.useState(isEnabled);
    const [, setRevision] = React.useState(0);
    React.useEffect(() => {
      const update = (): void => {
        setEnabled(isEnabled());
        setRevision((value) => value + 1);
      };
      const runtime = globalThis.__zcodePatches;
      const unsubscribe = runtime?.subscribe?.(update);
      if (typeof window !== 'undefined') window.addEventListener('zp:change', update);
      return () => {
        unsubscribe?.();
        if (typeof window !== 'undefined') window.removeEventListener('zp:change', update);
      };
    }, []);
    return enabled;
  };

  const usePanel = createPanelHook(host, React, view, QuickOpenModal, useFlag, {
    storage,
    enabled: isEnabled,
    persistEnabled,
    historyLimit,
    quickOpenLimit,
    readBoolean,
    controllers: treeControllers,
    services: workspaceServices,
  });

  const useTreeContext = (args: TreeContextArgs): void => {
    const enabled = useFlag();
    const latest = React.useRef(args);
    latest.current = args;
    const [tick, setTick] = React.useState(0);
    const pendingReveal = React.useRef<{ path: string } | null>(null);

    React.useEffect(() => {
      if (!enabled) return undefined;
      const controller: TreeController = {
        reveal: async (path, options = {}) => {
          const current = latest.current;
          if (!path || relativePathOf(current.workspacePath, path) === null) return false;
          current.setSearchQuery('');
          current.setChangedOnly(false);
          const directories = options.directory
            ? directoryClosure(current.workspacePath, [
                ...ancestorDirectories(current.workspacePath, path),
                path,
              ])
            : directoryClosure(current.workspacePath, ancestorDirectories(current.workspacePath, path));
          if (directories.length > 0) {
            current.treeData.setExpandedPaths((previous) => {
              const next = new Set(previous);
              for (const directory of directories) next.add(directory);
              return next;
            });
            for (const directory of directories) {
              const depth = directoryChildDepth(current.workspacePath, directory);
              await current.treeData.loadDirectory(directory, depth);
            }
          }
          pendingReveal.current = { path };
          current.setSelectedPath(path);
          setTick((value) => value + 1);
          const index = latest.current.rows.findIndex((row) => pathsEqual(row.path, path));
          if (index >= 0) {
            latest.current.virtualizer.scrollToIndex(index, { align: 'center' });
            pendingReveal.current = null;
          }
          return true;
        },
      };
      treeControllers.set(args.workspaceKey, controller);
      return () => {
        if (treeControllers.get(args.workspaceKey) === controller) {
          treeControllers.delete(args.workspaceKey);
        }
      };
    }, [enabled, args.workspaceKey]);

    React.useEffect(() => {
      const pending = pendingReveal.current;
      if (!pending || !enabled) return;
      const current = latest.current;
      const index = current.rows.findIndex((row) => pathsEqual(row.path, pending.path));
      if (index < 0) return;
      current.virtualizer.scrollToIndex(index, { align: 'center' });
      pendingReveal.current = null;
    }, [args.rows, enabled, tick]);
  };

  const expandedSet = (workspaceKey: string, workspacePath: string): Set<string> | undefined => {
    if (!isEnabled() || !persistEnabled()) return undefined;
    const state = loadPersistedState(storage(), workspaceKey, true);
    return new Set(directoryClosure(workspacePath, state.expandedDirs));
  };

  const saveExpanded = (workspaceKey: string, workspacePath: string, directories: Set<string>): void => {
    if (!isEnabled() || !persistEnabled()) return;
    patchPersistedState(
      storage(),
      workspaceKey,
      { expandedDirs: directoryClosure(workspacePath, [...directories]) },
      true,
    );
  };

  const restoreExpanded = async (
    load: (path: string) => Promise<unknown>,
    workspaceKey: string,
    workspacePath: string,
  ): Promise<void> => {
    if (!isEnabled() || !persistEnabled()) return;
    const state = loadPersistedState(storage(), workspaceKey, true);
    const directories = directoryClosure(workspacePath, state.expandedDirs);
    for (const directory of directories) {
      const result = await load(directory);
      if (result === 'stale') break;
    }
  };

  const previewDefaultWrap = (inPanel: boolean): boolean | undefined => {
    if (!isEnabled() || !inPanel) return undefined;
    return readBoolean(SETTING_KEYS.previewWrapLines, SETTING_DEFAULTS.previewWrapLines);
  };

  const previewSettings = (settings: unknown, inPanel: boolean): unknown => {
    if (!isEnabled() || !inPanel) return undefined;
    if (!readBoolean(SETTING_KEYS.previewLineNumbers, SETTING_DEFAULTS.previewLineNumbers)) return undefined;
    if (!settings || typeof settings !== 'object') return undefined;
    const current = settings as Record<string, unknown>;
    if (current.showLineNumbers === true) return settings;
    return { ...current, showLineNumbers: true };
  };

  const registerWorkspaceService = (workspaceKey: string, service: unknown): void => {
    if (!workspaceKey.trim() || !service) return;
    workspaceServices.set(workspaceKey, service);
  };

  const api: FileNavRuntimeApi = {
    usePanel,
    useTreeContext,
    registerWorkspaceService,
    expandedSet,
    saveExpanded,
    restoreExpanded,
    previewDefaultWrap,
    previewSettings,
    get directoryDefaultSize(): string | undefined {
      return isEnabled() ? `${DEFAULT_DIRECTORY_WIDTH}px` : undefined;
    },
    get sidePaneDefaultSize(): string | undefined {
      if (!isEnabled()) return undefined;
      const percent = readNumber(
        SETTING_KEYS.sidePaneDefaultPercent,
        SETTING_DEFAULTS.sidePaneDefaultPercent,
        25,
        70,
      );
      return `${percent}%`;
    },
    get conversationColumnDefaultSize(): string | undefined {
      if (!isEnabled()) return undefined;
      const percent = readNumber(
        SETTING_KEYS.sidePaneDefaultPercent,
        SETTING_DEFAULTS.sidePaneDefaultPercent,
        25,
        70,
      );
      return `${100 - percent}%`;
    },
  };
  return api;
}

export default (host: WorkbenchHost): void => {
  globalThis.__zcodePatchesFileNavWb = createRuntime(host);
};
