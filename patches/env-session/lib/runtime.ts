import { isSafeAbsolutePath, resolveEnvPaths } from '../../env-kernel/lib/paths.js';

export const ENV_SESSION_ID = 'env-session';
export const SERVER_NAME = 'env_kernel';

export interface RuntimeFs {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(fd: number, data: Uint8Array | string): void;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): unknown;
  openSync(path: string, flags: string, mode: number): number;
  closeSync(fd: number): void;
  fsyncSync(fd: number): void;
  renameSync(from: string, to: string): void;
  unlinkSync(path: string): void;
  chmodSync(path: string, mode: number): void;
  statSync(path: string): { isFile(): boolean; size: number };
}

export interface RuntimePath {
  join(...parts: string[]): string;
}

export interface RuntimeOs {
  homedir(): string;
}

export interface RuntimeHost {
  fs: RuntimeFs;
  path: RuntimePath;
  os: RuntimeOs;
}

export interface EnvSessionData {
  serverCode?: string;
  serverHash?: string;
  clientVersion?: string;
}

export interface ServerConfig {
  type: 'stdio';
  command: string;
  args: string[];
  env: Record<string, string>;
  timeoutMs: number;
  isolation: 'session' | 'workspace';
  protocolVersion: 'legacy' | 'auto' | '2026-07-28';
  source: { kind: 'builtin' };
}

export interface MaterializedServer {
  scriptPath: string;
  root: string;
  hash: string;
}

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const SCRIPT_HASH = /^[0-9a-f]{12}$/u;

function envRecord(): Record<string, string | undefined> {
  return typeof process !== 'undefined' ? process.env : {};
}

function resolveDataDir(path: RuntimePath, os: RuntimeOs, env: Record<string, string | undefined>): string {
  const override = env.ZCODE_DATA_DIR?.trim();
  if (override && isSafeAbsolutePath(override)) return path.join(override);
  return path.join(os.homedir(), '.zcode');
}

export function resolveEnvRoot(
  path: RuntimePath,
  os: RuntimeOs,
  env: Record<string, string | undefined> = envRecord(),
): string {
  const join = (...parts: string[]): string => path.join(...parts);
  return resolveEnvPaths({ home: os.homedir(), env, join }).root;
}

export function settingsEnabled(
  fs: RuntimeFs,
  path: RuntimePath,
  os: RuntimeOs,
  env: Record<string, string | undefined> = envRecord(),
): boolean {
  try {
    const file = path.join(resolveDataDir(path, os, env), 'zcode-patches', 'settings.json');
    if (!fs.existsSync(file)) return false;
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return false;
    const units = (parsed as { units?: unknown }).units;
    if (typeof units !== 'object' || units === null) return false;
    return (units as Record<string, unknown>)[ENV_SESSION_ID] === true;
  } catch {
    return false;
  }
}

function ensurePrivateDir(fs: RuntimeFs, directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: DIRECTORY_MODE });
  try {
    fs.chmodSync(directory, DIRECTORY_MODE);
  } catch {
    // Existing directories outside our control may reject chmod.
  }
}

function writeAtomic(fs: RuntimeFs, target: string, content: string, mode: number): void {
  const temp = `${target}.${process.pid}.${Date.now().toString(36)}.${Math.random()
    .toString(36)
    .slice(2, 8)}.tmp`;
  let fd: number | null = null;
  try {
    fd = fs.openSync(temp, 'wx', mode);
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.chmodSync(temp, mode);
    fs.renameSync(temp, target);
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // The descriptor may already be closed.
      }
    }
    try {
      fs.unlinkSync(temp);
    } catch {
      // The temporary file may already be gone.
    }
    throw error;
  }
}

export function materializeServer(
  host: RuntimeHost,
  data: EnvSessionData,
  env: Record<string, string | undefined> = envRecord(),
): MaterializedServer {
  if (typeof data.serverCode !== 'string' || data.serverCode.length === 0) {
    throw new Error('missing compiled MCP server code');
  }
  if (typeof data.serverHash !== 'string' || !SCRIPT_HASH.test(data.serverHash)) {
    throw new Error('missing or malformed server hash');
  }
  const clientVersion =
    typeof data.clientVersion === 'string' && data.clientVersion.length > 0 ? data.clientVersion : 'unknown';
  const content = `'use strict';\n(${data.serverCode})({require: require}, ${JSON.stringify({
    clientVersion,
  })});\n`;
  const root = resolveEnvRoot(host.path, host.os, env);
  const directory = host.path.join(root, 'kernel');
  const scriptPath = host.path.join(directory, `env-mcp-${data.serverHash}.cjs`);
  try {
    if (host.fs.existsSync(scriptPath)) {
      const stats = host.fs.statSync(scriptPath);
      if (stats.isFile() && host.fs.readFileSync(scriptPath, 'utf8') === content) {
        try {
          host.fs.chmodSync(scriptPath, FILE_MODE);
        } catch {
          // Best effort.
        }
        return { scriptPath, root, hash: data.serverHash };
      }
    }
  } catch {
    // Unreadable or partial files are replaced below.
  }
  ensurePrivateDir(host.fs, directory);
  writeAtomic(host.fs, scriptPath, content, FILE_MODE);
  return { scriptPath, root, hash: data.serverHash };
}

export function buildServerConfig(
  host: RuntimeHost,
  data: EnvSessionData,
  sessionId: string | undefined,
  env: Record<string, string | undefined> = envRecord(),
): Record<string, ServerConfig> | null {
  if (!settingsEnabled(host.fs, host.path, host.os, env)) return null;
  let materialized: MaterializedServer;
  try {
    materialized = materializeServer(host, data, env);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      console.error(`env-session: failed to materialize MCP server: ${message}`);
    } catch {
      // Logging must not break session startup.
    }
    return null;
  }
  const command =
    typeof process !== 'undefined' && typeof process.execPath === 'string' && process.execPath.length > 0
      ? process.execPath
      : 'node';
  const config: ServerConfig = {
    type: 'stdio',
    command,
    args: ['--no-warnings', materialized.scriptPath],
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ZCODE_SESSION_ID: typeof sessionId === 'string' ? sessionId : '',
      ZCODE_ENV_ROOT: materialized.root,
    },
    timeoutMs: 600000,
    isolation: 'session',
    protocolVersion: 'legacy',
    source: { kind: 'builtin' },
  };
  return { [SERVER_NAME]: config };
}
