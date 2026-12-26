import { flag, value } from '../../../src/payload-kit/flags.js';
import { readProcessEnv, resolveToolPaths } from '../../../src/payload-kit/paths.js';

import {
  buildSystemPrompt,
  buildUserPrompt,
  clip,
  formatTime,
  isAutomationPrompt,
  isManagedTask,
  normalizePrompt,
  parseModelOutput,
  stripNoise,
  titleProblem,
  UNIT_ID,
  CRON_GROUP_ID,
  type CuratorChoice,
  type GroupInfo,
  type SessionDigest,
} from './logic.js';

import type * as FsModule from 'node:fs';
import type * as PathModule from 'node:path';
import type { DatabaseSync as DatabaseSyncClass } from 'node:sqlite';

type Fs = typeof FsModule;
type Path = typeof PathModule;
type DatabaseConstructor = typeof DatabaseSyncClass;
type Database = InstanceType<DatabaseConstructor>;

export interface CuratorGeneratorService {
  options: {
    textGenerator: {
      generateText(input: {
        workspacePath: string;
        workspaceIdentity?: string;
        selection: unknown;
        prompt: string;
        querySource: string;
      }): Promise<{ text?: unknown }>;
    };
  };
}

interface CuratorGeneratorBridge {
  service: CuratorGeneratorService;
}

export interface CuratorSummary {
  scanned: number;
  candidates: number;
  chosen: number;
  applied: number;
  dryRun: boolean;
  skipped: string;
}

export interface SessionCuratorApi {
  runOnce(): Promise<CuratorSummary>;
  stop(): void;
}

declare global {
  var __zcodePatchesSessionCuratorGen: CuratorGeneratorBridge | undefined;
  var __zcodePatchesSessionCurator: SessionCuratorApi | undefined;
}

interface TaskRow {
  task_id: string;
  workspace_key: string;
  workspace_path: string;
  workspace_identity: string | null;
  title: string;
  meta_json: string;
  group_id: string | null;
  created_at: number;
  updated_at: number;
}

interface DerivedModel {
  providerId: string;
  modelId: string;
  reasoningLevel: string;
}

/** The task rows store the model selection as "providerId/modelId" plus its thought level. */
function deriveModelFromTask(task: TaskRow): DerivedModel | null {
  try {
    const meta = JSON.parse(task.meta_json) as { model?: unknown; thoughtLevel?: unknown };
    const raw = typeof meta.model === 'string' ? meta.model.trim() : '';
    const slash = raw.indexOf('/');
    if (slash <= 0 || slash >= raw.length - 1) return null;
    const providerId = raw.slice(0, slash).trim();
    const modelId = raw.slice(slash + 1).trim();
    if (!providerId || !modelId) return null;
    return {
      providerId,
      modelId,
      reasoningLevel: typeof meta.thoughtLevel === 'string' ? meta.thoughtLevel.trim() : '',
    };
  } catch {
    return null;
  }
}

/** Fallback: the thought level the workspace last used with this model. */
function lookupThoughtLevel(db: Database, providerId: string, modelId: string): string {
  try {
    const want = `${providerId}/${modelId}`;
    const rows = db
      .prepare('SELECT meta_json FROM tasks WHERE deleted = 0 ORDER BY updated_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;
    for (const row of rows) {
      try {
        const meta = JSON.parse(str(row.meta_json)) as { model?: unknown; thoughtLevel?: unknown };
        if (meta.model === want && typeof meta.thoughtLevel === 'string' && meta.thoughtLevel.trim()) {
          return meta.thoughtLevel.trim();
        }
      } catch {
        // Skip rows with malformed metadata.
      }
    }
  } catch {
    // A missing metadata column only loses this fallback.
  }
  return '';
}

interface SessionRow {
  id: string;
  title: string;
  title_source: string;
  time_created: number;
  time_updated: number;
  time_title_updated: number | null;
  parent_id: string | null;
}

interface Candidate {
  task: TaskRow;
  session: SessionRow;
  revisit: boolean;
  retitle: boolean;
  baseline: number;
  automationOnly?: boolean;
}

interface ReviewedEntry {
  reviewed_at: number;
  title: string;
}

interface PendingChoice {
  id: string;
  title: string;
  group_id: string;
  workspace_key: string;
  base_title: string;
  base_title_source: string;
  base_time_updated: number;
  base_task_title: string;
  base_group_id: string | null;
  reviewed_at: number;
}

interface PendingApply {
  started_at: number;
  choices: PendingChoice[];
}

interface ReviewState {
  version: 1;
  reviewed: Record<string, ReviewedEntry>;
  pending?: PendingApply;
}

interface StatementLike {
  all(...params: Array<string | number | null>): unknown[];
  get(...params: Array<string | number | null>): unknown;
  run(...params: Array<string | number | null>): unknown;
}

interface DatabaseLike {
  prepare(sql: string): StatementLike;
  close(): void;
}

type SqlParam = string | number | null;

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const nullableStr = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function metaWithTitle(metaJson: string, title: string): string {
  const meta = parseJsonObject(metaJson) ?? {};
  meta.title = title;
  return JSON.stringify(meta);
}

function runSql(db: DatabaseLike, sql: string, ...params: SqlParam[]): unknown {
  return db.prepare(sql).run(...params);
}

function openDatabase(Constructor: DatabaseConstructor, file: string, readonly: boolean): Database {
  const db = new Constructor(file) as unknown as DatabaseLike;
  runSql(db, 'PRAGMA busy_timeout = 30000');
  if (readonly) runSql(db, 'PRAGMA query_only = ON');
  return db as unknown as Database;
}

function parsePendingChoice(raw: unknown): PendingChoice | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const item = raw as Record<string, unknown>;
  const id = str(item.id);
  const title = str(item.title);
  const groupId = str(item.group_id);
  const workspaceKey = str(item.workspace_key);
  if (!id || !title || !groupId || !workspaceKey) return undefined;
  return {
    id,
    title,
    group_id: groupId,
    workspace_key: workspaceKey,
    base_title: str(item.base_title),
    base_title_source: str(item.base_title_source),
    base_time_updated: num(item.base_time_updated),
    base_task_title: str(item.base_task_title),
    base_group_id: nullableStr(item.base_group_id),
    reviewed_at: num(item.reviewed_at),
  };
}

