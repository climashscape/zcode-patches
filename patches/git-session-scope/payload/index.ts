import { normalizePath } from './paths.js';
import { GitScopeRuntime, type ServicesLike, type StorageLike, type StoreLike } from './runtime.js';
import { createSelectorComponents, type ReactLike, type SelectorProps } from './ui.js';

interface GitScopeHost {
  React: ReactLike;
  store: StoreLike;
}

interface GitScopeSyncBridge {
  sync(state: unknown): Promise<unknown> | undefined;
}

interface GitScopeSyncGlobal {
  zcodePatchesGitScopeSync?: GitScopeSyncBridge;
}

interface GitScopeGlobalApi {
  wrapServices(services: ServicesLike): ServicesLike;
  observeFrame(frame: unknown, deliveryKind?: string): void;
  subscribe(listener: () => void): () => void;
  draftSelectorNode(props: SelectorProps): unknown;
  sessionSelectorNode(props: SelectorProps): unknown;
  draftRepoFor(workspacePath: string, identity?: string): string | null;
  repoForSession(
    workspacePath: string,
    identity: string | undefined,
    sessionId: string | null,
  ): string | null;
  fileTreeRoot(workspacePath: string, sessionId?: string | null): string | null;
  applyFileTreeRoot(target: unknown, workspacePath: string, sessionId?: string | null): unknown;
  onDraftSessionStarted(workspacePath: string, identity: string | undefined, sessionId: string): void;
  getRevision(): number;
}

declare global {
  var __zcodePatchesGitScope: GitScopeGlobalApi | undefined;
}

const UNIT_ID = 'git-session-scope';

function storage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isEnabled(): boolean {
  return globalThis.__zcodePatches?.flags?.[UNIT_ID] === true;
}

function syncBridge(): GitScopeSyncBridge | null {
  try {
    return (globalThis as GitScopeSyncGlobal).zcodePatchesGitScopeSync ?? null;
  } catch {
    return null;
  }
}

export default function install(host: GitScopeHost, _data: unknown): void {
  const runtime = new GitScopeRuntime({
    store: host.store,
    isEnabled,
    storage: storage(),
    sync(state) {
      const bridge = syncBridge();
      if (!bridge || typeof bridge.sync !== 'function') return;
      try {
        const result = bridge.sync(state);
        if (result && typeof result.catch === 'function') void result.catch(() => undefined);
      } catch {
        // The preload bridge may be absent in a non-app window; local state still works.
      }
    },
  });
  globalThis.__zcodePatches?.subscribe?.(() => runtime.refresh());
  const components = createSelectorComponents(host.React, runtime, isEnabled);

  const api: GitScopeGlobalApi = {
    wrapServices(services) {
      return runtime.wrapServices(services);
    },
    observeFrame(frame, deliveryKind) {
      runtime.observeFrame(frame, deliveryKind);
    },
    subscribe(listener) {
      return runtime.subscribe(listener);
    },
    draftSelectorNode(props) {
      if (!isEnabled()) return null;
      return host.React.createElement(components.DraftRepoSelector, {
        ...props,
        key: 'zp-draft-repo',
      });
    },
    sessionSelectorNode(props) {
      if (!isEnabled()) return null;
      return host.React.createElement(components.SessionRepoSelector, {
        ...props,
        key: 'zp-session-repo',
      });
    },
    draftRepoFor(workspacePath, identity) {
      return runtime.draftRepoFor(normalizePath(workspacePath), identity, true);
    },
    repoForSession(workspacePath, identity, sessionId) {
      return runtime.repoForSession(workspacePath, identity, sessionId);
    },
    fileTreeRoot(workspacePath, sessionId) {
      return runtime.fileTreeRoot(normalizePath(workspacePath), sessionId);
    },
    applyFileTreeRoot(target, workspacePath, sessionId) {
      return runtime.applyFileTreeRoot(target, normalizePath(workspacePath), sessionId);
    },
    onDraftSessionStarted(workspacePath, identity, sessionId) {
      runtime.onDraftSessionStarted(normalizePath(workspacePath), identity, sessionId);
    },
    getRevision() {
      return runtime.getRevision();
    },
  };

  globalThis.__zcodePatchesGitScope = api;
}
