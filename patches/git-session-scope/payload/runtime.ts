import {
  extractToolPaths,
  isInside,
  isStrictlyInside,
  normalizePath,
  repoForToolPath,
  repoLabel,
  reposInCommand,
  scanNestedRepositories,
  toolFamily,
  type ReaddirEntry,
} from './paths.js';
import { buildScopeSyncState, type ScopeSyncState } from './sync.js';

export interface WorkspaceTaskMeta {
  taskId: string;
  workspacePath?: string;
  workspaceIdentity?: string;
  worktreeRoot?: string | null;
}

export interface WorkspaceStateLike {
  activeTaskId?: string | null;
  draftFocusVersion?: number;
  draftWorktree?: unknown;
  taskListCache?: WorkspaceTaskMeta[] | null;
  optimisticTaskListByTaskId?: Record<string, WorkspaceTaskMeta>;
  [key: string]: unknown;
}

export interface StoreStateLike {
  workspaces?: Record<string, WorkspaceStateLike>;
  baseServices?: { fileService?: FileServiceLike } | null;
  [key: string]: unknown;
}

export interface StoreLike {
  getState(): StoreStateLike;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface FileServiceLike {
  readdir(args: { path: string; includeHidden?: boolean }): Promise<ReaddirEntry[]>;
}

export type ServicesLike = {
  gitService?: Record<string, unknown>;
  fileService?: FileServiceLike;
  [key: string]: unknown;
};

export interface SessionTouch {
  repoRoot: string;
  at: number;
  seq: number;
}

export interface SessionState {
  initialRepoRoot: string | null;
  manualRepoRoot: string | null;
  auxHint: string | null;
  touched: SessionTouch[];
  updatedAt: number;
}

export interface SessionView {
  effective: string | null;
  manual: string | null;
  locked: boolean;
  latest: string | null;
  touched: SessionTouch[];
  initialRepo: string | null;
  auxHint: string | null;
}

export interface TaskWorkspaceInfo {
  workspacePath: string;
  workspaceIdentity?: string;
  worktreeRoot?: string | null;
}

export interface ToolRowLike {
  rowId?: number;
  kind?: string;
  toolCallId?: string;
  toolId?: string;
  toolName?: string;
  title?: string;
  status?: string;
  input?: unknown;
  inputText?: string;
  output?: { text?: string } | string | null;
  startedAt?: number;
  endedAt?: number;
}

interface PendingObservation {
  kind: 'write' | 'aux';
  sessionId: string;
  workspacePath: string;
  workspaceIdentity?: string;
  callId?: string;
  paths?: string[];
  command?: string;
}

interface DiscoveryEntry {
  repos: string[];
  at: number;
  loading?: Promise<string[]>;
}

interface PersistedShape {
  version: 1;
  bindings: Record<string, SessionState>;
  repos: Record<string, { repos: string[]; at: number }>;
}

const STORAGE_KEY = 'zcode-patches:git-session-scope:v1';
const SCAN_TTL_MS = 10 * 60_000;
const MAX_BINDINGS = 400;
const KEEP_BINDINGS = 300;
const MAX_TOUCHED = 30;
const MAX_PENDING = 1000;

function finalSuccess(status: unknown): status is string {
  if (typeof status !== 'string') return false;
  const value = status.toLowerCase();
  return (
    value === 'success' ||
    value === 'completed' ||
    value === 'done' ||
    value === 'ok' ||
    value === 'succeeded'
  );
}

function sessionStateOf(now: number): SessionState {
  return {
    initialRepoRoot: null,
    manualRepoRoot: null,
    auxHint: null,
    touched: [],
    updatedAt: now,
  };
}

function parsePersisted(raw: string | null): PersistedShape {
  const empty: PersistedShape = { version: 1, bindings: {}, repos: {} };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedShape>;
    if (!parsed || typeof parsed !== 'object') return empty;
    const bindings: Record<string, SessionState> = {};
    for (const [key, value] of Object.entries(parsed.bindings ?? {})) {
      if (!value || typeof value !== 'object') continue;
      const candidate = value as Partial<SessionState>;
      const touched = Array.isArray(candidate.touched)
        ? candidate.touched
            .filter(
              (item): item is SessionTouch =>
                typeof item === 'object' && item !== null && typeof item.repoRoot === 'string',
            )
            .map((item) => ({
              repoRoot: normalizePath(item.repoRoot),
              at: Number.isFinite(item.at) ? item.at : 0,
              seq: Number.isFinite(item.seq) ? item.seq : 0,
            }))
            .filter((item) => item.repoRoot)
        : [];
      bindings[key] = {
        initialRepoRoot:
          typeof candidate.initialRepoRoot === 'string' && candidate.initialRepoRoot
            ? normalizePath(candidate.initialRepoRoot)
            : null,
        manualRepoRoot:
          typeof candidate.manualRepoRoot === 'string' && candidate.manualRepoRoot
            ? normalizePath(candidate.manualRepoRoot)
            : null,
        auxHint:
          typeof candidate.auxHint === 'string' && candidate.auxHint
            ? normalizePath(candidate.auxHint)
            : null,
        touched,
        updatedAt: Number.isFinite(candidate.updatedAt) ? (candidate.updatedAt as number) : 0,
      };
    }
    const repos: Record<string, { repos: string[]; at: number }> = {};
    for (const [key, value] of Object.entries(parsed.repos ?? {})) {
      if (!value || typeof value !== 'object') continue;
      const candidate = value as { repos?: unknown; at?: unknown };
      if (!Array.isArray(candidate.repos)) continue;
      repos[normalizePath(key)] = {
        repos: candidate.repos
          .filter((item): item is string => typeof item === 'string')
          .map((item) => normalizePath(item))
          .filter(Boolean),
        at: Number.isFinite(candidate.at) ? (candidate.at as number) : 0,
      };
    }
    return { version: 1, bindings, repos };
  } catch {
    return empty;
  }
}

