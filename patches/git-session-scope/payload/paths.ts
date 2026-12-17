/** Path and tool-call helpers shared by the scope runtime and its tests. */

export interface ReaddirEntry {
  name: string;
  path?: string;
  type?: string;
  isSymbolicLink?: boolean;
}

export type Readdir = (args: { path: string; includeHidden: boolean }) => Promise<ReaddirEntry[]>;

const SKIP_DIRECTORY_NAMES = new Set([
  'node_modules',
  'dist',
  'build',
  'target',
  'vendor',
  'coverage',
  '.git',
  '.hg',
  '.svn',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
]);

export const SCAN_MAX_DEPTH = 6;
export const SCAN_MAX_DIRECTORIES = 2500;
const SCAN_CONCURRENCY = 8;

/** Collapse separators and `.`/`..` segments; returns an absolute POSIX-style path when given one. */
export function normalizePath(raw: string): string {
  const value = raw.trim().replace(/\\/g, '/');
  if (!value) return '';
  const absolute = value.startsWith('/');
  const parts: string[] = [];
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
      continue;
    }
    parts.push(part);
  }
  const joined = `${absolute ? '/' : ''}${parts.join('/')}`;
  return joined || (absolute ? '/' : '');
}

/** True when `child` is `parent` itself or below it. */
export function isInside(parent: string, child: string): boolean {
  const base = normalizePath(parent);
  const target = normalizePath(child);
  if (!base || !target) return false;
  if (base === '/') return target.startsWith('/');
  return target === base || target.startsWith(`${base}/`);
}

/** True when `child` is strictly below `parent`. */
export function isStrictlyInside(parent: string, child: string): boolean {
  const base = normalizePath(parent);
  const target = normalizePath(child);
  return base !== '' && target !== base && isInside(base, target);
}

export function relativePath(parent: string, child: string): string {
  const base = normalizePath(parent);
  const target = normalizePath(child);
  if (!base || !target || target === base) return '';
  return target.startsWith(`${base}/`) ? target.slice(base.length + 1) : '';
}

/** A readable label for a nested repository: its workspace-relative path. */
export function repoLabel(workspacePath: string, repoRoot: string): string {
  const relative = relativePath(workspacePath, repoRoot);
  return relative || normalizePath(repoRoot);
}

export function resolveCandidatePath(workspacePath: string, rawPath: string): string | null {
  const raw = rawPath.trim();
  if (!raw || raw.startsWith('~')) return null;
  const root = normalizePath(workspacePath);
  if (!root) return null;
  const converted = raw.replace(/\\/g, '/');
  if (converted.startsWith('/')) {
    const normalized = normalizePath(converted);
    return normalized && isInside(root, normalized) ? normalized : null;
  }
  const normalized = normalizePath(`${root}/${converted}`);
  return normalized && isInside(root, normalized) ? normalized : null;
}

/** Longest repository root containing `absolutePath`. */
export function repoForAbsolutePath(
  workspacePath: string,
  repos: readonly string[],
  absolutePath: string,
): string | null {
  if (!isInside(workspacePath, absolutePath)) return null;
  let match: string | null = null;
  for (const repo of repos) {
    const normalized = normalizePath(repo);
    if (!normalized) continue;
    if (absolutePath === normalized || absolutePath.startsWith(`${normalized}/`)) {
      if (!match || normalized.length > match.length) match = normalized;
    }
  }
  return match;
}

export function repoForToolPath(
  workspacePath: string,
  repos: readonly string[],
  rawPath: string,
): string | null {
  const candidate = resolveCandidatePath(workspacePath, rawPath);
  if (!candidate) return null;
  return repoForAbsolutePath(workspacePath, repos, candidate);
}

