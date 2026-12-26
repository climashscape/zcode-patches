import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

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
  installRuntime(
    'test',
    CATALOG,
    computeState(
      { [UNIT]: enabled },
      {
        'session-curator.providerId': 'p',
        'session-curator.modelId': 'm',
        'session-curator.reasoningLevel': 'low',
        ...values,
      },
      CATALOG,
    ),
  );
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
    'CREATE TABLE automations (automation_id TEXT PRIMARY KEY, title TEXT, prompt TEXT)',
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
  appDb
    .prepare(
      `INSERT INTO task_group_view_node_orders
         (node_type, node_key, sort_order, created_at, updated_at)
       VALUES ('task', ?, 7, 1, 1)`,
    )
    .run(JSON.stringify(['/work', 'sess_new_curator']));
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
  cliDb
    .prepare('INSERT INTO session_runtime_presence VALUES (?, ?, ?)')
    .run('sess_new_curator', 'test-owner', 999999);
  cliDb.close();
  return { home, data, app, cli, cache };
}

describe('session-curator payload', () => {
  let temp: TempData;
  let generateText: Mock<(input: unknown) => Promise<{ text: string }>>;

  beforeEach(() => {
    temp = createData();
    vi.stubEnv('ZCODE_DATA_DIR', temp.data);
    vi.stubEnv('XDG_CACHE_HOME', join(temp.home, 'cache-root'));
    vi.stubEnv('ZCODE_PATCHES_HOME', temp.cache);
    globalThis.__zcodePatches = undefined;
    globalThis.__zcodePatchesSessionCurator = undefined;
    generateText = vi.fn(() =>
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
    );
    globalThis.__zcodePatchesSessionCuratorGen = {
      service: {
        options: {
          textGenerator: {
            generateText: (input: unknown) => generateText(input),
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
    expect(generateText.mock.calls[0]?.[0]).toMatchObject({
      selection: { providerId: 'p', modelId: 'm', options: { reasoningLevel: 'low' } },
    });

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
    expect(
      appDb
        .prepare("SELECT 1 FROM task_group_view_node_orders WHERE node_type = 'task' AND node_key = ?")
        .get(JSON.stringify(['/work', 'sess_new_curator'])),
    ).toBeUndefined();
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

  it('skips without calling any model when no curator model is bound', async () => {
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
      'session-curator.providerId': '',
      'session-curator.modelId': '',
    });
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    expect(api).toBeDefined();
    const summary: CuratorSummary = await api.runOnce();
    expect(summary).toMatchObject({ skipped: 'model not bound', chosen: 0, applied: 0 });
    expect(generateText).not.toHaveBeenCalled();
  });

  it('derives the curator model and reasoning level from the pending task when no model is bound', async () => {
    const appDb = new DatabaseSync(temp.app);
    appDb
      .prepare('UPDATE tasks SET meta_json = ? WHERE task_id = ?')
      .run(
        JSON.stringify({ model: 'opencode-go-chat/deepseek-v4.1-flash', thoughtLevel: 'max' }),
        'sess_new_curator',
      );
    appDb.close();
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
      'session-curator.providerId': '',
      'session-curator.modelId': '',
      'session-curator.reasoningLevel': '',
    });
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    const summary: CuratorSummary = await api.runOnce();
    expect(summary).toMatchObject({ candidates: 1, chosen: 1 });
    expect(generateText.mock.calls[0]?.[0]).toMatchObject({
      selection: {
        providerId: 'opencode-go-chat',
        modelId: 'deepseek-v4.1-flash',
        options: { reasoningLevel: 'max' },
      },
    });
  });

  it('fills the reasoning level from the task thought level for a bound model', async () => {
    const appDb = new DatabaseSync(temp.app);
    appDb
      .prepare('UPDATE tasks SET meta_json = ? WHERE task_id = ?')
      .run(
        JSON.stringify({ model: 'opencode-go-chat/deepseek-v4.1-flash', thoughtLevel: 'max' }),
        'sess_new_curator',
      );
    appDb.close();
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
      'session-curator.providerId': 'opencode-go-chat',
      'session-curator.modelId': 'deepseek-v4.1-flash',
      'session-curator.reasoningLevel': '',
    });
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    await api.runOnce();
    expect(generateText.mock.calls[0]?.[0]).toMatchObject({
      selection: {
        providerId: 'opencode-go-chat',
        modelId: 'deepseek-v4.1-flash',
        options: { reasoningLevel: 'max' },
      },
    });
  });

  it('titles an automation-only cron session without moving it out of the cron group', async () => {
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
    });
    const appDb = new DatabaseSync(temp.app);
    appDb
      .prepare('INSERT INTO task_groups VALUES (?, ?, ?)')
      .run('zcode-default-group-cron', '定时任务', 'gray');
    appDb
      .prepare('INSERT INTO automations VALUES (?, ?, ?)')
      .run(
        'automation-1',
        '独夫之心日报存档',
        '为 B 站 UP「独夫之心」生成日报，窗口 = 昨天 + 今天，跑完即止。',
      );
    appDb
      .prepare(
        `INSERT INTO tasks (task_id, workspace_key, workspace_path, workspace_identity, title, meta_json,
           created_at, updated_at, deleted, handoff_pending)
         VALUES ('sess_cron_curator', '/work', '/work', NULL, '长 prompt 标题', '{}', 1, 2, 0, 0)`,
      )
      .run();
    appDb
      .prepare(
        `INSERT INTO task_group_members
           (group_id, workspace_key, workspace_path, workspace_identity, task_id, sort_order,
            added_at, created_at, updated_at)
         VALUES ('zcode-default-group-cron', '/work', '/work', NULL, 'sess_cron_curator', 1000, 1, 1, 1)`,
      )
      .run();
    appDb.close();

    const cliDb = new DatabaseSync(temp.cli);
    const updatedAt = Date.now() - 11 * 60 * 1000;
    cliDb
      .prepare(
        `INSERT INTO session VALUES ('sess_cron_curator', '长 prompt 标题', 'first_input', 1, ?, NULL, NULL)`,
      )
      .run(updatedAt);
    const addText = (id: string, messageId: string, role: string, at: number, text: string): void => {
      cliDb
        .prepare('INSERT INTO message VALUES (?, ?, ?, ?)')
        .run(messageId, id, at, JSON.stringify({ role }));
      cliDb
        .prepare('INSERT INTO part VALUES (?, ?, ?, ?)')
        .run(`p_${messageId}`, messageId, at, JSON.stringify({ type: 'text', text }));
    };
    addText(
      'sess_cron_curator',
      'cm1',
      'user',
      1,
      'SessionStart hook additional context: \n#1\nFor an HTML design, load the design skill first.',
    );
    addText(
      'sess_cron_curator',
      'cm2',
      'user',
      2,
      '为 B 站 UP「独夫之心」生成日报，窗口 = 昨天 + 今天，跑完即止。',
    );
    addText('sess_cron_curator', 'cm3', 'assistant', 3, '独夫之心日报完成，新增三篇。');
    cliDb.close();

    let captured = '';
    globalThis.__zcodePatchesSessionCuratorGen!.service.options.textGenerator.generateText = (input) => {
      captured = input.prompt;
      return Promise.resolve({
        text: JSON.stringify({
          items: [
            { id: 'sess_cron_curator', title: '独夫之心日报补跑交付', group_id: 'g1' },
            { id: 'sess_new_curator', title: '测试会话命名归组完成', group_id: 'g1' },
          ],
        }),
      });
    };
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    const summary = await api.runOnce();
    expect(summary).toMatchObject({ candidates: 2, chosen: 2, applied: 2 });
    expect(captured).toContain('自动任务：独夫之心日报存档');
    expect(captured).toContain('automation_only');
    expect(captured).toContain('独夫之心日报完成，新增三篇');

    const verifyApp = new DatabaseSync(temp.app);
    const task = verifyApp
      .prepare(
        "SELECT title, title_overridden, cli_title_source, meta_json FROM tasks WHERE task_id = 'sess_cron_curator'",
      )
      .get() as Record<string, unknown>;
    expect(task.title).toBe('独夫之心日报补跑交付');
    expect(task.title_overridden).toBe(1);
    expect(task.cli_title_source).toBe('custom');
    expect(JSON.parse(String(task.meta_json))).toMatchObject({ title: '独夫之心日报补跑交付' });
    const member = verifyApp
      .prepare("SELECT group_id FROM task_group_members WHERE task_id = 'sess_cron_curator'")
      .get() as Record<string, unknown>;
    expect(member.group_id).toBe('zcode-default-group-cron');
    verifyApp.close();

    const verifyCli = new DatabaseSync(temp.cli);
    const session = verifyCli
      .prepare("SELECT title, title_source, time_title_updated FROM session WHERE id = 'sess_cron_curator'")
      .get() as Record<string, unknown>;
    expect(session.title).toBe('独夫之心日报补跑交付');
    expect(session.title_source).toBe('custom');
    expect(Number(session.time_title_updated)).toBeGreaterThan(0);
    verifyCli.close();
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

  it('retries once with rejection feedback before applying a valid title', async () => {
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
    });
    const prompts: string[] = [];
    globalThis.__zcodePatchesSessionCuratorGen!.service.options.textGenerator.generateText = (input) => {
      prompts.push(input.prompt);
      if (prompts.length === 1) {
        return Promise.resolve({
          text: JSON.stringify({
            items: [{ id: 'sess_new_curator', title: '太短', group_id: 'g1' }],
          }),
        });
      }
      return Promise.resolve({
        text: JSON.stringify({
          items: [{ id: 'sess_new_curator', title: '测试会话命名归组完成', group_id: 'g1' }],
        }),
      });
    };
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    const summary = await api.runOnce();
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('上一次输出未通过校验');
    expect(summary).toMatchObject({ candidates: 1, chosen: 1, applied: 1 });
  });

  it('skips a choice when the session changes while the model is running', async () => {
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
    });
    globalThis.__zcodePatchesSessionCuratorGen!.service.options.textGenerator.generateText = () => {
      const cliDb = new DatabaseSync(temp.cli);
      cliDb
        .prepare('UPDATE session SET time_updated = time_updated + 1000 WHERE id = ?')
        .run('sess_new_curator');
      cliDb.close();
      return Promise.resolve({
        text: JSON.stringify({
          items: [{ id: 'sess_new_curator', title: '测试会话命名归组完成', group_id: 'g1' }],
        }),
      });
    };
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    const summary = await api.runOnce();
    expect(summary).toMatchObject({ candidates: 1, chosen: 1, applied: 0 });
    const appDb = new DatabaseSync(temp.app);
    const task = appDb
      .prepare("SELECT title, title_overridden FROM tasks WHERE task_id = 'sess_new_curator'")
      .get() as Record<string, unknown>;
    expect(task.title).toBe('first input');
    expect(task.title_overridden).toBe(0);
    appDb.close();
    const state = JSON.parse(readFileSync(join(temp.cache, 'session-curator-state.json'), 'utf8')) as {
      pending?: unknown;
      reviewed?: Record<string, unknown>;
    };
    expect(state.pending).toBeUndefined();
    expect(state.reviewed?.sess_new_curator).toBeUndefined();
  });

  it('recovers a pending dual-database apply from the review state file', async () => {
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
    });
    const cliSeed = new DatabaseSync(temp.cli);
    const seeded = cliSeed
      .prepare("SELECT time_updated FROM session WHERE id = 'sess_new_curator'")
      .get() as Record<string, unknown>;
    cliSeed.close();
    const now = Date.now();
    const pendingChoice = {
      id: 'sess_new_curator',
      title: '测试会话命名归组完成',
      group_id: 'g1',
      workspace_key: '/work',
      base_title: 'first input',
      base_title_source: 'first_input',
      base_time_updated: Number(seeded.time_updated),
      base_task_title: 'first input',
      base_group_id: null,
      reviewed_at: now,
    };
    writeFileSync(
      join(temp.cache, 'session-curator-state.json'),
      JSON.stringify({
        version: 1,
        reviewed: {},
        pending: { started_at: now, choices: [pendingChoice] },
      }),
    );
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    const summary = await api.runOnce();
    expect(summary.applied).toBe(1);
    const appDb = new DatabaseSync(temp.app);
    const task = appDb
      .prepare("SELECT title, title_overridden FROM tasks WHERE task_id = 'sess_new_curator'")
      .get() as Record<string, unknown>;
    expect(task.title).toBe('测试会话命名归组完成');
    expect(task.title_overridden).toBe(1);
    appDb.close();
    const cliDb = new DatabaseSync(temp.cli);
    const session = cliDb
      .prepare("SELECT title, title_source FROM session WHERE id = 'sess_new_curator'")
      .get() as Record<string, unknown>;
    expect(session.title).toBe('测试会话命名归组完成');
    expect(session.title_source).toBe('custom');
    cliDb.close();
    const state = JSON.parse(readFileSync(join(temp.cache, 'session-curator-state.json'), 'utf8')) as {
      pending?: unknown;
      reviewed?: Record<string, { title?: string }>;
    };
    expect(state.pending).toBeUndefined();
    expect(state.reviewed?.sess_new_curator?.title).toBe('测试会话命名归组完成');
  });

  it('keeps a batch within one workspace so the model selection matches', async () => {
    const appDb = new DatabaseSync(temp.app);
    appDb
      .prepare(
        `INSERT INTO tasks (task_id, workspace_key, workspace_path, workspace_identity, title, meta_json,
           created_at, updated_at, deleted, handoff_pending)
         VALUES ('sess_other_ws', '/work-b', '/work-b', NULL, 'old text', '{}', 1, 2, 0, 0)`,
      )
      .run();
    appDb.close();
    const cliDb = new DatabaseSync(temp.cli);
    cliDb
      .prepare(
        `INSERT INTO session (id, title, title_source, time_created, time_updated, time_title_updated, parent_id)
         VALUES (?, ?, ?, ?, ?, NULL, NULL)`,
      )
      .run('sess_other_ws', 'old text', 'first_input', 1, Date.now() - 20 * 60 * 1000);
    cliDb
      .prepare('INSERT INTO message VALUES (?, ?, ?, ?)')
      .run('m3', 'sess_other_ws', 1, JSON.stringify({ role: 'user' }));
    cliDb
      .prepare('INSERT INTO part VALUES (?, ?, ?, ?)')
      .run('p3', 'm3', 1, JSON.stringify({ type: 'text', text: '另一个工作区会话' }));
    cliDb.close();
    setRuntime(true, {
      'session-curator.idleSeconds': 0,
      'session-curator.batchSize': 8,
      'session-curator.pollSeconds': 3600,
      'session-curator.debounceMs': 100,
      'session-curator.dryRun': false,
      'session-curator.log': false,
      'session-curator.dataDir': '',
    });
    const seenPaths: string[] = [];
    globalThis.__zcodePatchesSessionCuratorGen!.service.options.textGenerator.generateText = (input) => {
      seenPaths.push(input.workspacePath);
      return Promise.resolve({
        text: JSON.stringify({
          items: [{ id: 'sess_other_ws', title: '另一个工作区命名完成', group_id: 'g1' }],
        }),
      });
    };
    await curatorPayload();
    const api = globalThis.__zcodePatchesSessionCurator as SessionCuratorApi;
    const summary = await api.runOnce();
    expect(seenPaths).toEqual(['/work-b']);
    expect(summary).toMatchObject({ candidates: 1, chosen: 1, applied: 1 });
    const verifyApp = new DatabaseSync(temp.app);
    const first = verifyApp
      .prepare("SELECT title FROM tasks WHERE task_id = 'sess_new_curator'")
      .get() as Record<string, unknown>;
    const other = verifyApp
      .prepare("SELECT title FROM tasks WHERE task_id = 'sess_other_ws'")
      .get() as Record<string, unknown>;
    expect(first.title).toBe('first input');
    expect(other.title).toBe('另一个工作区命名完成');
    verifyApp.close();
  });
});
