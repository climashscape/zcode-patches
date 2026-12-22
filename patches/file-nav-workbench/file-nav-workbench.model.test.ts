import { describe, expect, it } from 'vitest';

import {
  ancestorDirectories,
  closeTab,
  directoryClosure,
  directoryChildDepth,
  emptyWorkbenchState,
  filterFileEntries,
  languageLabelForPath,
  loadPersistedState,
  normalizeWorkbenchState,
  openTab,
  patchPersistedState,
  pathsEqual,
  persistenceKeyOf,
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
  it('starts without navigation history or width state', () => {
    const state = emptyWorkbenchState();
    expect('history' in state).toBe(false);
    expect('historyIndex' in state).toBe(false);
    expect('directoryWidthPx' in state).toBe(false);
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
      },
      true,
    );
    const loaded = loadPersistedState(storage, 'workspace:one', true);
    expect(loaded.tabs).toHaveLength(2);
    expect('history' in loaded).toBe(false);
    expect('directoryWidthPx' in loaded).toBe(false);
    expect('expandedDirs' in loaded).toBe(false);
    expect(loadPersistedState(storage, 'workspace:two', true)).toEqual(emptyWorkbenchState());
    expect(loadPersistedState(storage, 'workspace:one', false)).toEqual(emptyWorkbenchState());

    const normalized = normalizeWorkbenchState({
      version: 2,
      tabs: [{ path: '/w/a.ts', pinned: true }],
      activeTabPath: '/w/a.ts',
      history: ['/w/a.ts', '/w/b.ts'],
      historyIndex: 1,
      directoryWidthPx: 260,
    });
    expect(normalized.tabs).toEqual([{ path: '/w/a.ts', pinned: true }]);
    expect('directoryWidthPx' in normalized).toBe(false);
    expect('history' in normalized).toBe(false);
    expect('historyIndex' in normalized).toBe(false);
    expect(workspaceKeyOf({ workspacePath: '/w', workspaceIdentity: '  id  ' })).toBe('id');
    expect(persistenceKeyOf({ workspacePath: '/w/repo', workspaceRoot: '/w' })).toBe('/w');
    expect(
      persistenceKeyOf({ workspacePath: '/w/repo', workspaceRoot: '/w', workspaceIdentity: '  id  ' }),
    ).toBe('id');
    expect(persistenceKeyOf({ workspacePath: '/w/repo' })).toBe('/w/repo');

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
    expect('directoryWidthPx' in legacy).toBe(false);
    expect(legacy.tabs).toHaveLength(1);
    expect('history' in legacy).toBe(false);
    expect('expandedDirs' in legacy).toBe(false);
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
