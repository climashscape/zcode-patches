import { isStrictlyInside, normalizePath } from './paths.js';

export const SYNC_VERSION = 1 as const;
export const SYNC_FILE_NAME = 'git-session-scope.json';
export const SYNC_CHANNEL = 'zp:git-scope:sync';
export const MAX_SYNC_SESSIONS = 500;

export interface ScopeSyncState {
  version: 1;
  enabled: boolean;
  sessions: Record<string, string>;
}

export interface SessionDirectoriesLike {
  workspacePath: string;
  additionalDirectories?: string[];
  [key: string]: unknown;
}

function validSessionId(value: string): boolean {
  return value.length > 0 && value.length <= 200 && !value.includes('\0');
}

function absolutePath(value: string): string | null {
  const normalized = normalizePath(value);
  if (!normalized || !normalized.startsWith('/') || normalized.includes('\0')) return null;
  return normalized;
}

/** Validate the plain-JSON map the renderer sends through the preload bridge. */
export function parseScopeSyncState(value: unknown): ScopeSyncState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== SYNC_VERSION || typeof record.enabled !== 'boolean') return null;
  if (!record.sessions || typeof record.sessions !== 'object' || Array.isArray(record.sessions)) {
    return null;
  }
  const sessions: Record<string, string> = {};
  let count = 0;
  for (const [sessionId, rawRepo] of Object.entries(record.sessions as Record<string, unknown>)) {
    if (count >= MAX_SYNC_SESSIONS) break;
    if (!validSessionId(sessionId) || typeof rawRepo !== 'string') continue;
    const repo = absolutePath(rawRepo);
    if (!repo || repo === '/') continue;
    sessions[sessionId] = repo;
    count += 1;
  }
  return { version: SYNC_VERSION, enabled: record.enabled, sessions };
}

export function buildScopeSyncState(
  enabled: boolean,
  bindings: Record<string, unknown>,
  effective: (sessionId: string) => string | null,
): ScopeSyncState {
  const sessions: Record<string, string> = {};
  if (enabled) {
    let count = 0;
    for (const sessionId of Object.keys(bindings)) {
      if (count >= MAX_SYNC_SESSIONS) break;
      if (!validSessionId(sessionId)) continue;
      const repo = absolutePath(effective(sessionId) ?? '');
      if (!repo || repo === '/') continue;
      sessions[sessionId] = repo;
      count += 1;
    }
  }
  return { version: SYNC_VERSION, enabled, sessions };
}

/**
 * Add the session-bound nested repository to the directories a remote client
 * sees. Only strict children of the session workspace are accepted, and the
 * existing array is returned untouched when there is nothing new to add.
 */
export function mergeSessionRepo<T extends SessionDirectoriesLike>(
  directories: T,
  repoRoot: string | null | undefined,
  workspacePath: string | null | undefined,
): T {
  if (typeof repoRoot !== 'string' || typeof workspacePath !== 'string') return directories;
  const repo = absolutePath(repoRoot);
  const workspace = absolutePath(workspacePath);
  if (!repo || !workspace || !isStrictlyInside(workspace, repo)) return directories;
  const current = directories.workspacePath ? absolutePath(directories.workspacePath) : null;
  if (current === repo) return directories;
  const existing = Array.isArray(directories.additionalDirectories) ? directories.additionalDirectories : [];
  if (existing.some((entry) => typeof entry === 'string' && absolutePath(entry) === repo)) {
    return directories;
  }
  return { ...directories, additionalDirectories: [...existing, repo] };
}