const PATCH_TEXT_PATTERNS: RegExp[] = [
  /\*\*\* (?:Add|Update|Delete) File:\s*([^\r\n]+)/g,
  /\*\*\* Move to:\s*([^\r\n]+)/g,
  /^\+\+\+ (?:b\/)?([^\r\n\t]+)/gm,
  /^--- (?:a\/)?([^\r\n\t]+)/gm,
  /^diff --git a\/(.+?) b\/(.+?)$/gm,
];

function scanPatchText(text: string, add: (value: string) => void): void {
  if (!text || text.length > 4 * 1024 * 1024) return;
  for (const pattern of PATCH_TEXT_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      for (const group of match.slice(1)) {
        if (typeof group === 'string' && group.trim() && group.trim() !== '/dev/null') {
          add(group.trim());
        }
      }
    }
  }
}

const PATH_KEYS = new Set([
  'path',
  'filePath',
  'file_path',
  'targetPath',
  'target_path',
  'sourcePath',
  'source_path',
  'oldPath',
  'old_path',
  'newPath',
  'new_path',
  'filename',
  'file',
  'directory',
  'dir',
]);

const LIST_KEYS = new Set([
  'paths',
  'files',
  'filePaths',
  'file_paths',
  'changes',
  'edits',
  'operations',
  'targets',
  'items',
]);

const NESTED_KEYS = new Set(['rawInput', 'input', 'raw', 'parameters', 'arguments']);
const TEXT_KEYS = new Set(['patch', 'diff', 'content', 'input', 'command', 'cmd']);

/** Collect file paths out of a tool call input object, JSON string or unified/apply_patch text. */
export function extractToolPaths(input: unknown): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      found.push(trimmed);
    }
  };
  const walk = (value: unknown, depth: number): void => {
    if (depth > 4 || value == null) return;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (typeof parsed === 'object' && parsed !== null) {
            walk(parsed, depth + 1);
            if (found.length > 0) return;
          }
        } catch {
          // Not JSON: fall through to patch-text scanning.
        }
      }
      scanPatchText(value, add);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    if (typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (PATH_KEYS.has(key)) {
        if (typeof child === 'string') add(child);
        else if (typeof child === 'object' && child !== null) walk(child, depth + 1);
        continue;
      }
      if (LIST_KEYS.has(key)) {
        if (typeof child === 'string') add(child);
        else walk(child, depth + 1);
        continue;
      }
      if (typeof child === 'string') {
        if (TEXT_KEYS.has(key)) scanPatchText(child, add);
        continue;
      }
      if (typeof child === 'object' && child !== null && NESTED_KEYS.has(key)) {
        walk(child, depth + 1);
      }
    }
  };
  walk(input, 0);
  return found;
}

export type ToolFamily = 'write' | 'read' | 'search' | 'shell' | null;

/** Classify a tool name/title without trusting the payload provider. */
export function toolFamily(name: string, kind: string, title: string): ToolFamily {
  const raw = `${name} ${title} ${kind}`.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  if (/(^|_)(switch_mode|exited_plan_mode|exit_plan_mode)(_|$)/.test(lower)) return null;
  if (
    /(^|_)(todo|plan|goal|permission|question)/.test(lower) &&
    !/(edit|write|create|patch|replace)/.test(lower)
  ) {
    return null;
  }
  if (/(^|_)(read|view|open|cat|head|tail|read_file|list_dir|list_files)(_|$)/.test(lower)) return 'read';
  if (/(^|_)(search|grep|find|glob|list|ls|dir|tree|query|lookup)(_|$)/.test(lower)) return 'search';
  if (/(^|_)(execute|run|exec|bash|shell|command|terminal)(_|$)/.test(lower)) return 'shell';
  if (
    /(^|_)(edit|patch|replace|multi_edit|multiedit|write|create|save|apply_patch|delete|remove|rename|move|insert|notebookedit)(_|$)/.test(
      lower,
    ) ||
    /(edit|write|apply_patch|replace|patch|delete|remove)/.test(lower)
  ) {
    return 'write';
  }
  return null;
}

