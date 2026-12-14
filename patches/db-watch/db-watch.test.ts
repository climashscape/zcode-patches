import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { buildFixture, clientFixture, HOST, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import watchPayload, { type DbWatchApi, type DbWatchScope } from './payload/watch.js';
import { dbWatch } from './patch.js';

const MARKER = 'zcode-patches:db-watch';
const UNIT = 'db-watch';

/**
 * The host shapes the unit anchors on: refreshSource with its body check, the
 * three-argument notification wrapper, resolveSource and the task store.
 */
const FIXTURE = String.raw`const host=1;
async function N(E,L=!1,G){if(R(E),!E.taskService||E.sourceAvailability!=="online")return;let Z=Lr(E.scope);if(await S(E)?.start(),!L&&c.get(Z)===E.taskService)return;return Z}
function _t(C,U,se){T.emitWorkspaceTaskListChanged(C,U,se)}
function k(E){return e.resolveSource({workspacePath:E.workspacePath,workspaceIdentity:E.workspaceIdentity})}
let t=bhe({createId:e.createId});
t.getTasks();
`;

const CATALOG: UnitCatalogEntry[] = [runtime, dbWatch].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function state(units: Record<string, boolean>, values: Record<string, JsonValue> = {}): void {
  installRuntime('test', CATALOG, computeState(units, values, CATALOG));
}

interface Call {
  kind: 'refresh' | 'notify' | 'resolve';
  scope?: { workspacePath: string; workspaceIdentity?: string };
  force?: boolean;
  reason?: string;
}

function bridge(tasks: Array<{ address: { workspacePath: string } }> = []): Call[] {
  const calls: Call[] = [];
  globalThis.__zcodePatchesDbWatch = {
    refresh: (source: unknown) => {
      calls.push({ kind: 'refresh', scope: (source as { scope: Call['scope'] }).scope, force: true });
      return Promise.resolve(undefined);
    },
    resolve: (scope: DbWatchScope) => {
      calls.push({ kind: 'resolve', scope });
      return { scope };
    },
    getTasks: () => tasks,
    notify: (scope: DbWatchScope, _meta: unknown, reason: string) => {
      calls.push({ kind: 'notify', scope, reason });
    },
  } as unknown as DbWatchApi;
  return calls;
}

let home: string;
let data: string;

function databaseFiles(): { tasks: string; cli: string } {
  return {
    tasks: join(data, 'v2', 'tasks-index.sqlite'),
    cli: join(data, 'cli', 'db', 'db.sqlite'),
  };
}

function api(): DbWatchApi | undefined {
  return globalThis.__zcodePatchesDbWatch;
}

describe('db-watch build', () => {
  it('registers every refreshed scope and appends the watcher payload', async () => {
    const build = await buildFixture([runtime, dbWatch], { only: [UNIT] }, fixture(FIXTURE));
    const text = build.files.get(HOST)!;
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    expect(build.manifest.units[1]!.markers).toEqual({ [HOST]: 4 });
    expect(text).toContain('globalThis.__zcodePatchesDbWatchScope?.(E.scope)');
    expect(text).toContain('__zp.refresh=N;__zp.resolve=k;__zp.getTasks=()=>t.getTasks()');
    expect(text).toContain('if(globalThis.__zcodePatches?.flags?.["db-watch"]!==false){const __zp=');
    expect(text).toContain('.notify=_t');
    expect(text.split(MARKER).length - 1).toBeGreaterThanOrEqual(3);
  });

  it('stops when an anchor matches twice, is missing, or the host bundle is absent', async () => {
    await expect(buildFixture([runtime, dbWatch], {}, fixture(`${FIXTURE}${FIXTURE}`))).rejects.toMatchObject(
      { code: 'anchor-count' },
    );
    await expect(buildFixture([runtime, dbWatch], {}, fixture('const untouched=1;\n'))).rejects.toMatchObject(
      { code: 'anchor-missing' },
    );
    const files = clientFixture().filter((file) => file.path !== HOST);
    await expect(buildFixture([runtime, dbWatch], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });

  it('stops when the resolved store has no getTasks method', async () => {
    const broken = FIXTURE.replace('t.getTasks();', '');
    await expect(buildFixture([runtime, dbWatch], {}, fixture(broken))).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
  });
});

describe('db-watch payload', () => {
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'zcode-patches-db-watch-'));
    data = join(home, 'data');
    mkdirSync(join(data, 'v2'), { recursive: true });
    mkdirSync(join(data, 'cli', 'db'), { recursive: true });
    writeFileSync(databaseFiles().tasks, 'tasks');
    writeFileSync(databaseFiles().cli, 'cli');
    vi.stubEnv('ZCODE_DATA_DIR', data);
    globalThis.__zcodePatches = undefined;
  });

  afterEach(() => {
    (api() as { stop?: () => void } | undefined)?.stop?.();
    globalThis.__zcodePatches = undefined;
    globalThis.__zcodePatchesDbWatch = undefined;
    globalThis.__zcodePatchesDbWatchScope = undefined;
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  function boot(enabled = true, log = false): RuntimeApi {
    state(
      { [UNIT]: enabled },
      {
        'db-watch.log': log,
        'db-watch.debounceMs': 60_000,
        'db-watch.fallbackSeconds': 3600,
      },
    );
    return globalThis.__zcodePatches!;
  }

  it('refreshes only after a watched database changes', async () => {
    boot();
    const calls = bridge();
    await watchPayload();
    const watch = api()!;
    await watch.tick();
    expect(calls).toEqual([]);

    watch.register({ workspacePath: '/work', workspaceIdentity: 'id' });
    writeFileSync(databaseFiles().tasks, 'tasks-changed');
    await watch.tick();
    expect(calls.map((call) => call.kind)).toEqual(['resolve', 'refresh', 'notify']);
    expect(calls[2]).toMatchObject({ reason: 'task_meta_changed', scope: { workspacePath: '/work' } });

    await watch.tick();
    expect(calls).toHaveLength(3);
  });

  it('absorbs delayed index write-back after a refresh instead of looping', async () => {
    boot();
    const calls = bridge();
    await watchPayload();
    const watch = api()!;
    await watch.tick();

    watch.register({ workspacePath: '/work' });
    writeFileSync(databaseFiles().tasks, 'tasks-changed');
    await watch.tick();
    expect(calls.map((call) => call.kind)).toEqual(['resolve', 'refresh', 'notify']);

    // The host writes its index/WAL back after notify; those delayed writes
    // land after refreshAll already re-read the signature. They must be
    // absorbed in the quiet window without a second refresh/notify round.
    writeFileSync(databaseFiles().tasks, 'tasks-self-write-back');
    await watch.tick();
    expect(calls).toHaveLength(3);

    writeFileSync(databaseFiles().tasks, 'tasks-self-write-back-2');
    await watch.tick();
    expect(calls).toHaveLength(3);
  });

  it('logs one absorbed write per quiet window', async () => {
    vi.stubEnv('ZCODE_PATCHES_HOME', join(home, 'cache'));
    boot(true, true);
    const calls = bridge();
    await watchPayload();
    const watch = api()!;
    await watch.tick();

    watch.register({ workspacePath: '/work' });
    writeFileSync(databaseFiles().tasks, 'tasks-changed');
    await watch.tick();
    expect(calls).toHaveLength(3);

    writeFileSync(databaseFiles().tasks, 'self-write-1');
    await watch.tick();
    writeFileSync(databaseFiles().tasks, 'self-write-2');
    await watch.tick();

    const log = readFileSync(join(home, 'cache', 'logs', 'db-watch.log'), 'utf8');
    expect(log.split('absorbed self-induced index write-back').length - 1).toBe(1);
  });

  it('seeds scopes from the task store when no source has refreshed yet', async () => {
    boot();
    const calls = bridge([{ address: { workspacePath: '/from-store' } }]);
    await watchPayload();
    const watch = api()!;
    await watch.tick();
    writeFileSync(databaseFiles().cli, 'cli-changed');
    await watch.tick();
    expect(calls[0]).toMatchObject({ kind: 'resolve', scope: { workspacePath: '/from-store' } });
    expect(watch.scopeCount()).toBe(1);
  });

  it('does nothing while the unit is off and installs no globals', async () => {
    boot(false);
    await watchPayload();
    expect(api()).toBeUndefined();
    writeFileSync(databaseFiles().tasks, 'changed');
  });

  it('survives missing database directories and stops cleanly', async () => {
    boot();
    rmSync(join(data, 'v2'), { recursive: true, force: true });
    rmSync(join(data, 'cli'), { recursive: true, force: true });
    bridge();
    await watchPayload();
    const watch = api()!;
    await expect(watch.tick()).resolves.toBeUndefined();
    watch.stop();
    expect(api()).toBeUndefined();
    expect(globalThis.__zcodePatchesDbWatchScope).toBeUndefined();
  });
});

function fixture(host: string): ReturnType<typeof clientFixture> {
  return withFile(clientFixture(), HOST, host);
}