/** Runtime state for per-session repository focus, draft selection, discovery and git request remapping. */
export class GitScopeRuntime {
  readonly store: StoreLike;
  private readonly isEnabled: () => boolean;
  private readonly getFileService: () => FileServiceLike | undefined;
  private readonly storage: StorageLike | null;
  private readonly sync: ((state: ScopeSyncState) => void) | undefined;
  private readonly now: () => number;
  readonly scanTtlMs: number;
  private lastSyncJson = '';

  private bindings: Record<string, SessionState> = {};
  private persistedRepos: Record<string, { repos: string[]; at: number }> = {};
  private readonly discovery = new Map<string, DiscoveryEntry>();
  private readonly drafts = new Map<
    string,
    { workspacePath: string; workspaceIdentity?: string; focusVersion: number; repoRoot: string | null }
  >();
  private readonly sessionWorkspaces = new Map<string, TaskWorkspaceInfo>();
  private readonly trackedRows = new Map<string, Map<number, ToolRowLike>>();
  private readonly creditedWrites = new Map<string, Set<string>>();
  private readonly pending = new Map<string, PendingObservation[]>();
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private readonly wrappedServices = new WeakMap<object, ServicesLike>();
  private readonly worktreeRoots = new Map<string, string>();
  private baseServices: ServicesLike | null = null;
  private revision = 0;
  private seq = 0;
  private lastActiveTaskId: string | null | undefined = undefined;
  private lastActiveWorktreeRoot: string | null = null;

  constructor(options: {
    store: StoreLike;
    isEnabled: () => boolean;
    getFileService?: () => FileServiceLike | undefined;
    storage?: StorageLike | null;
    sync?: (state: ScopeSyncState) => void;
    now?: () => number;
    scanTtlMs?: number;
  }) {
    this.store = options.store;
    this.isEnabled = options.isEnabled;
    this.getFileService =
      options.getFileService ??
      (() => this.baseServices?.fileService ?? this.store.getState().baseServices?.fileService);
    this.storage = options.storage ?? null;
    this.sync = options.sync;
    this.now = options.now ?? (() => Date.now());
    this.scanTtlMs = options.scanTtlMs ?? SCAN_TTL_MS;
    this.load();
    this.emitSync();
  }

  private load(): void {
    if (!this.storage) return;
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
    const parsed = parsePersisted(raw);
    this.bindings = parsed.bindings;
    this.persistedRepos = parsed.repos;
    for (const state of Object.values(this.bindings)) {
      for (const touch of state.touched) this.seq = Math.max(this.seq, touch.seq);
    }
  }

  private save(): void {
    if (this.storage) {
      try {
        const keys = Object.keys(this.bindings);
        if (keys.length > MAX_BINDINGS) {
          const ordered = keys
            .map((key) => ({ key, updatedAt: this.bindings[key]!.updatedAt }))
            .sort((a, b) => b.updatedAt - a.updatedAt);
          for (const drop of ordered.slice(KEEP_BINDINGS)) delete this.bindings[drop.key];
        }
        const payload: PersistedShape = {
          version: 1,
          bindings: this.bindings,
          repos: this.persistedRepos,
        };
        this.storage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Storage can be unavailable or full; the in-memory state still works.
      }
    }
    this.emitSync();
  }

  /** Publish the effective repo map so host/remote Git requests see the same session binding. */
  private emitSync(): void {
    if (!this.sync) return;
    const state = buildScopeSyncState(this.isEnabled(), this.bindings, (sessionId) =>
      this.effectiveRepo(sessionId),
    );
    const serialized = JSON.stringify(state);
    if (serialized === this.lastSyncJson) return;
    this.lastSyncJson = serialized;
    try {
      this.sync(state);
    } catch {
      // A missing bridge must not break the local binding.
    }
  }

  getRevision(): number {
    return this.revision;
  }

  /** Re-run dependent Git views after an external switch or settings change. */
  refresh(): void {
    this.emitSync();
    this.notify();
  }

  isEnabledNow(): boolean {
    return this.isEnabled();
  }

