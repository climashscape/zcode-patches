// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/require-await */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import * as jsxRuntime from 'react/jsx-runtime';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installRuntime } from '../../src/payload-kit/flags.js';
import type { UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import installWorkbench from './payload/index.js';
import { FILE_NAV_WORKBENCH_SETTINGS } from './settings.js';
import type {
  CodeSourceLike,
  FilterBackend,
  PanelArgs,
  TreeContextArgs,
  WorkbenchHost,
  WorkspaceFileEntry,
} from './payload/types.js';

type RuntimeGlobal = { IS_REACT_ACT_ENVIRONMENT?: boolean };
(globalThis as RuntimeGlobal).IS_REACT_ACT_ENVIRONMENT = true;

const CATALOG: UnitCatalogEntry[] = [
  {
    id: 'file-nav-workbench',
    title: { zh: '文件导航工作台', en: 'File navigation workbench' },
    description: { zh: '', en: '' },
    defaultEnabled: false,
    experimental: true,
    settings: FILE_NAV_WORKBENCH_SETTINGS,
  },
];

const PACKED = ['directory\tsrc', 'file\tsrc/a.ts', 'file\tsrc/b.ts', 'file\tdocs/c.md'].join('\n');

function entriesFromPacked(packed: string, root: string): WorkspaceFileEntry[] {
  return packed
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      const type = line.slice(0, tab);
      const relativePath = line.slice(tab + 1);
      const leaf = relativePath.split('/').at(-1) ?? relativePath;
      return {
        name: leaf,
        path: `${root.replace(/\/$/, '')}/${relativePath}`,
        relativePath,
        type,
      };
    });
}

function createHost(): WorkbenchHost {
  const Button = (props: Record<string, unknown>) => {
    const { variant, size, children, ...rest } = props;
    void variant;
    void size;
    return React.createElement('button', rest, children);
  };
  const FileDisplayIcon = (props: Record<string, unknown>) =>
    React.createElement('img', {
      src: typeof props.src === 'string' ? props.src : '',
      width: 16,
      height: 16,
      alt: '',
      className: typeof props.className === 'string' ? props.className : '',
    });
  const backend = (): FilterBackend => {
    let entries: WorkspaceFileEntry[] = [];
    return {
      setPacked(packed, rootPath) {
        entries = entriesFromPacked(packed, rootPath);
      },
      async filter(query, options) {
        const files = entries.filter((entry) => entry.type === 'file');
        const normalized = query.trim().toLowerCase();
        const matched = normalized
          ? files.filter((entry) => entry.relativePath.toLowerCase().includes(normalized))
          : files;
        return matched.slice(0, options.limit ?? 1000);
      },
      dispose() {
        entries = [];
      },
    };
  };
  return {
    React,
    jsx: jsxRuntime,
    Button,
    FileDisplayIcon,
    resolveFileDisplayDescriptor: (path: string, options?: { kind?: 'file' | 'directory' }) => ({
      fileIconSrc: `/icons/${options?.kind === 'directory' ? 'folder' : path.split('.').at(-1)}.svg`,
    }),
    createFilterBackend: backend,
    fetchIndex: async () => PACKED,
  };
}

function Harness(props: {
  source: CodeSourceLike | null;
  onNavigate: (source: CodeSourceLike) => void;
  target?: PanelArgs['target'];
  children?: unknown;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const panelArgs: PanelArgs = {
    source: props.source,
    target: props.target ?? { workspacePath: '/w/project' },
    onNavigate: props.onNavigate,
    mobileOverlay: false,
    isNarrow: false,
    compact: false,
    showNavigation: true,
    canNavigate: true,
    containerRef,
    setCompactOverride: () => undefined,
    intl: { locale: 'en-US' },
  };
  const result = globalThis.__zcodePatchesFileNavWb!.usePanel(panelArgs);
  return React.createElement(
    'div',
    { ref: containerRef, 'data-file-manager-pane': 'true' },
    result.headerNav,
    result.tabBar,
    result.statusBar,
    result.overlay,
    props.children,
  );
}

function TreeHarness(props: { args: TreeContextArgs }) {
  globalThis.__zcodePatchesFileNavWb!.useTreeContext(props.args);
  const treeElementRef = props.args.treeElementRef;
  return treeElementRef
    ? React.createElement('div', {
        ref: (node: HTMLDivElement | null) => {
          treeElementRef.current = node;
        },
      })
    : null;
}

function typeInto(input: HTMLInputElement, value: string): void {
  const prototype = Object.getPrototypeOf(input) as HTMLInputElement;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function key(target: EventTarget, value: string, modifiers: Partial<KeyboardEventInit> = {}): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...modifiers }),
  );
}

