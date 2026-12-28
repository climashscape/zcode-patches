import { EVENT_TASKS_MCP_SERVER } from '../lib/ipc.js';

export interface CliFs {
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

export interface CliPath {
  join(...parts: string[]): string;
}

export interface CliOs {
  homedir(): string;
}

export interface CliHost {
  fs: CliFs;
  path: CliPath;
  os: CliOs;
}

export interface EventTasksCliData {
  serverCode?: string;
  serverHash?: string;
  clientVersion?: string;
}

export interface EventServerConfig {
  type: 'stdio';
  command: string;
  args: string[];
  env: Record<string, string>;
  timeoutMs: number;
  isolation: 'session' | 'workspace';
  protocolVersion: 'legacy' | 'auto' | '2026-07-28';
  source: { kind: 'builtin' };
}

export interface EventTasksCliGlobal {
  serverConfig(sessionId?: string, workspacePath?: string): Record<string, EventServerConfig> | null;
}

declare global {
  var __zcodeEventTasksCli: EventTasksCliGlobal | undefined;
}

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const HASH_PATTERN = /^[0-9a-f]{12}$/u;
let tempCounter = 0;

function envRecord(): Record<string, string | undefined> {
  return typeof process !== 'undefined' ? process.env : {};
}

function isSafeAbsolutePath(value: string | undefined): boolean {
  const text = value?.trim();
  return Boolean(text && text.startsWith('/') && !text.split('/').includes('..'));
}

function resolveDataDir(host: CliHost, env: Record<string, string | undefined>): string {
  const override = env.ZCODE_DATA_DIR?.trim();
  if (isSafeAbsolutePath(override)) return host.path.join(override as string);
  return host.path.join(host.os.homedir(), '.zcode');
}

function settingsEnabled(host: CliHost, env: Record<string, string | undefined>): boolean {
  try {
    const file = host.path.join(resolveDataDir(host, env), 'zcode-patches', 'settings.json');
    if (!host.fs.existsSync(file)) return false;
    const parsed: unknown = JSON.parse(host.fs.readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return false;
    const units = (parsed as { units?: unknown }).units;
    if (typeof units !== 'object' || units === null) return false;
    return (units as Record<string, unknown>)['event-tasks'] === true;
  } catch {
    return false;
  }
}

function ensurePrivateDir(fs: CliFs, directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: DIRECTORY_MODE });
  try {
    fs.chmodSync(directory, DIRECTORY_MODE);
  } catch {
    // Existing directories outside our control may reject chmod.
  }
}

function writeAtomic(fs: CliFs, target: string, content: string, mode: number): void {
  tempCounter += 1;
  const temp = `${target}.${process.pid}.${Date.now().toString(36)}.${tempCounter.toString(36)}.tmp`;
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

function materializeServer(
  host: CliHost,
  data: EventTasksCliData,
  env: Record<string, string | undefined>,
): {
  scriptPath: string;
  directory: string;
} {
  if (typeof data.serverCode !== 'string' || data.serverCode.length === 0) {
    throw new Error('missing compiled event-tasks MCP server code');
  }
  if (typeof data.serverHash !== 'string' || !HASH_PATTERN.test(data.serverHash)) {
    throw new Error('missing or malformed event-tasks MCP server hash');
  }
  const version = typeof data.clientVersion === 'string' && data.clientVersion ? data.clientVersion : '1.0.0';
  const content = `'use strict';\n(${data.serverCode})({loadModule: require}, ${JSON.stringify({ version })});\n`;
  const directory = host.path.join(resolveDataDir(host, env), 'zcode-patches', 'event-tasks');
  const scriptPath = host.path.join(directory, `event-tasks-mcp-${data.serverHash}.cjs`);
  try {
    if (host.fs.existsSync(scriptPath)) {
      const stats = host.fs.statSync(scriptPath);
      if (stats.isFile() && host.fs.readFileSync(scriptPath, 'utf8') === content) {
        try {
          host.fs.chmodSync(scriptPath, FILE_MODE);
        } catch {
          // Best effort.
        }
        return { scriptPath, directory };
      }
    }
  } catch {
    // Unreadable or partial files are replaced below.
  }
  ensurePrivateDir(host.fs, directory);
  writeAtomic(host.fs, scriptPath, content, FILE_MODE);
  return { scriptPath, directory };
}

function buildServerConfig(
  host: CliHost,
  data: EventTasksCliData,
  sessionId: string | undefined,
  workspacePath: string | undefined,
  env: Record<string, string | undefined>,
): Record<string, EventServerConfig> | null {
  if (!settingsEnabled(host, env)) return null;
  let materialized: { scriptPath: string; directory: string };
  try {
    materialized = materializeServer(host, data, env);
  } catch (error) {
    try {
      console.error(
        `event-tasks: failed to materialize MCP server: ${error instanceof Error ? error.message : String(error)}`,
      );
    } catch {
      // Logging must not break session startup.
    }
    return null;
  }
  const command =
    typeof process !== 'undefined' && typeof process.execPath === 'string' && process.execPath.length > 0
      ? process.execPath
      : 'node';
  const config: EventServerConfig = {
    type: 'stdio',
    command,
    args: ['--no-warnings', materialized.scriptPath],
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ZCODE_SESSION_ID: typeof sessionId === 'string' ? sessionId : '',
      ZCODE_EVENT_TASKS_DIR: materialized.directory,
      ...(typeof workspacePath === 'string' && workspacePath.trim()
        ? { ZCODE_EVENT_TASKS_WORKSPACE: workspacePath.trim() }
        : {}),
    },
    timeoutMs: 600000,
    isolation: 'session',
    protocolVersion: 'legacy',
    source: { kind: 'builtin' },
  };
  return { [EVENT_TASKS_MCP_SERVER]: config };
}

export default function install(host: CliHost, data: EventTasksCliData = {}): void {
  globalThis.__zcodeEventTasksCli = {
    serverConfig: (sessionId?: string, workspacePath?: string) =>
      buildServerConfig(host, data, sessionId, workspacePath, envRecord()),
  };
}
