export type Element = unknown;
export type HostComponent = unknown;

export type SetState<T> = (value: T | ((previous: T) => T)) => void;

export interface HostReact {
  useState<T>(initial: T | (() => T)): [T, SetState<T>];
  useRef<T>(initial: T): { current: T };
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  useMemo<T>(factory: () => T, deps?: readonly unknown[]): T;
  useCallback<T>(callback: T, deps?: readonly unknown[]): T;
}

export interface JsxRuntime {
  jsx: (type: unknown, props: Record<string, unknown> | null, key?: unknown) => Element;
  jsxs: (type: unknown, props: Record<string, unknown> | null, key?: unknown) => Element;
}

export interface WorkspaceFileEntry {
  name: string;
  path: string;
  relativePath: string;
  type: string;
}

export interface FilterBackend {
  setPacked(packed: string, rootPath: string): void;
  filter(
    query: string,
    options: { limit?: number; requireQuery?: boolean },
  ): Promise<WorkspaceFileEntry[] | null>;
  dispose(): void;
}

export interface FileDisplayDescriptorLike {
  fileIconSrc: string;
}

export interface WorkbenchHost {
  React: HostReact;
  jsx: JsxRuntime;
  Button: HostComponent;
  FileDisplayIcon: HostComponent;
  resolveFileDisplayDescriptor: (
    path: string,
    options?: { kind?: 'file' | 'directory' },
  ) => FileDisplayDescriptorLike;
  createFilterBackend: () => FilterBackend;
  fetchIndex: (fileService: unknown, rootPath: string) => Promise<string>;
}

export interface CodeSourceLike {
  type?: string;
  path?: string;
  title?: string;
  language?: string;
  [key: string]: unknown;
}

export interface FileManagerTargetLike {
  workspacePath: string;
  workspaceIdentity?: string;
  workspaceRemoteSessionId?: string;
  workspaceName?: string;
  revealPath?: string;
  temporaryExternalDirectory?: boolean;
}

export interface DirectoryPanelHandle {
  resize?: (size: number | string) => void;
  getSize?: () => { asPercentage: number };
  collapse?: () => void;
  expand?: () => void;
}

export interface IntlLike {
  locale?: string;
}

export interface PanelArgs {
  source: CodeSourceLike | null;
  target: FileManagerTargetLike;
  onNavigate: (source: CodeSourceLike) => void;
  mobileOverlay: boolean;
  isNarrow: boolean;
  compact: boolean;
  showNavigation: boolean;
  canNavigate: boolean;
  layoutEpoch: number;
  containerRef: { current: HTMLElement | null };
  directoryPanelRef: { current: DirectoryPanelHandle | null };
  previewPanelRef: { current: DirectoryPanelHandle | null };
  setCompactOverride: (value: boolean | null) => void;
  intl?: IntlLike | null;
}

export interface TreeDataLike {
  setExpandedPaths: (updater: (current: Set<string>) => Set<string>) => void;
  loadDirectory: (path: string, depth: number) => Promise<unknown>;
}

export interface VirtualizerLike {
  scrollToIndex(index: number, options?: { align?: string }): void;
}

export interface TreeContextArgs {
  workspacePath: string;
  workspaceIdentity?: string;
  workspaceKey: string;
  activePath?: string | null;
  rows: readonly { path: string; type: string }[];
  virtualizer: VirtualizerLike;
  treeData: TreeDataLike;
  selectedPath: string | null;
  setSelectedPath: (path: string | null) => void;
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  changedOnly: boolean;
  setChangedOnly: (value: boolean) => void;
}

export interface TreeController {
  reveal: (path: string, options?: { directory?: boolean }) => Promise<boolean>;
  collapseAll: () => void;
}