  isDraftActive(workspacePath: string, identity?: string): boolean {
    if (!this.isEnabled()) return false;
    const ws = normalizePath(workspacePath);
    const state = this.workspaceState(ws, identity);
    return Boolean(state) && (state!.activeTaskId === null || state!.activeTaskId === undefined);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.revision += 1;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A listener tearing down must not take the scope runtime down.
      }
    }
  }

  private workspaceState(workspacePath: string, identity?: string): WorkspaceStateLike | undefined {
    const ws = normalizePath(workspacePath);
    const state = this.store.getState();
    const workspaces = state.workspaces ?? {};
    const key = identity?.trim() || ws;
    if (workspaces[key]) return workspaces[key];
    if (workspaces[ws]) return workspaces[ws];
    return undefined;
  }

  private draftKey(workspacePath: string, identity?: string): string {
    return identity?.trim() || normalizePath(workspacePath);
  }

  private draftEntry(workspacePath: string, identity?: string) {
    const ws = normalizePath(workspacePath);
    const key = this.draftKey(ws, identity);
    let entry = this.drafts.get(key);
    if (!entry) {
      for (const candidate of this.drafts.values()) {
        if (candidate.workspacePath === ws) {
          entry = candidate;
          break;
        }
      }
    }
    if (!entry) return null;
    const state = this.workspaceState(ws, identity);
    const focus = typeof state?.draftFocusVersion === 'number' ? state.draftFocusVersion : 0;
    if (entry.focusVersion !== focus) {
      this.drafts.delete(key);
      for (const [draftId, candidate] of this.drafts) {
        if (candidate === entry) this.drafts.delete(draftId);
      }
      return null;
    }
    return entry;
  }

  private removeDraft(workspacePath: string, identity?: string): void {
    const ws = normalizePath(workspacePath);
    const key = this.draftKey(ws, identity);
    this.drafts.delete(key);
    for (const [draftId, entry] of this.drafts) {
      if (entry.workspacePath === ws) this.drafts.delete(draftId);
    }
  }

  /** Draft-selected repository (explicit, or the only nested repo of the workspace). */
  draftRepoFor(workspacePath: string, identity?: string, allowActive = false): string | null {
    if (!this.isEnabled()) return null;
    const ws = normalizePath(workspacePath);
    if (!ws) return null;
    const state = this.workspaceState(ws, identity);
    if (!state) return null;
    if (!allowActive && state.activeTaskId) return null;
    const entry = this.draftEntry(ws, identity);
    if (entry?.repoRoot && (entry.repoRoot === ws || isStrictlyInside(ws, entry.repoRoot))) {
      return entry.repoRoot;
    }
    const repos = this.getRepos(ws);
    if (repos.length === 1) return repos[0]!;
    if (!this.hasDiscoveryCache(ws)) void this.ensureDiscovery(ws, identity);
    return null;
  }

  setDraftRepo(workspacePath: string, identity: string | undefined, repoRoot: string | null): void {
    const ws = normalizePath(workspacePath);
    if (!ws) return;
    let next: string | null = null;
    if (repoRoot && repoRoot.trim()) {
      const normalized = normalizePath(repoRoot);
      if (normalized && (normalized === ws || isStrictlyInside(ws, normalized))) next = normalized;
    }
    const state = this.workspaceState(ws, identity);
    const focusVersion = typeof state?.draftFocusVersion === 'number' ? state.draftFocusVersion : 0;
    this.drafts.set(this.draftKey(ws, identity), {
      workspacePath: ws,
      ...(identity?.trim() ? { workspaceIdentity: identity.trim() } : {}),
      focusVersion,
      repoRoot: next,
    });
    if (next === null && state?.draftWorktree) {
      try {
        const store = this.store.getState() as unknown as {
          setDraftWorktree?: (path: string, value: unknown, identity?: string) => void;
        };
        store.setDraftWorktree?.(workspacePath, null, identity);
      } catch {
        // The composer ignores the stale checkbox state through the missing repository.
      }
    }
    this.notify();
  }

  private ensureSessionState(sessionId: string): SessionState {
    const existing = this.bindings[sessionId];
    if (existing) return existing;
    const state = sessionStateOf(this.now());
    this.bindings[sessionId] = state;
    return state;
  }

  private sessionState(sessionId: string): SessionState | undefined {
    return this.bindings[sessionId];
  }

  effectiveRepo(sessionId: string): string | null {
    const state = this.sessionState(sessionId);
    if (!state) return null;
    // Worktree tasks run in their own checkout outside the container workspace, so the
    // nested-repo binding never applies to them.
    if (this.isWorktreeTask(sessionId)) return null;
    return (
      state.manualRepoRoot ?? state.touched[0]?.repoRoot ?? state.initialRepoRoot ?? state.auxHint ?? null
    );
  }

  sessionView(sessionId: string): SessionView {
    const state = this.sessionState(sessionId);
    return {
      effective: this.effectiveRepo(sessionId),
      manual: state?.manualRepoRoot ?? null,
      locked: Boolean(state?.manualRepoRoot),
      latest: state?.touched[0]?.repoRoot ?? null,
      touched: state?.touched ? [...state.touched] : [],
      initialRepo: state?.initialRepoRoot ?? null,
      auxHint: state?.auxHint ?? null,
    };
  }

  selectSessionRepo(
    _workspacePath: string,
    _identity: string | undefined,
    sessionId: string,
    repoRoot: string,
  ): void {
    if (!sessionId || !repoRoot) return;
    const normalized = normalizePath(repoRoot);
    if (!normalized) return;
    const state = this.ensureSessionState(sessionId);
    const latest = state.touched[0]?.repoRoot ?? null;
    if (latest && normalized === latest) state.manualRepoRoot = null;
    else state.manualRepoRoot = normalized;
    state.updatedAt = this.now();
    this.save();
    this.notify();
  }

  repoForSession(
    _workspacePath: string,
    _identity: string | undefined,
    sessionId: string | null,
  ): string | null {
    if (!sessionId || !this.isEnabled()) return null;
    const effective = this.effectiveRepo(sessionId);
    if (!effective) return null;
    const ws = normalizePath(_workspacePath);
    return ws && isStrictlyInside(ws, effective) ? effective : null;
  }

  /** Root the file tree at the nested repository the session has focused, if any. */
  fileTreeRoot(workspacePath: string, sessionId?: string | null): string | null {
    if (!this.isEnabled()) return null;
    const ws = normalizePath(workspacePath);
    if (!ws) return null;
    const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
    let repo: string | null;
    if (sid) {
      if (this.isWorktreeTask(sid)) return null;
      repo = this.effectiveRepo(sid);
    } else {
      repo = this.resolveContainerRepo(ws);
    }
    return repo && isStrictlyInside(ws, repo) ? repo : null;
  }

  /** Re-root a tab target created for the container workspace at the focused repository. */
  applyFileTreeRoot(target: unknown, workspacePath: string, sessionId?: string | null): unknown {
    if (!target || typeof target !== 'object' || !this.isEnabled()) return target;
    const ws = normalizePath(workspacePath);
    if (!ws) return target;
    const record = target as Record<string, unknown>;
    if (typeof record.workspacePath !== 'string' || normalizePath(record.workspacePath) !== ws) {
      return target;
    }
    const repo = this.fileTreeRoot(ws, sessionId);
    if (!repo) return target;
    const workspaceRoot =
      typeof record.workspaceRoot === 'string' && record.workspaceRoot.trim() ? record.workspaceRoot : ws;
    return { ...record, workspacePath: repo, workspaceRoot };
  }

  onDraftSessionStarted(workspacePath: string, identity: string | undefined, sessionId: string): void {
    if (!sessionId) return;
    const ws = normalizePath(workspacePath);
    const repo = this.draftRepoFor(ws, identity, true);
    this.sessionWorkspaces.set(sessionId, {
      workspacePath: ws,
      ...(identity?.trim() ? { workspaceIdentity: identity.trim() } : {}),
    });
    if (repo) {
      const state = this.ensureSessionState(sessionId);
      if (!state.initialRepoRoot) state.initialRepoRoot = repo;
      state.updatedAt = this.now();
      this.save();
    }
    this.removeDraft(ws, identity);
    this.notify();
  }

  /** Let selectors report which task the workspace is showing so Git views refresh on task switches. */
  noteActiveTask(sessionId: string | null, worktreeRoot?: string | null): void {
    const normalized = sessionId && sessionId.trim() ? sessionId.trim() : null;
    const root = worktreeRoot && worktreeRoot.trim() ? normalizePath(worktreeRoot) : null;
    if (normalized && root) this.worktreeRoots.set(normalized, root);
    if (this.lastActiveTaskId === normalized && this.lastActiveWorktreeRoot === root) return;
    this.lastActiveTaskId = normalized;
    this.lastActiveWorktreeRoot = root;
    // A worktree task reported by the selector must drop any stale nested-repo binding from the host sync map.
    this.emitSync();
    this.notify();
  }

  private workspaceTaskInfo(sessionId: string): TaskWorkspaceInfo | null {
    const cached = this.sessionWorkspaces.get(sessionId);
    const state = this.store.getState();
    const workspaces = state.workspaces ?? {};
    for (const [key, ws] of Object.entries(workspaces)) {
      if (!ws || typeof ws !== 'object') continue;
      const optimistic = ws.optimisticTaskListByTaskId?.[sessionId];
      const cachedTask = Array.isArray(ws.taskListCache)
        ? ws.taskListCache.find((task) => task && task.taskId === sessionId)
        : undefined;
      // The list cache carries the full host meta (including worktreeRoot); optimistic entries may not.
      const task = cachedTask ?? optimistic;
      if (task) {
        const workspacePath =
          (typeof task.workspacePath === 'string' && task.workspacePath) ||
          (typeof optimistic?.workspacePath === 'string' && optimistic.workspacePath) ||
          (typeof cachedTask?.workspacePath === 'string' && cachedTask.workspacePath) ||
          (key.startsWith('/') ? key : '');
        if (!workspacePath) continue;
        const worktreeRoot =
          (typeof task.worktreeRoot === 'string' && task.worktreeRoot) ||
          (typeof cachedTask?.worktreeRoot === 'string' && cachedTask.worktreeRoot) ||
          (typeof optimistic?.worktreeRoot === 'string' && optimistic.worktreeRoot) ||
          cached?.worktreeRoot ||
          '';
        const workspaceIdentity =
          (typeof task.workspaceIdentity === 'string' && task.workspaceIdentity.trim()) ||
          (typeof optimistic?.workspaceIdentity === 'string' && optimistic.workspaceIdentity.trim()) ||
          (typeof cachedTask?.workspaceIdentity === 'string' && cachedTask.workspaceIdentity.trim()) ||
          '';
        const info: TaskWorkspaceInfo = {
          workspacePath: normalizePath(workspacePath),
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
          ...(worktreeRoot ? { worktreeRoot: normalizePath(worktreeRoot) } : {}),
        };
        this.sessionWorkspaces.set(sessionId, info);
        return info;
      }
      if (ws.activeTaskId === sessionId && key.startsWith('/')) {
        if (cached) return cached;
        const info: TaskWorkspaceInfo = { workspacePath: normalizePath(key) };
        this.sessionWorkspaces.set(sessionId, info);
        return info;
      }
    }
    return cached ?? null;
  }

  isWorktreeTask(sessionId: string | null, explicitRoot?: string | null): boolean {
    if (!sessionId) return false;
    if (explicitRoot && explicitRoot.trim()) return true;
    if (this.worktreeRoots.has(sessionId)) return true;
    const info = this.workspaceTaskInfo(sessionId);
    if (info?.worktreeRoot) {
      this.worktreeRoots.set(sessionId, info.worktreeRoot);
      return true;
    }
    return false;
  }

  private reposOf(workspacePath: string): string[] {
    const ws = normalizePath(workspacePath);
    if (!ws) return [];
    const entry = this.discovery.get(ws);
    if (entry?.repos?.length) return [...entry.repos];
    const persisted = this.persistedRepos[ws];
    if (persisted && Array.isArray(persisted.repos) && persisted.repos.length) {
      const repos = persisted.repos.map(normalizePath).filter((repo) => repo && isStrictlyInside(ws, repo));
      this.discovery.set(ws, { repos, at: persisted.at || 0 });
      return [...repos];
    }
    return entry?.repos ? [...entry.repos] : [];
  }

  getRepos(workspacePath: string): string[] {
    return this.reposOf(workspacePath);
  }

  private hasDiscoveryCache(workspacePath: string): boolean {
    const ws = normalizePath(workspacePath);
    if (!ws) return true;
    const entry = this.discovery.get(ws);
    if (entry && typeof entry.at === 'number' && entry.at > 0) return true;
    const persisted = this.persistedRepos[ws];
    if (persisted && typeof persisted.at === 'number' && persisted.at > 0) {
      const repos = persisted.repos.map(normalizePath).filter((repo) => repo && isStrictlyInside(ws, repo));
      this.discovery.set(ws, { repos, at: persisted.at });
      return true;
    }
    return false;
  }

  /** Load or run bounded nested-repository discovery; cached lists are reused until refreshed. */
  ensureDiscovery(workspacePath: string, identity?: string): Promise<string[]> {
    const ws = normalizePath(workspacePath);
    if (!ws) return Promise.resolve([]);
    const existing = this.discovery.get(ws);
    if (existing?.loading) return existing.loading;
    if (existing && existing.at > 0 && this.now() - existing.at < this.scanTtlMs) {
      return Promise.resolve([...existing.repos]);
    }
    const persisted = this.persistedRepos[ws];
    if (!existing && persisted && persisted.at > 0 && this.now() - persisted.at < this.scanTtlMs) {
      const repos = persisted.repos.map(normalizePath).filter((repo) => repo && isStrictlyInside(ws, repo));
      this.discovery.set(ws, { repos, at: persisted.at });
      return Promise.resolve([...repos]);
    }
    if (existing && existing.at > 0) {
      // Stale cache: return it now and rescan in the background.
      void this.runDiscovery(ws, identity);
      return Promise.resolve([...existing.repos]);
    }
    return this.runDiscovery(ws, identity);
  }

  refreshDiscovery(workspacePath: string, identity?: string): Promise<string[]> {
    const ws = normalizePath(workspacePath);
    if (!ws) return Promise.resolve([]);
    delete this.persistedRepos[ws];
    const previous = this.discovery.get(ws);
    this.discovery.set(ws, { repos: previous?.repos ?? [], at: 0 });
    this.save();
    return this.runDiscovery(ws, identity);
  }

  private runDiscovery(workspacePath: string, identity?: string): Promise<string[]> {
    const ws = normalizePath(workspacePath);
    if (!ws) return Promise.resolve([]);
    const existing = this.discovery.get(ws);
    if (existing?.loading) return existing.loading;
    const fs = this.getFileService();
    if (!fs || typeof fs.readdir !== 'function') {
      this.scheduleDiscoveryRetry(ws, identity);
      return Promise.resolve(this.reposOf(ws));
    }
    const cached = existing?.repos ?? this.reposOf(ws);
    const task = (async () => {
      let repos: string[] = [];
      try {
        repos = await scanNestedRepositories(ws, (args) => fs.readdir(args));
      } catch {
        repos = cached;
      }
      const at = this.now();
      this.discovery.set(ws, { repos, at });
      this.persistedRepos[ws] = { repos, at };
      this.save();
      this.flushPending(ws, identity);
      this.notify();
      return repos;
    })();
    this.discovery.set(ws, { repos: cached, at: existing?.at ?? 0, loading: task });
    void task.finally(() => {
      const current = this.discovery.get(ws);
      if (current && current.loading === task) current.loading = undefined;
    });
    return task;
  }

  private scheduleDiscoveryRetry(workspacePath: string, identity?: string): void {
    if (this.retryTimers.has(workspacePath)) return;
    const timer = setTimeout(() => {
      this.retryTimers.delete(workspacePath);
      if (!this.isEnabled()) return;
      if (this.getFileService()) void this.ensureDiscovery(workspacePath, identity);
      else this.scheduleDiscoveryRetry(workspacePath, identity);
    }, 400);
    this.retryTimers.set(workspacePath, timer);
  }

  /** Wrap the renderer base services so git requests against a container workspace use the bound repo. */
  wrapServices(services: ServicesLike): ServicesLike {
    if (!services || typeof services !== 'object') return services;
    const cached = this.wrappedServices.get(services);
    if (cached) return cached;
    this.baseServices = services;
    const git = services.gitService;
    if (!git || typeof git !== 'object') {
      this.wrappedServices.set(services, services);
      return services;
    }
    const wrappers = new Map<PropertyKey, (...args: unknown[]) => unknown>();
    const wrappedGit = new Proxy(git, {
      get: (target, property, receiver) => {
        const value = Reflect.get(target, property, receiver) as unknown;
        if (typeof value !== 'function') return value;
        let wrapper = wrappers.get(property);
        if (!wrapper) {
          wrapper = (...args: unknown[]) => {
            if (!this.isEnabled()) return (value as (...a: unknown[]) => unknown).apply(target, args);
            const rewritten = this.rewriteGitArgs(String(property), args, target);
            if (rewritten === null) return Promise.resolve([]);
            return (value as (...a: unknown[]) => unknown).apply(target, rewritten);
          };
          wrappers.set(property, wrapper);
        }
        return wrapper;
      },
    });
    const proxy = new Proxy(services, {
      get: (target, property, receiver) => {
        if (property === 'gitService') return wrappedGit;
        return Reflect.get(target, property, receiver);
      },
    });
    this.wrappedServices.set(services, proxy);
    this.notify();
    return proxy;
  }
  private rewriteGitArgs(method: string, args: unknown[], _target: unknown): unknown[] | null {
    const first = args[0];
    if (!first || typeof first !== 'object' || Array.isArray(first)) return args;
    const record = first as Record<string, unknown>;
    if (typeof record.workspacePath !== 'string') return args;
    const mapped = this.resolveContainerRepo(record.workspacePath);
    if (!mapped || mapped === normalizePath(record.workspacePath)) return args;
    if (method === 'getIgnoredPaths' && Array.isArray(record.paths)) {
      const filtered = record.paths.filter((path) => {
        if (typeof path !== 'string') return false;
        const normalized = normalizePath(path);
        return normalized && isInside(mapped, normalized);
      });
      if (filtered.length === 0) return null;
      return [{ ...record, workspacePath: mapped, paths: filtered }, ...args.slice(1)];
    }
    return [{ ...record, workspacePath: mapped }, ...args.slice(1)];
  }

  /** The repository a git request against the home container workspace belongs to. */
  resolveContainerRepo(workspacePath: string): string | null {
    const ws = normalizePath(workspacePath);
    if (!ws) return null;
    const state = this.store.getState();
    const wsState = state.workspaces?.[ws];
    if (!wsState) return null;
    // The header selectors report the task the UI is showing; that can run ahead of the
    // workspace store's activeTaskId during a task switch. A worktree task must never
    // inherit the previous session's nested-repo mapping for the container path.
    if (this.lastActiveTaskId && this.isWorktreeTask(this.lastActiveTaskId)) return null;
    if (wsState.activeTaskId) {
      const effective = this.effectiveRepo(wsState.activeTaskId);
      if (effective && isStrictlyInside(ws, effective)) return effective;
      return null;
    }
    const repo = this.draftRepoFor(ws, undefined, false);
    if (repo && isStrictlyInside(ws, repo)) return repo;
    return null;
  }

  private discoveryReady(workspacePath: string): boolean {
    return this.hasDiscoveryCache(workspacePath);
  }

  private queuePending(observation: PendingObservation): void {
    const list = this.pending.get(observation.workspacePath) ?? [];
    if (list.length >= MAX_PENDING) list.shift();
    list.push(observation);
    this.pending.set(observation.workspacePath, list);
    void this.ensureDiscovery(observation.workspacePath, observation.workspaceIdentity);
  }

  private flushPending(workspacePath: string, identity?: string): void {
    const ws = normalizePath(workspacePath);
    const list = this.pending.get(ws);
    if (!list || list.length === 0) return;
    this.pending.delete(ws);
    const repos = this.reposOf(ws);
    if (repos.length === 0) return;
    for (const event of list) {
      this.applyObservation(event, repos);
    }
    void identity;
  }

  private queueOrApply(observation: PendingObservation): void {
    const ws = normalizePath(observation.workspacePath);
    if (!ws) return;
    if (this.discoveryReady(ws)) {
      const repos = this.reposOf(ws);
      this.applyObservation(observation, repos);
      return;
    }
    this.queuePending({ ...observation, workspacePath: ws });
  }

  private touchRepo(state: SessionState, repoRoot: string, now: number): boolean {
    state.touched = state.touched.filter((item) => item.repoRoot !== repoRoot);
    this.seq += 1;
    state.touched.unshift({ repoRoot, at: now, seq: this.seq });
    state.touched = state.touched.slice(0, MAX_TOUCHED);
    return true;
  }

  private applyObservation(observation: PendingObservation, repos: readonly string[]): void {
    if (!this.isEnabled()) return;
    // Worktree metadata can arrive after the first tool rows; never bind those sessions late.
    if (this.isWorktreeTask(observation.sessionId)) return;
    const now = this.now();
    if (observation.kind === 'write') {
      const paths = observation.paths ?? [];
      if (paths.length === 0) return;
      const matched: string[] = [];
      for (const raw of paths) {
        const repo = repoForToolPath(observation.workspacePath, repos, raw);
        if (repo) matched.push(repo);
      }
      if (matched.length === 0) return;
      const state = this.ensureSessionState(observation.sessionId);
      let changed = false;
      for (const repo of matched) {
        this.touchRepo(state, repo, now);
        changed = true;
      }
      if (!changed) return;
      state.updatedAt = now;
      this.save();
      this.notify();
      return;
    }
    const candidates =
      observation.paths && observation.paths.length > 0
        ? observation.paths
            .map((raw) => repoForToolPath(observation.workspacePath, repos, raw))
            .filter((repo): repo is string => Boolean(repo))
        : observation.command
          ? reposInCommand(observation.command, observation.workspacePath, repos)
          : [];
    const candidate = [...new Set(candidates)][0];
    if (!candidate) return;
    const existing = this.sessionState(observation.sessionId);
    if (existing?.touched && existing.touched.length > 0) return;
    if (existing?.manualRepoRoot) return;
    if (existing?.initialRepoRoot) {
      if (existing.initialRepoRoot !== candidate) return;
      return;
    }
    if (existing?.auxHint) {
      if (existing.auxHint !== candidate) return;
      return;
    }
    if (existing?.auxHint === candidate) return;
    const state = existing ?? this.ensureSessionState(observation.sessionId);
    state.auxHint = candidate;
    state.updatedAt = now;
    this.save();
    this.notify();
  }

  private toolObservation(
    row: ToolRowLike,
  ): { kind: 'write' | 'aux'; paths?: string[]; command?: string } | null {
    if (!row || typeof row !== 'object') return null;
    if (!finalSuccess(row.status)) return null;
    const toolName = typeof row.toolName === 'string' ? row.toolName : '';
    const title = typeof row.title === 'string' ? row.title : '';
    const family = toolFamily(toolName, '', title);
    if (!family) return null;
    const input = this.toolInput(row);
    if (family === 'write') {
      const paths = extractToolPaths(input);
      if (paths.length === 0) return null;
      return { kind: 'write', paths };
    }
    if (family === 'shell') {
      const command = this.toolCommand(input);
      if (!command) return null;
      return { kind: 'aux', command };
    }
    const paths = extractToolPaths(input);
    if (paths.length === 0) return null;
    return { kind: 'aux', paths };
  }

  private toolInput(row: ToolRowLike): unknown {
    if (row.input !== undefined && row.input !== null) return row.input;
    if (typeof row.inputText === 'string' && row.inputText.trim()) {
      try {
        return JSON.parse(row.inputText);
      } catch {
        return row.inputText;
      }
    }
    return undefined;
  }

  private toolCommand(input: unknown): string | null {
    if (typeof input === 'string') return input;
    if (!input || typeof input !== 'object') return null;
    for (const key of ['command', 'cmd', 'script']) {
      const value = Reflect.get(input, key) as unknown;
      if (typeof value === 'string' && value.trim()) return value;
    }
    return null;
  }

  private handleToolCall(
    sessionId: string,
    workspacePath: string,
    workspaceIdentity: string | undefined,
    row: ToolRowLike,
    snapshot: boolean,
  ): void {
    if (!row || typeof row !== 'object') return;
    const callId = String(row.toolCallId ?? row.toolId ?? row.rowId ?? '');
    if (!callId) return;
    const observation = this.toolObservation(row);
    if (!observation) return;
    if (observation.kind === 'write') {
      const credited = this.creditedWrites.get(sessionId) ?? new Set<string>();
      this.creditedWrites.set(sessionId, credited);
      if (credited.has(callId)) return;
      credited.add(callId);
    }
    this.queueOrApply({
      ...observation,
      sessionId,
      workspacePath,
      ...(workspaceIdentity ? { workspaceIdentity } : {}),
      callId,
    });
    void snapshot;
  }

  /** Observe one conversation frame (snapshot or delta) for native tool operations. */
  observeFrame(frame: unknown, deliveryKind?: string): void {
    if (!this.isEnabled()) return;
    if (!frame || typeof frame !== 'object') return;
    const candidate = frame as {
      topic?: unknown;
      payload?: { kind?: unknown; snapshot?: { rows?: { window?: unknown } }; deltas?: unknown };
    };
    const topic = typeof candidate.topic === 'string' ? candidate.topic : '';
    if (!topic.startsWith('conversation/')) return;
    const sessionId = topic.slice('conversation/'.length);
    if (!sessionId || sessionId.includes('/')) return;
    const info = this.workspaceTaskInfo(sessionId);
    if (!info?.workspacePath) return;
    if (info.worktreeRoot || this.worktreeRoots.has(sessionId)) {
      if (info.worktreeRoot) this.worktreeRoots.set(sessionId, info.worktreeRoot);
      return;
    }
    const workspacePath = normalizePath(info.workspacePath);
    if (!workspacePath || !this.isInsideKnownWorkspace(workspacePath)) return;
    const payload = candidate.payload;
    if (!payload || typeof payload !== 'object') return;
    if (payload.kind === 'snapshot') {
      const rows = payload.snapshot?.rows?.window;
      if (!Array.isArray(rows)) return;
      const tracked = new Map<number, ToolRowLike>();
      this.trackedRows.set(sessionId, tracked);
      this.creditedWrites.set(sessionId, new Set());
      for (const raw of rows) {
        const row = raw as ToolRowLike;
        if (!row || typeof row !== 'object') continue;
        if (typeof row.rowId === 'number') tracked.set(row.rowId, row);
        if (row.kind === 'toolCall') {
          this.handleToolCall(sessionId, workspacePath, info.workspaceIdentity, row, true);
        }
      }
      return;
    }
    if (payload.kind !== 'deltas' || !Array.isArray(payload.deltas)) return;
    const tracked = this.trackedRows.get(sessionId) ?? new Map<number, ToolRowLike>();
    this.trackedRows.set(sessionId, tracked);
    for (const rawDelta of payload.deltas) {
      const delta = rawDelta as {
        op?: string;
        row?: ToolRowLike;
        rowId?: number;
        path?: string;
        append?: string;
        fromRowId?: number;
      };
      if (!delta || typeof delta !== 'object') continue;
      if (delta.op === 'row.appended' || delta.op === 'row.upserted') {
        const row = delta.row;
        if (!row || typeof row !== 'object') continue;
        if (typeof row.rowId === 'number') tracked.set(row.rowId, row);
        if (row.kind === 'toolCall') {
          this.handleToolCall(sessionId, workspacePath, info.workspaceIdentity, row, false);
        }
        continue;
      }
      if (delta.op === 'row.delta' && typeof delta.rowId === 'number') {
        const row = tracked.get(delta.rowId);
        if (!row) continue;
        const next: ToolRowLike = { ...row };
        if (delta.path === 'inputText') {
          next.inputText =
            (typeof row.inputText === 'string' ? row.inputText : '') +
            (typeof delta.append === 'string' ? delta.append : '');
        } else if (delta.path === 'output.text') {
          const existing = typeof row.output === 'object' && row.output !== null ? row.output.text : '';
          next.output = {
            text:
              (typeof existing === 'string' ? existing : '') +
              (typeof delta.append === 'string' ? delta.append : ''),
          };
        }
        tracked.set(delta.rowId, next);
        if (next.kind === 'toolCall') {
          this.handleToolCall(sessionId, workspacePath, info.workspaceIdentity, next, false);
        }
        continue;
      }
      if (delta.op === 'row.removed' && typeof delta.fromRowId === 'number') {
        for (const rowId of [...tracked.keys()]) {
          if (rowId >= delta.fromRowId) tracked.delete(rowId);
        }
      }
    }
    void deliveryKind;
  }

  private isInsideKnownWorkspace(workspacePath: string): boolean {
    const state = this.store.getState();
    const workspaces = state.workspaces ?? {};
    return Boolean(workspaces[workspacePath]);
  }

  labelFor(workspacePath: string, repoRoot: string): string {
    return repoLabel(workspacePath, repoRoot);
  }
}
