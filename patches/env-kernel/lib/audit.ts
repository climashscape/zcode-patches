import { isValidDate, type EnvPaths } from './paths.js';
import { ensureDirectory, readText, writeFileAtomic, type EnvFs } from './store.js';
import {
  EnvError,
  isPlainObject,
  toEnvError,
  type AuditAppendResult,
  type AuditEntry,
  type AuditEntryInput,
  type AuditListingResult,
  type AuditOutcome,
} from './types.js';

const ALLOWED_FIELDS = new Set(['ts', 'sessionId', 'capabilityId', 'appId', 'action', 'target', 'outcome']);
const OUTCOMES: ReadonlySet<string> = new Set<AuditOutcome>(['ok', 'error', 'denied']);
const FIELD_LIMITS: Record<string, number> = {
  ts: 64,
  sessionId: 256,
  capabilityId: 128,
  appId: 128,
  action: 128,
  target: 512,
};

function validateOptionalText(
  source: Record<string, unknown>,
  key: string,
  issues: string[],
): string | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0) {
    issues.push(`${key}: must be a non-empty string`);
    return undefined;
  }
  const limit = FIELD_LIMITS[key] ?? 256;
  if (value.length > limit) {
    issues.push(`${key}: exceeds ${limit} characters`);
    return undefined;
  }
  if (value.includes('\0')) {
    issues.push(`${key}: contains NUL`);
    return undefined;
  }
  return value;
}

function normalizeAuditInput(input: AuditEntryInput, now: () => Date, paths: EnvPaths): AuditEntry {
  if (!isPlainObject(input)) throw new EnvError('invalid-audit-entry', 'audit entry must be an object');
  const issues: string[] = [];
  for (const key of Object.keys(input)) {
    if (!ALLOWED_FIELDS.has(key)) issues.push(`unknown field "${key}"`);
  }
  const action = input.action;
  if (typeof action !== 'string' || action.length === 0) {
    issues.push('action: must be a non-empty string');
  } else if (action.length > (FIELD_LIMITS.action ?? 128)) {
    issues.push(`action: exceeds ${FIELD_LIMITS.action ?? 128} characters`);
  }
  if (typeof input.outcome !== 'string' || !OUTCOMES.has(input.outcome)) {
    issues.push('outcome: must be ok, error or denied');
  }
  const ts = input.ts === undefined ? now().toISOString() : input.ts;
  if (typeof ts !== 'string' || ts.length > (FIELD_LIMITS.ts ?? 64)) {
    issues.push('ts: must be a short ISO timestamp string');
  } else if (!isValidDate(ts.slice(0, 10)) || Number.isNaN(new Date(ts).getTime())) {
    issues.push('ts: must be a valid timestamp');
  } else {
    try {
      paths.auditFile(ts.slice(0, 10));
    } catch (error) {
      issues.push(`ts: ${toEnvError(error).message}`);
    }
  }
  const sessionId = validateOptionalText(input, 'sessionId', issues);
  const capabilityId = validateOptionalText(input, 'capabilityId', issues);
  const appId = validateOptionalText(input, 'appId', issues);
  const target = validateOptionalText(input, 'target', issues);
  if (issues.length > 0) {
    throw new EnvError('invalid-audit-entry', issues.join('; '));
  }
  const entry: AuditEntry = {
    ts,
    action,
    outcome: input.outcome,
  };
  if (sessionId !== undefined) entry.sessionId = sessionId;
  if (capabilityId !== undefined) entry.capabilityId = capabilityId;
  if (appId !== undefined) entry.appId = appId;
  if (target !== undefined) entry.target = target;
  return entry;
}

