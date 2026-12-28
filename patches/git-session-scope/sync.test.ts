import * as fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { resolve, sep } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import mainPayload from './payload/main.js';
import preloadPayload, { SYNC_BRIDGE_KEY } from './payload/preload.js';
import hostPayload from './payload/host.js';
import {
  buildScopeSyncState,
  mergeSessionRepo,
  parseScopeSyncState,
  SYNC_CHANNEL,
  SYNC_FILE_NAME,
  type ScopeSyncState,
} from './payload/sync.js';
import { GitScopeRuntime } from './payload/runtime.js';

const tempDirs: string[] = [];
const originalData = process.env.ZCODE_DATA_DIR;

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'zp-git-scope-sync-'));
  tempDirs.push(dir);
  return dir;
}

/** Resolve inside a test-owned temp root and refuse any traversal outside it. */
function inside(root: string, ...parts: string[]): string {
  const base = resolve(root);
  const target = resolve(base, ...parts);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error(`outside temp root: ${target}`);
  }
  return target;
}

afterEach(() => {
  if (originalData === undefined) delete process.env.ZCODE_DATA_DIR;
  else process.env.ZCODE_DATA_DIR = originalData;
  delete (globalThis as Record<string, unknown>).__zcodePatchesGitScopeHost;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('git-session-scope sync payload helpers', () => {
  it('validates sync state and drops malformed entries', () => {
    expect(
      parseScopeSyncState({
        version: 1,
        enabled: true,
        sessions: { sess1: '/ws//repos/./alpha', bad: '../outside', empty: '', num: 1 },
      }),
    ).toEqual({ version: 1, enabled: true, sessions: { sess1: '/ws/repos/alpha' } });
    expect(parseScopeSyncState({ version: 1, enabled: true, sessions: [] })).toBeNull();
    expect(parseScopeSyncState({ version: 2, enabled: true, sessions: {} })).toBeNull();
    expect(parseScopeSyncState({ version: 1, enabled: true, sessions: { s: '/ws/x' } })).toEqual({
      version: 1,
      enabled: true,
      sessions: { s: '/ws/x' },
    });
  });

  it('builds the effective repo map only while enabled', () => {
    const bindings = { sess1: {}, sess2: {} };
    const effective = (id: string) => (id === 'sess1' ? '/ws/repos/alpha' : null);
    expect(buildScopeSyncState(true, bindings, effective)).toEqual({
      version: 1,
      enabled: true,
      sessions: { sess1: '/ws/repos/alpha' },
    });
    expect(buildScopeSyncState(false, bindings, effective)).toEqual({
      version: 1,
      enabled: false,
      sessions: {},
    });
  });

  it('merges a strict workspace child into additional directories once', () => {
    const base = { workspacePath: '/ws', additionalDirectories: [] as string[] };
    expect(mergeSessionRepo(base, '/ws/repos/alpha', '/ws')).toEqual({
      workspacePath: '/ws',
      additionalDirectories: ['/ws/repos/alpha'],
    });
    expect(mergeSessionRepo(base, '/ws', '/ws')).toBe(base);
    expect(mergeSessionRepo(base, '/elsewhere/repo', '/ws')).toBe(base);
    const existing = { workspacePath: '/ws', additionalDirectories: ['/ws/repos/alpha'] };
    expect(mergeSessionRepo(existing, '/ws/repos/alpha', '/ws')).toBe(existing);
    expect(mergeSessionRepo(base, '/ws/repos/alpha/../beta', '/ws')).toEqual({
      workspacePath: '/ws',
      additionalDirectories: ['/ws/repos/beta'],
    });
  });

  it('publishes the session map after binding changes and on switch changes', () => {
    const emitted: ScopeSyncState[] = [];
    let enabled = true;
    const runtime = new GitScopeRuntime({
      store: {
        getState: () => ({
          workspaces: { '/ws': { activeTaskId: 'sess1', draftFocusVersion: 0 } },
          baseServices: null,
        }),
      },
      isEnabled: () => enabled,
      storage: null,
      sync: (state) => emitted.push(state),
    });
    runtime.selectSessionRepo('/ws', undefined, 'sess1', '/ws/repos/alpha');
    expect(emitted.at(-1)).toEqual({
      version: 1,
      enabled: true,
      sessions: { sess1: '/ws/repos/alpha' },
    });
    const count = emitted.length;
    runtime.refresh();
    expect(emitted).toHaveLength(count);
    enabled = false;
    runtime.refresh();
    expect(emitted.at(-1)).toEqual({ version: 1, enabled: false, sessions: {} });
    enabled = true;
    runtime.refresh();
    expect(emitted.at(-1)).toEqual({
      version: 1,
      enabled: true,
      sessions: { sess1: '/ws/repos/alpha' },
    });
  });
});

describe('git-session-scope main/preload IPC bridge', () => {
  it('writes the validated map for the app window and rejects other senders', () => {
    const dataDir = tempDir();
    process.env.ZCODE_DATA_DIR = dataDir;
    let handler: ((event: unknown, input: unknown) => unknown) | undefined;
    const ipcMain = {
      handle: (channel: string, listener: (event: unknown, input: unknown) => unknown) => {
        expect(channel).toBe(SYNC_CHANNEL);
        handler = listener;
      },
    };
    const fakeElectron = { ipcMain };
    const modules: Record<string, unknown> = {
      electron: fakeElectron,
      'node:fs': fs,
      'node:os': os,
      'node:path': path,
    };
    mainPayload({ require: <T>(id: string): T => modules[id] as T }, {});
    expect(handler).toBeTypeOf('function');

    const appEvent = {
      sender: { getURL: () => 'file:///opt/ZCode/resources/app.asar/out/renderer/index.html' },
    };
    expect(handler!(appEvent, { version: 1, enabled: true, sessions: { s1: '/ws/repo' } })).toEqual({
      ok: true,
    });
    const file = inside(dataDir, 'zcode-patches', SYNC_FILE_NAME);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      version: 1,
      enabled: true,
      sessions: { s1: '/ws/repo' },
    });
    expect(handler!({ sender: { getURL: () => 'https://evil.example/index.html' } }, {})).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(handler!(appEvent, { version: 1, enabled: 'yes', sessions: {} })).toEqual({
      ok: false,
      error: 'invalid',
    });
  });

  it('exposes the sync bridge through contextBridge', () => {
    const exposed: Record<string, unknown> = {};
    const invoke = vi.fn(() => Promise.resolve({ ok: true }));
    preloadPayload({
      electron: {
        contextBridge: {
          exposeInMainWorld: (key: string, api: unknown) => void (exposed[key] = api),
        },
        ipcRenderer: { invoke },
      },
    });
    expect(exposed[SYNC_BRIDGE_KEY]).toBeDefined();
    const api = exposed[SYNC_BRIDGE_KEY] as { sync(state: unknown): Promise<unknown> };
    void api.sync({ version: 1, enabled: true, sessions: {} });
    expect(invoke).toHaveBeenCalledWith(SYNC_CHANNEL, { version: 1, enabled: true, sessions: {} });
  });
});

