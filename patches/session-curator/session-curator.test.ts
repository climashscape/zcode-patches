import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installRuntime, type RuntimeApi } from '../../src/payload-kit/flags.js';
import { computeState, type JsonValue, type UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import { buildFixture, clientFixture, HOST, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { sessionCurator } from './patch.js';
import curatorPayload, { type CuratorSummary, type SessionCuratorApi } from './payload/curator.js';
import {
  buildSystemPrompt,
  buildUserPrompt,
  clip,
  isAutomationPrompt,
  isManagedTask,
  normalizeTitle,
  parseModelOutput,
  stripNoise,
  titleProblem,
  titleWidth,
  type GroupInfo,
  type SessionDigest,
} from './payload/logic.js';

const UNIT = 'session-curator';
const MARKER = `zcode-patches:${UNIT}`;

const HOST_FIXTURE = `const keep=1;
let he=new Jy({currentModelProvider:{async readCurrentModel(){return(await Ve.modelSelection.getView()).preferredSelection??null}},textGenerator:{async generateText(ee){return await Nt.generateWorkspaceText({workspacePath:ee.workspacePath,...ee.workspaceIdentity?{workspaceIdentity:ee.workspaceIdentity}:{},selection:ee.selection,prompt:ee.prompt,querySource:ee.querySource})}},logger:Fe("git-commit-message")}),be=PD({commitMessageGenerator:he});
`;

function fixture(host = HOST_FIXTURE) {
  return withFile(
    withFile(withFile(clientFixture(), HOST, host), '/package.json', '{"name":"client","version":"4.2.1"}'),
    '/out/main/index.js',
    'import{createRequire as gB}from"node:module";const keep=1;\n',
  );
}

describe('session-curator build', () => {
  it('publishes the host generator service and appends the curator payload', async () => {
    const build = await buildFixture([runtime, sessionCurator], { only: [UNIT] }, fixture());
    const text = build.files.get(HOST)!;
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    expect(build.manifest.units[1]!.markers).toEqual({ [HOST]: 3 });
    expect(text).toContain('globalThis.__zcodePatchesSessionCuratorGen={service:__zp}');
    expect(text).toContain(MARKER);
    expect(text).toContain('session-curator');
  });

  it('stops when the generator anchor is missing, duplicated, or the host target is absent', async () => {
    const only = { only: [UNIT] };
    await expect(
      buildFixture([runtime, sessionCurator], only, fixture('const x=1;\n')),
    ).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    await expect(
      buildFixture([runtime, sessionCurator], only, fixture(`${HOST_FIXTURE}\n${HOST_FIXTURE}`)),
    ).rejects.toMatchObject({ code: 'anchor-count' });
    const files = fixture().filter((file) => file.path !== HOST);
    await expect(buildFixture([runtime, sessionCurator], only, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });
});

describe('session-curator logic', () => {
  it('measures the 20–22 half-width title rule', () => {
    expect(titleWidth('测试会话命名归组完成')).toBe(20);
    expect(titleWidth('ZCode 补丁修复完成')).toBe(18);
    expect(titleProblem('测试会话命名归组完成')).toBeNull();
    expect(titleProblem('超短')).toContain('宽度');
    expect(titleProblem('测试会话命名归组完成（分支 1）')).toContain('分支');
    expect(normalizeTitle('测试会话命名归组完成（分支 2）')).toBe('测试会话命名归组完成');
  });

  it('strips system noise and automation prompts while keeping real user text', () => {
    expect(stripNoise('<system-reminder>x</system-reminder> 真正的问题')).toBe('真正的问题');
    expect(stripNoise('SessionStart hook additional context: ...')).toBe('');
    expect(
      isAutomationPrompt('你是自动任务 prompt 的开头，后续略', ['你是自动任务 prompt 的开头，后续略']),
    ).toBe(true);
    expect(isManagedTask('sess_abc')).toBe(true);
    expect(isManagedTask('session_abc')).toBe(true);
    expect(isManagedTask('sess_subagent_abc')).toBe(false);
  });

  it('parses fenced model JSON and rejects invalid titles', () => {
    const groups: GroupInfo[] = [
      { group_id: 'g1', title: 'ZCode 客户端' },
      { group_id: 'g2', title: '零散咨询与杂项' },
    ];
    const raw =
      '```json\n{"items":[{"id":"sess_1","title":"测试会话命名归组完成","group_id":"g1"},{"id":"sess_2","title":"太短","group_id":"g2"}]}\n```';
    const parsed = parseModelOutput(raw, ['sess_1', 'sess_2'], groups);
    expect(parsed.choices).toEqual([{ id: 'sess_1', title: '测试会话命名归组完成', group_id: 'g1' }]);
    expect(parsed.rejected.length).toBe(1);
    const fallback = parseModelOutput(
      '{"items":[{"id":"sess_1","title":"测试会话命名归组完成","group_id":"nope"}]}',
      ['sess_1'],
      groups,
    );
    expect(fallback.choices[0]!.group_id).toBe('g2');
  });

  it('builds prompts with digests and group ids', () => {
    const digest: SessionDigest = {
      id: 'sess_1',
      current_title: '',
      current_group_id: null,
      revisit: false,
      retitle: false,
      first: '请帮我做一件事',
      last_user: '请帮我做一件事',
      last_asst: '完成了',
      turns: { user: 1, assistant: 1 },
      created: '2026-12-17 10:00',
      updated: '2026-12-17 10:01',
    };
    const prompt = buildUserPrompt([digest], [{ group_id: 'g1', title: 'ZCode 客户端' }]);
    expect(prompt).toContain('sess_1');
    expect(prompt).toContain('g1 | ZCode 客户端');
    expect(buildSystemPrompt()).toContain('20–22 半角');
    expect(clip('x'.repeat(20), 6)).toContain('中略');
  });
});

const CATALOG: UnitCatalogEntry[] = [runtime, sessionCurator].map((unit) => ({
  id: unit.id,
  title: unit.title,
  description: unit.description,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  settings: unit.settings ?? [],
}));

function setRuntime(enabled: boolean, values: Record<string, JsonValue> = {}): void {
  installRuntime('test', CATALOG, computeState({ [UNIT]: enabled }, values, CATALOG));
}

interface TempData {
  home: string;
  data: string;
  app: string;
  cli: string;
  cache: string;
}

function runSchema(db: DatabaseSync, statements: readonly string[]): void {
  for (const statement of statements) db.prepare(statement).run();
}

function createData(): TempData {
  const home = mkdtempSync(join(tmpdir(), 'zcode-patches-session-curator-'));
  const data = join(home, 'data');
  const cache = join(home, 'cache');
  mkdirSync(join(data, 'v2'), { recursive: true });
  mkdirSync(join(data, 'cli', 'db'), { recursive: true });
  mkdirSync(cache, { recursive: true });
  const app = join(data, 'v2', 'tasks-index.sqlite');
  const cli = join(data, 'cli', 'db', 'db.sqlite');
  const appDb = new DatabaseSync(app);
  runSchema(appDb, [
    'CREATE TABLE task_groups (group_id TEXT PRIMARY KEY, title TEXT, color TEXT)',
    `CREATE TABLE tasks (task_id TEXT, workspace_key TEXT, workspace_path TEXT, workspace_identity TEXT,
      title TEXT, meta_json TEXT, created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0,
      title_overridden INTEGER DEFAULT 0, cli_title TEXT, cli_title_source TEXT, handoff_pending INTEGER DEFAULT 0)`,
    `CREATE TABLE task_group_members (group_id TEXT, workspace_key TEXT, workspace_path TEXT,
      workspace_identity TEXT, task_id TEXT, sort_order INTEGER, added_at INTEGER, created_at INTEGER,
      updated_at INTEGER, PRIMARY KEY (workspace_key, task_id))`,
    `CREATE TABLE task_group_view_node_orders (node_type TEXT, node_key TEXT, sort_order INTEGER,
      created_at INTEGER, updated_at INTEGER, PRIMARY KEY (node_type, node_key))`,
    `CREATE TABLE task_group_workspace_bootstraps (workspace_key TEXT PRIMARY KEY, group_id TEXT,
      created_at INTEGER, updated_at INTEGER)`,
    'CREATE TABLE automations (automation_id TEXT PRIMARY KEY, prompt TEXT)',
  ]);
  appDb.prepare('INSERT INTO task_groups VALUES (?, ?, ?)').run('g1', 'ZCode 客户端', 'gray');
  appDb.prepare('INSERT INTO task_groups VALUES (?, ?, ?)').run('g2', '零散咨询与杂项', 'gray');
  appDb
    .prepare(
      `INSERT INTO tasks (task_id, workspace_key, workspace_path, workspace_identity, title, meta_json,
         created_at, updated_at, deleted, handoff_pending)
       VALUES ('sess_new_curator', ?, ?, NULL, 'first input', '{}', 1, 2, 0, 2)`,
    )
    .run('/work', '/work');
  appDb.close();

  const cliDb = new DatabaseSync(cli);
  runSchema(cliDb, [
    `CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT, title_source TEXT, time_created INTEGER,
      time_updated INTEGER, time_title_updated INTEGER, parent_id TEXT)`,
    'CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT)',
    'CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, time_created INTEGER, data TEXT)',
    'CREATE TABLE session_runtime_presence (session_id TEXT, owner_id TEXT, process_id INTEGER)',
  ]);
  cliDb
    .prepare(
      `INSERT INTO session VALUES ('sess_new_curator', 'first input', 'first_input', 1, ?, NULL, NULL)`,
    )
    .run(Date.now() - 10 * 60 * 1000);
  cliDb
    .prepare('INSERT INTO message VALUES (?, ?, ?, ?)')
    .run('m1', 'sess_new_curator', 1, JSON.stringify({ role: 'user' }));
  cliDb
    .prepare('INSERT INTO part VALUES (?, ?, ?, ?)')
    .run('p1', 'm1', 1, JSON.stringify({ type: 'text', text: '请给这个会话想一个标题' }));
  cliDb
    .prepare('INSERT INTO message VALUES (?, ?, ?, ?)')
    .run('m2', 'sess_new_curator', 2, JSON.stringify({ role: 'assistant' }));
  cliDb
    .prepare('INSERT INTO part VALUES (?, ?, ?, ?)')
    .run('p2', 'm2', 2, JSON.stringify({ type: 'text', text: '已处理完成' }));
  cliDb.close();
  return { home, data, app, cli, cache };
}

describe('session-curator payload', () => {
  let temp: TempData;

  beforeEach(() => {
    temp = createData();
    vi.stubEnv('ZCODE_DATA_DIR', temp.data);
    vi.stubEnv('XDG_CACHE_HOME', join(temp.home, 'cache-root'));
    vi.stubEnv('ZCODE_PATCHES_HOME', temp.cache);
    globalThis.__zcodePatches = undefined;
    globalThis.__zcodePatchesSessionCurator = undefined;
    globalThis.__zcodePatchesSessionCuratorGen = {
      service: {
        resolveCurrentModel: () =>
          Promise.resolve({ providerId: 'p', modelId: 'm', options: { reasoningLevel: 'low' } }),
        options: {
          textGenerator: {
            generateText: () =>
              Promise.resolve({
                text: JSON.stringify({
                  items: [
                    {
                      id: 'sess_new_curator',
                      title: '测试会话命名归组完成',
                      group_id: 'g1',
                    },
                  ],
                }),
              }),
          },
        },
      },
    };
  });

  afterEach(() => {
    globalThis.__zcodePatchesSessionCurator?.stop?.();
    globalThis.__zcodePatches = undefined;
    globalThis.__zcodePatchesSessionCurator = undefined;
    globalThis.__zcodePatchesSessionCuratorGen = undefined;
    vi.unstubAllEnvs();
    rmSync(temp.home, { recursive: true, force: true });
  });

  it('titles and groups an idle session through the host generator bridge', async () => {
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
    });
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    expect(api).toBeDefined();
    const summary: CuratorSummary = await api.runOnce();
    expect(summary).toMatchObject({ candidates: 1, chosen: 1, applied: 1 });

    const appDb = new DatabaseSync(temp.app);
    const task = appDb
      .prepare(
        'SELECT title, title_overridden, cli_title, cli_title_source, meta_json, handoff_pending FROM tasks',
      )
      .get() as Record<string, unknown>;
    expect(task.title).toBe('测试会话命名归组完成');
    expect(task.title_overridden).toBe(1);
    expect(task.cli_title_source).toBe('custom');
    expect(task.handoff_pending).toBe(0);
    expect(JSON.parse(String(task.meta_json))).toMatchObject({ title: '测试会话命名归组完成' });
    const member = appDb
      .prepare('SELECT group_id, sort_order FROM task_group_members WHERE task_id = ?')
      .get('sess_new_curator') as Record<string, unknown>;
    expect(member.group_id).toBe('g1');
    expect(member.sort_order).toBe(1000);
    appDb.close();

    const cliDb = new DatabaseSync(temp.cli);
    const session = cliDb
      .prepare('SELECT title, title_source, time_title_updated FROM session WHERE id = ?')
      .get('sess_new_curator') as Record<string, unknown>;
    expect(session.title).toBe('测试会话命名归组完成');
    expect(session.title_source).toBe('custom');
    expect(Number(session.time_title_updated)).toBeGreaterThan(0);
    cliDb.close();
  });

  it('does not write when the unit is off', async () => {
    setRuntime(false, { 'session-curator.log': false });
    await curatorPayload();
    expect(globalThis.__zcodePatchesSessionCurator).toBeUndefined();
  });

  it('dry-run calls the model but leaves the database untouched', async () => {
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': true,
      'session-curator.log': false,
      'session-curator.dataDir': '',
    });
    const unused: RuntimeApi = globalThis.__zcodePatches!;
    expect(unused.flags[UNIT]).toBe(true);
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    const summary = await api.runOnce();
    expect(summary).toMatchObject({ candidates: 1, chosen: 1, applied: 0 });
    const appDb = new DatabaseSync(temp.app);
    const task = appDb.prepare('SELECT title, title_overridden FROM tasks').get() as Record<string, unknown>;
    expect(task.title).toBe('first input');
    expect(task.title_overridden).toBe(0);
    appDb.close();
  });
});
