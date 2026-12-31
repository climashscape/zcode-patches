import { describe, expect, it, vi } from 'vitest';

import {
  extractToolPaths,
  isInside,
  isStrictlyInside,
  normalizePath,
  relativePath,
  repoForToolPath,
  repoLabel,
  reposInCommand,
  scanNestedRepositories,
  toolFamily,
  type Readdir,
  type ReaddirEntry,
} from './payload/paths.js';
import { GitScopeRuntime, type StorageLike, type StoreStateLike } from './payload/runtime.js';
import type { ScopeSyncState } from './payload/sync.js';

function tree(entries: Record<string, ReaddirEntry[]>): Readdir {
  return ({ path }) => {
    const found = entries[path];
    if (!found) return Promise.reject(new Error(`ENOENT: ${path}`));
    return Promise.resolve(found);
  };
}

function directory(path: string, name: string): ReaddirEntry {
  return { name, path, type: 'directory' };
}

function memoryStorage(): StorageLike & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

const WORKSPACE_TREE = tree({
  '/ws': [
    directory('/ws/repos', 'repos'),
    directory('/ws/node_modules', 'node_modules'),
    { name: 'AGENTS.md', path: '/ws/AGENTS.md', type: 'file' },
  ],
  '/ws/repos': [directory('/ws/repos/alpha', 'alpha'), directory('/ws/repos/beta', 'beta')],
  '/ws/node_modules': [directory('/ws/node_modules/hidden', 'hidden')],
  '/ws/node_modules/hidden': [{ name: '.git', path: '/ws/node_modules/hidden/.git', type: 'file' }],
  '/ws/repos/alpha': [
    { name: '.git', path: '/ws/repos/alpha/.git', type: 'directory' },
    directory('/ws/repos/alpha/src', 'src'),
  ],
  '/ws/repos/alpha/src': [{ name: 'a.ts', path: '/ws/repos/alpha/src/a.ts', type: 'file' }],
  '/ws/repos/beta': [{ name: '.git', path: '/ws/repos/beta/.git', type: 'file' }],
});

function createRuntime(
  options: {
    enabled?: boolean;
    storage?: StorageLike;
    readdir?: Readdir;
    state?: StoreStateLike;
    sync?: (state: ScopeSyncState) => void;
  } = {},
) {
  const state: StoreStateLike = options.state ?? {
    workspaces: {
      '/ws': {
        activeTaskId: null,
        draftFocusVersion: 0,
        draftWorktree: null,
        taskListCache: [
          { taskId: 'sess1', workspacePath: '/ws' },
          { taskId: 'sess2', workspacePath: '/ws' },
          { taskId: 'sess3', workspacePath: '/ws' },
          { taskId: 'sess4', workspacePath: '/ws' },
        ],
        optimisticTaskListByTaskId: {},
      },
    },
    baseServices: null,
  };
  let enabled = options.enabled !== false;
  const readdir = options.readdir ?? WORKSPACE_TREE;
  const runtime = new GitScopeRuntime({
    store: { getState: () => state },
    isEnabled: () => enabled,
    getFileService: () => ({ readdir }),
    storage: options.storage ?? memoryStorage(),
    ...(options.sync ? { sync: options.sync } : {}),
  });
  return {
    runtime,
    state,
    setEnabled: (value: boolean) => {
      enabled = value;
    },
  };
}

function toolCallFrame(topic: string, row: Record<string, unknown>, delta = true) {
  return {
    topic,
    payload: delta
      ? { kind: 'deltas', deltas: [{ op: 'row.appended', row: { kind: 'toolCall', rowId: 1, ...row } }] }
      : {
          kind: 'snapshot',
          snapshot: { rows: { window: [{ kind: 'toolCall', rowId: 1, ...row }] } },
        },
  };
}