/** Commands that only reference a repository are usable as an auxiliary focus hint. */
export function reposInCommand(command: string, workspacePath: string, repos: readonly string[]): string[] {
  const text = command.replace(/\\/g, '/');
  if (!text) return [];
  const matches: Array<{ repo: string; index: number; length: number }> = [];
  for (const repo of repos) {
    const normalized = normalizePath(repo);
    const relative = relativePath(workspacePath, normalized);
    for (const needle of [normalized, relative]) {
      if (!needle || needle.length < 3) continue;
      let at = text.indexOf(needle);
      let guard = 0;
      while (at >= 0 && guard < 20) {
        guard += 1;
        const before = at === 0 ? '' : (text[at - 1] ?? '');
        const after = text[at + needle.length] ?? '';
        const boundaryBefore = !before || /[\s"'=:([]/.test(before);
        const boundaryAfter = !after || /[\s'"/)\]},;]/.test(after);
        if (boundaryBefore && boundaryAfter) {
          matches.push({ repo: normalized, index: at, length: needle.length });
          break;
        }
        at = text.indexOf(needle, at + needle.length);
      }
    }
  }
  matches.sort((a, b) => a.index - b.index || b.length - a.length);
  return [...new Set(matches.map((match) => match.repo))];
}

/**
 * Bounded breadth-first discovery of nested repositories. `.git` can be a
 * directory or a file (linked worktrees/submodules); heavy dependency and
 * build directories are skipped and recursion continues inside a found repo
 * so repositories nested in repositories are discovered too.
 */
export async function scanNestedRepositories(
  workspacePath: string,
  readdir: Readdir,
  options: { maxDepth?: number; maxDirectories?: number; concurrency?: number } = {},
): Promise<string[]> {
  const root = normalizePath(workspacePath);
  if (!root) return [];
  const maxDepth = options.maxDepth ?? SCAN_MAX_DEPTH;
  const maxDirectories = options.maxDirectories ?? SCAN_MAX_DIRECTORIES;
  const concurrency = Math.max(1, options.concurrency ?? SCAN_CONCURRENCY);
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  const queued = new Set<string>([root]);
  const visited = new Set<string>();
  const repos = new Set<string>();
  let processed = 0;

  const readEntries = async (dir: string): Promise<ReaddirEntry[]> => {
    try {
      const entries = await readdir({ path: dir, includeHidden: true });
      return Array.isArray(entries) ? entries : [];
    } catch {
      return [];
    }
  };

  let active = 0;
  await new Promise<void>((resolve) => {
    const next = (): void => {
      while (active < concurrency && queue.length > 0 && processed < maxDirectories) {
        const item = queue.shift()!;
        if (visited.has(item.dir)) continue;
        visited.add(item.dir);
        processed += 1;
        active += 1;
        void readEntries(item.dir).then((entries) => {
          if (item.depth >= 1 && entries.some((entry) => entry?.name === '.git')) {
            repos.add(item.dir);
          }
          if (item.depth < maxDepth) {
            for (const entry of entries) {
              if (!entry || entry.isSymbolicLink) continue;
              const name = entry.name;
              if (!name || SKIP_DIRECTORY_NAMES.has(name)) continue;
              const type = entry.type;
              if (type && type !== 'directory' && type !== 'dir') continue;
              const child = normalizePath(entry.path || `${item.dir}/${name}`);
              if (!child || child === item.dir || !isInside(root, child)) continue;
              if (visited.has(child) || queued.has(child)) continue;
              queued.add(child);
              queue.push({ dir: child, depth: item.depth + 1 });
            }
          }
          active -= 1;
          next();
        });
      }
      if (active === 0 && (queue.length === 0 || processed >= maxDirectories)) {
        queue.length = 0;
        resolve();
      }
    };
    next();
  });

  return [...repos].sort((a, b) => repoLabel(root, a).localeCompare(repoLabel(root, b)));
}
