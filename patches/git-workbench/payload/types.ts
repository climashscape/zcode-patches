export type SetState<T> = (value: T | ((previous: T) => T)) => void;

export interface HostReact {
  useState<T>(initial: T | (() => T)): [T, SetState<T>];
  useRef<T>(initial: T): { current: T };
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  useMemo<T>(factory: () => T, deps?: readonly unknown[]): T;
  useCallback<T>(callback: T, deps?: readonly unknown[]): T;
  createElement(type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): unknown;
}

export interface GraphRef {
  name: string;
  kind: 'branch' | 'remote' | 'tag' | 'head';
}

export interface GraphCommit {
  hash: string;
  parents: string[];
  refs: GraphRef[];
  subject: string;
  authorName: string | null;
  authoredAtMs: number | null;
}

export interface GraphLayoutRow {
  commit: GraphCommit;
  rowIndex: number;
  laneIndex: number;
  x: number;
  y: number;
}

export interface GraphLayoutPath {
  id: string;
  laneIndex: number;
  path: string;
  relatedHashes: string[];
}

export interface GraphLayout {
  rows: GraphLayoutRow[];
  paths: GraphLayoutPath[];
  width: number;
  height: number;
  rowHeight: number;
}

export type LayoutGitGraph = (
  commits: readonly GraphCommit[],
  options?: Record<string, number>,
) => GraphLayout;

export interface GitDiffResultLike {
  path: string;
  availability: string;
  patch: string | null;
  beforeContent: string | null;
  afterContent: string | null;
  summary?: string | null;
}

export interface CommitFile {
  path: string;
  workspaceRelativePath: string;
  kind: string;
  added: number;
  removed: number;
  oldPath?: string | null;
}

export interface CommitDetailsResult {
  files: CommitFile[];
  truncated?: boolean;
}

export interface WorkbenchCapabilities {
  commitDetails: boolean;
  commitDiff: boolean;
  commitGraphFilter: boolean;
}

export interface LocalBranchesResult {
  branches: Array<{ name: string; isCurrent?: boolean }>;
}

export interface BranchMutationResultLike {
  ok?: boolean;
  issues?: Array<{ message?: string }>;
}

export interface GitServiceLike {
  getCommitGraph(params: Record<string, unknown>): Promise<{
    commits: GraphCommit[];
    hasMore: boolean;
  }>;
  getLocalBranches?(params: { workspacePath: string }): Promise<LocalBranchesResult>;
  stagePaths(params: { workspacePath: string; paths: string[] }): Promise<void>;
  unstagePaths(params: { workspacePath: string; paths: string[] }): Promise<void>;
  discardPaths(params: { workspacePath: string; paths: string[]; staged?: boolean }): Promise<void>;
  createBranchAndSwitch(params: {
    workspacePath: string;
    branchName: string;
    startPoint?: string;
  }): Promise<BranchMutationResultLike>;
  getGitWorkbenchCapabilities?(params?: Record<string, unknown>): Promise<unknown>;
  getCommitDetails?(params: { workspacePath: string; hash: string }): Promise<CommitDetailsResult>;
  getCommitFileDiff?(params: {
    workspacePath: string;
    hash: string;
    path: string;
  }): Promise<GitDiffResultLike>;
}

export interface GitStateLike {
  summary: {
    isRepository: boolean;
    isGitAvailable: boolean;
    branchName?: string | null;
  };
  revision: number;
}

export interface ChangeLike {
  path: string;
  workspaceRelativePath: string;
  kind: string;
  isUntracked?: boolean;
  isConflicted?: boolean;
  isStaged?: boolean;
  added?: number;
  removed?: number;
}

export interface CodePreviewSettingsLike {
  fontSizePx?: number;
  lightTheme?: string;
  darkTheme?: string;
  [key: string]: unknown;
}

export interface WorkbenchHost {
  React: HostReact;
  layoutGitGraph: LayoutGitGraph;
  DiffViewer: unknown;
  ContextMenuItem: unknown;
}

export interface PaneArgs {
  workspacePath: string;
  workspaceIdentity?: string;
  workspaceRemoteSessionId?: string;
  gitService: GitServiceLike;
  gitState: GitStateLike;
  onRefresh: () => void;
  sourceId: string;
  changes: readonly ChangeLike[];
}

export interface HistoryRenderProps {
  gitService: GitServiceLike;
  gitState: GitStateLike;
  workspacePath: string;
  onRefresh: () => void;
  codePreviewSettings?: CodePreviewSettingsLike;
  resolvedTheme?: string;
}

export type PaneMode = 'changes' | 'history';

export type Locale = 'zh' | 'en';

export interface WorkbenchStrings {
  changes: string;
  history: string;
  searchPlaceholder: string;
  historyTitle: string;
  allRefs: string;
  currentBranch: string;
  refresh: string;
  refreshHistory: string;
  loadMore: string;
  loading: string;
  empty: string;
  emptyDescription: string;
  errorPrefix: string;
  detail: string;
  copyHash: string;
  copied: string;
  createBranch: string;
  branchPlaceholder: string;
  createAndSwitch: string;
  cancel: string;
  files: string;
  noFiles: string;
  detailsUnsupported: string;
  filterUnsupported: string;
  truncated: string;
  stage: string;
  unstage: string;
  discard: string;
  discardTitle: string;
  discardBody: string;
  discardConfirm: string;
  stageAll: string;
  unstageAll: string;
  stageSelected: string;
  unstageSelected: string;
  selected: string;
  clearSelection: string;
  readOnly: string;
  binaryDiff: string;
  truncatedDiff: string;
  unavailableDiff: string;
  noPatch: string;
  kindModified: string;
  kindAdded: string;
  kindDeleted: string;
  kindRenamed: string;
  parents: string;
  author: string;
  date: string;
  commit: string;
  branchCreated: string;
  branchCreateFailed: string;
  copiedFailed: string;
  conflictHint: string;
  diffTitle: string;
  selectFile: string;
  refreshFailed: string;
  loadMoreFailed: string;
  actions: string;
}
