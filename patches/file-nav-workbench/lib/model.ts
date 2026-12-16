/**
 * Pure state model for the workspace file navigation workbench.
 * Deterministic and testable without a renderer.
 */

export const STORAGE_PREFIX = 'zcode-file-nav-workbench.v1:';
export const HISTORY_LIMIT_MAX = 50;
export const DEFAULT_HISTORY_LIMIT = 50;
export const MIN_DIRECTORY_WIDTH = 160;
export const DEFAULT_DIRECTORY_WIDTH = MIN_DIRECTORY_WIDTH;
export const MAX_DIRECTORY_PERCENT = 60;
export const DIRECTORY_KEYBOARD_STEP = 16;
export const QUICK_OPEN_LIMIT_MAX = 200;
export const QUICK_OPEN_LIMIT_DEFAULT = 50;
const STATE_VERSION = 2;

export interface WorkbenchTab {
  path: string;
  pinned: boolean;
}

export interface WorkbenchState {
  version: 2;
  tabs: WorkbenchTab[];
  activeTabPath: string | null;
  history: string[];
  historyIndex: number;
  expandedDirs: string[];
  directoryWidthPx: number | null;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface OpenTabOptions {
  pin?: boolean;
  recordHistory?: boolean;
  historyLimit?: number;
}

export interface HistoryMove {
  state: WorkbenchState;
  path: string | null;
}

export interface WorkspaceTargetLike {
  workspacePath: string;
  workspaceIdentity?: string;
}

export interface DirectoryEntryLike {
  name: string;
  path: string;
  relativePath: string;
  type: string;
}

export function emptyWorkbenchState(): WorkbenchState {
  return {
    version: STATE_VERSION,
    tabs: [],
    activeTabPath: null,
    history: [],
    historyIndex: -1,
    expandedDirs: [],
    directoryWidthPx: null,
  };
}

export function comparablePath(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, '/');
  if (normalized.length <= 1) return normalized;
  return normalized.replace(/\/+$/, '');
}

export function pathsEqual(left: string, right: string): boolean {
  return comparablePath(left) === comparablePath(right);
}

export function pathLeaf(path: string): string {
  const normalized = comparablePath(path);
  const index = normalized.lastIndexOf('/');
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

export function workspaceKeyOf(target: WorkspaceTargetLike): string {
  return target.workspaceIdentity?.trim() || target.workspacePath;
}

export function clampHistoryLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_HISTORY_LIMIT;
  return Math.min(HISTORY_LIMIT_MAX, Math.max(1, Math.round(value)));
}

export function relativePathOf(workspacePath: string, candidatePath: string): string | null {
  const root = comparablePath(workspacePath);
  const target = comparablePath(candidatePath);
  if (!root || !target) return null;
  if (root === target) return '';
  const prefix = root.endsWith('/') ? root : `${root}/`;
  if (!target.startsWith(prefix)) return null;
  return target.slice(prefix.length);
}

export function isPathInsideWorkspace(workspacePath: string, candidatePath: string): boolean {
  return relativePathOf(workspacePath, candidatePath) !== null;
}

function joinPath(root: string, segments: readonly string[]): string {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  if (segments.length === 0) return base;
  return base ? `${base}${separator}${segments.join(separator)}` : segments.join(separator);
}

export function ancestorDirectories(workspacePath: string, candidatePath: string): string[] {
  const relative = relativePathOf(workspacePath, candidatePath);
  if (relative === null || relative === '') return [];
  const segments = relative.split('/').filter(Boolean);
  if (segments.length <= 1) return [];
  const ancestors: string[] = [];
  for (let length = 1; length < segments.length; length += 1) {
    ancestors.push(joinPath(workspacePath, segments.slice(0, length)));
  }
  return ancestors;
}

export function parentDirectoryOf(workspacePath: string, candidatePath: string): string | null {
  const relative = relativePathOf(workspacePath, candidatePath);
  if (relative === null || relative === '') return null;
  const segments = relative.split('/').filter(Boolean);
  if (segments.length <= 1) return workspacePath.replace(/[\\/]+$/, '');
  return joinPath(workspacePath, segments.slice(0, -1));
}

export function directoryChildDepth(workspacePath: string, directoryPath: string): number {
  const relative = relativePathOf(workspacePath, directoryPath);
  if (!relative) return 0;
  return relative.split('/').filter(Boolean).length;
}