function appendLine(fs: EnvFs, file: string, line: string): void {
  ensureDirectory(fs, file.slice(0, file.lastIndexOf('/')), 0o700);
  try {
    if (fs.appendFileSync) {
      fs.appendFileSync(file, line, { mode: 0o600 });
    } else {
      const previous = fs.existsSync(file) ? readText(fs, file) : '';
      writeFileAtomic(fs, file, `${previous}${line}`, 0o600);
    }
    if (fs.chmodSync) fs.chmodSync(file, 0o600);
  } catch (error) {
    if (error instanceof EnvError) throw error;
    throw new EnvError('io-error', `append audit log ${file}: ${toEnvError(error).message}`);
  }
}

function parseAuditLine(line: string): AuditEntry | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
  if (!isPlainObject(parsed)) return undefined;
  if (typeof parsed.ts !== 'string' || typeof parsed.action !== 'string') return undefined;
  if (typeof parsed.outcome !== 'string' || !OUTCOMES.has(parsed.outcome)) return undefined;
  const entry: AuditEntry = {
    ts: parsed.ts,
    action: parsed.action,
    outcome: parsed.outcome as AuditOutcome,
  };
  if (typeof parsed.sessionId === 'string') entry.sessionId = parsed.sessionId;
  if (typeof parsed.capabilityId === 'string') entry.capabilityId = parsed.capabilityId;
  if (typeof parsed.appId === 'string') entry.appId = parsed.appId;
  if (typeof parsed.target === 'string') entry.target = parsed.target;
  return entry;
}

export interface AuditListOptions {
  date?: string;
  limit?: number;
}

export interface AuditLog {
  append(input: AuditEntryInput): AuditAppendResult;
  list(options?: AuditListOptions): AuditListingResult;
}

export interface CreateAuditLogOptions {
  fs: EnvFs;
  paths: EnvPaths;
  now?: () => Date;
}

export function createAuditLog(options: CreateAuditLogOptions): AuditLog {
  const { fs, paths } = options;
  const now = options.now ?? (() => new Date());

  return {
    append(input) {
      try {
        const entry = normalizeAuditInput(input, now, paths);
        const file = paths.auditFile(entry.ts.slice(0, 10));
        appendLine(fs, file, `${JSON.stringify(entry)}\n`);
        return { ok: true, entry, file };
      } catch (error) {
        const failure = toEnvError(error);
        return { ok: false, code: failure.code, message: failure.message };
      }
    },

    list(listOptions = {}) {
      try {
        if (!isPlainObject(listOptions)) {
          return { ok: false, code: 'invalid-params', message: 'audit list options must be an object' };
        }
        const limit = listOptions.limit ?? 1000;
        if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 5000) {
          return {
            ok: false,
            code: 'invalid-params',
            message: 'limit must be an integer between 1 and 5000',
          };
        }
        let files: string[];
        if (listOptions.date !== undefined) {
          if (!isValidDate(listOptions.date)) {
            return { ok: false, code: 'invalid-params', message: 'date must be YYYY-MM-DD' };
          }
          const file = paths.auditFile(listOptions.date);
          files = fs.existsSync(file) ? [file] : [];
        } else {
          if (!fs.existsSync(paths.auditDir)) return { ok: true, entries: [] };
          let names: string[];
          try {
            names = fs.readdirSync(paths.auditDir);
          } catch (error) {
            throw new EnvError('io-error', `read ${paths.auditDir}: ${toEnvError(error).message}`);
          }
          files = names
            .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && isValidDate(name.slice(0, 10)))
            .sort()
            .map((name) => paths.auditFile(name.slice(0, 10)));
        }
        const entries: AuditEntry[] = [];
        for (const file of files) {
          if (!fs.existsSync(file)) continue;
          const text = readText(fs, file);
          for (const line of text.split('\n')) {
            if (line.trim().length === 0) continue;
            const entry = parseAuditLine(line);
            if (entry) entries.push(entry);
          }
        }
        return { ok: true, entries: entries.slice(-limit) };
      } catch (error) {
        const failure = toEnvError(error);
        return { ok: false, code: failure.code, message: failure.message };
      }
    },
  };
}