describe('git-session-scope host repo lookup', () => {
  it('returns the synced session repo only for enabled strict workspace children', async () => {
    const dataDir = tempDir();
    process.env.ZCODE_DATA_DIR = dataDir;
    const workspace = inside(dataDir, 'ws');
    const repo = inside(workspace, 'repos', 'alpha');
    fs.mkdirSync(inside(repo, '.git'), { recursive: true });
    const patchesDir = inside(dataDir, 'zcode-patches');
    fs.mkdirSync(patchesDir, { recursive: true });
    hostPayload(undefined, {});
    const api = (
      globalThis as {
        __zcodePatchesGitScopeHost?: { repoFor(a: unknown, b: unknown): Promise<string | null> };
      }
    ).__zcodePatchesGitScopeHost!;
    await expect(api.repoFor('sess1', workspace)).resolves.toBeNull();

    fs.writeFileSync(
      inside(patchesDir, SYNC_FILE_NAME),
      JSON.stringify({ version: 1, enabled: true, sessions: { sess1: repo, sess2: workspace } }),
    );
    await expect(api.repoFor('sess1', workspace)).resolves.toBe(repo);
    await expect(api.repoFor('sess1', inside(dataDir, 'other'))).resolves.toBeNull();
    await expect(api.repoFor('sess2', workspace)).resolves.toBeNull();
    await expect(api.repoFor('missing', workspace)).resolves.toBeNull();

    fs.writeFileSync(
      inside(patchesDir, SYNC_FILE_NAME),
      JSON.stringify({ version: 1, enabled: false, sessions: { sess1: repo } }),
    );
    await expect(api.repoFor('sess1', workspace)).resolves.toBeNull();
  });
});