describe('git-session-scope path and tool helpers', () => {
  it('normalizes and classifies nested repository paths', () => {
    expect(normalizePath('/ws//repos/./alpha/../beta/')).toBe('/ws/repos/beta');
    expect(isInside('/ws', '/ws/repos/alpha')).toBe(true);
    expect(isStrictlyInside('/ws', '/ws')).toBe(false);
    expect(relativePath('/ws', '/ws/repos/alpha')).toBe('repos/alpha');
    expect(repoLabel('/ws', '/ws/repos/alpha')).toBe('repos/alpha');
    expect(
      repoForToolPath('/ws', ['/ws/repos/alpha', '/ws/repos/alpha/nested'], 'repos/alpha/nested/x.ts'),
    ).toBe('/ws/repos/alpha/nested');
    expect(repoForToolPath('/ws', ['/ws/repos/alpha'], 'repos/beta/x.ts')).toBeNull();
    expect(repoForToolPath('/ws', ['/ws/repos/alpha'], '/outside/x.ts')).toBeNull();
  });

  it('classifies tool families and extracts write paths from common tool inputs', () => {
    expect(toolFamily('Write', '', '')).toBe('write');
    expect(toolFamily('Edit', '', '')).toBe('write');
    expect(toolFamily('MultiEdit', '', '')).toBe('write');
    expect(toolFamily('apply_patch', '', '')).toBe('write');
    expect(toolFamily('Read', '', '')).toBe('read');
    expect(toolFamily('Grep', '', '')).toBe('search');
    expect(toolFamily('Bash', '', '')).toBe('shell');
    expect(toolFamily('update_plan', '', '')).toBeNull();

    expect(extractToolPaths({ file_path: 'repos/alpha/src/a.ts' })).toEqual(['repos/alpha/src/a.ts']);
    expect(extractToolPaths({ edits: [{ path: 'a.ts' }, { filePath: 'b.ts' }] })).toEqual(['a.ts', 'b.ts']);
    expect(
      extractToolPaths(
        '*** Begin Patch\n*** Update File: repos/alpha/a.ts\n@@\n*** Add File: repos/beta/b.ts\n*** End Patch',
      ),
    ).toEqual(['repos/alpha/a.ts', 'repos/beta/b.ts']);
    expect(extractToolPaths({ patch: '+++ b/repos/alpha/a.ts\n--- a/repos/alpha/a.ts\n' })).toContain(
      'repos/alpha/a.ts',
    );
    expect(reposInCommand('cd repos/beta && ls', '/ws', ['/ws/repos/alpha', '/ws/repos/beta'])).toEqual([
      '/ws/repos/beta',
    ]);
  });

  it('scans nested repositories with bounded depth, skipping heavy directories and following nested repos', async () => {
    const repos = await scanNestedRepositories('/ws', WORKSPACE_TREE);
    expect(repos).toEqual(['/ws/repos/alpha', '/ws/repos/beta']);

    const nestedTree = tree({
      '/ws': [directory('/ws/a', 'a'), directory('/ws/node_modules', 'node_modules')],
      '/ws/a': [{ name: '.git', type: 'directory' }, directory('/ws/a/libs', 'libs')],
      '/ws/a/libs': [directory('/ws/a/libs/inner', 'inner')],
      '/ws/a/libs/inner': [{ name: '.git', type: 'directory' }],
      '/ws/node_modules': [directory('/ws/node_modules/hidden', 'hidden')],
      '/ws/node_modules/hidden': [{ name: '.git', type: 'directory' }],
    });
    const nested = await scanNestedRepositories('/ws', nestedTree);
    expect(nested).toEqual(['/ws/a', '/ws/a/libs/inner']);

    const truncated = await scanNestedRepositories('/ws', WORKSPACE_TREE, { maxDirectories: 1 });
    expect(truncated.length).toBeLessThanOrEqual(1);
  });
});

