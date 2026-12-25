import { envPaths, isSafeAbsolutePath, parentDir, resolveEnvPaths, type JoinPath } from '../lib/paths.js';

/** Unix socket paths are limited to 108 bytes including the trailing NUL. */
export const SOCKET_PATH_LIMIT = 100;

const CHILD_ENV_KEYS = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'TZ',
  'ZCODE_DATA_DIR',
  'ZCODE_ENV_ROOT',
] as const;

export interface NodePathLike {
  join(...parts: string[]): string;
}

export interface NodeOsLike {
  homedir(): string;
  tmpdir(): string;
}

export interface NodeFsLike {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
  readFileSync(path: string): Uint8Array;
  writeFileSync(path: string, data: string | Uint8Array, options?: { mode?: number }): void;
  appendFileSync?(path: string, data: string, options?: { mode?: number }): void;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): void;
  renameSync(from: string, to: string): void;
  rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  chmodSync(path: string, mode: number): void;
}

export interface NodeCryptoLike {
  randomBytes(size: number): { toString(encoding: 'hex'): string };
  createHash(algorithm: string): { update(data: string): { digest(encoding: 'hex'): string } };
}

export interface PayloadHost {
  require: (id: string) => unknown;
  electron?: unknown;
}

let tempCounter = 0;

function nextTempSuffix(): string {
  tempCounter += 1;
  return `${Date.now().toString(36)}-${tempCounter.toString(36)}`;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Read the process environment where a host process exists. */
export function readProcessEnv(): Record<string, string | undefined> {
  return typeof process !== 'undefined' ? process.env : {};
}

/** Resolve `<dataDir>/env`; an explicit override is accepted only when it is a safe absolute path. */
export function resolveRoot(host: PayloadHost, override?: string): string {
  const path = host.require('node:path') as NodePathLike;
  const join: JoinPath = (...parts: string[]) => path.join(...parts);
  const raw = override?.trim();
  if (raw && isSafeAbsolutePath(raw)) return envPaths(join(raw), join).root;
  const os = host.require('node:os') as NodeOsLike;
  const env = readProcessEnv();
  return resolveEnvPaths({ home: os.homedir(), env, join }).root;
}

export interface SocketPathInfo {
  socketPath: string;
  fallback: boolean;
}

/**
 * Keep the socket under `<envRoot>/kernel/env.sock` unless the absolute path
 * would overflow the Unix socket address limit; then use `/tmp/zcode-env-<uid>.sock`.
 */
export function computeSocketPath(root: string, host: PayloadHost): SocketPathInfo {
  const path = host.require('node:path') as NodePathLike;
  const normal = path.join(root, 'kernel', 'env.sock');
  if (Buffer.byteLength(normal, 'utf8') <= SOCKET_PATH_LIMIT) {
    return { socketPath: normal, fallback: false };
  }
  const os = host.require('node:os') as NodeOsLike;
  const processLike = process as { getuid?: () => number };
  const uid = typeof processLike.getuid === 'function' ? processLike.getuid() : 0;
  return { socketPath: path.join(os.tmpdir(), `zcode-env-${uid}.sock`), fallback: true };
}

export function ensurePrivateDir(fs: NodeFsLike, dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Best effort: the directory may be owned by the host already.
  }
}

export function writeFileAtomic(fs: NodeFsLike, path: string, data: string | Uint8Array, mode: number): void {
  const temp = `${path}.${process.pid}.${nextTempSuffix()}.tmp`;
  try {
    fs.writeFileSync(temp, data, { mode });
    try {
      fs.chmodSync(temp, mode);
    } catch {
      // Best effort; the mode option already applied to a fresh file.
    }
    fs.renameSync(temp, path);
    try {
      fs.chmodSync(path, mode);
    } catch {
      // Best effort.
    }
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Best-effort cleanup.
    }
    throw error;
  }
}

export function writeIfChanged(fs: NodeFsLike, path: string, content: string, mode: number): boolean {
  try {
    if (fs.existsSync(path) && fs.readFileSync(path, 'utf8') === content) return false;
  } catch {
    // Unreadable or partial files are replaced below.
  }
  writeFileAtomic(fs, path, content, mode);
  return true;
}

export function contentHashPrefix(crypto: NodeCryptoLike, content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 12);
}

function isUsableToken(value: string): boolean {
  return value.length > 0 && value.length <= 1024 && !/[\r\n\0]/.test(value);
}

/** Read a token without throwing; returns null when the file is missing or malformed. */
export function readTokenValue(fs: NodeFsLike, tokenPath: string): string | null {
  try {
    const raw = fs.readFileSync(tokenPath, 'utf8').trim();
    return isUsableToken(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Reuse `<envRoot>/kernel/token` when valid, otherwise generate 32 random bytes as hex. */
export function readOrCreateToken(fs: NodeFsLike, crypto: NodeCryptoLike, tokenPath: string): string {
  ensurePrivateDir(fs, parentDir(tokenPath));
  const existing = readTokenValue(fs, tokenPath);
  if (existing) {
    try {
      fs.chmodSync(tokenPath, 0o600);
    } catch {
      // Best effort.
    }
    return existing;
  }
  const token = crypto.randomBytes(32).toString('hex');
  writeFileAtomic(fs, tokenPath, `${token}\n`, 0o600);
  return token;
}

export function buildChildEnv(source: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of CHILD_ENV_KEYS) {
    const value = source[key];
    if (typeof value === 'string') env[key] = value;
  }
  return env;
}

/** Append one line to `<envRoot>/kernel/kernel.log`; never log tokens or secrets here. */
export function appendLog(fs: NodeFsLike, logPath: string, message: string): void {
  try {
    try {
      fs.mkdirSync(parentDir(logPath), { recursive: true, mode: 0o700 });
    } catch {
      // The caller normally created the directory already.
    }
    const line = `${new Date().toISOString()} ${message.replace(/[\r\n]+/g, ' ')}\n`;
    if (typeof fs.appendFileSync === 'function') {
      fs.appendFileSync(logPath, line, { mode: 0o600 });
    } else {
      const previous = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
      fs.writeFileSync(logPath, `${previous}${line}`, { mode: 0o600 });
    }
    try {
      fs.chmodSync(logPath, 0o600);
    } catch {
      // Best effort.
    }
  } catch {
    // Logging must never take the kernel down.
  }
}
