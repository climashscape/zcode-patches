import { formatString } from './strings.js';
import type {
  CodePreviewSettingsLike,
  CommitDetailsResult,
  CommitFile,
  GitDiffResultLike,
  GitServiceLike,
  GitStateLike,
  GraphCommit,
  LayoutGitGraph,
  Locale,
  WorkbenchCapabilities,
  WorkbenchHost,
  WorkbenchStrings,
} from './types.js';

interface HistoryPanelProps {
  gitService: GitServiceLike;
  gitState: GitStateLike;
  workspacePath: string;
  onRefresh: () => void;
  codePreviewSettings?: CodePreviewSettingsLike;
  resolvedTheme?: string;
  active: boolean;
  strings: WorkbenchStrings;
  locale: Locale;
}

interface DiffState {
  loading?: boolean;
  diff?: GitDiffResultLike;
  error?: string;
}

const LANE_STROKE = [
  'stroke-git-descendant',
  'stroke-git-renamed',
  'stroke-git-added',
  'stroke-git-modified',
];

const LANE_FILL = ['fill-git-descendant', 'fill-git-renamed', 'fill-git-added', 'fill-git-modified'];

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return String(error);
}

function eventValue(event: unknown): string {
  if (!event || typeof event !== 'object' || !('target' in event)) return '';
  const target = (event as { target?: unknown }).target;
  if (!target || typeof target !== 'object' || !('value' in target)) return '';
  const value = (target as { value?: unknown }).value;
  return typeof value === 'string' ? value : '';
}

function scrollMetrics(event: unknown): { nearBottom: boolean } {
  if (!event || typeof event !== 'object' || !('currentTarget' in event)) return { nearBottom: false };
  const target = (event as { currentTarget?: unknown }).currentTarget;
  if (!target || typeof target !== 'object') return { nearBottom: false };
  const element = target as { scrollHeight?: unknown; scrollTop?: unknown; clientHeight?: unknown };
  if (
    typeof element.scrollHeight !== 'number' ||
    typeof element.scrollTop !== 'number' ||
    typeof element.clientHeight !== 'number'
  ) {
    return { nearBottom: false };
  }
  return {
    nearBottom: element.scrollHeight - element.scrollTop - element.clientHeight <= 96,
  };
}

function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

function formatTime(timestampMs: number | null, locale: Locale): string {
  if (!timestampMs) return '';
  try {
    return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestampMs));
  } catch {
    return '';
  }
}

function kindLabel(kind: string, strings: WorkbenchStrings): string {
  switch (kind) {
    case 'added':
      return strings.kindAdded;
    case 'deleted':
      return strings.kindDeleted;
    case 'renamed':
      return strings.kindRenamed;
    default:
      return strings.kindModified;
  }
}

