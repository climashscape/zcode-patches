import {
  ancestorDirectories,
  comparablePath,
  directoryClosure,
  pathLeaf,
  pathsEqual,
  relativePathOf,
} from '../lib/model.js';

export interface DomEnhancerCallbacks {
  panelRef: { current: HTMLElement | null };
  getWorkspacePath: () => string;
  getActivePath: () => string | null;
  isEnabled: () => boolean;
  isQuickOpenOpen: () => boolean;
  openQuickOpen: () => void;
  moveHistory: (delta: number) => void;
  revealPath: (path: string, options?: { directory?: boolean }) => Promise<boolean>;
  resizeDirectory: (delta: number) => void;
  highlightCurrentLine: () => boolean;
}

export interface DomEnhancer {
  mount: () => () => void;
  revealInDom: (path: string, options?: { directory?: boolean }) => Promise<boolean>;
  cleanup: () => void;
}

const ROW_TEST_ID_PREFIX = 'workspace-file-tree-row-';

interface TreeSnapshot {
  treePanel: HTMLElement;
  treeRoot: HTMLElement | null;
  mainRows: HTMLElement[];
  stickyRows: HTMLElement[];
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

export function rowPath(row: HTMLElement): string | null {
  const testId = row.getAttribute('data-testid');
  if (testId?.startsWith(ROW_TEST_ID_PREFIX)) return testId.slice(ROW_TEST_ID_PREFIX.length);
  const explicit = row.getAttribute('data-zp-fnb-path');
  return explicit && explicit.length > 0 ? explicit : null;
}

function findDepth(row: HTMLElement, boundary: HTMLElement): number {
  let current: HTMLElement | null = row;
  while (current && current !== boundary) {
    const depth = current.style.getPropertyValue('--workspace-file-tree-depth');
    if (depth.trim()) {
      const parsed = Number.parseInt(depth, 10);
      if (Number.isFinite(parsed)) return Math.max(0, parsed);
    }
    current = current.parentElement;
  }
  const level = Number.parseInt(row.getAttribute('aria-level') ?? '', 10);
  return Number.isFinite(level) && level > 1 ? level - 1 : 0;
}

function rowDepth(row: HTMLElement, treePanel: HTMLElement): number {
  return findDepth(row, treePanel);
}

export function collectTreeSnapshot(panel: HTMLElement): TreeSnapshot | null {
  const treePanel = panel.querySelector<HTMLElement>('[data-testid="workspace-file-tree-panel"]');
  if (!treePanel) return null;
  const treeRoot = treePanel.querySelector<HTMLElement>('[role="tree"]');
  const allRows = Array.from(treePanel.querySelectorAll<HTMLElement>('[role="treeitem"]'));
  const mainRows = treeRoot ? allRows.filter((row) => treeRoot.contains(row)) : allRows;
  const stickyRows = allRows.filter((row) => !mainRows.includes(row));
  return { treePanel, treeRoot, mainRows, stickyRows };
}

function setAttribute(el: HTMLElement, name: string, value: string | null): void {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
    return;
  }
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function joinPath(root: string, segments: readonly string[]): string {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  if (segments.length === 0) return base;
  return base ? `${base}${separator}${segments.join(separator)}` : segments.join(separator);
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const prototype = Object.getPrototypeOf(input) as HTMLInputElement;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  if (descriptor?.set) descriptor.set.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function dispatchKey(row: HTMLElement, key: string): void {
  row.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function waitFor<T>(
  check: () => T | null | undefined | false,
  timeoutMs = 2500,
  intervalMs = 40,
): Promise<T | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = (): void => {
      const value = check();
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        resolve(null);
        return;
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

export function createDomEnhancer(callbacks: DomEnhancerCallbacks): DomEnhancer {
  let panelObserver: MutationObserver | null = null;
  let refreshHandle: number | ReturnType<typeof setTimeout> | null = null;
  let typeBuffer = '';
  let typeBufferAt = 0;
  let revealTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingChildOf: string | null = null;
  let focusedPath: string | null = null;
  let contextActive = false;
  let activeLine: HTMLElement | null = null;
  let dividerCaptured = false;
  let dividerOriginalTabindex: string | null = null;
  let cleanupListeners: (() => void) | null = null;
  let mounted = false;

  const panel = (): HTMLElement | null => {
    const current = callbacks.panelRef.current;
    return current && current.isConnected ? current : null;
  };

  const scheduleRefresh = (): void => {
    if (!mounted || refreshHandle !== null) return;
    const run = (): void => {
      refreshHandle = null;
      refreshTree();
      refreshBreadcrumbs();
      refreshDivider();
    };
    if (typeof requestAnimationFrame === 'function') {
      refreshHandle = requestAnimationFrame(run);
    } else {
      refreshHandle = setTimeout(run, 16);
    }
  };

  const refreshTree = (): void => {
    const currentPanel = panel();
    if (!currentPanel) return;
    const snapshot = collectTreeSnapshot(currentPanel);
    if (!snapshot) return;
    const { treePanel, mainRows, stickyRows } = snapshot;

    for (const row of stickyRows) {
      setAttribute(row, 'data-zp-fnb-sticky', 'true');
      setAttribute(row, 'tabindex', '-1');
    }

    const activePath = callbacks.getActivePath();
    const selectedRows = mainRows.filter((row) => row.classList.contains('border-input-border-focused'));
    const selectedPath = selectedRows[0] ? rowPath(selectedRows[0]) : null;
    const fallbackSelected = selectedPath ?? activePath ?? null;

    const rowByPath = new Map<string, HTMLElement>();
    for (const row of mainRows) {
      const path = rowPath(row);
      if (path) rowByPath.set(comparablePath(path), row);
    }

    if (focusedPath && !rowByPath.has(comparablePath(focusedPath))) focusedPath = null;
    if (!focusedPath) {
      const selectedRow = fallbackSelected ? rowByPath.get(comparablePath(fallbackSelected)) : undefined;
      focusedPath = selectedRow ? (rowPath(selectedRow) ?? null) : null;
    }
    const firstPath = mainRows[0] ? rowPath(mainRows[0]) : null;
    const tabStopPath = focusedPath ?? fallbackSelected ?? firstPath;

    for (const row of mainRows) {
      const path = rowPath(row);
      const depth = rowDepth(row, treePanel);
      setAttribute(row, 'aria-level', String(depth + 1));
      const selected = path !== null && fallbackSelected !== null && pathsEqual(path, fallbackSelected);
      setAttribute(row, 'aria-selected', selected ? 'true' : 'false');
      const isTabStop = path !== null && tabStopPath !== null && pathsEqual(path, tabStopPath);
      setAttribute(row, 'tabindex', isTabStop ? '0' : '-1');
      setAttribute(row, 'data-zp-fnb-focus', isTabStop && focusedPath !== null ? 'true' : null);
      if (path) row.setAttribute('data-zp-fnb-path', path);
    }

    if (pendingChildOf) {
      const parentRow = rowByPath.get(comparablePath(pendingChildOf));
      if (parentRow && parentRow.getAttribute('aria-expanded') === 'true') {
        const parentIndex = mainRows.indexOf(parentRow);
        const parentDepth = rowDepth(parentRow, treePanel);
        const child = mainRows
          .slice(parentIndex + 1)
          .find((candidate) => rowDepth(candidate, treePanel) === parentDepth + 1);
        if (child) {
          pendingChildOf = null;
          focusRow(child);
        }
      }
    }
  };

  const refreshBreadcrumbs = (): void => {
    const currentPanel = panel();
    if (!currentPanel) return;
    const header = currentPanel.firstElementChild as HTMLElement | null;
    if (!header) return;
    const activePath = callbacks.getActivePath();
    const workspacePath = callbacks.getWorkspacePath();
    const relative = activePath ? relativePathOf(workspacePath, activePath) : null;
    const spans = Array.from(
      header.querySelectorAll<HTMLElement>('div.overflow-x-auto > div > span:not(.inline-flex)'),
    );
    if (spans.length === 0) return;
    if (relative === null) {
      for (const span of spans) {
        setAttribute(span, 'data-zp-fnb-breadcrumb-path', null);
        setAttribute(span, 'role', null);
        setAttribute(span, 'tabindex', null);
      }
      return;
    }
    const segments = relative.split('/').filter(Boolean);
    const parents = segments.slice(0, -1);
    for (let index = 0; index < spans.length; index += 1) {
      const span = spans[index]!;
      let path: string | null = null;
      if (index === 0) path = workspacePath.replace(/[\\/]+$/, '');
      else if (index <= parents.length) {
        path = joinPath(workspacePath, parents.slice(0, index));
      }
      if (!path) {
        setAttribute(span, 'data-zp-fnb-breadcrumb-path', null);
        setAttribute(span, 'role', null);
        setAttribute(span, 'tabindex', null);
        continue;
      }
      setAttribute(span, 'data-zp-fnb-breadcrumb-path', path);
      setAttribute(span, 'role', 'button');
      setAttribute(span, 'tabindex', '0');
    }
  };

  const refreshDivider = (): void => {
    const currentPanel = panel();
    if (!currentPanel) return;
    const separator = currentPanel.querySelector<HTMLElement>('[role="separator"]');
    if (!separator) return;
    if (!dividerCaptured) {
      dividerCaptured = true;
      dividerOriginalTabindex = separator.getAttribute('tabindex');
    }
    if (separator.classList.contains('hidden')) {
      setAttribute(separator, 'tabindex', null);
      return;
    }
    setAttribute(separator, 'data-zp-fnb-divider', 'true');
    if (!separator.hasAttribute('tabindex')) separator.tabIndex = 0;
  };

  const focusRow = (row: HTMLElement, scroll = true): void => {
    const path = rowPath(row);
    focusedPath = path;
    refreshTree();
    try {
      row.focus({ preventScroll: true });
    } catch {
      row.focus();
    }
    if (scroll && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const clearSearch = (treePanel: HTMLElement, focusInput = true): boolean => {
    const input = treePanel.querySelector<HTMLInputElement>('input[type="text"]');
    if (!input) return false;
    const current = input.value;
    if (current.length > 0) setNativeInputValue(input, '');
    if (focusInput) input.focus();
    return current.length > 0;
  };

  const getSearchInput = (treePanel: HTMLElement): HTMLInputElement | null =>
    treePanel.querySelector<HTMLInputElement>('input[type="text"]');

  const currentMainRows = (): HTMLElement[] => {
    const currentPanel = panel();
    const snapshot = currentPanel ? collectTreeSnapshot(currentPanel) : null;
    return snapshot?.mainRows ?? [];
  };

  const currentIndex = (rows: HTMLElement[], row: HTMLElement): number => rows.indexOf(row);

  const parentRowOf = (rows: HTMLElement[], row: HTMLElement): HTMLElement | null => {
    const path = rowPath(row);
    if (!path) return null;
    const workspacePath = callbacks.getWorkspacePath();
    const relative = relativePathOf(workspacePath, path);
    if (relative === null || relative === '') return null;
    const segments = relative.split('/').filter(Boolean);
    if (segments.length <= 1) return null;
    const parentPath = joinPath(workspacePath, segments.slice(0, -1));
    return (
      rows.find((candidate) => {
        const candidatePath = rowPath(candidate);
        return candidatePath !== null && pathsEqual(candidatePath, parentPath);
      }) ?? null
    );
  };

  const firstChildOf = (
    rows: HTMLElement[],
    row: HTMLElement,
    treePanel: HTMLElement,
  ): HTMLElement | null => {
    const index = rows.indexOf(row);
    if (index < 0) return null;
    const depth = rowDepth(row, treePanel);
    for (let cursor = index + 1; cursor < rows.length; cursor += 1) {
      const candidate = rows[cursor]!;
      const candidateDepth = rowDepth(candidate, treePanel);
      if (candidateDepth <= depth) return null;
      if (candidateDepth === depth + 1) return candidate;
    }
    return null;
  };

  const handleTypeahead = (event: KeyboardEvent, row: HTMLElement, rows: HTMLElement[]): boolean => {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key.length !== 1) return false;
    const now = Date.now();
    if (now - typeBufferAt > 700) typeBuffer = '';
    typeBufferAt = now;
    const key = event.key.toLowerCase();
    typeBuffer += key;
    let needle = typeBuffer;
    if (needle.length > 1 && [...needle].every((char) => char === needle[0])) {
      needle = needle[0]!;
    }
    const index = currentIndex(rows, row);
    const ordered = rows.length ? [...rows.slice(index + 1), ...rows.slice(0, index + 1)] : rows;
    const match = ordered.find((candidate) => {
      const path = rowPath(candidate);
      if (!path) return false;
      return pathLeaf(path).toLowerCase().startsWith(needle);
    });
    if (match) {
      focusRow(match);
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  const handleTreeRowKeyDown = (event: KeyboardEvent, row: HTMLElement, treePanel: HTMLElement): void => {
    if (event.defaultPrevented || event.isComposing) return;
    const rows = currentMainRows();
    if (rows.length === 0) return;
    const index = rows.indexOf(row);
    if (index < 0) return;
    const key = event.key;

    const treeInput = getSearchInput(treePanel);
    if (key === 'Escape' && treeInput && treeInput.value.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch(treePanel, true);
      scheduleRefresh();
      return;
    }

    if (key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      const next = rows[index + 1];
      if (next) focusRow(next);
      return;
    }
    if (key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const previous = rows[index - 1];
      if (previous) focusRow(previous);
      return;
    }
    if (key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      focusRow(rows[0]!);
      return;
    }
    if (key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      focusRow(rows[rows.length - 1]!);
      return;
    }
    if (key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      const expanded = row.getAttribute('aria-expanded');
      if (expanded === null) return;
      if (expanded === 'true') {
        const child = firstChildOf(rows, row, treePanel);
        if (child) focusRow(child);
        return;
      }
      const path = rowPath(row);
      pendingChildOf = path;
      row.click();
      scheduleRefresh();
      return;
    }
    if (key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      if (row.getAttribute('aria-expanded') === 'true') {
        row.click();
        scheduleRefresh();
        return;
      }
      const parent = parentRowOf(rows, row);
      if (parent) focusRow(parent);
      return;
    }
    if (key === 'Enter') {
      // Host row handler owns activation (preview open or directory toggle).
      return;
    }
    handleTypeahead(event, row, rows);
  };

  const handleSearchInputKeyDown = (
    event: KeyboardEvent,
    input: HTMLInputElement,
    treePanel: HTMLElement,
  ): void => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const rows = currentMainRows();
      if (rows.length === 0) return;
      if (event.key === 'ArrowDown') focusRow(rows[0]!);
      else focusRow(rows[rows.length - 1]!);
      return;
    }
    if (event.key === 'Escape') {
      if (input.value.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        clearSearch(treePanel, true);
        scheduleRefresh();
      }
      return;
    }
    if (event.key === 'Enter') {
      if (input.value.trim().length === 0) return;
      const first = currentMainRows()[0];
      if (!first) return;
      event.preventDefault();
      event.stopPropagation();
      first.focus({ preventScroll: true });
      dispatchKey(first, 'Enter');
      scheduleRefresh();
    }
  };

  const handlePanelKeyDown = (event: KeyboardEvent): void => {
    if (!callbacks.isEnabled() || !panel()) return;
    if (callbacks.isQuickOpenOpen()) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const currentPanel = panel()!;
    const treePanel = currentPanel.querySelector<HTMLElement>('[data-testid="workspace-file-tree-panel"]');
    if (treePanel) {
      const input = getSearchInput(treePanel);
      if (input && (target === input || target.closest('input') === input)) {
        handleSearchInputKeyDown(event, input, treePanel);
        return;
      }
      const row = target.closest<HTMLElement>('[role="treeitem"]');
      if (row && treePanel.contains(row) && !row.hasAttribute('data-zp-fnb-sticky')) {
        handleTreeRowKeyDown(event, row, treePanel);
        return;
      }
    }
    const breadcrumb = target.closest<HTMLElement>('[data-zp-fnb-breadcrumb-path]');
    if (breadcrumb && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      event.stopPropagation();
      const path = breadcrumb.getAttribute('data-zp-fnb-breadcrumb-path');
      if (path) void callbacks.revealPath(path, { directory: true });
      return;
    }
    const separator = target.closest<HTMLElement>('[role="separator"]');
    if (separator && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      callbacks.resizeDirectory(event.key === 'ArrowRight' ? 16 : -16);
    }
  };

  const handlePanelClick = (event: MouseEvent): void => {
    if (!callbacks.isEnabled()) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const breadcrumb = target.closest<HTMLElement>('[data-zp-fnb-breadcrumb-path]');
    if (breadcrumb) {
      const path = breadcrumb.getAttribute('data-zp-fnb-breadcrumb-path');
      if (path) void callbacks.revealPath(path, { directory: true });
      return;
    }
    const previewPane = target.closest<HTMLElement>('[data-testid="preview-pane"]');
    if (previewPane) highlightLineFromEvent(event);
  };

  const highlightLineFromEvent = (event: Event): void => {
    if (!callbacks.highlightCurrentLine()) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    let line: HTMLElement | null = null;
    for (const node of path) {
      if (node instanceof HTMLElement && node.matches('[data-line]')) {
        line = node;
        break;
      }
    }
    if (!line && event.target instanceof HTMLElement) {
      const closest = event.target.closest('[data-line]');
      if (closest instanceof HTMLElement) line = closest;
    }
    if (!line) return;
    setActiveLine(line);
  };

  const setActiveLine = (line: HTMLElement | null): void => {
    if (activeLine && activeLine !== line) {
      activeLine.removeAttribute('data-zp-fnb-active-line');
      activeLine.classList.remove('zp-fnb-active-line');
    }
    activeLine = line;
    if (!line) return;
    line.setAttribute('data-zp-fnb-active-line', 'true');
    line.classList.add('zp-fnb-active-line');
    const root = line.getRootNode();
    if (root && root !== document && 'querySelector' in root) {
      const shadow = root as ShadowRoot;
      if (!shadow.querySelector('style[data-zp-fnb-line-style]')) {
        const style = document.createElement('style');
        style.setAttribute('data-zp-fnb-line-style', 'true');
        style.textContent =
          '[data-zp-fnb-active-line="true"]{background:var(--color-selected)!important;box-shadow:inset 2px 0 0 var(--color-input-border-focused);}';
        shadow.appendChild(style);
      }
    }
  };

  const handleGlobalKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing) return;
    if (!callbacks.isEnabled()) return;
    const currentPanel = panel();
    if (!currentPanel) return;
    if (!contextActive) return;
    const key = event.key;

    if ((event.ctrlKey || event.metaKey) && !event.altKey && key.toLowerCase() === 'p') {
      event.preventDefault();
      event.stopPropagation();
      callbacks.openQuickOpen();
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && key === '/') {
      if (isEditableTarget(event.target)) return;
      const treePanel = currentPanel.querySelector<HTMLElement>('[data-testid="workspace-file-tree-panel"]');
      const input = treePanel ? getSearchInput(treePanel) : null;
      if (!input) return;
      event.preventDefault();
      event.stopPropagation();
      input.focus();
      input.select();
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      if (isEditableTarget(event.target)) return;
      if (callbacks.isQuickOpenOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      callbacks.moveHistory(key === 'ArrowLeft' ? -1 : 1);
    }
  };

  const handlePointerDownCapture = (event: PointerEvent): void => {
    const currentPanel = panel();
    if (!currentPanel) return;
    const target = event.target;
    contextActive = target instanceof Node && currentPanel.contains(target);
  };

  const handleDocumentFocusIn = (event: FocusEvent): void => {
    const currentPanel = panel();
    if (!currentPanel) return;
    const target = event.target;
    contextActive = target instanceof Node && currentPanel.contains(target);
  };

  const revealInDom = async (path: string, _options: { directory?: boolean } = {}): Promise<boolean> => {
    const currentPanel = panel();
    if (!currentPanel || !path) return false;
    const workspacePath = callbacks.getWorkspacePath();
    const relative = relativePathOf(workspacePath, path);
    if (relative === null) return false;

    const toggle = Array.from(currentPanel.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
      button.hasAttribute('aria-expanded'),
    );
    if (toggle && toggle.getAttribute('aria-expanded') === 'false') {
      toggle.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    const treePanel = currentPanel.querySelector<HTMLElement>('[data-testid="workspace-file-tree-panel"]');
    if (!treePanel) return false;
    const input = getSearchInput(treePanel);
    if (input && input.value.length > 0) {
      setNativeInputValue(input, '');
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    const changedFilter = Array.from(
      treePanel.querySelectorAll<HTMLButtonElement>('button[aria-pressed="true"]'),
    ).find((button) => button !== toggle);
    if (changedFilter) {
      changedFilter.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    const directories = directoryClosure(workspacePath, ancestorDirectories(workspacePath, path));
    if (relative === '') {
      const first = await waitFor(() => collectTreeSnapshot(currentPanel)?.mainRows[0]);
      if (!first) return false;
      focusRow(first);
      first.scrollIntoView({ block: 'start', inline: 'nearest' });
      first.setAttribute('data-zp-fnb-reveal', 'true');
      if (revealTimer) clearTimeout(revealTimer);
      revealTimer = setTimeout(() => first.removeAttribute('data-zp-fnb-reveal'), 1500);
      return true;
    }
    for (const directory of directories) {
      const row = await waitFor(() =>
        collectTreeSnapshot(currentPanel)?.mainRows.find((candidate) => {
          const candidatePath = rowPath(candidate);
          return candidatePath !== null && pathsEqual(candidatePath, directory);
        }),
      );
      if (!row) return false;
      if (row.getAttribute('aria-expanded') === 'false') {
        row.click();
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    }

    const target = await waitFor(() =>
      collectTreeSnapshot(currentPanel)?.mainRows.find((candidate) => {
        const candidatePath = rowPath(candidate);
        return candidatePath !== null && pathsEqual(candidatePath, path);
      }),
    );
    if (!target) return false;
    if (target.getAttribute('aria-expanded') === 'false' && _options.directory) {
      target.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    focusRow(target);
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    target.setAttribute('data-zp-fnb-reveal', 'true');
    if (revealTimer) clearTimeout(revealTimer);
    revealTimer = setTimeout(() => {
      target.removeAttribute('data-zp-fnb-reveal');
    }, 1500);
    return true;
  };
  const mount = (): (() => void) => {
    if (mounted) return cleanup;
    mounted = true;
    const currentPanel = panel();
    if (!currentPanel || typeof MutationObserver === 'undefined') {
      return cleanup;
    }
    panelObserver = new MutationObserver(() => scheduleRefresh());
    panelObserver.observe(currentPanel, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'aria-expanded', 'style', 'data-testid', 'data-active'],
    });

    const onPanelKeyDown = (event: Event): void => handlePanelKeyDown(event as KeyboardEvent);
    const onPanelClick = (event: Event): void => handlePanelClick(event as MouseEvent);
    const onPanelFocusIn = (event: Event): void => {
      contextActive = true;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const row = target.closest<HTMLElement>('[role="treeitem"]');
        if (row && !row.hasAttribute('data-zp-fnb-sticky')) {
          focusedPath = rowPath(row);
          scheduleRefresh();
        }
      }
    };
    const onGlobalKeyDown = (event: Event): void => handleGlobalKeyDown(event as KeyboardEvent);
    const onPointerDown = (event: Event): void => handlePointerDownCapture(event as PointerEvent);
    const onDocumentFocusIn = (event: Event): void => handleDocumentFocusIn(event as FocusEvent);

    currentPanel.addEventListener('keydown', onPanelKeyDown, true);
    currentPanel.addEventListener('click', onPanelClick, true);
    currentPanel.addEventListener('focusin', onPanelFocusIn, true);
    document.addEventListener('keydown', onGlobalKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('focusin', onDocumentFocusIn, true);
    contextActive = currentPanel.contains(document.activeElement);

    cleanupListeners = () => {
      currentPanel.removeEventListener('keydown', onPanelKeyDown, true);
      currentPanel.removeEventListener('click', onPanelClick, true);
      currentPanel.removeEventListener('focusin', onPanelFocusIn, true);
      document.removeEventListener('keydown', onGlobalKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onDocumentFocusIn, true);
    };

    scheduleRefresh();
    return cleanup;
  };

  const cleanup = (): void => {
    if (!mounted) return;
    mounted = false;
    cleanupListeners?.();
    cleanupListeners = null;
    panelObserver?.disconnect();
    panelObserver = null;
    const currentPanel = panel();
    if (currentPanel) {
      for (const row of currentPanel.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
        row.setAttribute('tabindex', '0');
        for (const attribute of [
          'aria-level',
          'aria-selected',
          'data-zp-fnb-focus',
          'data-zp-fnb-sticky',
          'data-zp-fnb-path',
          'data-zp-fnb-reveal',
        ]) {
          row.removeAttribute(attribute);
        }
      }
      for (const span of currentPanel.querySelectorAll<HTMLElement>('[data-zp-fnb-breadcrumb-path]')) {
        span.removeAttribute('data-zp-fnb-breadcrumb-path');
        span.removeAttribute('role');
        span.removeAttribute('tabindex');
      }
      for (const separator of currentPanel.querySelectorAll<HTMLElement>('[data-zp-fnb-divider]')) {
        separator.removeAttribute('data-zp-fnb-divider');
      }
      const separator = currentPanel.querySelector<HTMLElement>('[role="separator"]');
      if (separator && dividerCaptured) {
        if (dividerOriginalTabindex === null) separator.removeAttribute('tabindex');
        else separator.setAttribute('tabindex', dividerOriginalTabindex);
      }
      for (const element of currentPanel.querySelectorAll<HTMLElement>('*')) {
        element.shadowRoot?.querySelector('style[data-zp-fnb-line-style]')?.remove();
      }
    }
    if (refreshHandle !== null) {
      if (typeof requestAnimationFrame === 'function' && typeof refreshHandle === 'number') {
        cancelAnimationFrame(refreshHandle);
      } else {
        clearTimeout(refreshHandle as ReturnType<typeof setTimeout>);
      }
      refreshHandle = null;
    }
    if (revealTimer) clearTimeout(revealTimer);
    revealTimer = null;
    setActiveLine(null);
    focusedPath = null;
    pendingChildOf = null;
    typeBuffer = '';
  };

  return { mount, revealInDom, cleanup };
}
