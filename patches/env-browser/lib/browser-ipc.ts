/**
 * File-based request/response protocol shared by the env-session MCP server and
 * the standalone browser main process. Pure validation and filesystem helpers
 * with no Node module imports; both payloads bundle this module.
 */

export const BROWSER_IPC_DIR_NAME = 'browser-ipc';
export const BROWSER_IPC_REQUESTS_DIR = 'requests';
export const BROWSER_IPC_RESPONSES_DIR = 'responses';
export const BROWSER_IPC_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
export const MAX_BROWSER_IPC_REQUEST_BYTES = 256 * 1024;
export const MAX_BROWSER_IPC_RESPONSE_BYTES = 4 * 1024 * 1024;
export const BROWSER_IPC_STALE_MS = 60_000;

export type BrowserIpcJoin = (...parts: string[]) => string;

export interface BrowserIpcPaths {
  root: string;
  requestsDir: string;
  responsesDir: string;
  requestFile(id: string): string;
  responseFile(id: string): string;
}

export interface BrowserIpcErrorShape {
  code: string;
  message: string;
}

export interface BrowserIpcRequest {
  id: string;
  action: string;
  params: Record<string, unknown>;
  createdAt: string;
}

export interface BrowserIpcSuccessResponse {
  id: string;
  ok: true;
  result: unknown;
}

export interface BrowserIpcErrorResponse {
  id: string;
  ok: false;
  error: BrowserIpcErrorShape;
}

export type BrowserIpcResponse = BrowserIpcSuccessResponse | BrowserIpcErrorResponse;

export interface BrowserIpcFs {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string, options?: { mode?: number }): void;
  chmodSync(path: string, mode: number): void;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): unknown;
  renameSync(from: string, to: string): void;
  unlinkSync(path: string): void;
  readdirSync(path: string): string[];
  lstatSync(path: string): {
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
    size?: number;
    mtimeMs?: number;
  };
  statSync(path: string): {
    isFile(): boolean;
    isDirectory(): boolean;
    size?: number;
    mtimeMs?: number;
  };
}

export function browserIpcPaths(stateDir: string, join: BrowserIpcJoin): BrowserIpcPaths {
  const root = join(stateDir, BROWSER_IPC_DIR_NAME);
  const requestsDir = join(root, BROWSER_IPC_REQUESTS_DIR);
  const responsesDir = join(root, BROWSER_IPC_RESPONSES_DIR);
  return {
    root,
    requestsDir,
    responsesDir,
    requestFile: (id: string) => join(requestsDir, `${id}.json`),
    responseFile: (id: string) => join(responsesDir, `${id}.json`),
  };
}

export function isValidBrowserIpcId(value: unknown): value is string {
  return typeof value === 'string' && BROWSER_IPC_ID_PATTERN.test(value);
}

/** Return the id encoded in `<id>.json`, or null for illegal file names. */
export function browserIpcIdFromFileName(name: string): string | null {
  if (typeof name !== 'string' || !name.endsWith('.json')) return null;
  const id = name.slice(0, -'.json'.length);
  return isValidBrowserIpcId(id) ? id : null;
}

export function browserIpcChildPath(dir: string, name: string): string {
  return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseBrowserIpcRequest(raw: string, expectedId: string): BrowserIpcRequest | null {
  if (!isValidBrowserIpcId(expectedId)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed)) return null;
  if (parsed.id !== expectedId) return null;
  if (typeof parsed.action !== 'string') return null;
  const action = parsed.action.trim();
  if (action.length === 0 || action.length > 128) return null;
  let params: Record<string, unknown> = {};
  if (parsed.params !== undefined) {
    if (!isPlainRecord(parsed.params)) return null;
    params = parsed.params;
  }
  let createdAt = '';
  if (typeof parsed.createdAt === 'string') createdAt = parsed.createdAt;
  else if (typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)) {
    createdAt = String(parsed.createdAt);
  } else if (parsed.createdAt !== undefined) {
    return null;
  }
  return { id: expectedId, action, params, createdAt };
}

export function parseBrowserIpcResponse(raw: string, expectedId: string): BrowserIpcResponse | null {
  if (!isValidBrowserIpcId(expectedId)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed) || parsed.id !== expectedId || typeof parsed.ok !== 'boolean') return null;
  if (parsed.ok) {
    return { id: expectedId, ok: true, result: parsed.result ?? null };
  }
  const error = parsed.error;
  if (!isPlainRecord(error)) return null;
  if (typeof error.code !== 'string' || error.code.length === 0) return null;
  if (typeof error.message !== 'string' || error.message.length === 0) return null;
  return { id: expectedId, ok: false, error: { code: error.code, message: error.message } };
}

function ensurePrivateDir(fs: BrowserIpcFs, dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Existing directories outside our control may reject chmod.
  }
}

export function ensureBrowserIpcDirs(fs: BrowserIpcFs, paths: BrowserIpcPaths): void {
  ensurePrivateDir(fs, paths.root);
  ensurePrivateDir(fs, paths.requestsDir);
  ensurePrivateDir(fs, paths.responsesDir);
}

function tempPathFor(target: string): string {
  const pid = typeof process !== 'undefined' && typeof process.pid === 'number' ? process.pid : 0;
  const random = Math.random().toString(36).slice(2, 10);
  return `${target}.${pid}.${Date.now().toString(36)}.${random}.tmp`;
}

export function writeBrowserIpcFileAtomic(fs: BrowserIpcFs, target: string, content: string): void {
  const temp = tempPathFor(target);
  try {
    fs.writeFileSync(temp, content, { mode: 0o600 });
    try {
      fs.chmodSync(temp, 0o600);
    } catch {
      // The mode option already applied to a fresh file.
    }
    fs.renameSync(temp, target);
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      // Best effort.
    }
  } catch (error) {
    removeBrowserIpcFile(fs, temp);
    throw error;
  }
}

export function writeBrowserIpcJson(
  fs: BrowserIpcFs,
  target: string,
  value: BrowserIpcRequest | BrowserIpcResponse,
): void {
  writeBrowserIpcFileAtomic(fs, target, `${JSON.stringify(value)}\n`);
}

export function removeBrowserIpcFile(fs: BrowserIpcFs, file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // Missing files are already cleaned up.
  }
}

/** Delete request/response files older than maxAgeMs; returns the number removed. */
export function cleanupStaleBrowserIpcFiles(
  fs: BrowserIpcFs,
  paths: BrowserIpcPaths,
  maxAgeMs: number = BROWSER_IPC_STALE_MS,
  now: number = Date.now(),
): number {
  let removed = 0;
  for (const dir of [paths.requestsDir, paths.responsesDir]) {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const target = browserIpcChildPath(dir, name);
      try {
        const stat = fs.lstatSync(target);
        if (stat.isDirectory()) continue;
        const mtime = typeof stat.mtimeMs === 'number' ? stat.mtimeMs : Number.NaN;
        if (!Number.isFinite(mtime)) continue;
        if (now - mtime > maxAgeMs) {
          fs.unlinkSync(target);
          removed += 1;
        }
      } catch {
        // Skip entries that vanished or cannot be inspected.
      }
    }
  }
  return removed;
}