let testStorage: {
  clear(): void;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};
let testStorageMap: Map<string, string>;

beforeEach(() => {
  const map = new Map<string, string>();
  testStorageMap = map;
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  };
  testStorage = storage;
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
});

afterEach(() => {
  globalThis.__zcodePatches = undefined;
  globalThis.__zcodePatchesFileNavWb = undefined;
  testStorage.clear();
  document.body.innerHTML = '';
});

describe('file navigation workbench payload', () => {
  it('exposes preview/tree helpers and workspace persistence', () => {
    installRuntime('test', CATALOG, {
      flags: { 'file-nav-workbench': true },
      values: {
        'file-nav-workbench.previewWrapLines': true,
        'file-nav-workbench.previewLineNumbers': true,
      },
    });
    const host = createHost();
    installWorkbench(host);
    const api = globalThis.__zcodePatchesFileNavWb!;
    expect(api.previewDefaultWrap(true)).toBe(true);
    expect(api.previewDefaultWrap(false)).toBeUndefined();
    expect(api.previewSettings({ showLineNumbers: false }, true)).toEqual({ showLineNumbers: true });
    const rawSettings = { showLineNumbers: true, wrapLongLines: false };
    expect(api.previewSettings(rawSettings, true)).toBe(rawSettings);
    expect(api.previewSettings(rawSettings, false)).toBeUndefined();
    expect('directoryDefaultSize' in api).toBe(false);
    expect('sidePaneDefaultSize' in api).toBe(false);
    expect('conversationColumnDefaultSize' in api).toBe(false);
    api.registerWorkspaceService('/w/project', { marker: 1 });

    installRuntime('test', CATALOG, {
      flags: { 'file-nav-workbench': true },
      values: { 'file-nav-workbench.previewLineNumbers': false },
    });
    expect(api.previewSettings({ showLineNumbers: false }, true)).toBeUndefined();
    installRuntime('test', CATALOG, {
      flags: { 'file-nav-workbench': false },
      values: {},
    });
    expect(api.previewDefaultWrap(true)).toBeUndefined();
    expect(api.previewSettings({ showLineNumbers: false }, true)).toBeUndefined();
  });

  it('renders tabs, status info, Quick Open and persists across remount', async () => {
    installRuntime('test', CATALOG, {
      flags: { 'file-nav-workbench': true },
      values: {},
    });
    installWorkbench(createHost());
    const api = globalThis.__zcodePatchesFileNavWb!;
    api.registerWorkspaceService('/w/project', {});
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const onNavigate = vi.fn<(source: CodeSourceLike) => void>();
    const initial: CodeSourceLike = {
      type: 'file',
      path: '/w/project/src/a.ts',
      title: 'a.ts',
    };

    await act(async () => {
      root.render(
        React.createElement(Harness, {
          source: initial,
          onNavigate: (source: CodeSourceLike) => onNavigate(source),
        }),
      );
    });

    expect(container.querySelector('[data-zp-fnb-tab]')?.textContent).toContain('a.ts');
    expect(container.querySelector('[data-zp-fnb-tab][data-preview="true"]')).not.toBeNull();
    expect(container.querySelector('[data-zp-fnb-tab][data-pinned="true"]')).toBeNull();
    expect(container.querySelector('[data-zp-fnb-status-name]')?.textContent).toBe('a.ts');
    expect(container.querySelector('[data-zp-fnb-status-part][data-kind="language"]')?.textContent).toBe(
      'TypeScript',
    );
    expect(container.querySelector('[data-zp-fnb-status-part][data-kind="readonly"]')?.textContent).toBe(
      'Read only',
    );
    expect(container.querySelector('[data-zp-fnb-history-wrap]')).toBeNull();
    expect(container.querySelector('button[title="Back"]')).toBeNull();
    expect(container.querySelector('button[title="Forward"]')).toBeNull();
    expect(container.querySelectorAll('[data-zp-fnb-header-actions] button')).toHaveLength(2);

    // Pin the temporary tab.
    await act(async () => {
      container.querySelector<HTMLElement>('[data-zp-fnb-pin-button]')!.click();
    });
    expect(container.querySelector('[data-zp-fnb-tab][data-pinned="true"]')).not.toBeNull();
    expect(container.querySelector('[data-zp-fnb-tab][data-preview="true"]')).toBeNull();

    // Ctrl/Cmd+P opens Quick Open within the panel.
    const panel = container.querySelector<HTMLElement>('[data-file-manager-pane]')!;
    await act(async () => {
      panel.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      key(document, 'p', { ctrlKey: true });
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const input = container.querySelector<HTMLInputElement>('[data-zp-fnb-search-input]')!;
    expect(input).not.toBeNull();
    await act(async () => {
      typeInto(input, 'b');
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-zp-fnb-quickopen-item]'));
    expect(items).toHaveLength(1);
    expect(items[0]!.textContent).toContain('b.ts');

    await act(async () => {
      key(input, 'Enter', { ctrlKey: true });
    });
    expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({ path: '/w/project/src/b.ts' }));
    expect(container.querySelector('[data-zp-fnb-quickopen-dialog]')).toBeNull();

    await act(async () => {
      root.render(
        React.createElement(Harness, {
          source: { type: 'file', path: '/w/project/src/b.ts', title: 'b.ts' },
          onNavigate: (source: CodeSourceLike) => onNavigate(source),
        }),
      );
    });
    expect(container.querySelectorAll('[data-zp-fnb-tab]')).toHaveLength(2);
    const pinnedTabs = Array.from(
      container.querySelectorAll<HTMLElement>('[data-zp-fnb-tab][data-pinned="true"]'),
    );
    expect(pinnedTabs).toHaveLength(2);
    expect(pinnedTabs[1]!.textContent).toContain('b.ts');

    // Remount restores persisted tabs but stores no directory expansion state.
    const storedKey = [...testStorageMap.keys()].find((key) =>
      key.startsWith('zcode-file-nav-workbench.v1:'),
    );
    expect(storedKey).toBeDefined();
    const stored = JSON.parse(testStorageMap.get(storedKey!) ?? 'null') as Record<string, unknown>;
    expect(Array.isArray(stored.tabs)).toBe(true);
    expect('expandedDirs' in stored).toBe(false);
    expect('directoryWidthPx' in stored).toBe(false);
    expect('history' in stored).toBe(false);
    expect('historyIndex' in stored).toBe(false);
    await act(async () => {
      root.unmount();
    });
    const secondContainer = document.createElement('div');
    document.body.append(secondContainer);
    const secondRoot = createRoot(secondContainer);
    await act(async () => {
      secondRoot.render(
        React.createElement(Harness, {
          source: { type: 'file', path: '/w/project/src/a.ts', title: 'a.ts' },
          onNavigate: () => undefined,
        }),
      );
    });
    expect(secondContainer.querySelector('[data-zp-fnb-tab][data-pinned="true"]')).not.toBeNull();
    await act(async () => {
      secondRoot.unmount();
    });
  });

  it('registers the per-workspace tree reveal controller and expands ancestors', async () => {
    installRuntime('test', CATALOG, {
      flags: { 'file-nav-workbench': true },
      values: {},
    });
    installWorkbench(createHost());
    const expanded = new Set<string>(['/w/project/src']);
    const loaded: Array<[string, number]> = [];
    const scrolled: Array<[number, string | undefined]> = [];
    const selected: string[] = [];
    const args: TreeContextArgs = {
      workspacePath: '/w/project',
      workspaceKey: '/w/project',
      rows: [{ path: '/w/project/src/a.ts', type: 'file' }],
      virtualizer: {
        scrollToIndex: (index, options) => scrolled.push([index, options?.align]),
      },
      treeData: {
        setExpandedPaths: (updater) => {
          const next = updater(new Set(expanded));
          expanded.clear();
          for (const item of next) expanded.add(item);
        },
        loadDirectory: async (path, depth) => {
          loaded.push([path, depth]);
          return 'loaded';
        },
      },
      selectedPath: null,
      setSelectedPath: (path) => {
        if (path) selected.push(path);
      },
      searchQuery: 'stale',
      setSearchQuery: () => undefined,
      changedOnly: true,
      setChangedOnly: () => undefined,
    };
    const treeContainer = document.createElement('div');
    document.body.append(treeContainer);
    const panelContainer = document.createElement('div');
    panelContainer.setAttribute('data-file-manager-pane', 'true');
    document.body.append(panelContainer);
    const treeRoot = createRoot(treeContainer);
    const panelRoot = createRoot(panelContainer);
    await act(async () => {
      treeRoot.render(React.createElement(TreeHarness, { args }));
      panelRoot.render(
        React.createElement(Harness, {
          source: { type: 'file', path: '/w/project/src/a.ts', title: 'a.ts' },
          onNavigate: () => undefined,
        }),
      );
    });
    expect(globalThis.__zcodePatchesFileNavWb).toBeDefined();

    const collapse = panelContainer.querySelector<HTMLButtonElement>('[data-zp-fnb-collapse-all]');
    expect(collapse).not.toBeNull();
    await act(async () => {
      collapse!.click();
    });
    expect([...expanded]).toEqual([]);

    const reveal = panelContainer.querySelector<HTMLButtonElement>('[data-zp-fnb-reveal-action]');
    expect(reveal).not.toBeNull();
    await act(async () => {
      reveal!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect([...expanded]).toEqual(['/w/project/src']);
    expect(loaded).toEqual([['/w/project/src', 1]]);
    expect(scrolled).toEqual([[0, 'center']]);
    expect(selected).toEqual(['/w/project/src/a.ts']);

    await act(async () => {
      panelRoot.unmount();
      treeRoot.unmount();
    });
  });

  it('keeps persisted pinned tabs when a focused repo remaps the tree root', async () => {
    installRuntime('test', CATALOG, {
      flags: { 'file-nav-workbench': true },
      values: {},
    });
    installWorkbench(createHost());
    const workspaceKey = 'zcode-file-nav-workbench.v1:%2Fw%2Fproject';
    testStorageMap.set(
      workspaceKey,
      JSON.stringify({
        version: 2,
        tabs: [{ path: '/w/project/repos/alpha/src/a.ts', pinned: true }],
        activeTabPath: '/w/project/repos/alpha/src/a.ts',
      }),
    );
    const host = document.body.appendChild(document.createElement('div'));
    const reactRoot = createRoot(host);
    await act(async () => {
      reactRoot.render(
        React.createElement(Harness, {
          source: { type: 'file', path: '/w/project/repos/alpha/src/a.ts', title: 'a.ts' },
          onNavigate: () => undefined,
          target: { workspacePath: '/w/project/repos/alpha', workspaceRoot: '/w/project' },
        }),
      );
    });
    const pinned = host.querySelector<HTMLElement>('[data-zp-fnb-tab][data-pinned="true"]');
    expect(pinned?.textContent).toContain('a.ts');
    expect(testStorageMap.has('zcode-file-nav-workbench.v1:%2Fw%2Fproject%2Frepos%2Falpha')).toBe(false);
    expect(JSON.parse(testStorageMap.get(workspaceKey) ?? 'null')).toMatchObject({
      tabs: [{ path: '/w/project/repos/alpha/src/a.ts', pinned: true }],
    });
    await act(async () => {
      reactRoot.unmount();
    });
  });

  it('routes reveal and collapse to the tree inside the owning panel when tabs share a workspace', async () => {
    installRuntime('test', CATALOG, {
      flags: { 'file-nav-workbench': true },
      values: {},
    });
    installWorkbench(createHost());

    const makeTree = (path: string, initialExpanded: string[]) => {
      const expanded = new Set<string>(initialExpanded);
      const loaded: Array<[string, number]> = [];
      const scrolled: Array<[number, string | undefined]> = [];
      const selected: string[] = [];
      const treeElementRef: { current: HTMLElement | null } = { current: null };
      const args: TreeContextArgs = {
        workspacePath: '/w/project',
        workspaceKey: '/w/project',
        rows: [{ path, type: 'file' }],
        virtualizer: {
          scrollToIndex: (index, options) => scrolled.push([index, options?.align]),
        },
        treeData: {
          setExpandedPaths: (updater) => {
            const next = updater(new Set(expanded));
            expanded.clear();
            for (const item of next) expanded.add(item);
          },
          loadDirectory: async (directory, depth) => {
            loaded.push([directory, depth]);
            return 'loaded';
          },
        },
        selectedPath: null,
        setSelectedPath: (value) => {
          if (value) selected.push(value);
        },
        searchQuery: '',
        setSearchQuery: () => undefined,
        changedOnly: false,
        setChangedOnly: () => undefined,
        treeElementRef,
      };
      return { args, expanded, loaded, scrolled, selected };
    };

    const treeA = makeTree('/w/project/src/a.ts', []);
    const treeB = makeTree('/w/project/src/b.ts', ['/w/project/docs']);
    const host = document.body.appendChild(document.createElement('div'));
    const reactRoot = createRoot(host);
    await act(async () => {
      reactRoot.render(
        React.createElement(
          'div',
          null,
          React.createElement(
            Harness,
            {
              key: 'a',
              source: { type: 'file', path: '/w/project/src/a.ts', title: 'a.ts' },
              onNavigate: () => undefined,
            },
            React.createElement(TreeHarness, { key: 'tree-a', args: treeA.args }),
          ),
          React.createElement(
            Harness,
            {
              key: 'b',
              source: { type: 'file', path: '/w/project/src/b.ts', title: 'b.ts' },
              onNavigate: () => undefined,
            },
            React.createElement(TreeHarness, { key: 'tree-b', args: treeB.args }),
          ),
        ),
      );
    });

    const panels = Array.from(host.querySelectorAll<HTMLElement>('[data-file-manager-pane]'));
    expect(panels).toHaveLength(2);
    const revealA = panels[0]!.querySelector<HTMLButtonElement>('[data-zp-fnb-reveal-action]')!;
    const collapseB = panels[1]!.querySelector<HTMLButtonElement>('[data-zp-fnb-collapse-all]')!;
    expect(revealA).not.toBeNull();
    expect(collapseB).not.toBeNull();

    await act(async () => {
      revealA.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect([...treeA.expanded]).toEqual(['/w/project/src']);
    expect(treeA.loaded).toEqual([['/w/project/src', 1]]);
    expect(treeA.scrolled).toEqual([[0, 'center']]);
    expect(treeA.selected).toEqual(['/w/project/src/a.ts']);
    expect([...treeB.expanded]).toEqual(['/w/project/docs']);
    expect(treeB.loaded).toEqual([]);
    expect(treeB.scrolled).toEqual([]);
    expect(treeB.selected).toEqual([]);

    await act(async () => {
      collapseB.click();
    });
    expect([...treeB.expanded]).toEqual([]);
    expect([...treeA.expanded]).toEqual(['/w/project/src']);

    await act(async () => {
      reactRoot.unmount();
    });
  });
});
