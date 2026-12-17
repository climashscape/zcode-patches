import { normalizePath, repoLabel } from './paths.js';
import type { GitScopeRuntime } from './runtime.js';

export interface ReactLike {
  useState<T>(initial: T | (() => T)): [T, (next: T | ((previous: T) => T)) => void];
  useEffect(effect: () => void | (() => void), deps?: unknown[]): void;
  createElement(type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): unknown;
}

export interface SelectorProps {
  workspacePath?: unknown;
  workspaceIdentity?: unknown;
  activeTaskId?: unknown;
  variant?: unknown;
  worktreeRoot?: unknown;
}

type SelectChangeEvent = { target: { value: string } };
type ButtonClickEvent = { preventDefault?: () => void; stopPropagation?: () => void };

function stringProp(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function useEnabledFlag(React: ReactLike, isEnabled: () => boolean): boolean {
  const [enabled, setEnabled] = React.useState<boolean>(() => isEnabled());
  React.useEffect(() => {
    const update = (): void => setEnabled(isEnabled());
    const unsubscribe = globalThis.__zcodePatches?.subscribe?.(update);
    if (typeof window !== 'undefined') window.addEventListener('zp:change', update);
    update();
    return () => {
      unsubscribe?.();
      if (typeof window !== 'undefined') window.removeEventListener('zp:change', update);
    };
  }, []);
  return enabled;
}

function useRevision(React: ReactLike, scope: GitScopeRuntime): number {
  const [revision, setRevision] = React.useState<number>(() => scope.getRevision());
  React.useEffect(() => scope.subscribe(() => setRevision(scope.getRevision())), []);
  return revision;
}

function option(
  React: ReactLike,
  value: string,
  label: string,
  extra: Record<string, unknown> = {},
): unknown {
  return React.createElement('option', { value, key: value, ...extra }, label);
}

function refreshButton(React: ReactLike, busy: boolean, onRefresh: () => void, testId: string): unknown {
  return React.createElement(
    'button',
    {
      type: 'button',
      className: 'zp-repo-refresh',
      'data-testid': testId,
      title: '刷新仓库列表',
      'aria-label': '刷新仓库列表',
      disabled: busy,
      onClick: (event: ButtonClickEvent) => {
        event.preventDefault?.();
        event.stopPropagation?.();
        onRefresh();
      },
    },
    busy ? '…' : '↻',
  );
}

function createDraftRepoSelector(
  React: ReactLike,
  scope: GitScopeRuntime,
  isEnabled: () => boolean,
): (props: SelectorProps) => unknown {
  return function DraftRepoSelector(props: SelectorProps): unknown {
    const enabled = useEnabledFlag(React, isEnabled);
    useRevision(React, scope);
    const workspacePath = normalizePath(stringProp(props.workspacePath));
    const identity = stringProp(props.workspaceIdentity).trim() || undefined;
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => {
      if (enabled && workspacePath) void scope.ensureDiscovery(workspacePath, identity);
    }, [enabled, workspacePath, identity]);
    React.useEffect(() => {
      if (enabled) scope.noteActiveTask(null);
    }, [enabled, workspacePath]);
    if (!enabled || !workspacePath) return null;
    if (!scope.isDraftActive(workspacePath, identity)) return null;
    const repos = scope.getRepos(workspacePath);
    const selected = scope.draftRepoFor(workspacePath, identity, false);
    if (repos.length === 0 && !selected) return null;

    const value = selected ?? '';
    const children: unknown[] = [];
    if (repos.length !== 1) {
      children.push(option(React, '', '选择会话仓库…'));
    }
    for (const repo of repos) {
      children.push(
        option(React, repo, repoLabel(workspacePath, repo), {
          title: repo,
          'data-repo-root': repo,
        }),
      );
    }
    const select = React.createElement(
      'select',
      {
        className: 'zp-repo-select',
        'data-testid': 'zp-draft-repo-select',
        'aria-label': '会话仓库',
        title: '新建会话草稿的当前仓库',
        value,
        onChange: (event: SelectChangeEvent) => {
          const next = event.target.value;
          scope.setDraftRepo(workspacePath, identity, next ? next : null);
        },
      },
      ...children,
    );
    const label = React.createElement('span', { className: 'zp-repo-picker-label' }, '会话仓库');
    const refresh = refreshButton(
      React,
      busy,
      () => {
        setBusy(true);
        scope
          .refreshDiscovery(workspacePath, identity)
          .catch(() => undefined)
          .finally(() => setBusy(false));
      },
      'zp-repo-refresh-draft',
    );
    return React.createElement(
      'span',
      {
        className: 'zp-repo-picker zp-repo-picker-draft',
        'data-testid': 'zp-draft-repo-picker',
      },
      label,
      select,
      refresh,
    );
  };
}