describe('GitScopeRuntime session bindings', () => {
  it('discovers repositories with a cache and manual refresh', async () => {
    const readdir = vi.fn(WORKSPACE_TREE);
    const { runtime } = createRuntime({ readdir });
    expect(await runtime.ensureDiscovery('/ws')).toEqual(['/ws/repos/alpha', '/ws/repos/beta']);
    const callsAfterScan = readdir.mock.calls.length;
    expect(await runtime.ensureDiscovery('/ws')).toEqual(['/ws/repos/alpha', '/ws/repos/beta']);
    expect(readdir.mock.calls.length).toBe(callsAfterScan);
    const refreshed = await runtime.refreshDiscovery('/ws');
    expect(refreshed).toEqual(['/ws/repos/alpha', '/ws/repos/beta']);
    expect(readdir.mock.calls.length).toBeGreaterThan(callsAfterScan);
  });

  it('refreshes worktree metadata learned after the active task is first cached', () => {
    const { runtime, state } = createRuntime();
    state.workspaces!['/ws']!.activeTaskId = 'sess3';
    state.workspaces!['/ws']!.optimisticTaskListByTaskId = {
      sess3: { taskId: 'sess3', workspacePath: '/ws' },
    };
    expect(runtime.isWorktreeTask('sess3')).toBe(false);
    state.workspaces!['/ws']!.taskListCache = [
      { taskId: 'sess3', workspacePath: '/ws', worktreeRoot: '/ws/.worktrees/abc/sess3' },
    ];
    expect(runtime.isWorktreeTask('sess3')).toBe(true);
    runtime.noteActiveTask('sess4', '/ws/.worktrees/def/sess4');
    expect(runtime.isWorktreeTask('sess4')).toBe(true);
  });

  it('roots the file tree at the focused nested repository and rewrites workspace targets', async () => {
    const { runtime, state, setEnabled } = createRuntime();
    await runtime.ensureDiscovery('/ws');
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w-tree',
        toolName: 'Write',
        status: 'success',
        input: { file_path: 'repos/alpha/src/a.ts' },
      }),
    );
    expect(runtime.fileTreeRoot('/ws', 'sess2')).toBe('/ws/repos/alpha');
    expect(runtime.fileTreeRoot('/ws', 'sess4')).toBeNull();
    expect(runtime.fileTreeRoot('/ws/repos/beta', 'sess2')).toBeNull();
    expect(runtime.fileTreeRoot('/ws', '')).toBeNull();

    const target = {
      workspacePath: '/ws',
      workspaceIdentity: 'identity-a',
      revealPath: '/ws/repos/alpha/src/a.ts',
    };
    expect(runtime.applyFileTreeRoot(target, '/ws', 'sess2')).toEqual({
      ...target,
      workspacePath: '/ws/repos/alpha',
      workspaceRoot: '/ws',
    });
    expect(runtime.applyFileTreeRoot({ workspacePath: '/ws/repos/beta' }, '/ws', 'sess2')).toEqual({
      workspacePath: '/ws/repos/beta',
    });
    expect(runtime.applyFileTreeRoot(target, '/ws', 'sess4')).toBe(target);

    runtime.setDraftRepo('/ws', undefined, '/ws/repos/beta');
    expect(runtime.fileTreeRoot('/ws', null)).toBe('/ws/repos/beta');
    expect(runtime.applyFileTreeRoot(target, '/ws', null)).toEqual({
      ...target,
      workspacePath: '/ws/repos/beta',
      workspaceRoot: '/ws',
    });

    const rooted = { ...target, workspaceRoot: '/ws' };
    expect(runtime.applyFileTreeRoot(rooted, '/ws', 'sess2')).toEqual({
      ...rooted,
      workspacePath: '/ws/repos/alpha',
    });

    state.workspaces!['/ws']!.activeTaskId = 'sess2';
    state.workspaces!['/ws']!.taskListCache = [
      { taskId: 'sess2', workspacePath: '/ws', worktreeRoot: '/ws/.worktrees/abc/sess2' },
    ];
    expect(runtime.fileTreeRoot('/ws', 'sess2')).toBeNull();

    setEnabled(false);
    expect(runtime.fileTreeRoot('/ws', 'sess2')).toBeNull();
    expect(runtime.applyFileTreeRoot(target, '/ws', 'sess2')).toBe(target);
  });

  it('notifies subscribers when the active task changes, ignoring repeats', () => {
    const { runtime } = createRuntime();
    let calls = 0;
    runtime.subscribe(() => {
      calls += 1;
    });
    runtime.noteActiveTask('sess1');
    runtime.noteActiveTask('sess1');
    runtime.noteActiveTask('sess2');
    runtime.noteActiveTask(null);
    expect(calls).toBe(3);
  });

  it('keeps draft selection in the current draft only and auto-selects a single nested repo', async () => {
    const { runtime, state } = createRuntime();
    await runtime.ensureDiscovery('/ws');
    expect(runtime.draftRepoFor('/ws')).toBeNull();
    runtime.setDraftRepo('/ws', undefined, '/ws/repos/alpha');
    expect(runtime.draftRepoFor('/ws')).toBe('/ws/repos/alpha');
    expect(runtime.resolveContainerRepo('/ws')).toBe('/ws/repos/alpha');

    state.workspaces!['/ws']!.draftWorktree = { ref: null };
    const cleared = vi.fn();
    (state as Record<string, unknown>).setDraftWorktree = cleared;
    runtime.setDraftRepo('/ws', undefined, null);
    expect(runtime.draftRepoFor('/ws')).toBeNull();
    expect(cleared).toHaveBeenCalledWith('/ws', null, undefined);

    runtime.setDraftRepo('/ws', undefined, '/ws/repos/beta');
    state.workspaces!['/ws']!.draftFocusVersion = 1;
    expect(runtime.draftRepoFor('/ws')).toBeNull();

    const single = createRuntime({
      state: {
        workspaces: { '/one': { activeTaskId: null, draftFocusVersion: 0 } },
        baseServices: null,
      },
      readdir: tree({
        '/one': [directory('/one/r', 'r')],
        '/one/r': [{ name: '.git', type: 'directory' }],
      }),
    });
    expect(await single.runtime.ensureDiscovery('/one')).toEqual(['/one/r']);
    expect(single.runtime.draftRepoFor('/one')).toBe('/one/r');
  });

  it('moves the initial draft repo into the new session binding without locking and isolates sessions', async () => {
    const { runtime, state } = createRuntime();
    await runtime.ensureDiscovery('/ws');
    runtime.setDraftRepo('/ws', undefined, '/ws/repos/alpha');
    runtime.onDraftSessionStarted('/ws', undefined, 'sess1');
    expect(runtime.draftRepoFor('/ws')).toBeNull();
    const view = runtime.sessionView('sess1');
    expect(view.initialRepo).toBe('/ws/repos/alpha');
    expect(view.effective).toBe('/ws/repos/alpha');
    expect(view.locked).toBe(false);
    expect(runtime.sessionView('sess2').effective).toBeNull();

    state.workspaces!['/ws']!.activeTaskId = 'sess2';
    expect(runtime.resolveContainerRepo('/ws')).toBeNull();
    state.workspaces!['/ws']!.activeTaskId = 'sess1';
    expect(runtime.resolveContainerRepo('/ws')).toBe('/ws/repos/alpha');
  });

  it('derives focus from native write tool rows, ignores reads as stealers and supports lock/resume', async () => {
    const { runtime } = createRuntime();
    await runtime.ensureDiscovery('/ws');
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w1',
        toolName: 'Write',
        status: 'success',
        input: { file_path: 'repos/alpha/src/a.ts' },
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/alpha');

    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w2',
        toolName: 'Edit',
        status: 'success',
        input: { file_path: 'repos/beta/README.md' },
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/beta');
    expect(runtime.sessionView('sess2').touched.map((item) => item.repoRoot)).toEqual([
      '/ws/repos/beta',
      '/ws/repos/alpha',
    ]);

    // Reads never steal an established write focus.
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'r1',
        toolName: 'Read',
        status: 'success',
        input: { file_path: 'repos/alpha/src/a.ts' },
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/beta');

    // A failed write is ignored.
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w3',
        toolName: 'Write',
        status: 'failed',
        input: { file_path: 'repos/alpha/src/a.ts' },
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/beta');

    // Manual selection locks even as the agent edits another repository.
    runtime.selectSessionRepo('/ws', undefined, 'sess2', '/ws/repos/alpha');
    expect(runtime.sessionView('sess2').locked).toBe(true);
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w4',
        toolName: 'apply_patch',
        status: 'success',
        input: '*** Update File: repos/beta/README.md\n',
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/alpha');
    expect(runtime.sessionView('sess2').latest).toBe('/ws/repos/beta');

    // Choosing the agent's latest repo resumes auto-follow without a restore button.
    runtime.selectSessionRepo('/ws', undefined, 'sess2', '/ws/repos/beta');
    expect(runtime.sessionView('sess2').locked).toBe(false);
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/beta');
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w5',
        toolName: 'Write',
        status: 'success',
        input: { file_path: 'repos/alpha/src/a.ts' },
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/alpha');

    // Session 4 is unaffected by session 2.
    expect(runtime.sessionView('sess4').effective).toBeNull();
  });

  it('uses reads/shell only as an auxiliary default while no write exists', async () => {
    const { runtime } = createRuntime();
    await runtime.ensureDiscovery('/ws');
    runtime.observeFrame(
      toolCallFrame('conversation/sess3', {
        toolCallId: 'r1',
        toolName: 'Read',
        status: 'success',
        input: { file_path: 'repos/alpha/src/a.ts' },
      }),
    );
    expect(runtime.effectiveRepo('sess3')).toBe('/ws/repos/alpha');
    runtime.observeFrame(
      toolCallFrame('conversation/sess3', {
        toolCallId: 's1',
        toolName: 'Bash',
        status: 'success',
        input: { command: 'cd repos/beta && npm test' },
      }),
    );
    // Same-or-earlier focus: an auxiliary read never steals focus from a non-empty default? It stays.
    expect(runtime.effectiveRepo('sess3')).toBe('/ws/repos/alpha');

    // Snapshot frames also feed native tool facts on cold open.
    runtime.observeFrame(
      toolCallFrame(
        'conversation/sess4',
        {
          toolCallId: 'w9',
          toolName: 'Edit',
          status: 'completed',
          input: { edits: [{ path: 'repos/beta/README.md' }] },
        },
        false,
      ),
      'initial',
    );
    expect(runtime.effectiveRepo('sess4')).toBe('/ws/repos/beta');
  });

  it('persists session bindings across reloads and restores discovered repos', async () => {
    const storage = memoryStorage();
    const first = createRuntime({ storage });
    await first.runtime.ensureDiscovery('/ws');
    first.runtime.onDraftSessionStarted('/ws', undefined, 'sess1');
    first.runtime.setDraftRepo('/ws', undefined, '/ws/repos/alpha');
    first.runtime.onDraftSessionStarted('/ws', undefined, 'sess1');
    first.runtime.selectSessionRepo('/ws', undefined, 'sess1', '/ws/repos/beta');

    const second = createRuntime({ storage, readdir: tree({}) });
    expect(second.runtime.getRepos('/ws')).toEqual(['/ws/repos/alpha', '/ws/repos/beta']);
    const view = second.runtime.sessionView('sess1');
    expect(view.manual).toBe('/ws/repos/beta');
    expect(view.locked).toBe(true);
    expect(second.runtime.effectiveRepo('sess1')).toBe('/ws/repos/beta');
    expect(second.runtime.sessionView('sess2').effective).toBeNull();
  });

  it('remaps git service requests from the container workspace to the bound repo', async () => {
    const { runtime, state } = createRuntime();
    await runtime.ensureDiscovery('/ws');
    runtime.setDraftRepo('/ws', undefined, '/ws/repos/alpha');
    const refresh = vi.fn((args: { workspacePath: string }) => ({
      summary: { workspacePath: args.workspacePath },
    }));
    const getIgnoredPaths = vi.fn((args: { workspacePath: string; paths: string[] }) => args.paths);
    const services = {
      fileService: { readdir: WORKSPACE_TREE },
      gitService: { refresh, getIgnoredPaths },
    };
    const wrapped = runtime.wrapServices(services);
    expect(wrapped).not.toBe(services);
    expect(wrapped.gitService).toBeTruthy();

    const git = wrapped.gitService as unknown as {
      refresh(args: { workspacePath: string }): { summary: { workspacePath: string } };
      getIgnoredPaths(args: { workspacePath: string; paths: string[] }): string[] | Promise<string[]>;
    };
    expect(git.refresh({ workspacePath: '/ws' }).summary.workspacePath).toBe('/ws/repos/alpha');
    expect(refresh).toHaveBeenLastCalledWith({ workspacePath: '/ws/repos/alpha' });

    expect(
      git.getIgnoredPaths({ workspacePath: '/ws', paths: ['/ws/repos/alpha/a', '/ws/repos/beta/b'] }),
    ).toEqual(['/ws/repos/alpha/a']);
    await expect(git.getIgnoredPaths({ workspacePath: '/ws', paths: ['/ws/repos/beta/b'] })).resolves.toEqual(
      [],
    );
    expect(runtime.wrapServices(services)).toBe(wrapped);

    state.workspaces!['/ws']!.activeTaskId = 'sess2';
    expect(runtime.resolveContainerRepo('/ws')).toBeNull();
    state.workspaces!['/ws']!.activeTaskId = 'sess1';
    runtime.setDraftRepo('/ws', undefined, '/ws/repos/beta');
    expect(runtime.resolveContainerRepo('/ws')).toBeNull();
  });

  it('keeps worktree tasks on their own checkout instead of binding a nested workspace repo', async () => {
    const synced: ScopeSyncState[] = [];
    const { runtime, state } = createRuntime({ sync: (value) => synced.push(value) });
    await runtime.ensureDiscovery('/ws');
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w-wt',
        toolName: 'Write',
        status: 'success',
        input: { file_path: 'repos/alpha/src/a.ts' },
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBe('/ws/repos/alpha');
    expect(synced.at(-1)?.sessions['sess2']).toBe('/ws/repos/alpha');

    // Worktree metadata arrives after the first binding; the session must stop binding.
    state.workspaces!['/ws']!.taskListCache = [
      { taskId: 'sess1', workspacePath: '/ws' },
      { taskId: 'sess2', workspacePath: '/ws', worktreeRoot: '/outside/wt/sess2' },
      { taskId: 'sess3', workspacePath: '/ws' },
      { taskId: 'sess4', workspacePath: '/ws' },
    ];
    state.workspaces!['/ws']!.activeTaskId = 'sess2';
    runtime.refresh();
    expect(runtime.isWorktreeTask('sess2')).toBe(true);
    expect(runtime.effectiveRepo('sess2')).toBeNull();
    expect(runtime.sessionView('sess2').effective).toBeNull();
    expect(runtime.fileTreeRoot('/ws', 'sess2')).toBeNull();
    expect(runtime.resolveContainerRepo('/ws')).toBeNull();
    expect(synced.at(-1)?.sessions['sess2']).toBeUndefined();

    // Late tool rows never restore a binding for the worktree session.
    runtime.observeFrame(
      toolCallFrame('conversation/sess2', {
        toolCallId: 'w-wt-2',
        toolName: 'Write',
        status: 'success',
        input: { file_path: 'repos/beta/README.md' },
      }),
    );
    expect(runtime.effectiveRepo('sess2')).toBeNull();
    expect(synced.at(-1)?.sessions['sess2']).toBeUndefined();

    // A worktree task shown by the header suppresses remapping even while the
    // workspace store still points at a bound session from the previous task.
    const refresh = vi.fn((args: { workspacePath: string }) => args.workspacePath);
    const wrapped = runtime.wrapServices({ gitService: { refresh } });
    const git = wrapped.gitService as unknown as {
      refresh(args: { workspacePath: string }): string;
    };
    state.workspaces!['/ws']!.activeTaskId = 'sess1';
    runtime.observeFrame(
      toolCallFrame('conversation/sess1', {
        toolCallId: 'w-s1',
        toolName: 'Write',
        status: 'success',
        input: { file_path: 'repos/beta/README.md' },
      }),
    );
    expect(runtime.resolveContainerRepo('/ws')).toBe('/ws/repos/beta');
    runtime.noteActiveTask('sess2', '/outside/wt/sess2');
    expect(runtime.resolveContainerRepo('/ws')).toBeNull();
    expect(git.refresh({ workspacePath: '/ws' })).toBe('/ws');
    runtime.noteActiveTask('sess1', null);
    expect(runtime.resolveContainerRepo('/ws')).toBe('/ws/repos/beta');
  });

  it('passes requests through unchanged when the unit switch is off', async () => {
    const { runtime, setEnabled } = createRuntime({ enabled: false });
    await runtime.ensureDiscovery('/ws');
    runtime.setDraftRepo('/ws', undefined, '/ws/repos/alpha');
    const refresh = vi.fn((args: { workspacePath: string }) => args);
    const wrapped = runtime.wrapServices({
      gitService: { refresh },
      fileService: { readdir: WORKSPACE_TREE },
    });
    const git = wrapped.gitService as unknown as {
      refresh(args: { workspacePath: string }): { workspacePath: string };
    };
    expect(git.refresh({ workspacePath: '/ws' }).workspacePath).toBe('/ws');
    setEnabled(true);
    expect(git.refresh({ workspacePath: '/ws' }).workspacePath).toBe('/ws/repos/alpha');
  });
});
