import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DIRECTORY_WIDTH,
  HISTORY_LIMIT_MAX,
  MIN_DIRECTORY_WIDTH,
  ancestorDirectories,
  clampDirectoryWidth,
  closeTab,
  directoryClosure,
  directoryChildDepth,
  emptyWorkbenchState,
  filterFileEntries,
  jumpHistory,
  languageLabelForPath,
  loadPersistedState,
  moveHistory,
  nextDirectoryWidth,
  normalizeWorkbenchState,
  openTab,
  patchPersistedState,
  pathsEqual,
  pushHistory,
  recentPaths,
  togglePinTab,
  workspaceKeyOf,
  type KeyValueStorage,
} from './lib/model.js';

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
}

describe('file navigation workbench model', () => {
  it('pushes unique history with forward branch truncation and a hard cap', () => {
    let state = emptyWorkbenchState();
    state = pushHistory(state, '/w/a.ts');
    state = pushHistory(state, '/w/a.ts');
    state = pushHistory(state, '/w/b.ts');
    state = pushHistory(state, '/w/a.ts');
    expect(state.history).toEqual(['/w/b.ts', '/w/a.ts']);
    expect(state.historyIndex).toBe(1);

    const back = moveHistory(state, -1);
    expect(back.path).toBe('/w/b.ts');
    expect(back.state.historyIndex).toBe(0);
    const branched = pushHistory(back.state, '/w/c.ts');
    expect(branched.history).toEqual(['/w/b.ts', '/w/c.ts']);
    expect(branched.historyIndex).toBe(1);

    let capped = emptyWorkbenchState();
    for (let index = 0; index < HISTORY_LIMIT_MAX + 7; index += 1) {
      capped = pushHistory(capped, `/w/file-${index}.ts`);
    }
    expect(capped.history).toHaveLength(HISTORY_LIMIT_MAX);
    expect(capped.history[0]).toBe('/w/file-7.ts');
    expect(capped.history.at(-1)).toBe(`/w/file-${HISTORY_LIMIT_MAX + 6}.ts`);
  });

  it('jumps in history by truncating the forward branch', () => {
    let state = emptyWorkbenchState();
    for (const path of ['/w/a.ts', '/w/b.ts', '/w/c.ts']) state = pushHistory(state, path);
    const moved = jumpHistory(state, 1);
    expect(moved.path).toBe('/w/b.ts');
    expect(moved.state.history).toEqual(['/w/a.ts', '/w/b.ts']);
    expect(moved.state.historyIndex).toBe(1);
    expect(recentPaths(moved.state)).toEqual(['/w/b.ts', '/w/a.ts']);
  });

  it('replaces a temporary preview tab, promotes it on pin, and keeps one preview', () => {
    let state = emptyWorkbenchState();
    state = openTab(state, '/w/a.ts', { pin: false });
    state = openTab(state, '/w/b.ts', { pin: false });
    expect(state.tabs).toEqual([{ path: '/w/b.ts', pinned: false }]);
    state = openTab(state, '/w/a.ts', { pin: true });
    expect(state.tabs.map((tab) => [tab.path, tab.pinned])).toEqual([
      ['/w/b.ts', false],
      ['/w/a.ts', true],
    ]);
    state = togglePinTab(state, '/w/a.ts');
    expect(state.tabs.filter((tab) => !tab.pinned).map((tab) => tab.path)).toEqual(['/w/a.ts']);
    state = openTab(state, '/w/c.ts', { pin: false });
    expect(state.tabs.find((tab) => tab.path === '/w/a.ts')).toBeUndefined();
  });

  it('closes the active tab onto its neighbour and dedupes stored paths', () => {
    let state = emptyWorkbenchState();
    for (const path of ['/w/a.ts', '/w/b.ts', '/w/c.ts']) {
      state = openTab(state, path, { pin: true });
    }
    const closed = closeTab(state, '/w/b.ts');
    expect(closed.activeTabPath).toBe('/w/c.ts');
    expect(closed.tabs.map((tab) => tab.path)).toEqual(['/w/a.ts', '/w/c.ts']);
    expect(pathsEqual('/w/a.ts', '\\w\\a.ts')).toBe(true);
  });

  it('persists state per workspace and survives normalization', () => {
    const storage = memoryStorage();
    patchPersistedState(
      storage,
      'workspace:one',
      {
        tabs: [
          { path: '/w/a.ts', pinned: true },
          { path: '/w/b.ts', pinned: false },
        ],
        activeTabPath: '/w/a.ts',
        history: ['/w/a.ts', '/w/a.ts', '/w/b.ts'],
        historyIndex: 1,
        expandedDirs: ['/w/src/ui', '/w/src'],
        directoryWidthPx: 260,
      },
      true,
    );
    const loaded = loadPersistedState(storage, 'workspace:one', true);
    expect(loaded.tabs).toHaveLength(2);
    expect(loaded.history).toEqual(['/w/a.ts', '/w/b.ts']);
    expect(loaded.directoryWidthPx).toBe(260);
    expect(loadPersistedState(storage, 'workspace:two', true)).toEqual(emptyWorkbenchState());
    expect(loadPersistedState(storage, 'workspace:one', false)).toEqual(emptyWorkbenchState());

    const normalized = normalizeWorkbenchState({ historyIndex: 99, history: ['/a', '/b'] });
    expect(normalized.historyIndex).toBe(1);
    expect(workspaceKeyOf({ workspacePath: '/w', workspaceIdentity: '  id  ' })).toBe('id');

    const legacy = normalizeWorkbenchState({
      version: 1,
      tabs: [{ path: '/w/a.ts', pinned: true }],
      activeTabPath: '/w/a.ts',
      history: ['/w/a.ts'],
      historyIndex: 0,
      expandedDirs: ['/w/src'],
      directoryWidthPx: 260,
    });
    expect(legacy.version).toBe(2);
    expect(legacy.directoryWidthPx).toBeNull();
    expect(legacy.tabs).toHaveLength(1);
    expect(legacy.expandedDirs).toEqual(['/w/src']);
  });

  it('orders directory closure and resolves ancestors and relative widths', () => {
    const workspace = '/w/project';
    expect(ancestorDirectories(workspace, '/w/project/src/ui/view.ts')).toEqual([
      '/w/project/src',
      '/w/project/src/ui',
    ]);
    expect(directoryClosure(workspace, ['/w/project/src/ui', '/w/project/docs'])).toEqual([
      '/w/project/docs',
      '/w/project/src',
      '/w/project/src/ui',
    ]);
    expect(directoryChildDepth(workspace, '/w/project/src/ui')).toBe(2);
    expect(directoryChildDepth(workspace, workspace)).toBe(0);
  });

  it('clamps directory widths to 160px..60% in 16px keyboard steps', () => {
    expect(DEFAULT_DIRECTORY_WIDTH).toBe(MIN_DIRECTORY_WIDTH);
    expect(clampDirectoryWidth(1000, 100)).toBe(MIN_DIRECTORY_WIDTH);
    expect(clampDirectoryWidth(1000, 900)).toBe(600);
    expect(clampDirectoryWidth(0, 192)).toBe(192);
    expect(nextDirectoryWidth(192, 16, 1000)).toBe(208);
    expect(nextDirectoryWidth(596, 16, 1000)).toBe(600);
    expect(nextDirectoryWidth(160, -16, 1000)).toBe(160);
  });

  it('filters files and labels common languages', () => {
    const entries = [
      { name: 'src', path: '/w/src', relativePath: 'src', type: 'directory' },
      { name: 'a.ts', path: '/w/a.ts', relativePath: 'a.ts', type: 'file' },
      { name: 'b.json', path: '/w/b.json', relativePath: 'b.json', type: 'file' },
    ];
    expect(filterFileEntries(entries)).toEqual([entries[1], entries[2]]);
    expect(languageLabelForPath('/w/a.tsx')).toBe('TypeScript');
    expect(languageLabelForPath('/w/readme.md')).toBe('Markdown');
    expect(languageLabelForPath('/w/unknown.xyz')).toBe('Plain Text');
  });
});