function createSessionRepoSelector(
  React: ReactLike,
  scope: GitScopeRuntime,
  isEnabled: () => boolean,
): (props: SelectorProps) => unknown {
  return function SessionRepoSelector(props: SelectorProps): unknown {
    const enabled = useEnabledFlag(React, isEnabled);
    useRevision(React, scope);
    const workspacePath = normalizePath(stringProp(props.workspacePath));
    const identity = stringProp(props.workspaceIdentity).trim() || undefined;
    const activeTaskId = stringProp(props.activeTaskId);
    const variant = stringProp(props.variant);
    const worktreeRoot = stringProp(props.worktreeRoot);
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => {
      if (enabled && workspacePath) void scope.ensureDiscovery(workspacePath, identity);
    }, [enabled, workspacePath, identity]);
    React.useEffect(() => {
      if (enabled) scope.noteActiveTask(activeTaskId || null, worktreeRoot || null);
    }, [enabled, activeTaskId, worktreeRoot]);
    if (!enabled || !workspacePath || !activeTaskId) return null;
    if (variant === 'draft') return null;
    if (scope.isWorktreeTask(activeTaskId, worktreeRoot || null)) return null;

    const repos = scope.getRepos(workspacePath);
    const view = scope.sessionView(activeTaskId);
    const touchedRoots = view.touched.map((item) => item.repoRoot).filter(Boolean);
    const allRepos = [...new Set([...touchedRoots, ...repos, ...(view.effective ? [view.effective] : [])])];
    if (allRepos.length === 0) return null;

    const value = view.effective && allRepos.includes(view.effective) ? view.effective : '';
    const latest = touchedRoots[0] ?? null;
    const touchedSet = new Set(touchedRoots);
    const optionLabel = (repo: string, agentState: 'latest' | 'touched' | 'plain'): string => {
      const parts = [repoLabel(workspacePath, repo)];
      if (agentState === 'latest') parts.push('Agent 最新改动');
      else if (agentState === 'touched') parts.push('Agent 改动过');
      if (view.locked && view.manual === repo) parts.push('已锁定');
      return parts.join(' · ');
    };

    const children: unknown[] = [];
    if (!view.effective) {
      children.push(
        option(React, '', '尚未选择（自动跟随 Agent 改动）', {
          disabled: true,
          title: '尚未绑定仓库；Agent 首次写文件后自动跟随',
        }),
      );
    }
    if (touchedRoots.length > 0) {
      children.push(
        React.createElement(
          'optgroup',
          { label: 'Agent 最近改动' },
          ...touchedRoots.map((repo) =>
            option(React, repo, optionLabel(repo, repo === latest ? 'latest' : 'touched'), {
              title: repo,
              'data-repo-root': repo,
              'data-agent-touched': 'true',
            }),
          ),
        ),
      );
    }
    const others = allRepos.filter((repo) => !touchedSet.has(repo));
    if (others.length > 0) {
      children.push(
        React.createElement(
          'optgroup',
          { label: '工作区仓库' },
          ...others.map((repo) =>
            option(React, repo, optionLabel(repo, 'plain'), {
              title: repo,
              'data-repo-root': repo,
            }),
          ),
        ),
      );
    }
    const select = React.createElement(
      'select',
      {
        className: 'zp-repo-select',
        'data-testid': 'zp-session-repo-select',
        'aria-label': '会话仓库',
        title: view.locked ? `当前仓库已锁定：${view.manual ?? ''}` : '当前会话关注的仓库',
        value,
        onChange: (event: SelectChangeEvent) => {
          const next = event.target.value;
          if (!next) return;
          scope.selectSessionRepo(workspacePath, identity, activeTaskId, next);
        },
      },
      ...children,
    );
    const label = React.createElement(
      'span',
      { className: 'zp-repo-picker-label' },
      view.locked ? '仓库（已锁定）' : '仓库',
    );
    const refresh = refreshButton(
      React,
      busy,
      () => {
        setBusy(true);
        scope
          .refreshDiscovery(workspacePath, identity)
          .catch(() => undefined)
          .finally(() => setBusy(false));
      },
      'zp-repo-refresh',
    );
    return React.createElement(
      'span',
      {
        className: 'zp-repo-picker zp-repo-picker-session',
        'data-testid': 'zp-session-repo-picker',
        'data-locked': view.locked ? 'true' : 'false',
        'data-manual-repo': view.manual ?? '',
        'data-latest-repo': latest ?? '',
        'data-effective-repo': view.effective ?? '',
      },
      label,
      select,
      refresh,
    );
  };
}

export function createSelectorComponents(
  React: ReactLike,
  scope: GitScopeRuntime,
  isEnabled: () => boolean,
): {
  DraftRepoSelector: (props: SelectorProps) => unknown;
  SessionRepoSelector: (props: SelectorProps) => unknown;
} {
  return {
    DraftRepoSelector: createDraftRepoSelector(React, scope, isEnabled),
    SessionRepoSelector: createSessionRepoSelector(React, scope, isEnabled),
  };
}