export function createHistoryComponent(host: WorkbenchHost): unknown {
  const React = host.React;
  const layoutGitGraph: LayoutGitGraph = host.layoutGitGraph;
  const e = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): unknown =>
    React.createElement(type, props, ...children);

  return function GitWorkbenchHistory(props: HistoryPanelProps): unknown {
    const {
      gitService,
      gitState,
      workspacePath,
      onRefresh,
      codePreviewSettings,
      resolvedTheme,
      active,
      strings,
      locale,
    } = props;

    const [capabilities, setCapabilities] = React.useState<WorkbenchCapabilities | null>(null);
    const [commits, setCommits] = React.useState<GraphCommit[]>([]);
    const [loading, setLoading] = React.useState(false);
    const [loadingMore, setLoadingMore] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [hasMore, setHasMore] = React.useState(false);
    const [selectedHash, setSelectedHash] = React.useState<string | null>(null);
    const [queryInput, setQueryInput] = React.useState('');
    const [appliedQuery, setAppliedQuery] = React.useState('');
    const [refFilter, setRefFilter] = React.useState('');
    const [branches, setBranches] = React.useState<string[]>([]);
    const [statusText, setStatusText] = React.useState('');
    const [detail, setDetail] = React.useState<CommitDetailsResult | null>(null);
    const [detailLoading, setDetailLoading] = React.useState(false);
    const [detailError, setDetailError] = React.useState<string | null>(null);
    const [diffStates, setDiffStates] = React.useState<Record<string, DiffState>>({});
    const [expandedPaths, setExpandedPaths] = React.useState<ReadonlySet<string>>(() => new Set<string>());
    const [branchOpen, setBranchOpen] = React.useState(false);
    const [branchName, setBranchName] = React.useState('');
    const [branchBusy, setBranchBusy] = React.useState(false);
    const [branchError, setBranchError] = React.useState<string | null>(null);
    const [copiedHash, setCopiedHash] = React.useState<string | null>(null);

    const generationRef = React.useRef(0);
    const detailGenerationRef = React.useRef(0);
    const loadingMoreRef = React.useRef(false);
    const commitsRef = React.useRef<GraphCommit[]>([]);
    const capabilitiesRef = React.useRef<WorkbenchCapabilities | null>(null);
    const filtersRef = React.useRef({ query: '', ref: '' });
    const expandedRef = React.useRef<ReadonlySet<string>>(new Set<string>());
    const pendingDiffsRef = React.useRef<Set<string>>(new Set());

    commitsRef.current = commits;
    capabilitiesRef.current = capabilities;
    filtersRef.current = { query: appliedQuery, ref: refFilter };
    expandedRef.current = expandedPaths;

    const loadInitial = React.useCallback(async (): Promise<void> => {
      const generation = ++generationRef.current;
      setLoading(true);
      setLoadingMore(false);
      loadingMoreRef.current = false;
      setError(null);
      const caps = capabilitiesRef.current;
      const params: Record<string, unknown> = {
        workspacePath,
        maxCount: 50,
        skip: 0,
      };
      if (caps?.commitGraphFilter) {
        if (filtersRef.current.query) params.query = filtersRef.current.query;
        if (filtersRef.current.ref) params.ref = filtersRef.current.ref;
      }
      try {
        const result = await gitService.getCommitGraph(params);
        if (generation !== generationRef.current) return;
        setCommits(result.commits);
        setHasMore(result.hasMore);
        setSelectedHash((current) => {
          if (current && result.commits.some((commit) => commit.hash === current)) return current;
          return result.commits[0]?.hash ?? null;
        });
      } catch (err) {
        if (generation !== generationRef.current) return;
        setError(errorText(err));
      } finally {
        if (generation === generationRef.current) setLoading(false);
      }
    }, [gitService, workspacePath]);

    const loadMore = React.useCallback(async (): Promise<void> => {
      if (loading || loadingMore || loadingMoreRef.current || !hasMore) return;
      const generation = generationRef.current;
      loadingMoreRef.current = true;
      setLoadingMore(true);
      const caps = capabilitiesRef.current;
      const params: Record<string, unknown> = {
        workspacePath,
        maxCount: 50,
        skip: commitsRef.current.length,
      };
      if (caps?.commitGraphFilter) {
        if (filtersRef.current.query) params.query = filtersRef.current.query;
        if (filtersRef.current.ref) params.ref = filtersRef.current.ref;
      }
      try {
        const result = await gitService.getCommitGraph(params);
        if (generation !== generationRef.current) return;
        setCommits((current) => [...current, ...result.commits]);
        setHasMore(result.hasMore);
      } catch (err) {
        if (generation !== generationRef.current) return;
        setError(errorText(err));
      } finally {
        if (generation === generationRef.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    }, [gitService, hasMore, loading, loadingMore, workspacePath]);

    React.useEffect(() => {
      let alive = true;
      void (async () => {
        let next: WorkbenchCapabilities = {
          commitDetails: false,
          commitDiff: false,
          commitGraphFilter: false,
        };
        try {
          const raw = await gitService.getGitWorkbenchCapabilities?.({});
          if (raw && typeof raw === 'object') {
            const value = raw as Record<string, unknown>;
            next = {
              commitDetails: value.commitDetails === true,
              commitDiff: value.commitDiff === true,
              commitGraphFilter: value.commitGraphFilter === true,
            };
          }
        } catch {
          // Older or unpatched Hosts do not expose the extended methods.
        }
        if (alive) setCapabilities(next);
      })();
      return () => {
        alive = false;
      };
    }, [gitService, workspacePath]);

    React.useEffect(() => {
      if (!capabilities?.commitGraphFilter) {
        setBranches([]);
        return;
      }
      let alive = true;
      void (async () => {
        try {
          const result = await gitService.getLocalBranches?.({ workspacePath });
          if (!alive || !result) return;
          const names = result.branches
            .map((branch) => branch.name)
            .filter((name) => typeof name === 'string' && name.length > 0);
          setBranches([...new Set(names)]);
        } catch {
          if (alive) setBranches([]);
        }
      })();
      return () => {
        alive = false;
      };
    }, [capabilities?.commitGraphFilter, gitService, workspacePath]);

    React.useEffect(() => {
      if (!capabilities?.commitGraphFilter) {
        setAppliedQuery('');
        return;
      }
      const timer = setTimeout(() => {
        setAppliedQuery(queryInput.trim());
      }, 250);
      return () => clearTimeout(timer);
    }, [capabilities?.commitGraphFilter, queryInput]);

    React.useEffect(() => {
      if (capabilities === null) return;
      void loadInitial();
    }, [appliedQuery, capabilities, loadInitial, refFilter]);

    React.useEffect(() => {
      detailGenerationRef.current += 1;
      const generation = detailGenerationRef.current;
      pendingDiffsRef.current.clear();
      setDetail(null);
      setDetailError(null);
      setExpandedPaths(new Set<string>());
      setDiffStates({});
      setBranchOpen(false);
      setBranchName('');
      setBranchError(null);
      setCopiedHash(null);
      if (!selectedHash || !capabilities?.commitDetails || !gitService.getCommitDetails) {
        setDetailLoading(false);
        return;
      }
      setDetailLoading(true);
      void gitService
        .getCommitDetails({ workspacePath, hash: selectedHash })
        .then((result) => {
          if (generation !== detailGenerationRef.current) return;
          setDetail(result);
        })
        .catch((err: unknown) => {
          if (generation !== detailGenerationRef.current) return;
          setDetailError(errorText(err));
        })
        .finally(() => {
          if (generation === detailGenerationRef.current) setDetailLoading(false);
        });
    }, [capabilities, gitService, selectedHash, workspacePath]);

    const loadFileDiff = React.useCallback(
      async (hash: string, path: string): Promise<void> => {
        const key = `${hash}:${path}`;
        if (pendingDiffsRef.current.has(key)) return;
        if (!gitService.getCommitFileDiff) {
          setDiffStates((current) => ({
            ...current,
            [key]: { error: strings.unavailableDiff },
          }));
          return;
        }
        pendingDiffsRef.current.add(key);
        setDiffStates((current) => ({ ...current, [key]: { loading: true } }));
        try {
          const diff = await gitService.getCommitFileDiff({
            workspacePath,
            hash,
            path,
          });
          setDiffStates((current) => ({ ...current, [key]: { diff } }));
        } catch (err) {
          setDiffStates((current) => ({
            ...current,
            [key]: { error: errorText(err) },
          }));
        } finally {
          pendingDiffsRef.current.delete(key);
        }
      },
      [gitService, strings.unavailableDiff, workspacePath],
    );

    const toggleFile = (file: CommitFile): void => {
      if (!selectedHash) return;
      const path = file.path;
      const open = !expandedRef.current.has(path);
      setExpandedPaths((current) => {
        const next = new Set(current);
        if (open) next.add(path);
        else next.delete(path);
        return next;
      });
      if (open) void loadFileDiff(selectedHash, path);
    };

    const submitBranch = async (): Promise<void> => {
      if (!selectedHash || branchBusy) return;
      const name = branchName.trim();
      if (!name) {
        setBranchError(strings.branchPlaceholder);
        return;
      }
      setBranchBusy(true);
      setBranchError(null);
      try {
        const result = await gitService.createBranchAndSwitch({
          workspacePath,
          branchName: name,
          startPoint: selectedHash,
        });
        if (result && result.ok === false) {
          const issue = result.issues?.[0]?.message;
          setBranchError(issue || strings.branchCreateFailed);
          return;
        }
        setBranchOpen(false);
        setBranchName('');
        setStatusText(formatString(strings.branchCreated, { name }));
        onRefresh();
        void loadInitial();
      } catch (err) {
        setBranchError(errorText(err));
      } finally {
        setBranchBusy(false);
      }
    };

    const copyHash = (hash: string): void => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(hash).then(
            () => {
              setCopiedHash(hash);
              setStatusText(strings.copied);
            },
            () => setStatusText(strings.copiedFailed),
          );
          return;
        }
      } catch {
        // Fall through to the failure status.
      }
      setStatusText(strings.copiedFailed);
    };

    const layout = React.useMemo(
      () =>
        layoutGitGraph(commits, {
          rowHeight: 44,
          laneGap: 16,
          lanePadding: 14,
          topPadding: 22,
          bottomPadding: 22,
        }),
      [commits],
    );

    const graphWidth = Math.max(layout.width + 12, 40);
    const selectedCommit = commits.find((commit) => commit.hash === selectedHash) ?? null;

    const renderRefs = (commit: GraphCommit): unknown =>
      commit.refs.length === 0
        ? null
        : e(
            'span',
            { className: 'zp-gw-refs' },
            commit.refs.slice(0, 3).map((ref) =>
              e(
                'span',
                {
                  key: `${commit.hash}:${ref.name}`,
                  className: 'zp-gw-ref',
                  'data-kind': ref.kind,
                  title: ref.name,
                },
                ref.name,
              ),
            ),
            commit.refs.length > 3
              ? e(
                  'span',
                  { key: `${commit.hash}:more`, className: 'zp-gw-ref-more' },
                  `+${commit.refs.length - 3}`,
                )
              : null,
          );

    const rows = layout.rows.map((row) => {
      const commit = row.commit;
      const selected = commit.hash === selectedHash;
      const meta = [commit.authorName || '', formatTime(commit.authoredAtMs, locale), shortHash(commit.hash)]
        .filter(Boolean)
        .join(' · ');
      return e(
        'button',
        {
          key: commit.hash,
          type: 'button',
          className: `zp-gw-commit-row${selected ? ' zp-gw-commit-selected' : ''}`,
          'data-zp-gw-commit': commit.hash,
          'aria-pressed': selected,
          style: { height: `${layout.rowHeight}px`, paddingLeft: `${graphWidth}px` },
          onClick: () => setSelectedHash(commit.hash),
        },
        e(
          'span',
          { className: 'zp-gw-commit-line' },
          renderRefs(commit),
          e('span', { className: 'zp-gw-commit-subject' }, commit.subject || shortHash(commit.hash)),
          commit.parents.length > 1
            ? e('span', { key: 'merge', className: 'zp-gw-merge-tag' }, 'merge')
            : null,
        ),
        e('span', { className: 'zp-gw-commit-meta' }, meta),
      );
    });

    const svgChildren: unknown[] = [];
    for (const path of layout.paths) {
      const stroke = LANE_STROKE[path.laneIndex % LANE_STROKE.length] ?? LANE_STROKE[0];
      svgChildren.push(
        e('path', {
          key: path.id,
          d: path.path,
          className: `fill-none stroke-[2] opacity-55 ${stroke}`,
        }),
      );
    }
    for (const row of layout.rows) {
      const fill = LANE_FILL[row.laneIndex % LANE_FILL.length] ?? LANE_FILL[0];
      const selected = row.commit.hash === selectedHash;
      svgChildren.push(
        e('circle', {
          key: row.commit.hash,
          cx: row.x,
          cy: row.y,
          r: selected ? 4.5 : 4,
          className: `stroke-background stroke-[2] ${fill}`,
        }),
      );
    }

    const listContent =
      error && commits.length === 0
        ? e('div', { className: 'zp-gw-state zp-gw-state-error' }, `${strings.errorPrefix}${error}`)
        : loading && commits.length === 0
          ? e('div', { className: 'zp-gw-state' }, strings.loading)
          : commits.length === 0
            ? e(
                'div',
                { className: 'zp-gw-state' },
                e('p', { className: 'zp-gw-state-title' }, strings.empty),
                e('p', { className: 'zp-gw-state-desc' }, strings.emptyDescription),
              )
            : e(
                'div',
                {
                  className: 'zp-gw-graph-content',
                  style: { minHeight: `${layout.height + layout.rowHeight}px` },
                },
                e(
                  'svg',
                  {
                    className: 'zp-gw-graph-svg',
                    width: graphWidth,
                    height: layout.height + layout.rowHeight,
                    viewBox: `0 0 ${graphWidth} ${layout.height + layout.rowHeight}`,
                    'aria-hidden': 'true',
                  },
                  svgChildren,
                ),
                rows,
                hasMore
                  ? e(
                      'div',
                      { className: 'zp-gw-load-more' },
                      e(
                        'button',
                        {
                          type: 'button',
                          className: 'zp-gw-button',
                          disabled: loadingMore,
                          onClick: () => void loadMore(),
                        },
                        loadingMore ? strings.loading : strings.loadMore,
                      ),
                    )
                  : null,
              );

    const branchNames = branches.filter((name) => name !== gitState.summary.branchName && name.length > 0);

    const toolbarControls: unknown[] = [];
    if (capabilities?.commitGraphFilter) {
      toolbarControls.push(
        e('input', {
          key: 'search',
          type: 'search',
          className: 'zp-gw-input',
          placeholder: strings.searchPlaceholder,
          value: queryInput,
          'aria-label': strings.searchPlaceholder,
          onChange: (event: unknown) => setQueryInput(eventValue(event)),
        }),
      );
      const options: unknown[] = [e('option', { key: 'all', value: '' }, strings.allRefs)];
      if (gitState.summary.branchName) {
        options.push(e('option', { key: 'head', value: 'HEAD' }, strings.currentBranch));
      }
      for (const name of branchNames) {
        options.push(e('option', { key: `branch:${name}`, value: name }, name));
      }
      toolbarControls.push(
        e(
          'select',
          {
            key: 'ref',
            className: 'zp-gw-select',
            value: refFilter,
            'aria-label': strings.allRefs,
            onChange: (event: unknown) => setRefFilter(eventValue(event)),
          },
          options,
        ),
      );
    }
    toolbarControls.push(
      e(
        'button',
        {
          key: 'refresh',
          type: 'button',
          className: 'zp-gw-button',
          disabled: loading || loadingMore,
          title: strings.refreshHistory,
          onClick: () => void loadInitial(),
        },
        strings.refresh,
      ),
    );

    let filesSection: unknown = null;
    if (capabilities?.commitDetails) {
      if (detailLoading) {
        filesSection = e('div', { className: 'zp-gw-state' }, strings.loading);
      } else if (detailError) {
        filesSection = e('div', { className: 'zp-gw-state-error' }, `${strings.errorPrefix}${detailError}`);
      } else if (detail) {
        const fileElements =
          detail.files.length === 0
            ? [e('div', { key: 'empty', className: 'zp-gw-state' }, strings.noFiles)]
            : detail.files.map((file) => {
                const expanded = expandedPaths.has(file.path);
                const diffKey = `${selectedHash ?? ''}:${file.path}`;
                const diffState = diffStates[diffKey];
                let diffContent: unknown = null;
                if (expanded) {
                  if (diffState?.loading) {
                    diffContent = e('div', { className: 'zp-gw-state' }, strings.loading);
                  } else if (diffState?.error) {
                    diffContent = e('div', { className: 'zp-gw-state-error' }, diffState.error);
                  } else if (diffState?.diff) {
                    const diff = diffState.diff;
                    if (diff.availability === 'patch' && diff.patch) {
                      diffContent = e(host.DiffViewer, {
                        patch: diff.patch,
                        diffClassName: 'block',
                        fontSizePx: codePreviewSettings?.fontSizePx,
                        lightTheme: codePreviewSettings?.lightTheme,
                        darkTheme: codePreviewSettings?.darkTheme,
                        themeType: resolvedTheme,
                      });
                    } else if (diff.availability === 'binary') {
                      diffContent = e('div', { className: 'zp-gw-state' }, strings.binaryDiff);
                    } else if (diff.availability === 'truncated') {
                      diffContent = e('div', { className: 'zp-gw-state' }, strings.truncatedDiff);
                    } else {
                      diffContent = e(
                        'div',
                        { className: 'zp-gw-state' },
                        diff.summary || strings.unavailableDiff,
                      );
                    }
                  }
                }
                return e(
                  'div',
                  { key: file.path, className: 'zp-gw-file', 'data-zp-gw-file': file.path },
                  e(
                    'button',
                    {
                      type: 'button',
                      className: 'zp-gw-file-row',
                      'aria-expanded': expanded,
                      onClick: () => toggleFile(file),
                    },
                    e(
                      'span',
                      {
                        className: 'zp-gw-kind',
                        'data-kind': file.kind,
                      },
                      kindLabel(file.kind, strings),
                    ),
                    e(
                      'span',
                      { className: 'zp-gw-file-path', title: file.workspaceRelativePath },
                      file.workspaceRelativePath,
                    ),
                    e('span', { className: 'zp-gw-file-stats' }, `+${file.added} -${file.removed}`),
                  ),
                  expanded ? e('div', { className: 'zp-gw-file-diff' }, diffContent) : null,
                );
              });
        filesSection = e(
          'div',
          { className: 'zp-gw-files' },
          e(
            'div',
            { className: 'zp-gw-files-head' },
            e('span', null, strings.files),
            detail.truncated ? e('span', { className: 'zp-gw-warning' }, strings.truncated) : null,
          ),
          fileElements,
        );
      }
    } else {
      filesSection = e('div', { className: 'zp-gw-state' }, strings.detailsUnsupported);
    }

    let branchForm: unknown = null;
    if (branchOpen && selectedCommit) {
      branchForm = e(
        'div',
        { className: 'zp-gw-branch-form' },
        e('input', {
          type: 'text',
          className: 'zp-gw-input',
          placeholder: strings.branchPlaceholder,
          value: branchName,
          autoFocus: true,
          'aria-label': strings.branchPlaceholder,
          disabled: branchBusy,
          onChange: (event: unknown) => setBranchName(eventValue(event)),
        }),
        e(
          'button',
          {
            type: 'button',
            className: 'zp-gw-button zp-gw-button-primary',
            disabled: branchBusy || branchName.trim().length === 0,
            onClick: () => void submitBranch(),
          },
          strings.createAndSwitch,
        ),
        e(
          'button',
          {
            type: 'button',
            className: 'zp-gw-button',
            disabled: branchBusy,
            onClick: () => {
              setBranchOpen(false);
              setBranchName('');
              setBranchError(null);
            },
          },
          strings.cancel,
        ),
        branchError ? e('span', { className: 'zp-gw-form-error' }, branchError) : null,
      );
    }

    const detailPanel = selectedCommit
      ? e(
          'div',
          { className: 'zp-gw-detail', 'data-zp-gw-detail': 'true' },
          e(
            'div',
            { className: 'zp-gw-detail-head' },
            e(
              'div',
              { className: 'zp-gw-detail-title-row' },
              e(
                'div',
                { className: 'zp-gw-detail-subject' },
                selectedCommit.subject || shortHash(selectedCommit.hash),
              ),
              renderRefs(selectedCommit),
            ),
            e(
              'div',
              { className: 'zp-gw-detail-meta' },
              e('span', null, `${strings.author}: ${selectedCommit.authorName || '-'}`),
              e('span', null, `${strings.date}: ${formatTime(selectedCommit.authoredAtMs, locale) || '-'}`),
              e('span', { className: 'zp-gw-detail-hash', title: selectedCommit.hash }, selectedCommit.hash),
              e(
                'span',
                null,
                `${strings.parents}: ${
                  selectedCommit.parents.length ? selectedCommit.parents.map(shortHash).join(', ') : '-'
                }`,
              ),
            ),
            e(
              'div',
              { className: 'zp-gw-detail-actions' },
              e(
                'button',
                {
                  type: 'button',
                  className: 'zp-gw-button',
                  onClick: () => {
                    setBranchOpen(true);
                    setBranchError(null);
                  },
                },
                strings.createBranch,
              ),
              e(
                'button',
                {
                  type: 'button',
                  className: 'zp-gw-button',
                  onClick: () => copyHash(selectedCommit.hash),
                },
                copiedHash === selectedCommit.hash ? strings.copied : strings.copyHash,
              ),
            ),
            branchForm,
          ),
          filesSection,
        )
      : null;

    return e(
      'section',
      {
        className: 'zp-gw-history',
        'data-zp-git-history': 'true',
        'data-active': active ? 'true' : 'false',
      },
      e(
        'div',
        { className: 'zp-gw-history-toolbar' },
        e('div', { className: 'zp-gw-history-title' }, e('strong', null, strings.historyTitle)),
        e('div', { className: 'zp-gw-history-controls' }, toolbarControls),
      ),
      statusText ? e('div', { className: 'zp-gw-history-status' }, statusText) : null,
      e(
        'div',
        { className: 'zp-gw-history-main' },
        e(
          'div',
          {
            className: 'zp-gw-history-list',
            onScroll: (event: unknown) => {
              if (scrollMetrics(event).nearBottom) void loadMore();
            },
          },
          e(
            'div',
            {
              className: 'zp-gw-graph',
              style: { '--zp-gw-graph-width': `${graphWidth}px` },
            },
            listContent,
          ),
        ),
        detailPanel,
      ),
    );
  };
}