function parsePending(raw: unknown): PendingApply | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.choices)) return undefined;
  const choices: PendingChoice[] = [];
  for (const item of record.choices) {
    const choice = parsePendingChoice(item);
    if (choice) choices.push(choice);
  }
  if (!choices.length) return undefined;
  return { started_at: num(record.started_at), choices };
}

function loadState(fs: Fs, stateFile: string): ReviewState {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return { version: 1, reviewed: {} };
    const record = parsed as Record<string, unknown>;
    const reviewedRaw = record.reviewed;
    const reviewed: Record<string, ReviewedEntry> = {};
    if (typeof reviewedRaw === 'object' && reviewedRaw !== null) {
      for (const [id, entry] of Object.entries(reviewedRaw as Record<string, unknown>)) {
        if (typeof entry !== 'object' || entry === null) continue;
        const item = entry as Record<string, unknown>;
        reviewed[id] = {
          reviewed_at: num(item.reviewed_at),
          title: str(item.title),
        };
      }
    }
    const pending = parsePending(record.pending);
    return pending ? { version: 1, reviewed, pending } : { version: 1, reviewed };
  } catch {
    return { version: 1, reviewed: {} };
  }
}

function saveState(fs: Fs, path: Path, stateFile: string, state: ReviewState): boolean {
  try {
    const directory = path.dirname(stateFile);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temp = `${stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, stateFile);
    return true;
  } catch {
    // A read-only cache directory only costs the review baseline; the next run sees the old state.
    return false;
  }
}

function timeoutAfter<T>(ms: number, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`model request timed out after ${ms} ms`)), ms);
    (timer as unknown as { unref?: () => void }).unref?.();
    promise.then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export default async function install(): Promise<void> {
  try {
    // The host runtime payload loads its settings asynchronously. Wait for the
    // runtime object before reading the unit flag; an off-by-default unit must
    // not be skipped because the module tail runs before the runtime is ready.
    const deadline = Date.now() + 3000;
    while (!globalThis.__zcodePatches && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const runtime = globalThis.__zcodePatches;
    if (!runtime) return;
    let api: SessionCuratorApi | undefined;
    let starting: Promise<void> | undefined;
    const report = (error: unknown): void => {
      try {
        process.stderr.write(`[zcode-patches session-curator] install failed: ${String(error)}\n`);
      } catch {
        // stderr may be closed; nothing else to do.
      }
    };
    const start = (): Promise<void> => {
      if (api) return Promise.resolve();
      if (!starting) {
        starting = boot()
          .then((created) => {
            api = created;
            if (!flag(UNIT_ID, false)) {
              created.stop();
              api = undefined;
            }
          })
          .catch(report)
          .finally(() => {
            starting = undefined;
          });
      }
      return starting;
    };
    const sync = (): Promise<void> => {
      if (flag(UNIT_ID, false)) return start();
      if (api) {
        api.stop();
        api = undefined;
      }
      return Promise.resolve();
    };
    runtime.subscribe(() => void sync());
    await sync();
  } catch (error) {
    try {
      process.stderr.write(`[zcode-patches session-curator] install failed: ${String(error)}\n`);
    } catch {
      // stderr may be closed; nothing else to do.
    }
  }
}

async function boot(): Promise<SessionCuratorApi> {
  const [fs, os, path, sqlite] = await Promise.all([
    import('node:fs'),
    import('node:os'),
    import('node:path'),
    import('node:sqlite'),
  ]);
  const Constructor = (sqlite as unknown as { DatabaseSync: DatabaseConstructor }).DatabaseSync;
  if (!Constructor) throw new Error('node:sqlite DatabaseSync is unavailable');
  const dataDir =
    value('session-curator.dataDir', '').trim() ||
    readProcessEnv().ZCODE_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.zcode');
  const load = <T>(id: string): T => (id === 'node:os' ? os : id === 'node:path' ? path : undefined) as T;
  const toolPaths = resolveToolPaths(load);
  const stateFile = path.join(toolPaths.cacheDir, 'session-curator-state.json');
  const logDir = toolPaths.logDir;
  const appDb = path.join(dataDir, 'v2', 'tasks-index.sqlite');
  const cliDb = path.join(dataDir, 'cli', 'db', 'db.sqlite');
  const debounceMs = Math.max(100, value('session-curator.debounceMs', 800));
  const pollMs = Math.max(15, value('session-curator.pollSeconds', 60)) * 1000;
  const idleMs = Math.max(0, value('session-curator.idleSeconds', 120)) * 1000;
  const batchSize = Math.min(20, Math.max(1, value('session-curator.batchSize', 8)));
  const dryRun = value('session-curator.dryRun', false);
  const logEnabled = value('session-curator.log', true);
  const minIntervalMs = Math.max(1, value('session-curator.minIntervalSeconds', 15)) * 1000;

  let stopped = false;
  let busy = false;
  let unboundLogged = false;
  let nextAllowedAt = 0;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const watchers: Array<{ close(): void }> = [];
  const watched = new Set<number>();

  function log(message: string): void {
    try {
      process.stderr.write(`[session-curator] ${message}\n`);
    } catch {
      // stderr may be closed; file logging below still runs.
    }
    if (!logEnabled) return;
    try {
      fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
      fs.appendFileSync(path.join(logDir, 'session-curator.log'), `${new Date().toISOString()} ${message}\n`);
    } catch {
      // A read-only cache directory only costs the log line.
    }
  }

  function viewDb(): Database {
    return openDatabase(Constructor, appDb, true);
  }
  function cliDbRead(): Database {
    return openDatabase(Constructor, cliDb, true);
  }
  function writeDb(file: string): Database {
    return openDatabase(Constructor, file, false);
  }

  function scan(
    readApp: Database,
    readCli: Database,
    state: ReviewState,
    now: number,
  ): {
    candidates: Candidate[];
    groups: GroupInfo[];
    groupByTask: Map<string, string>;
  } {
    const groups: GroupInfo[] = (
      readApp.prepare('SELECT group_id, title FROM task_groups').all() as Array<Record<string, unknown>>
    )
      .map((row) => ({ group_id: str(row.group_id), title: str(row.title) }))
      .filter((group) => group.group_id && group.title && group.group_id !== CRON_GROUP_ID);
    const taskRows = readApp
      .prepare(
        `SELECT t.task_id, t.workspace_key, t.workspace_path, t.workspace_identity, t.title,
                t.meta_json, t.created_at, t.updated_at,
                m.group_id AS group_id
           FROM tasks t
           LEFT JOIN task_group_members m
             ON m.workspace_key = t.workspace_key AND m.task_id = t.task_id
          WHERE t.deleted = 0`,
      )
      .all() as Array<Record<string, unknown>>;
    const taskMap = new Map<string, TaskRow>();
    const groupByTask = new Map<string, string>();
    for (const row of taskRows) {
      const task: TaskRow = {
        task_id: str(row.task_id),
        workspace_key: str(row.workspace_key),
        workspace_path: str(row.workspace_path),
        workspace_identity: nullableStr(row.workspace_identity),
        title: str(row.title),
        meta_json: str(row.meta_json),
        group_id: nullableStr(row.group_id),
        created_at: num(row.created_at),
        updated_at: num(row.updated_at),
      };
      if (!isManagedTask(task.task_id)) continue;
      taskMap.set(task.task_id, task);
      if (task.group_id) groupByTask.set(`${task.workspace_key}\u0000${task.task_id}`, task.group_id);
    }

    const sessions = new Map<string, SessionRow>();
    for (const row of readCli
      .prepare(
        `SELECT id, title, title_source, time_created, time_updated, time_title_updated, parent_id
           FROM session`,
      )
      .all() as Array<Record<string, unknown>>) {
      const session: SessionRow = {
        id: str(row.id),
        title: str(row.title),
        title_source: str(row.title_source),
        time_created: num(row.time_created),
        time_updated: num(row.time_updated),
        time_title_updated: row.time_title_updated == null ? null : num(row.time_title_updated),
        parent_id: nullableStr(row.parent_id),
      };
      if (isManagedTask(session.id)) sessions.set(session.id, session);
    }
    const candidates: Candidate[] = [];
    for (const task of taskMap.values()) {
      const session = sessions.get(task.task_id);
      if (!session) continue;
      // session_runtime_presence only tracks resident runtimes, not active turns;
      // sessions whose turn ended can stay resident for a long time. The idle
      // watermark is the gate so completed resident sessions are not skipped.
      if (now - session.time_updated < idleMs) continue;
      const custom =
        session.title_source === 'custom' && Boolean(session.title) && session.time_title_updated != null;
      if (!custom) {
        candidates.push({ task, session, revisit: false, retitle: false, baseline: 0 });
        continue;
      }
      const baseline = Math.max(
        session.time_title_updated ?? 0,
        state.reviewed[task.task_id]?.reviewed_at ?? 0,
      );
      const retitle = titleProblem(session.title) !== null;
      if (!retitle && session.time_updated <= baseline) continue;
      candidates.push({ task, session, revisit: true, retitle, baseline });
    }
    candidates.sort((a, b) => a.session.time_updated - b.session.time_updated);
    return { candidates, groups, groupByTask };
  }

  function messagesOf(
    readCli: Database,
    statement: StatementLike,
    sessionId: string,
  ): Array<{ role: string; text: string; time: number }> {
    const grouped = new Map<string, { role: string; texts: string[]; time: number }>();
    const order: string[] = [];
    for (const row of statement.all(sessionId) as Array<Record<string, unknown>>) {
      const mid = str(row.mid);
      const role = str(row.role) || 'assistant';
      const time = num(row.t);
      const part = parseJsonObject(row.pdata);
      const text = part ? str(part.text) : '';
      if (!mid || !text) continue;
      let entry = grouped.get(mid);
      if (!entry) {
        entry = { role, texts: [], time };
        grouped.set(mid, entry);
        order.push(mid);
      }
      entry.texts.push(text);
    }
    return order.map((mid) => {
      const entry = grouped.get(mid)!;
      return { role: entry.role, text: entry.texts.join(' '), time: entry.time };
    });
  }

  async function runOnceInternal(): Promise<CuratorSummary> {
    const summary: CuratorSummary = {
      scanned: 0,
      candidates: 0,
      chosen: 0,
      applied: 0,
      dryRun,
      skipped: '',
    };
    if (busy) {
      summary.skipped = 'busy';
      return summary;
    }
    const now = Date.now();
    if (now < nextAllowedAt) {
      summary.skipped = 'cooldown';
      return summary;
    }
    busy = true;
    let readApp: Database | undefined;
    let readCli: Database | undefined;
    try {
      const state = loadState(fs, stateFile);
      const recovered = await applyPending(state, now, 'recover');
      if (recovered.applied > 0) {
        summary.applied = recovered.applied;
        log(`recovered ${recovered.applied} pending choice(s)`);
      }
      readApp = viewDb();
      readCli = cliDbRead();
      const appReader = readApp;
      const scanResult = scan(readApp, readCli, state, now);
      summary.scanned = scanResult.groupByTask.size;
      const automationEntries: Array<{ prompt: string; title: string }> = (() => {
        try {
          return (
            appReader.prepare('SELECT prompt, title FROM automations').all() as Array<Record<string, unknown>>
          )
            .map((row) => ({ prompt: normalizePrompt(row.prompt), title: normalizePrompt(row.title) }))
            .filter((entry) => Boolean(entry.prompt));
        } catch {
          return [];
        }
      })();
      const automationPrompts = automationEntries.map((entry) => entry.prompt);
      const messageStmt = readCli.prepare(
        `SELECT m.id AS mid, m.time_created AS t,
                json_extract(m.data, '$.role') AS role, p.data AS pdata
           FROM part p JOIN message m ON m.id = p.message_id
          WHERE m.session_id = ?
            AND json_extract(p.data, '$.type') = 'text'
          ORDER BY m.time_created, p.time_created`,
      );
      const allowedGroups = new Map(scanResult.groups.map((group) => [group.group_id, group]));
      const digests: SessionDigest[] = [];
      const sessionByTask = new Map<string, Candidate>();
      let batchWorkspace: string | null = null;

      for (const candidate of scanResult.candidates) {
        if (sessionByTask.size >= batchSize) break;
        const workspaceId = `${candidate.task.workspace_key}\u0000${candidate.task.workspace_path}\u0000${candidate.task.workspace_identity ?? ''}`;
        if (batchWorkspace !== null && workspaceId !== batchWorkspace) continue;
        const messages = messagesOf(readCli, messageStmt, candidate.session.id);
        if (!messages.length) continue;
        const rawUsers = messages.filter((message) => message.role === 'user').map((message) => message.text);
        const automationPrompt = rawUsers.find((text) => isAutomationPrompt(text, automationPrompts));
        const assistantMessages = messages
          .filter((message) => message.role !== 'user')
          .map((message) => message.text);
        let users = messages
          .filter((message) => message.role === 'user')
          .map((message) => ({ text: stripNoise(message.text, automationPrompts), time: message.time }))
          .filter((message) => message.text);
        if (!users.length) {
          if (!automationPrompt || !assistantMessages.some((text) => text.trim())) continue;
          const automation = automationEntries.find((entry) =>
            isAutomationPrompt(automationPrompt, [entry.prompt]),
          );
          const label = clip(automation?.title || normalizePrompt(automationPrompt), 160);
          if (!label) continue;
          candidate.automationOnly = true;
          users = [{ text: `自动任务：${label}`, time: candidate.session.time_updated }];
        }
        const newUserMessages = users.filter((message) => message.time > candidate.baseline);
        if (candidate.revisit && !candidate.retitle && !newUserMessages.length) continue;
        const parentGroup = candidate.session.parent_id
          ? (scanResult.groupByTask.get(
              `${candidate.task.workspace_key}\u0000${candidate.session.parent_id}`,
            ) ?? null)
          : null;
        const currentGroup =
          candidate.task.group_id && allowedGroups.has(candidate.task.group_id)
            ? candidate.task.group_id
            : null;
        const digest: SessionDigest = {
          id: candidate.task.task_id,
          current_title: candidate.session.title,
          current_group_id: currentGroup,
          revisit: candidate.revisit,
          retitle: candidate.retitle,
          first: clip(users[0]?.text ?? '', 400),
          last_user: clip(users.at(-1)?.text ?? '', 300),
          last_asst: clip(assistantMessages.at(-1) ?? '', 800),
          turns: { user: users.length, assistant: assistantMessages.length },
          created: formatTime(candidate.session.time_created),
          updated: formatTime(candidate.session.time_updated),
          ...(parentGroup ? { parent_group_id: parentGroup } : {}),
          ...(candidate.automationOnly ? { automation_only: true } : {}),
        };
        if (batchWorkspace === null) batchWorkspace = workspaceId;
        digests.push(digest);
        sessionByTask.set(candidate.task.task_id, candidate);
      }
      summary.candidates = digests.length;
      if (!digests.length) {
        summary.skipped = 'nothing pending';
        return summary;
      }
      const bridge = globalThis.__zcodePatchesSessionCuratorGen;
      if (!bridge) {
        summary.skipped = 'host generator bridge missing';
        log('host generator bridge missing');
        return summary;
      }
      const firstTask = sessionByTask.get(digests[0]!.id)!.task;
      const fromTask = deriveModelFromTask(firstTask);
      const boundProviderId = value('session-curator.providerId', '').trim();
      const boundModelId = value('session-curator.modelId', '').trim();
      const boundReasoningLevel = value('session-curator.reasoningLevel', '').trim();
      const selection =
        boundProviderId && boundModelId
          ? { providerId: boundProviderId, modelId: boundModelId }
          : fromTask
            ? { providerId: fromTask.providerId, modelId: fromTask.modelId }
            : null;
      if (!selection) {
        summary.skipped = 'model not bound';
        if (!unboundLogged) {
          unboundLogged = true;
          log(
            'model not bound: set session-curator.providerId and session-curator.modelId, or use a task that stores its model',
          );
        }
        return summary;
      }
      const taskMatchesSelection =
        fromTask !== null &&
        fromTask.providerId === selection.providerId &&
        fromTask.modelId === selection.modelId;
      const reasoningLevel =
        boundReasoningLevel ||
        (taskMatchesSelection ? fromTask.reasoningLevel : '') ||
        lookupThoughtLevel(readApp, selection.providerId, selection.modelId);
      const effectiveSelection: {
        providerId: string;
        modelId: string;
        options?: { reasoningLevel: string };
      } = reasoningLevel ? { ...selection, options: { reasoningLevel } } : selection;
      const choices: CuratorChoice[] = [];
      let remaining: SessionDigest[] = digests;
      let lastRejected: string[] = [];
      let attempt = 0;
      while (remaining.length && attempt < 2) {
        attempt += 1;
        const feedback =
          attempt > 1 && lastRejected.length
            ? `\n\n上一次输出未通过校验，请修正以下问题（标题整句显示宽度必须为 20–22 半角，去掉多余修饰）：\n${lastRejected.slice(0, 8).join('\n')}`
            : '';
        const prompt = `${buildSystemPrompt()}\n${buildUserPrompt(remaining, scanResult.groups)}${feedback}`;
        const modelResult = await timeoutAfter(
          90_000,
          bridge.service.options.textGenerator.generateText({
            workspacePath: firstTask.workspace_path,
            ...(firstTask.workspace_identity ? { workspaceIdentity: firstTask.workspace_identity } : {}),
            selection: effectiveSelection,
            prompt,
            // Host binds the auxiliary option defaults (maxOutputTokens/reasoningLevel) only for
            // its known auxiliary sources; a model that defines reasoningLevel needs it passed here.
            querySource: 'git_commit_message',
          }),
        );
        const responseText = typeof modelResult?.text === 'string' ? modelResult.text : '';
        const parsed = parseModelOutput(
          responseText,
          remaining.map((digest) => digest.id),
          scanResult.groups,
        );
        if (parsed.rejected.length)
          log(
            `attempt ${attempt} rejected ${parsed.rejected.length} item(s): ${parsed.rejected.slice(0, 2).join(' | ')}`,
          );
        choices.push(...parsed.choices);
        const chosenIds = new Set(parsed.choices.map((choice) => choice.id));
        const missingIds = remaining
          .map((digest) => digest.id)
          .filter((id) => !chosenIds.has(id) && !parsed.rejected.some((reason) => reason.includes(id)));
        const feedbackItems = [...parsed.rejected, ...missingIds.map((id) => `${id}: 未返回有效条目`)];
        lastRejected = feedbackItems;
        remaining = remaining.filter((digest) => !chosenIds.has(digest.id));
        if (!remaining.length || !feedbackItems.length) break;
      }
      summary.chosen = choices.length;
      if (!choices.length) {
        summary.skipped = 'model returned no valid choices';
        log(summary.skipped);
        return summary;
      }
      if (dryRun) {
        summary.skipped = 'dry run';
        log(`dry-run chosen=${choices.length}`);
        return summary;
      }
      const applied = await applyChoices(choices, sessionByTask, scanResult.groups, state);
      summary.applied += applied;
      if (applied > 0) log(`applied ${applied} of ${summary.candidates} candidate(s)`);
      return summary;
    } catch (error) {
      summary.skipped = error instanceof Error ? error.message : String(error);
      log(`run failed: ${summary.skipped}`);
      return summary;
    } finally {
      try {
        readApp?.close();
      } catch {
        // Closing a read handle cannot lose data.
      }
      try {
        readCli?.close();
      } catch {
        // Same.
      }
      busy = false;
      nextAllowedAt = Date.now() + minIntervalMs;
    }
  }

  async function applyPending(
    state: ReviewState,
    now: number,
    reason: 'recover' | 'apply',
  ): Promise<{ applied: number; skipped: number }> {
    const pending = state.pending;
    if (!pending || !pending.choices.length) return { applied: 0, skipped: 0 };
    const appWrite = writeDb(appDb);
    const cliWrite = writeDb(cliDb);
    let applied = 0;
    let skipped = 0;
    const touched = new Set<string>();
    let cliCommitted = false;
    let appCommitted = false;
    try {
      runSql(appWrite, 'BEGIN IMMEDIATE');
      runSql(cliWrite, 'BEGIN IMMEDIATE');
      try {
        const allowed = new Set(
          (
            appWrite.prepare('SELECT group_id, title FROM task_groups').all() as Array<
              Record<string, unknown>
            >
          )
            .map((row) => str(row.group_id))
            .filter((id) => id && id !== CRON_GROUP_ID),
        );
        const getTask = appWrite.prepare(
          `SELECT t.workspace_key, t.workspace_path, t.workspace_identity, t.title, t.meta_json,
                  m.group_id AS group_id
             FROM tasks t
             LEFT JOIN task_group_members m
               ON m.workspace_key = t.workspace_key AND m.task_id = t.task_id
            WHERE t.workspace_key = ? AND t.task_id = ? AND t.deleted = 0`,
        );
        const getSession = cliWrite.prepare(
          'SELECT title, title_source, time_updated FROM session WHERE id = ?',
        );
        const updateTask = appWrite.prepare(
          `UPDATE tasks
              SET title = ?, title_overridden = 1,
                  cli_title = ?, cli_title_source = 'custom',
                  handoff_pending = handoff_pending & ~2,
                  meta_json = ?
            WHERE workspace_key = ? AND task_id = ?`,
        );
        const upsertMember = appWrite.prepare(
          `INSERT INTO task_group_members
             (group_id, workspace_key, workspace_path, workspace_identity, task_id,
              sort_order, added_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_key, task_id) DO UPDATE SET
             group_id = excluded.group_id,
             sort_order = excluded.sort_order,
             updated_at = excluded.updated_at`,
        );
        const upsertBootstrap = appWrite.prepare(
          `INSERT INTO task_group_workspace_bootstraps (workspace_key, group_id, created_at, updated_at)
           VALUES (?, NULL, ?, ?)
           ON CONFLICT(workspace_key) DO UPDATE SET updated_at = excluded.updated_at`,
        );
        const clearNodeOrder = appWrite.prepare(
          "DELETE FROM task_group_view_node_orders WHERE node_type = 'task' AND node_key = ?",
        );
        const updateTitle = cliWrite.prepare(
          "UPDATE session SET title = ?, title_source = 'custom', time_title_updated = ? WHERE id = ?",
        );
        const getSessionTime = cliWrite.prepare('SELECT time_updated FROM session WHERE id = ?');
        const listMembers = appWrite.prepare(
          'SELECT task_id FROM task_group_members WHERE group_id = ? AND workspace_key = ?',
        );
        const updateOrder = appWrite.prepare(
          'UPDATE task_group_members SET sort_order = ?, updated_at = ? WHERE workspace_key = ? AND task_id = ?',
        );

        for (const choice of pending.choices) {
          const task = getTask.get(choice.workspace_key, choice.id) as Record<string, unknown> | undefined;
          const taskGroup = nullableStr(task?.group_id);
          const keepCronGroup = choice.group_id === CRON_GROUP_ID && taskGroup === CRON_GROUP_ID;
          if (!allowed.has(choice.group_id) && !keepCronGroup) {
            skipped += 1;
            continue;
          }
          if (!task) {
            skipped += 1;
            if (reason === 'recover') log(`skipped missing task: ${choice.id}`);
            continue;
          }
          const session = getSession.get(choice.id) as Record<string, unknown> | undefined;
          if (!session) {
            skipped += 1;
            if (reason === 'recover') log(`skipped missing session: ${choice.id}`);
            continue;
          }
          const currentTitle = str(session.title);
          const currentSource = str(session.title_source);
          const currentTime = num(session.time_updated);
          const taskTitle = str(task.title);
          const titleApplied = currentTitle === choice.title && currentSource === 'custom';
          const taskApplied = taskTitle === choice.title && taskGroup === choice.group_id;
          const sessionUnchanged =
            currentTitle === choice.base_title &&
            currentSource === choice.base_title_source &&
            currentTime === choice.base_time_updated;
          const taskUnchanged = taskTitle === choice.base_task_title && taskGroup === choice.base_group_id;
          if (!titleApplied && !sessionUnchanged) {
            skipped += 1;
            log(`skipped changed session: ${choice.id}`);
            continue;
          }
          if (!taskApplied && !taskUnchanged) {
            skipped += 1;
            log(`skipped changed task: ${choice.id}`);
            continue;
          }
          updateTask.run(
            choice.title,
            choice.title,
            metaWithTitle(str(task.meta_json), choice.title),
            str(task.workspace_key),
            choice.id,
          );
          if (!titleApplied) updateTitle.run(choice.title, choice.reviewed_at, choice.id);
          if (taskGroup !== choice.group_id) {
            upsertMember.run(
              choice.group_id,
              str(task.workspace_key),
              str(task.workspace_path),
              nullableStr(task.workspace_identity),
              choice.id,
              1000,
              now,
              now,
              now,
            );
            touched.add(`${str(task.workspace_key)}\u0000${choice.group_id}`);
          }
          upsertBootstrap.run(str(task.workspace_key), now, now);
          clearNodeOrder.run(JSON.stringify([str(task.workspace_key), choice.id]));
          state.reviewed[choice.id] = { reviewed_at: choice.reviewed_at, title: choice.title };
          applied += 1;
        }

        for (const bucket of touched) {
          const [workspaceKey = '', groupId = ''] = bucket.split('\u0000');
          const members = listMembers.all(groupId, workspaceKey) as Array<Record<string, unknown>>;
          const order = members
            .map((row) => {
              const taskId = str(row.task_id);
              const sessionRow = getSessionTime.get(taskId) as Record<string, unknown> | undefined;
              return { taskId, time: num(sessionRow?.time_updated) };
            })
            .sort((a, b) => b.time - a.time || a.taskId.localeCompare(b.taskId));
          order.forEach((member, index) => {
            updateOrder.run((index + 1) * 1000, now, workspaceKey, member.taskId);
          });
        }
        runSql(cliWrite, 'COMMIT');
        cliCommitted = true;
        runSql(appWrite, 'COMMIT');
        appCommitted = true;
      } catch (error) {
        if (!cliCommitted) {
          try {
            runSql(cliWrite, 'ROLLBACK');
          } catch {
            // already rolled back
          }
        }
        if (!appCommitted) {
          try {
            runSql(appWrite, 'ROLLBACK');
          } catch {
            // already rolled back
          }
        }
        log(`${reason} failed; pending kept: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
      state.pending = undefined;
      if (!saveState(fs, path, stateFile, state)) log('review state is not writable');
    } finally {
      try {
        appWrite.close();
      } catch {
        // Closing a write handle after commit is safe.
      }
      try {
        cliWrite.close();
      } catch {
        // Same.
      }
    }
    if (applied > 0) {
      // Ask db-watch to re-read both databases and re-emit the list-changed event.
      try {
        const watch = globalThis.__zcodePatchesDbWatch as
          { refreshAll?: () => Promise<number> | number } | undefined;
        if (watch?.refreshAll) await Promise.resolve(watch.refreshAll());
      } catch {
        // db-watch may be disabled; the mtime fallback below still wakes its poller.
      }
      for (const file of [appDb, cliDb]) {
        try {
          const stamp = new Date();
          fs.utimesSync(file, stamp, stamp);
        } catch {
          // A missing database file has nothing to touch.
        }
      }
    }
    return { applied, skipped };
  }

  async function applyChoices(
    choices: CuratorChoice[],
    sessionByTask: Map<string, Candidate>,
    groups: readonly GroupInfo[],
    state: ReviewState,
  ): Promise<number> {
    const allowed = new Set(groups.map((group) => group.group_id));
    const now = Date.now();
    const pendingChoices: PendingChoice[] = [];
    for (const choice of choices) {
      const candidate = sessionByTask.get(choice.id);
      if (!candidate) continue;
      const task = candidate.task;
      const keepCronGroup = candidate.automationOnly === true && task.group_id === CRON_GROUP_ID;
      const groupId = keepCronGroup ? CRON_GROUP_ID : choice.group_id;
      if (!keepCronGroup && !allowed.has(groupId)) continue;
      pendingChoices.push({
        id: task.task_id,
        title: choice.title,
        group_id: groupId,
        workspace_key: task.workspace_key,
        base_title: candidate.session.title,
        base_title_source: candidate.session.title_source,
        base_time_updated: candidate.session.time_updated,
        base_task_title: task.title,
        base_group_id: task.group_id,
        reviewed_at: Math.max(candidate.session.time_updated, candidate.baseline ?? 0, now),
      });
    }
    if (!pendingChoices.length) return 0;
    state.pending = { started_at: now, choices: pendingChoices };
    if (!saveState(fs, path, stateFile, state)) {
      log('review state is not writable; apply aborted');
      state.pending = undefined;
      return 0;
    }
    const result = await applyPending(state, Date.now(), 'apply');
    return result.applied;
  }

  function schedule(): void {
    if (stopped) return;
    if (debounce !== undefined) clearTimeout(debounce);
    const waitMs = Math.max(debounceMs, Math.max(0, nextAllowedAt - Date.now()));
    debounce = setTimeout(() => {
      debounce = undefined;
      void runOnceInternal();
    }, waitMs);
    (debounce as unknown as { unref?: () => void }).unref?.();
  }

  function ensureWatchers(): void {
    if (stopped) return;
    const specs = [
      { dir: path.join(dataDir, 'v2'), names: ['tasks-index.sqlite', 'tasks-index.sqlite-wal'] },
      {
        dir: path.join(dataDir, 'cli', 'db'),
        names: ['db.sqlite', 'db.sqlite-wal', 'db.sqlite-shm'],
      },
    ];
    specs.forEach((spec, index) => {
      if (watched.has(index) || !fs.existsSync(spec.dir)) return;
      try {
        const watcher = fs.watch(spec.dir, { persistent: false }, (_event, filename) => {
          if (filename === null || filename === undefined) {
            schedule();
            return;
          }
          const name = String(filename);
          if (spec.names.some((candidate) => name.includes(candidate))) schedule();
        });
        watcher.on('error', () => {
          try {
            watcher.close();
          } catch {
            // already closed
          }
          watched.delete(index);
          scheduleRetry();
        });
        watchers.push(watcher);
        watched.add(index);
      } catch {
        scheduleRetry();
      }
    });
  }

  function scheduleRetry(): void {
    if (stopped || retry !== undefined || watched.size === 2) return;
    retry = setTimeout(() => {
      retry = undefined;
      ensureWatchers();
    }, 5000);
    (retry as unknown as { unref?: () => void }).unref?.();
  }

  const fallback = setInterval(() => void runOnceInternal(), pollMs);
  (fallback as unknown as { unref?: () => void }).unref?.();
  const initial = setTimeout(() => void runOnceInternal(), 3000);
  (initial as unknown as { unref?: () => void }).unref?.();

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (debounce !== undefined) clearTimeout(debounce);
    if (retry !== undefined) clearTimeout(retry);
    clearInterval(fallback);
    clearTimeout(initial);
    for (const watcher of watchers) {
      try {
        watcher.close();
      } catch {
        // already closed
      }
    }
    watchers.length = 0;
    watched.clear();
    if (globalThis.__zcodePatchesSessionCurator === api) {
      globalThis.__zcodePatchesSessionCurator = undefined;
    }
  }

  const api: SessionCuratorApi = {
    runOnce: runOnceInternal,
    stop,
  };
  const previous = globalThis.__zcodePatchesSessionCurator;
  if (typeof previous?.stop === 'function') previous.stop();
  globalThis.__zcodePatchesSessionCurator = api;
  ensureWatchers();
  log(`watching ${dataDir} batch=${batchSize} idle=${idleMs / 1000}s dryRun=${String(dryRun)}`);
  return api;
}
