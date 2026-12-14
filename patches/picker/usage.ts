import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync as DatabaseSyncClass } from 'node:sqlite';

/** Counts keyed by `<kind>:<identifier>`; no session text ever leaves this module. */
export type UsageCounts = Record<string, number>;

export interface UsageOptions {
  /** Explicit database file; wins over every environment variable. */
  databasePath?: string;
  env?: Record<string, string | undefined>;
  home?: string;
}

type DatabaseConstructor = typeof DatabaseSyncClass;
type Database = InstanceType<DatabaseConstructor>;

const DATABASE_RELATIVE = ['cli', 'db', 'db.sqlite'] as const;
const COMMAND_PATTERN = /^\/([a-z][a-z0-9_-]{1,30})(?:[ \n]|$)/;
const SKILL_SQL = `select json_extract(data, '$.state.input.skill') as skill, count(*) as count
from part
where json_extract(data, '$.type') = 'tool' and json_extract(data, '$.tool') = 'Skill'
group by skill`;
const COMMAND_SQL = `select substr(json_extract(p.data, '$.text'), 1, 80) as text
from part p join message m on m.id = p.message_id
where json_extract(p.data, '$.type') = 'text'
  and json_extract(m.data, '$.role') = 'user'
  and substr(json_extract(p.data, '$.text'), 1, 1) = '/'`;

let loaded: DatabaseConstructor | null | undefined;

/**
 * `node:sqlite` landed in Node 22.5 behind a flag and stopped needing it in
 * later releases. Load it on demand so an older build machine degrades to an
 * empty frequency table instead of failing to import the whole unit.
 */
function databaseConstructor(): DatabaseConstructor | undefined {
  if (loaded !== undefined) return loaded ?? undefined;
  try {
    const loader = createRequire(import.meta.url);
    loaded = (loader('node:sqlite') as { DatabaseSync: DatabaseConstructor }).DatabaseSync;
  } catch {
    loaded = null;
  }
  return loaded ?? undefined;
}

/** The database the client keeps its sessions in, by env override then the data directory convention. */
export function resolveUsageDatabase(options: UsageOptions = {}): string {
  if (options.databasePath) return options.databasePath;
  const env = options.env ?? process.env;
  const explicit = env.ZCODE_PICKER_DB?.trim();
  if (explicit) return explicit;
  const dataDir = env.ZCODE_DATA_DIR?.trim() || join(options.home ?? homedir(), '.zcode');
  return join(dataDir, ...DATABASE_RELATIVE);
}

/**
 * Open the session database without ever writing to it. A live client keeps a
 * WAL next to the file; `immutable=1` promises SQLite the file cannot change
 * and then reads torn pages from a moving WAL (observed as "database disk image
 * is malformed"), so it is only used when no WAL is present.
 */
function openReadOnly(path: string): Database | undefined {
  const Constructor = databaseConstructor();
  if (!Constructor) return undefined;
  const encoded = encodeURIComponent(path).replace(/%2F/g, '/');
  const live = existsSync(`${path}-wal`) || existsSync(`${path}-shm`);
  const uri = `file:${encoded}?mode=ro${live ? '' : '&immutable=1'}`;
  const database = new Constructor(uri, { readOnly: true });
  database.exec('pragma query_only = 1');
  return database;
}

function add(counts: UsageCounts, key: string, amount: number): void {
  if (!key || !Number.isFinite(amount) || amount <= 0) return;
  counts[key] = (counts[key] ?? 0) + Math.trunc(amount);
}

/**
 * Count Skill tool calls and slash-command tokens in the session database.
 * Only identifiers and numbers leave this function; message bodies are never
 * returned, logged or embedded in the build artifact.
 */
export function readSkillUsage(options: UsageOptions = {}): UsageCounts {
  const path = resolveUsageDatabase(options);
  if (!path || !existsSync(path)) return {};
  const counts: UsageCounts = {};
  let database: Database | undefined;
  try {
    database = openReadOnly(path);
  } catch {
    return counts;
  }
  if (!database) return counts;
  try {
    try {
      const rows = database.prepare(SKILL_SQL).all() as Array<{ skill?: unknown; count?: unknown }>;
      for (const row of rows) {
        if (typeof row.skill !== 'string') continue;
        const segment = row.skill.trim().split(':').pop()?.trim().toLowerCase();
        if (segment) add(counts, `skill:${segment}`, Number(row.count));
      }
    } catch {
      // A missing table means this client never wrote a session index; counts stay partial.
    }
    try {
      const rows = database.prepare(COMMAND_SQL).all() as Array<{ text?: unknown }>;
      for (const row of rows) {
        if (typeof row.text !== 'string') continue;
        const match = COMMAND_PATTERN.exec(row.text);
        if (match?.[1]) add(counts, `command:${match[1]}`, 1);
      }
    } catch {
      // Same as above: no message table, no command counts.
    }
  } finally {
    try {
      database.close();
    } catch {
      // Closing a read-only handle cannot lose data.
    }
  }
  return counts;
}
