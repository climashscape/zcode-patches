import { mergeSessionRepo, parseScopeSyncState, SYNC_FILE_NAME } from './sync.js';

interface HostFs {
  readFileSync(path: string, encoding: string): string;
  existsSync(path: string): boolean;
}

interface HostOs {
  homedir(): string;
}

interface HostPath {
  join(...parts: string[]): string;
}

interface HostModules {
  fs: HostFs;
  os: HostOs;
  path: HostPath;
}

interface GitScopeHostApi {
  repoFor(taskId: unknown, workspacePath: unknown): Promise<string | null>;
}

declare global {
  var __zcodePatchesGitScopeHost: GitScopeHostApi | undefined;
}

let modules: Promise<HostModules> | undefined;

function loadModules(): Promise<HostModules> {
  modules ??= Promise.all([import('node:fs'), import('node:os'), import('node:path')]).then(
    ([fs, os, path]) => ({
      fs: fs as unknown as HostFs,
      os: os as unknown as HostOs,
      path: path as unknown as HostPath,
    }),
  );
  return modules;
}

function syncFilePath(os: HostOs, path: HostPath): string {
  const env = typeof process !== 'undefined' ? process.env : {};
  const override = env.ZCODE_DATA_DIR?.trim();
  const base =
    override && override.startsWith('/') && !override.split('/').includes('..')
      ? override
      : path.join(os.homedir(), '.zcode');
  return path.join(base, 'zcode-patches', SYNC_FILE_NAME);
}

/**
 * The host process reads the renderer-synced session repository map. A missing
 * or disabled file yields null so the host keeps its official directories.
 */
export default function install(_host: unknown, _data: unknown): void {
  const api: GitScopeHostApi = {
    async repoFor(taskId, workspacePath) {
      try {
        if (typeof taskId !== 'string' || !taskId.trim()) return null;
        if (typeof workspacePath !== 'string' || !workspacePath.trim()) return null;
        const { fs, os, path } = await loadModules();
        let raw: string;
        try {
          raw = fs.readFileSync(syncFilePath(os, path), 'utf8');
        } catch {
          return null;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return null;
        }
        const state = parseScopeSyncState(parsed);
        if (!state || !state.enabled) return null;
        const repo = state.sessions[taskId];
        if (!repo) return null;
        const workspace = workspacePath.trim();
        const merged = mergeSessionRepo(
          { workspacePath: workspace, additionalDirectories: [] as string[] },
          repo,
          workspace,
        );
        if (!merged.additionalDirectories?.includes(repo)) return null;
        return fs.existsSync(path.join(repo, '.git')) ? repo : null;
      } catch {
        return null;
      }
    },
  };
  globalThis.__zcodePatchesGitScopeHost = api;
}