export function directoryClosure(workspacePath: string, directories: readonly string[]): string[] {
  const root = comparablePath(workspacePath);
  const closure = new Map<string, { path: string; depth: number }>();
  for (const directory of directories) {
    const relative = relativePathOf(workspacePath, directory);
    if (relative === null || relative === '') continue;
    const segments = relative.split('/').filter(Boolean);
    for (let length = 1; length <= segments.length; length += 1) {
      const path = joinPath(root, segments.slice(0, length));
      closure.set(comparablePath(path), { path, depth: length });
    }
  }
  return [...closure.values()]
    .sort((left, right) => left.depth - right.depth || left.path.localeCompare(right.path))
    .map((entry) => entry.path);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeWorkbenchState(raw: unknown): WorkbenchState {
  const base = emptyWorkbenchState();
  if (!isRecord(raw)) return base;

  const tabs: WorkbenchTab[] = [];
  const seenTabs = new Set<string>();
  if (Array.isArray(raw.tabs)) {
    for (const item of raw.tabs) {
      if (!isRecord(item) || typeof item.path !== 'string') continue;
      const path = item.path.trim();
      if (!path) continue;
      const key = comparablePath(path);
      if (!key || seenTabs.has(key)) continue;
      seenTabs.add(key);
      tabs.push({ path, pinned: item.pinned === true });
    }
  }

  let lastPreviewIndex = -1;
  for (let index = 0; index < tabs.length; index += 1) {
    if (!tabs[index]!.pinned) lastPreviewIndex = index;
  }
  for (let index = 0; index < tabs.length; index += 1) {
    if (index !== lastPreviewIndex && !tabs[index]!.pinned) {
      tabs[index] = { ...tabs[index]!, pinned: true };
    }
  }

  let activeTabPath: string | null = null;
  if (typeof raw.activeTabPath === 'string') {
    const active = tabs.find((tab) => pathsEqual(tab.path, raw.activeTabPath as string));
    if (active) activeTabPath = active.path;
  }
  activeTabPath ??= tabs[0]?.path ?? null;

  let history: string[] = [];
  if (Array.isArray(raw.history)) {
    for (const item of raw.history) {
      if (typeof item !== 'string') continue;
      const path = item.trim();
      if (!path) continue;
      const duplicateIndex = history.findIndex((entry) => pathsEqual(entry, path));
      if (duplicateIndex >= 0) history.splice(duplicateIndex, 1);
      history.push(path);
    }
  }
  if (history.length > HISTORY_LIMIT_MAX) history = history.slice(history.length - HISTORY_LIMIT_MAX);
  let historyIndex = -1;
  if (history.length > 0) {
    const rawIndex =
      typeof raw.historyIndex === 'number' && Number.isFinite(raw.historyIndex)
        ? Math.trunc(raw.historyIndex)
        : history.length - 1;
    historyIndex = Math.min(history.length - 1, Math.max(0, rawIndex));
  }

  const expandedDirs: string[] = [];
  const seenDirs = new Set<string>();
  if (Array.isArray(raw.expandedDirs)) {
    for (const item of raw.expandedDirs) {
      if (typeof item !== 'string') continue;
      const path = item.trim();
      if (!path) continue;
      const key = comparablePath(path);
      if (seenDirs.has(key)) continue;
      seenDirs.add(key);
      expandedDirs.push(path);
    }
  }

  const directoryWidthPx =
    raw.version === STATE_VERSION &&
    typeof raw.directoryWidthPx === 'number' &&
    Number.isFinite(raw.directoryWidthPx) &&
    raw.directoryWidthPx >= MIN_DIRECTORY_WIDTH
      ? Math.round(raw.directoryWidthPx)
      : null;

  return {
    version: STATE_VERSION,
    tabs,
    activeTabPath,
    history,
    historyIndex,
    expandedDirs,
    directoryWidthPx,
  };
}

export function storageKeyFor(workspaceKey: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(workspaceKey)}`;
}

export function loadPersistedState(
  storage: KeyValueStorage | null,
  workspaceKey: string,
  persist = true,
): WorkbenchState {
  if (!storage || !persist || !workspaceKey.trim()) return emptyWorkbenchState();
  try {
    const raw = storage.getItem(storageKeyFor(workspaceKey));
    return raw ? normalizeWorkbenchState(JSON.parse(raw) as unknown) : emptyWorkbenchState();
  } catch {
    return emptyWorkbenchState();
  }
}

export function patchPersistedState(
  storage: KeyValueStorage | null,
  workspaceKey: string,
  patch: Partial<Omit<WorkbenchState, 'version'>>,
  persist = true,
): void {
  if (!storage || !persist || !workspaceKey.trim()) return;
  try {
    const current = loadPersistedState(storage, workspaceKey, persist);
    const next = normalizeWorkbenchState({ ...current, ...patch, version: STATE_VERSION });
    storage.setItem(storageKeyFor(workspaceKey), JSON.stringify(next));
  } catch {
    // Storage can be unavailable; the in-memory state keeps working.
  }
}

export function pushHistory(
  state: WorkbenchState,
  path: string,
  limit = DEFAULT_HISTORY_LIMIT,
): WorkbenchState {
  const target = path.trim();
  if (!target) return state;
  const max = clampHistoryLimit(limit);
  const current = state.historyIndex >= 0 ? state.history[state.historyIndex] : undefined;
  if (current && pathsEqual(current, target)) return state;

  let history = state.history.slice();
  if (state.historyIndex < history.length - 1) {
    history = history.slice(0, Math.max(0, state.historyIndex + 1));
  }
  history = history.filter((entry) => !pathsEqual(entry, target));
  history.push(target);
  if (history.length > max) history = history.slice(history.length - max);
  return { ...state, history, historyIndex: history.length - 1 };
}

export function openTab(state: WorkbenchState, path: string, options: OpenTabOptions = {}): WorkbenchState {
  const target = path.trim();
  if (!target) return state;
  const pin = options.pin === true;
  const limit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT;
  const tabs = state.tabs.map((tab) => ({ ...tab }));
  const existingIndex = tabs.findIndex((tab) => pathsEqual(tab.path, target));
  let activeTabPath = target;

  if (pin) {
    if (existingIndex >= 0) {
      tabs[existingIndex] = { ...tabs[existingIndex]!, path: target, pinned: true };
    } else {
      tabs.push({ path: target, pinned: true });
    }
  } else if (existingIndex >= 0) {
    activeTabPath = tabs[existingIndex]!.path;
  } else {
    const kept = tabs.filter((tab) => tab.pinned);
    kept.push({ path: target, pinned: false });
    tabs.length = 0;
    tabs.push(...kept);
  }

  let next: WorkbenchState = { ...state, tabs, activeTabPath };
  if (options.recordHistory !== false) next = pushHistory(next, target, limit);
  return next;
}

export function activateTab(
  state: WorkbenchState,
  path: string,
  options: OpenTabOptions = {},
): WorkbenchState {
  const existing = state.tabs.find((tab) => pathsEqual(tab.path, path));
  if (!existing) return openTab(state, path, options);
  let next: WorkbenchState = { ...state, activeTabPath: existing.path };
  if (options.recordHistory !== false) {
    next = pushHistory(next, existing.path, options.historyLimit ?? DEFAULT_HISTORY_LIMIT);
  }
  return next;
}

export function closeTab(state: WorkbenchState, path: string): WorkbenchState {
  const index = state.tabs.findIndex((tab) => pathsEqual(tab.path, path));
  if (index < 0) return state;
  const tabs = state.tabs.filter((_, tabIndex) => tabIndex !== index);
  let activeTabPath = state.activeTabPath;
  if (activeTabPath && pathsEqual(activeTabPath, path)) {
    activeTabPath = tabs[Math.min(index, tabs.length - 1)]?.path ?? null;
  }
  return { ...state, tabs, activeTabPath };
}

export function togglePinTab(state: WorkbenchState, path: string): WorkbenchState {
  const index = state.tabs.findIndex((tab) => pathsEqual(tab.path, path));
  if (index < 0) return state;
  const target = state.tabs[index]!;
  if (target.pinned) {
    const tabs = state.tabs
      .map((tab, tabIndex) => (tabIndex === index ? { ...tab, pinned: false } : tab))
      .filter((tab) => tab.pinned || pathsEqual(tab.path, path));
    const activeStillExists =
      state.activeTabPath !== null && tabs.some((tab) => pathsEqual(tab.path, state.activeTabPath as string));
    return {
      ...state,
      tabs,
      activeTabPath: activeStillExists ? state.activeTabPath : target.path,
    };
  }
  return {
    ...state,
    tabs: state.tabs.map((tab, tabIndex) => (tabIndex === index ? { ...tab, pinned: true } : tab)),
  };
}

export function moveHistory(state: WorkbenchState, delta: number): HistoryMove {
  if (state.history.length === 0) return { state, path: null };
  const current = Math.min(Math.max(0, state.historyIndex), state.history.length - 1);
  const next = current + delta;
  if (next < 0 || next >= state.history.length || next === current) {
    return { state, path: null };
  }
  const path = state.history[next] ?? null;
  if (!path) return { state, path: null };
  return { state: { ...state, historyIndex: next }, path };
}

export function jumpHistory(state: WorkbenchState, index: number): HistoryMove {
  if (!Number.isInteger(index) || index < 0 || index >= state.history.length) {
    return { state, path: null };
  }
  const history = state.history.slice(0, index + 1);
  const path = history[index] ?? null;
  if (!path) return { state, path: null };
  return { state: { ...state, history, historyIndex: index }, path };
}

export function historyAvailability(state: WorkbenchState): {
  canBack: boolean;
  canForward: boolean;
  count: number;
} {
  const count = state.history.length;
  const index = state.historyIndex;
  return {
    canBack: index > 0,
    canForward: index >= 0 && index < count - 1,
    count,
  };
}

export function recentPaths(state: WorkbenchState, limit = 10): string[] {
  const result: string[] = [];
  for (let index = state.history.length - 1; index >= 0 && result.length < limit; index -= 1) {
    const path = state.history[index];
    if (path && !result.some((entry) => pathsEqual(entry, path))) result.push(path);
  }
  return result;
}

export function filterFileEntries<T extends { type: string }>(
  entries: readonly T[],
  limit = QUICK_OPEN_LIMIT_MAX,
): T[] {
  const files: T[] = [];
  for (const entry of entries) {
    if (entry.type !== 'file') continue;
    files.push(entry);
    if (files.length >= limit) break;
  }
  return files;
}

export function clampDirectoryWidth(containerWidth: number, requestedWidth: number): number {
  if (!Number.isFinite(requestedWidth)) return DEFAULT_DIRECTORY_WIDTH;
  let max = Number.POSITIVE_INFINITY;
  if (Number.isFinite(containerWidth) && containerWidth > 0) {
    max = Math.max(MIN_DIRECTORY_WIDTH, Math.floor((containerWidth * MAX_DIRECTORY_PERCENT) / 100));
  }
  return Math.round(Math.max(MIN_DIRECTORY_WIDTH, Math.min(max, requestedWidth)));
}

export function nextDirectoryWidth(currentWidth: number, delta: number, containerWidth: number): number {
  return clampDirectoryWidth(containerWidth, currentWidth + delta);
}

export function languageLabelForPath(path: string): string {
  const leaf = pathLeaf(path).toLowerCase();
  if (leaf.endsWith('.d.ts')) return 'TypeScript';
  const extension = leaf.includes('.') ? leaf.slice(leaf.lastIndexOf('.') + 1) : '';
  const labels: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TypeScript',
    mts: 'TypeScript',
    cts: 'TypeScript',
    js: 'JavaScript',
    jsx: 'JavaScript',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    json: 'JSON',
    jsonc: 'JSON',
    md: 'Markdown',
    markdown: 'Markdown',
    mdx: 'Markdown',
    css: 'CSS',
    scss: 'SCSS',
    less: 'Less',
    html: 'HTML',
    htm: 'HTML',
    vue: 'Vue',
    svelte: 'Svelte',
    py: 'Python',
    rs: 'Rust',
    go: 'Go',
    java: 'Java',
    kt: 'Kotlin',
    c: 'C',
    h: 'C',
    cpp: 'C++',
    cc: 'C++',
    cxx: 'C++',
    hpp: 'C++',
    cs: 'C#',
    rb: 'Ruby',
    php: 'PHP',
    sh: 'Shell',
    bash: 'Shell',
    zsh: 'Shell',
    fish: 'Shell',
    yml: 'YAML',
    yaml: 'YAML',
    toml: 'TOML',
    xml: 'XML',
    svg: 'SVG',
    sql: 'SQL',
    lua: 'Lua',
    swift: 'Swift',
    dart: 'Dart',
    tex: 'LaTeX',
    txt: 'Plain Text',
  };
  return labels[extension] ?? 'Plain Text';
}
