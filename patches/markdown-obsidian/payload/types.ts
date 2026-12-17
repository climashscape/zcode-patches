/** Structural stand-ins for the renderer's React namespace, jsx runtime and workspace services. */

export interface ReactLike {
  useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  useState<T>(initial: T): [T, (value: T) => void];
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
}

export interface JsxLike {
  jsx(type: unknown, props: Record<string, unknown>): unknown;
  jsxs(type: unknown, props: Record<string, unknown>): unknown;
  Fragment: unknown;
}

export interface StatResult {
  type?: string;
}

export interface WorkspaceFile {
  type?: string;
  name?: string;
  path?: string;
}

export interface FileService {
  stat(input: { path: string }): Promise<StatResult | undefined>;
  searchWorkspaceFiles?(input: { rootPath: string; query: string; limit: number }): Promise<WorkspaceFile[]>;
}

export interface PreparedMedia {
  previewId?: string;
  url?: string;
  dataBase64?: string;
  mediaType?: string;
}

export interface MediaPreviewService {
  prepare(input: { path: string; expectedKind?: string }): Promise<PreparedMedia | undefined>;
  release?(input: { previewId: string }): Promise<unknown> | unknown;
}

export interface Services {
  fileService?: FileService;
  mediaPreviewService?: MediaPreviewService;
}

export interface Host {
  /** The renderer's React namespace. */
  react: ReactLike;
  /** The jsx runtime of the same bundle copy. */
  jsx: JsxLike;
  /** `useServices`: workspace services, absent outside the service provider. */
  useServices: () => Services | undefined;
  /** The app's local-link resolver. */
  resolveLink: (workspacePath: unknown, href: unknown, options: { homePath: unknown }) => unknown;
  /** The official MarkdownImage component. */
  markdownImage: Component;
}

export type Component = (props: Record<string, unknown>) => unknown;

export interface WikiTarget {
  target: string;
  alias: string;
  heading: string;
}

export interface Api {
  /** Obsidian media embeds, wiki links and preview markup. */
  expand(source: string, preview: boolean): string;
  /** Resolve a note-relative path against the workspace root. */
  abs(path: string, workspacePath: string | undefined): string;
  /** Parse the sentinel href of a wiki link; `null` when this is not one. */
  wiki(href: string): WikiTarget | null;
  /** Resolve a relative local link against the note's directory when possible. */
  resolveLink(
    workspacePath: unknown,
    href: unknown,
    homePath: unknown,
    basePath: string | undefined,
  ): unknown;
  /** True when link children contain an image, so linked badges keep their image. */
  hasImage(children: unknown): boolean;
  Media: Component;
  WikiLink: Component;
}
