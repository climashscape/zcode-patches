import {
  envPaths,
  isSafeAbsolutePath,
  isSafePathSegment,
  resolveEnvPaths,
  type JoinPath,
} from '../../env-kernel/lib/paths.js';
import {
  ENV_METHODS,
  MAX_LINE_BYTES,
  parseResponse,
  type EnvResponse,
} from '../../env-kernel/lib/protocol.js';
import {
  computeSocketPath,
  ensurePrivateDir,
  errorMessage,
  readProcessEnv,
  readTokenValue,
  writeFileAtomic,
  type NodeFsLike,
  type NodePathLike,
  type PayloadHost,
} from '../../env-kernel/payload/util.js';
import {
  BROWSER_IPC_STALE_MS,
  MAX_BROWSER_IPC_RESPONSE_BYTES,
  browserIpcPaths,
  cleanupStaleBrowserIpcFiles,
  ensureBrowserIpcDirs,
  isValidBrowserIpcId,
  parseBrowserIpcResponse,
  removeBrowserIpcFile,
  writeBrowserIpcJson,
  type BrowserIpcFs,
  type BrowserIpcPaths,
  type BrowserIpcRequest,
  type BrowserIpcResponse,
} from '../../env-browser/lib/browser-ipc.js';

export interface ReadableStreamLike {
  setEncoding?(encoding: string): unknown;
  on(event: string, listener: (...args: never[]) => void): unknown;
}

export interface WritableStreamLike {
  write(chunk: string): boolean | void;
}

export interface ProcessLike {
  on(event: string, listener: (...args: never[]) => void): unknown;
  removeListener?(event: string, listener: (...args: never[]) => void): unknown;
  off?(event: string, listener: (...args: never[]) => void): unknown;
  exit?(code?: number): never | void;
}

export interface ServerHost extends PayloadHost {
  require: (id: string) => unknown;
  stdin?: ReadableStreamLike;
  stdout?: WritableStreamLike;
  stderr?: WritableStreamLike;
  env?: Record<string, string | undefined>;
  process?: ProcessLike;
}

export interface EnvMcpServerData {
  clientVersion?: unknown;
  browserIpcTimeoutMs?: unknown;
  [key: string]: unknown;
}

export interface JsonRpcSuccess {
  jsonrpc: '2.0';
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: '2.0';
  id: string | number | null;
  error: { code: number; message: string; data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

export interface EnvMcpServerController {
  readonly serverName: string;
  readonly root: string;
  readonly socketPath: string;
  readonly tokenPath: string;
  readonly sessionId: string;
  browserIpcRequest(
    action: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number },
  ): Promise<unknown>;
  handleMessage(message: unknown): Promise<JsonRpcResponse | null>;
  handleLine(line: string): Promise<void>;
  close(): Promise<void>;
}

interface ReadlineInterfaceLike {
  on(event: 'line', listener: (line: string) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  close(): void;
}

interface ReadlineModuleLike {
  createInterface(options: { input: unknown; crlfDelay?: number; terminal?: boolean }): ReadlineInterfaceLike;
}

interface NetSocketLike {
  setEncoding?(encoding: string): unknown;
  setTimeout?(ms: number, listener: () => void): unknown;
  write(data: string): boolean;
  destroy(): void;
  on(event: string, listener: (...args: never[]) => void): unknown;
}

interface NetModuleLike {
  createConnection(path: string): NetSocketLike;
}

interface ToolContext {
  sessionId: string;
  root: string;
  host: ServerHost;
  fs: NodeFsLike;
  join: JoinPath;
  invoke(method: string, params?: unknown): Promise<unknown>;
  browserIpcRequest(
    action: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number },
  ): Promise<unknown>;
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  run(args: Record<string, unknown>, context: ToolContext): Promise<unknown>;
}

class KernelCallError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'KernelCallError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

let reloadRequestCounter = 0;
let lastReloadRequestedAt = 0;

function nextReloadNonce(host: ServerHost): { nonce: string; requestedAt: string } {
  reloadRequestCounter += 1;
  const now = Date.now();
  lastReloadRequestedAt = now > lastReloadRequestedAt ? now : lastReloadRequestedAt + 1;
  let random = '';
  try {
    const crypto = host.require('node:crypto') as {
      randomBytes?(size: number): { toString(encoding: 'hex'): string };
    };
    if (typeof crypto.randomBytes === 'function') {
      random = crypto.randomBytes(12).toString('hex');
    }
  } catch {
    random = '';
  }
  if (random.length === 0) random = Math.random().toString(36).slice(2, 14);
  return {
    nonce: `${reloadRequestCounter.toString(36)}-${random}`,
    requestedAt: new Date(lastReloadRequestedAt).toISOString(),
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(message));
    }, timeoutMs);
    const maybeUnref = (timer as unknown as { unref?: () => void }).unref;
    if (typeof maybeUnref === 'function') maybeUnref.call(timer);
    void promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(errorMessage(error)));
      },
    );
  });
}

function formatCapabilityList(capabilities: unknown[]): string {
  const items: string[] = [];
  for (const entry of capabilities) {
    if (!isPlainObject(entry)) continue;
    const id = typeof entry.id === 'string' ? entry.id : '';
    if (id.length === 0) continue;
    const version = typeof entry.version === 'string' && entry.version.length > 0 ? `@${entry.version}` : '';
    const disabled = entry.enabled === false ? ' (disabled)' : '';
    items.push(`${id}${version}${disabled}`);
  }
  return items.length > 0 ? items.join(', ') : '（暂无）';
}

function buildCapabilityGuide(root: string, installedText: string): string {
  return [
    '浏览器能力（Browser Capability）编写与安装指南',
    '',
    `环境根目录（envRoot）: ${root}`,
    `当前已装浏览器能力: ${installedText}`,
    '',
    '0. 先按本指南在本地目录写能力包，再用 env_install_capability 安装、env_reload_capability 重新加载并实测。现有权限或 API 不足以完成需求时，先向用户说明缺哪项能力，再按用户决定处理。',
    '',
    '1. 先在本地创建一个绝对路径目录（工作区或临时目录均可），例如 /tmp/my-capability/：',
    '   my-capability/',
    '     manifest.json',
    '     page.js',
    '     page.css',
    '',
    '2. manifest.json 字段（只允许以下字段）：',
    '   - id: 能力唯一标识（字母数字开头，可含 . _ -）',
    '   - version: 语义化版本（semver），例如 "1.0.0"',
    '   - app: 固定为 "browser"',
    '   - name?: 显示名称',
    '   - description?: 描述',
    '   - page?: 页面注入条目数组，每项字段：',
    '       matches: string[]（必填，如 ["https://example.com/*"] 或 ["<all_urls>"]）',
    '       runAt?: "document-start" | "document-end" | "document-idle"（默认 document-idle）',
    '       world?: "isolated" | "main"（默认 isolated；main 需 main-world 权限）',
    '       allFrames?: boolean（默认 false；true 时也注入子框架）',
    '       js?: "相对路径"（能力目录内的 JS 文件，如 "page.js"）',
    '       css?: "相对路径"（能力目录内的 CSS 文件，如 "page.css"）',
    '   - background?: "相对路径"（后台服务脚本，在隔离沙箱中运行）',
    '   - actions?: 动作数组，显示在浏览器菜单；每项字段：',
    '       id: 动作唯一标识；label: 菜单名称；description?: 描述；js: 安全相对路径（动作脚本）',
    '   - permissions?: 权限枚举数组，只能取以下值：',
    '       storage、notify、messages、page-fetch、page-capture、downloads、downloads-handoff、net、ai、assets、main-world、bookmarks、history、open-external',
    '   - hosts?: string[]（net 权限的主机白名单，如 ["api.example.com", "*.example.com"]）',
    '   - protocols?: string[]（open-external 权限的协议白名单，小写且不带冒号，如 ["baiduyunguanjia"]）',
    '   - services?: 本地凭据服务数组，每项 { id, file, host, portField, tokenField, pidField?, auth? }；',
    '       file 是含端口与令牌的 JSON 文件（绝对路径或 ~/...）；host 只能是 127.0.0.1、localhost 或 ::1；',
    '       portField/tokenField/pidField 是该 JSON 的顶层键名；令牌由主进程注入请求头，能力脚本拿不到',
    '   - settings?: 设置项数组，每项 { key, type, label, description?, default?, options?, min?, max?, step? }；',
    '       type 可取 "boolean" | "string" | "number" | "select"（需 options）| "ai-channel"（AI 渠道选择）',
    '   - secrets?: 密钥项数组，每项 { key, label, description? }；密钥只在主进程使用，页面只能读到是否已设置',
    '   - toolbar?: 地址栏按钮数组，每项 { id, label, action, icon?, defaultVisible?, documentUrlPatterns? }；',
    '       action 必须是已声明的动作 id',
    '   - contextMenus?: 页面右键菜单项数组，每项 { id, label, contexts, action, documentUrlPatterns? }；',
    '       contexts 取自 page、link、image、video、audio、selection、frame',
    '',
    '3. 把 js/css 文件放进目录，并在 manifest 里用相对路径引用。page.js 示例：',
    '   (async () => {',
    "     const stored = await cap.storage.get('count');",
    '     const count = Number(stored ?? 0);',
    "     await cap.storage.set('count', count + 1);",
    "     cap.notify('capability loaded: ' + location.href);",
    "     document.documentElement.dataset.myCapability = '1';",
    '   })();',
    '',
    '4. 安装与生效：',
    '   - 调用 env_install_capability({ appId: "browser", sourceDir: "/tmp/my-capability" }) 安装能力包。',
    '   - 再调用 env_reload_capability({ appId: "browser", capabilityId: "my-capability" })；',
    '     运行中的浏览器会重新加载（reload）已打开的 guest 页面并重新注入当前能力。',
    '   - 安装新版本需要提升 version（同版本已存在会报 version-exists）；',
    '     启停与回滚可用 env_set_capability_enabled / env_rollback_capability。',
    '',
    '5. 页面脚本在隔离世界运行并获得全局 cap（令牌只在闭包里，页面世界拿不到）：',
    '   - cap.storage.get(key) / set(key, value) / remove(key) / keys() / clear() / onChanged(callback)',
    '     返回 Promise，也支持末尾传回调；onChanged 收到 { key, oldValue, newValue }。',
    '   - cap.settings.get(key)（读声明的设置，未设置时为 default）；cap.secrets.isSet(key)（只返回布尔）。',
    '   - cap.notify(message, options?) 弹浏览器 toast；cap.sendMessage(message, options?) 记入能力日志。',
    '   - cap.theme.get() / onChange(callback)：读浏览器浅色/深色，并在切换时收到 { theme }；',
    '     cap.events.on(name, callback) 按事件名订阅（"theme"、"storage"）。',
    '   - cap.ui.setState({ buttonId, state: { active?, badge?, title?, disabled? } }) 更新工具栏按钮状态。',
    '   - cap.assets.url(path)（需 assets）：能力包资源地址，独立运行时为 zcode-cap:// 地址，嵌入模式为 data: URL；',
    '     cap.assets.load(path)（需 assets）：按需加载包内 JS 文件并在同一世界以 cap 执行。',
    '   - cap.net.request({ url, method?, headers?, body? })（需 net）：经主进程发请求，只允许 hosts 内主机，不带 Cookie，',
    '     返回 { status, ok, contentType, text | base64 }。',
    '   - cap.openExternal(url)（需 open-external）：交给系统默认处理器打开 URL，协议必须在 manifest 的 protocols 白名单内。',
    '   - cap.ai.complete({ messages, model?, maxTokens?, temperature?, channel? })（需 ai）：经所选 ZCode 渠道补全，',
    '     返回 { text, model, channel }；渠道来自请求参数或设置里的 ai-channel 项，Start Plan 渠道被排除。',
    '   - 动作脚本（actions[].js）以 async 函数体执行，cap.action 给出触发来源：',
    '     { source: "menu" | "toolbar" | "context-menu", id, context }；返回 { message } 会作为提示显示，',
    '     返回 { canceled: true } 表示用户取消；动作脚本额外拥有：',
    '       cap.page.fetch(url)（需 page-fetch）：经共享会话获取 http(s)/本地资源，返回 { contentType, base64 }',
    '       cap.page.capture(options?)（需 page-capture）：捕获完整页面，返回 { base64, width, height, truncated }',
    '       cap.downloads.save({ filename, mime, text | base64 })（需 downloads）：弹保存框并写文件，返回 { canceled, path, bytes }',
    '       cap.downloads.handoff({ url, filename?, pageUrl?, source? })（需 downloads-handoff）：把任务交给本能力的接管处理器，',
    '         返回 { accepted, message?, handoffId?, downloadId? }',
    '   - 后台脚本（manifest.background）只拥有 cap.storage.*、cap.settings.get(key)、cap.notify、cap.sendMessage、',
    '     cap.bookmarks.*、cap.history.*、cap.openExternal，以及：',
    '       cap.services.info(id)：读声明服务的可用性（available、port、pid、pidAlive，不含令牌）',
    '       cap.services.request(id, { path, method?, headers?, body?, timeoutMs? })：向声明服务的 host:port 发请求，',
    '         主进程注入 Authorization: Bearer <令牌>，返回 { status, ok, contentType, text | base64 }',
    '       cap.downloads.onRequest(handler)（需 downloads-handoff）：注册下载接管处理器。浏览器拦到下载时调用',
    '         handler(request)，request = { url, filename, mime, totalBytes, pageUrl, headers: { cookie?, referer?, "user-agent"? }, defaultSaveDir, source }；',
    '         返回 true / { accept: true, handoffId?, message? } 表示接管；返回 false / { accept: false, fallback?, message? } 表示拒绝，',
    '         fallback: false 表示失败时不回退浏览器下载；回调抛错或超时按拒绝处理并回退',
    '   - 其余为标准 DOM API 与页面 JavaScript；world: "main" 可直接访问页面自身环境。',
    '',
    '注意：manifest.json 仅允许上述字段；js/css 路径必须是安全相对路径，不能越出能力目录。',
  ].join('\n');
}

function rpcError(id: string | number | null, code: number, message: string, data?: unknown): JsonRpcError {
  const error: JsonRpcError['error'] = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id, error };
}

function formatToolError(error: unknown): string {
  if (error instanceof KernelCallError) {
    let text = `environment kernel error (${error.code}): ${error.message}`;
    if (error.details !== undefined) {
      try {
        text += `\nDetails: ${JSON.stringify(error.details)}`;
      } catch {
        // Keep the base message when details are not serializable.
      }
    }
    return text;
  }
  return errorMessage(error);
}

function resolveServerEnvRoot(
  host: ServerHost,
  env: Record<string, string | undefined>,
  join: JoinPath,
): string {
  const override = env.ZCODE_ENV_ROOT?.trim();
  if (override && isSafeAbsolutePath(override)) return envPaths(join(override), join).root;
  const os = host.require('node:os') as { homedir(): string };
  return resolveEnvPaths({ home: os.homedir(), env, join }).root;
}

function requestKernel(
  host: ServerHost,
  envRoot: string,
  fs: NodeFsLike,
  path: NodePathLike,
  method: string,
  params: unknown,
): Promise<unknown> {
  const tokenPath = path.join(envRoot, 'kernel', 'token');
  const socketPath = computeSocketPath(envRoot, host).socketPath;
  if (!fs.existsSync(tokenPath)) {
    return Promise.reject(
      new Error(
        `environment kernel token not found at ${tokenPath}; enable the env-kernel unit and restart ZCode`,
      ),
    );
  }
  const token = readTokenValue(fs, tokenPath);
  if (token === null) {
    return Promise.reject(new Error(`environment kernel token is unreadable at ${tokenPath}`));
  }
  if (!fs.existsSync(socketPath)) {
    return Promise.reject(
      new Error(`environment kernel socket not found at ${socketPath}; start the env-kernel service`),
    );
  }
  return new Promise<unknown>((resolve, reject) => {
    let settled = false;
    let buffer = '';
    const socket = (host.require('node:net') as NetModuleLike).createConnection(socketPath);
    const finish = (error: Error | null, value?: unknown): void => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // The socket may already be gone.
      }
      if (error) reject(error);
      else resolve(value);
    };
    socket.setEncoding?.('utf8');
    socket.setTimeout?.(30_000, () => {
      finish(new Error(`environment kernel request timed out after 30s (${method})`));
    });
    socket.on('error', (error: Error) => {
      finish(new Error(`environment kernel socket error (${socketPath}): ${error.message}`));
    });
    socket.on('close', () => {
      if (!settled) {
        finish(new Error(`environment kernel connection closed before responding (${method})`));
      }
    });
    socket.on('data', (chunk: string | Uint8Array) => {
      buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline < 0) break;
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.length === 0) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (!isPlainObject(parsed) || 'event' in parsed) continue;
        const parsedResponse = parseResponse(parsed);
        if (!parsedResponse.ok) continue;
        const response: EnvResponse = parsedResponse.value;
        if (response.id === null) {
          if (!response.ok) {
            const failure = response.error ?? {
              code: 'unauthorized',
              message: 'environment kernel authentication failed',
            };
            finish(new KernelCallError(failure.code, failure.message, failure.details));
          }
          continue;
        }
        if (response.id !== 1) continue;
        if (response.ok) {
          finish(null, response.result);
        } else {
          const failure = response.error ?? {
            code: 'internal-error',
            message: 'environment kernel request failed',
          };
          finish(new KernelCallError(failure.code, failure.message, failure.details));
        }
        return;
      }
      if (buffer.length > MAX_LINE_BYTES) {
        finish(new Error(`environment kernel response exceeds ${MAX_LINE_BYTES} bytes`));
      }
    });
    try {
      socket.write(`${JSON.stringify({ token })}\n`);
      const request: Record<string, unknown> = { id: 1, method };
      if (params !== undefined) request.params = params;
      socket.write(`${JSON.stringify(request)}\n`);
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function pickDefined(args: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined) {
      params[key] = args[key];
    }
  }
  return params;
}

function withSession(params: Record<string, unknown>, context: ToolContext): Record<string, unknown> {
  if (context.sessionId.length === 0) return params;
  return { ...params, sessionId: context.sessionId };
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value.trim();
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value.trim();
}

function bindingSessionId(args: Record<string, unknown>, context: ToolContext): string {
  if (context.sessionId.length > 0) return context.sessionId;
  const explicit = optionalString(args, 'sessionId');
  if (explicit === undefined) {
    throw new Error('ZCODE_SESSION_ID is not set; pass sessionId explicitly');
  }
  return explicit;
}

function bindingInstanceId(args: Record<string, unknown>): string {
  const appId = requiredString(args, 'appId');
  const instanceId = requiredString(args, 'instanceId');
  return instanceId.startsWith(`${appId}:`) ? instanceId : `${appId}:${instanceId}`;
}

const DEFAULT_BROWSER_IPC_TIMEOUT_MS = 4000;
const DEFAULT_BROWSER_IPC_POLL_MS = 50;

let browserIpcRequestCounter = 0;

function nextBrowserIpcRequestId(host: ServerHost): string {
  browserIpcRequestCounter += 1;
  let random = '';
  try {
    const crypto = host.require('node:crypto') as {
      randomBytes?(size: number): { toString(encoding: 'hex'): string };
    };
    if (typeof crypto.randomBytes === 'function') {
      random = crypto.randomBytes(8).toString('hex');
    }
  } catch {
    random = '';
  }
  if (random.length === 0) random = Math.random().toString(36).slice(2, 14);
  const id = `${browserIpcRequestCounter.toString(36)}-${random}`;
  return id.length > 80 ? id.slice(0, 80) : id;
}

function resolveBrowserIpcTimeout(data: EnvMcpServerData, env: Record<string, string | undefined>): number {
  const fromData = data.browserIpcTimeoutMs;
  if (typeof fromData === 'number' && Number.isFinite(fromData) && fromData > 0) {
    return Math.max(1, Math.floor(fromData));
  }
  const raw = env.ZCODE_ENV_BROWSER_IPC_TIMEOUT_MS?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.max(1, Math.floor(parsed));
  }
  return DEFAULT_BROWSER_IPC_TIMEOUT_MS;
}

function browserIpcTimeoutMessage(action: string, timeoutMs: number): string {
  return `浏览器应用未运行或未响应：${action} timed out after ${timeoutMs}ms (browser app is not running or did not respond)`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function readBrowserIpcResponseFile(
  fs: BrowserIpcFs,
  responseFile: string,
  id: string,
): BrowserIpcResponse | null {
  try {
    if (!fs.existsSync(responseFile)) return null;
    const stat = fs.lstatSync(responseFile);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    if (typeof stat.size === 'number' && stat.size > MAX_BROWSER_IPC_RESPONSE_BYTES) return null;
    const raw = fs.readFileSync(responseFile, 'utf8');
    return parseBrowserIpcResponse(raw, id);
  } catch {
    return null;
  }
}

function requiredPreservedText(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function requiredRawText(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function optionalPreservedText(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function optionalRawText(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function optionalPlainText(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`${key} must be a string`);
  return value;
}

function optionalNotesValue(args: Record<string, unknown>, allowNull: boolean): string | null | undefined {
  if (!Object.prototype.hasOwnProperty.call(args, 'notes') || args.notes === undefined) {
    return undefined;
  }
  const value = args.notes;
  if (value === null) {
    if (allowNull) return null;
    throw new Error('notes must be a string');
  }
  if (typeof value !== 'string') {
    throw new Error(allowNull ? 'notes must be a string or null' : 'notes must be a string');
  }
  return value;
}

function optionalHistoryLimit(args: Record<string, unknown>): number | undefined {
  const value = args.limit;
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5000) {
    throw new Error('limit must be an integer between 1 and 5000');
  }
  return value;
}

const APP_ID_SCHEMA = { type: 'string', description: 'Application identifier, e.g. "browser".' };
const INSTANCE_ID_SCHEMA = {
  type: 'string',
  description: 'Instance identifier, short ("personal") or composite ("browser:personal").',
};
const DOC_ID_SCHEMA = { type: 'string', description: 'Document identifier.' };
const CAPABILITY_ID_SCHEMA = { type: 'string', description: 'Capability identifier.' };
const SESSION_ID_SCHEMA = {
  type: 'string',
  description: 'Session id; only used when ZCODE_SESSION_ID is not present in the environment.',
};

const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: 'env_ping',
    description: 'Check that the environment kernel socket is reachable and authenticated.',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.invoke(ENV_METHODS.PING, {}),
  },
  {
    name: 'env_list_apps',
    description: 'List registered environment app instances.',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.invoke(ENV_METHODS.APP_LIST, {}),
  },
  {
    name: 'env_describe_app',
    description: 'Describe an app, its instances and installed capabilities.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        instanceId: INSTANCE_ID_SCHEMA,
      },
      required: ['appId'],
    },
    run: (args, context) =>
      context.invoke(ENV_METHODS.APP_DESCRIBE, pickDefined(args, ['appId', 'instanceId'])),
  },
  {
    name: 'env_list_documents',
    description: 'List document summaries for an app instance.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        instanceId: INSTANCE_ID_SCHEMA,
      },
      required: ['appId', 'instanceId'],
    },
    run: (args, context) => context.invoke(ENV_METHODS.DOC_LIST, pickDefined(args, ['appId', 'instanceId'])),
  },
  {
    name: 'env_read_document',
    description: 'Read one document from an app instance.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        instanceId: INSTANCE_ID_SCHEMA,
        docId: DOC_ID_SCHEMA,
      },
      required: ['appId', 'instanceId', 'docId'],
    },
    run: (args, context) =>
      context.invoke(ENV_METHODS.DOC_READ, pickDefined(args, ['appId', 'instanceId', 'docId'])),
  },
  {
    name: 'env_write_document',
    description: 'Write JSON document data, optionally guarded by the expected baseRevision.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        instanceId: INSTANCE_ID_SCHEMA,
        docId: DOC_ID_SCHEMA,
        data: { description: 'JSON document value.' },
        baseRevision: {
          type: 'integer',
          minimum: 0,
          description: 'Expected current revision; omit to write unconditionally.',
        },
      },
      required: ['appId', 'instanceId', 'docId', 'data'],
    },
    run: (args, context) =>
      context.invoke(
        ENV_METHODS.DOC_WRITE,
        withSession(pickDefined(args, ['appId', 'instanceId', 'docId', 'data', 'baseRevision']), context),
      ),
  },
  {
    name: 'env_list_capabilities',
    description: 'List installed capabilities for one app, or across all known apps when appId is omitted.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        instanceId: INSTANCE_ID_SCHEMA,
      },
    },
    run: async (args, context) => {
      const appId = optionalString(args, 'appId');
      const instanceId = optionalString(args, 'instanceId');
      if (appId !== undefined) {
        const params: Record<string, unknown> = { appId };
        if (instanceId !== undefined) params.instanceId = instanceId;
        return context.invoke(ENV_METHODS.CAPABILITY_LIST, params);
      }
      const listed = await context.invoke(ENV_METHODS.APP_LIST, {});
      const apps = isPlainObject(listed) && Array.isArray(listed.apps) ? listed.apps : ([] as unknown[]);
      const appIds = new Set<string>();
      for (const entry of apps) {
        if (isPlainObject(entry) && typeof entry.appId === 'string' && entry.appId.length > 0) {
          appIds.add(entry.appId);
        }
      }
      const capabilities: unknown[] = [];
      for (const id of appIds) {
        const result = await context.invoke(ENV_METHODS.CAPABILITY_LIST, { appId: id });
        if (isPlainObject(result) && Array.isArray(result.capabilities)) {
          capabilities.push(...result.capabilities);
        }
      }
      return { capabilities };
    },
  },
  {
    name: 'env_install_capability',
    description:
      'Install a browser capability package (manifest.json + scripts) from an absolute source directory.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        sourceDir: {
          type: 'string',
          description: 'Absolute path to the capability package directory.',
        },
      },
      required: ['appId', 'sourceDir'],
    },
    run: (args, context) =>
      context.invoke(
        ENV_METHODS.CAPABILITY_INSTALL,
        withSession(pickDefined(args, ['appId', 'sourceDir']), context),
      ),
  },
  {
    name: 'env_set_capability_enabled',
    description: 'Enable or disable an installed capability.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        capabilityId: CAPABILITY_ID_SCHEMA,
        enabled: { type: 'boolean', description: 'True to enable, false to disable.' },
      },
      required: ['appId', 'capabilityId', 'enabled'],
    },
    run: (args, context) => {
      if (typeof args.enabled !== 'boolean') {
        return Promise.reject(new Error('enabled must be a boolean'));
      }
      const method = args.enabled ? ENV_METHODS.CAPABILITY_ENABLE : ENV_METHODS.CAPABILITY_DISABLE;
      return context.invoke(method, withSession(pickDefined(args, ['appId', 'capabilityId']), context));
    },
  },
  {
    name: 'env_rollback_capability',
    description: 'Roll back an installed capability to its previous version.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        capabilityId: CAPABILITY_ID_SCHEMA,
      },
      required: ['appId', 'capabilityId'],
    },
    run: (args, context) =>
      context.invoke(
        ENV_METHODS.CAPABILITY_ROLLBACK,
        withSession(pickDefined(args, ['appId', 'capabilityId']), context),
      ),
  },
  {
    name: 'env_remove_capability',
    description: 'Remove an installed capability from an app.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        capabilityId: CAPABILITY_ID_SCHEMA,
      },
      required: ['appId', 'capabilityId'],
    },
    run: (args, context) =>
      context.invoke(
        ENV_METHODS.CAPABILITY_REMOVE,
        withSession(pickDefined(args, ['appId', 'capabilityId']), context),
      ),
  },
  {
    name: 'env_reload_capability',
    description: 'Request a running browser to reload open pages and re-inject an installed capability.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        capabilityId: CAPABILITY_ID_SCHEMA,
      },
      required: ['appId', 'capabilityId'],
    },
    run: (args, context) => {
      const appId = requiredString(args, 'appId');
      const capabilityId = requiredString(args, 'capabilityId');
      if (appId !== 'browser') {
        throw new KernelCallError(
          'unsupported-app',
          `env_reload_capability only supports appId "browser", got "${appId}"`,
        );
      }
      if (!isSafePathSegment(capabilityId)) {
        throw new KernelCallError('invalid-id', 'capabilityId must match [A-Za-z0-9][A-Za-z0-9._-]{0,127}');
      }
      const paths = envPaths(context.root, context.join);
      const stateDir = paths.stateDir('browser', 'personal');
      const requestFile = context.join(stateDir, 'capability-reload.json');
      const { nonce, requestedAt } = nextReloadNonce(context.host);
      ensurePrivateDir(context.fs, stateDir);
      writeFileAtomic(
        context.fs,
        requestFile,
        `${JSON.stringify({ schemaVersion: 1, capabilityId, requestedAt, nonce })}\n`,
        0o600,
      );
      return Promise.resolve({ ok: true, appId, capabilityId, requested: true });
    },
  },
  {
    name: 'env_capability_guide',
    description:
      'Show the browser capability authoring guide (manifest fields, permissions, cap bridge), envRoot and installed capabilities. Start here for any browser capability request: write the package in a local directory, then install with env_install_capability and reload with env_reload_capability.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, context) => {
      let installedText = '（暂无）';
      try {
        const listed = await withTimeout(
          context.invoke(ENV_METHODS.CAPABILITY_LIST, { appId: 'browser' }),
          2_000,
          'capability.list timed out while building the guide',
        );
        const capabilities =
          isPlainObject(listed) && Array.isArray(listed.capabilities) ? listed.capabilities : [];
        installedText = formatCapabilityList(capabilities);
      } catch (error) {
        installedText = `（无法读取：${errorMessage(error)}）`;
      }
      return { guide: buildCapabilityGuide(context.root, installedText) };
    },
  },
  {
    name: 'env_bind',
    description: 'Bind the current session (or an explicit sessionId) to an app instance.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        instanceId: INSTANCE_ID_SCHEMA,
        sessionId: SESSION_ID_SCHEMA,
      },
      required: ['appId', 'instanceId'],
    },
    run: (args, context) =>
      context.invoke(ENV_METHODS.BINDING_BIND, {
        sessionId: bindingSessionId(args, context),
        instanceId: bindingInstanceId(args),
      }),
  },
  {
    name: 'env_unbind',
    description: 'Remove the current session (or an explicit sessionId) binding to an app instance.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        instanceId: INSTANCE_ID_SCHEMA,
        sessionId: SESSION_ID_SCHEMA,
      },
      required: ['appId', 'instanceId'],
    },
    run: (args, context) =>
      context.invoke(ENV_METHODS.BINDING_UNBIND, {
        sessionId: bindingSessionId(args, context),
        instanceId: bindingInstanceId(args),
      }),
  },
  {
    name: 'env_list_bindings',
    description: 'List all session-to-instance bindings.',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.invoke(ENV_METHODS.BINDING_LIST, {}),
  },
  {
    name: 'env_list_audit',
    description: 'List audit entries, optionally filtered by appId and/or capabilityId.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: APP_ID_SCHEMA,
        capabilityId: CAPABILITY_ID_SCHEMA,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 5000,
          description: 'Maximum trailing entries to return (default 1000).',
        },
      },
    },
    run: async (args, context) => {
      const appId = optionalString(args, 'appId');
      const capabilityId = optionalString(args, 'capabilityId');
      const rawLimit = args.limit;
      let limit: number | undefined;
      if (rawLimit !== undefined) {
        if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 5000) {
          throw new Error('limit must be an integer between 1 and 5000');
        }
        limit = rawLimit;
      }
      const filtered = appId !== undefined || capabilityId !== undefined;
      const params: Record<string, unknown> = {};
      if (filtered) params.limit = 5000;
      else if (limit !== undefined) params.limit = limit;
      const listed = await context.invoke(ENV_METHODS.AUDIT_LIST, params);
      const entries =
        isPlainObject(listed) && Array.isArray(listed.entries) ? listed.entries : ([] as unknown[]);
      if (!filtered) return { entries };
      const matched = entries.filter((entry) => {
        if (!isPlainObject(entry)) return false;
        if (appId !== undefined && entry.appId !== appId) return false;
        if (capabilityId !== undefined && entry.capabilityId !== capabilityId) return false;
        return true;
      });
      return { entries: matched.slice(-(limit ?? 1000)) };
    },
  },
  {
    name: 'env_browser_bookmarks_list',
    description: 'List the bookmark tree from the standalone ZCode browser (读取浏览器书签树).',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.browserIpcRequest('bookmarks.list', {}),
  },
  {
    name: 'env_browser_bookmark_add',
    description: 'Add a bookmark to the standalone ZCode browser (新增书签).',
    inputSchema: {
      type: 'object',
      properties: {
        parentId: { type: 'string', description: 'Parent folder id; defaults to the bookmark root.' },
        title: { type: 'string', description: 'Bookmark title.' },
        url: { type: 'string', description: 'Bookmark URL.' },
      },
      required: ['title', 'url'],
    },
    run: (args, context) => {
      const title = requiredPreservedText(args, 'title');
      const url = requiredPreservedText(args, 'url');
      const parentId = optionalPreservedText(args, 'parentId');
      const params: Record<string, unknown> = { title, url };
      if (parentId !== undefined) params.parentId = parentId;
      return context.browserIpcRequest('bookmarks.add', params);
    },
  },
  {
    name: 'env_browser_bookmark_add_folder',
    description: 'Add a bookmark folder to the standalone ZCode browser (新增书签文件夹).',
    inputSchema: {
      type: 'object',
      properties: {
        parentId: { type: 'string', description: 'Parent folder id; defaults to the bookmark root.' },
        title: { type: 'string', description: 'Folder title.' },
      },
      required: ['title'],
    },
    run: (args, context) => {
      const title = requiredPreservedText(args, 'title');
      const parentId = optionalPreservedText(args, 'parentId');
      const params: Record<string, unknown> = { title };
      if (parentId !== undefined) params.parentId = parentId;
      return context.browserIpcRequest('bookmarks.addFolder', params);
    },
  },
  {
    name: 'env_browser_bookmark_update',
    description: 'Update a bookmark or folder title/url in the standalone ZCode browser (修改书签).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Bookmark or folder id.' },
        title: { type: 'string', description: 'New title.' },
        url: { type: 'string', description: 'New URL (bookmarks only).' },
      },
      required: ['id'],
    },
    run: (args, context) => {
      const id = requiredPreservedText(args, 'id');
      const title = optionalPreservedText(args, 'title');
      const url = optionalPreservedText(args, 'url');
      if (title === undefined && url === undefined) {
        throw new Error('title or url is required');
      }
      const params: Record<string, unknown> = { id };
      if (title !== undefined) params.title = title;
      if (url !== undefined) params.url = url;
      return context.browserIpcRequest('bookmarks.update', params);
    },
  },
  {
    name: 'env_browser_bookmark_remove',
    description: 'Remove a bookmark or folder from the standalone ZCode browser (删除书签).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Bookmark or folder id.' } },
      required: ['id'],
    },
    run: (args, context) => {
      const id = requiredPreservedText(args, 'id');
      return context.browserIpcRequest('bookmarks.remove', { id });
    },
  },
  {
    name: 'env_browser_bookmarks_import_html',
    description: 'Import Netscape bookmark HTML into the standalone ZCode browser (导入书签 HTML).',
    inputSchema: {
      type: 'object',
      properties: { html: { type: 'string', description: 'Netscape bookmark HTML content.' } },
      required: ['html'],
    },
    run: (args, context) => {
      const html = requiredPreservedText(args, 'html');
      return context.browserIpcRequest('bookmarks.importFirefoxHtml', { html });
    },
  },
  {
    name: 'env_browser_bookmarks_export_html',
    description: 'Export standalone browser bookmarks as Netscape HTML (导出书签 HTML).',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.browserIpcRequest('bookmarks.exportHtml', {}),
  },
  {
    name: 'env_browser_history_search',
    description: 'Search browsing history in the standalone ZCode browser (搜索浏览历史).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search text; omit to match all entries.' },
        limit: { type: 'integer', minimum: 1, maximum: 5000, description: 'Maximum entries (default 200).' },
      },
    },
    run: (args, context) => {
      const query = optionalPlainText(args, 'query');
      const limit = optionalHistoryLimit(args);
      const params: Record<string, unknown> = {};
      if (query !== undefined) params.query = query;
      if (limit !== undefined) params.limit = limit;
      return context.browserIpcRequest('history.search', params);
    },
  },
  {
    name: 'env_browser_history_remove',
    description: 'Remove one history entry by URL or id from the standalone ZCode browser (删除浏览历史).',
    inputSchema: {
      type: 'object',
      properties: { target: { type: 'string', description: 'History entry URL or id.' } },
      required: ['target'],
    },
    run: (args, context) => {
      const target = requiredPreservedText(args, 'target');
      return context.browserIpcRequest('history.remove', { target });
    },
  },
  {
    name: 'env_browser_history_clear',
    description: 'Clear all browsing history in the standalone ZCode browser (清空浏览历史).',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.browserIpcRequest('history.clear', {}),
  },
  {
    name: 'env_browser_passwords_status',
    description: 'Report whether the standalone browser password vault is unlocked (密码库状态).',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.browserIpcRequest('passwords.status', {}),
  },
  {
    name: 'env_browser_passwords_unlock',
    description:
      'Unlock the standalone browser password vault with its passphrase; the passphrase is not logged or echoed (解锁密码库).',
    inputSchema: {
      type: 'object',
      properties: { passphrase: { type: 'string', description: 'Vault passphrase.' } },
      required: ['passphrase'],
    },
    run: (args, context) => {
      const passphrase = requiredRawText(args, 'passphrase');
      return context.browserIpcRequest('passwords.unlock', { passphrase });
    },
  },
  {
    name: 'env_browser_passwords_lock',
    description: 'Lock the standalone browser password vault (锁定密码库).',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.browserIpcRequest('passwords.lock', {}),
  },
  {
    name: 'env_browser_passwords_list',
    description: 'List password entries from the unlocked standalone browser vault (列出密码条目).',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Search text; omit to list all entries.' } },
    },
    run: (args, context) => {
      const query = optionalPlainText(args, 'query');
      return context.browserIpcRequest('passwords.list', query === undefined ? {} : { query });
    },
  },
  {
    name: 'env_browser_passwords_add',
    description:
      'Add a password entry to the unlocked standalone browser vault; the password is not logged (新增密码条目).',
    inputSchema: {
      type: 'object',
      properties: {
        origin: { type: 'string', description: 'Site origin or URL.' },
        username: { type: 'string', description: 'Username.' },
        password: { type: 'string', description: 'Password.' },
        notes: { type: 'string', description: 'Optional notes.' },
      },
      required: ['origin', 'username', 'password'],
    },
    run: (args, context) => {
      const origin = requiredPreservedText(args, 'origin');
      const username = requiredPreservedText(args, 'username');
      const password = requiredRawText(args, 'password');
      const notes = optionalNotesValue(args, false);
      const params: Record<string, unknown> = { origin, username, password };
      if (typeof notes === 'string') params.notes = notes;
      return context.browserIpcRequest('passwords.add', params);
    },
  },
  {
    name: 'env_browser_passwords_update',
    description:
      'Update a password entry in the unlocked standalone browser vault; notes may be null to clear (修改密码条目).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Password entry id.' },
        origin: { type: 'string', description: 'New site origin or URL.' },
        username: { type: 'string', description: 'New username.' },
        password: { type: 'string', description: 'New password.' },
        notes: { type: ['string', 'null'], description: 'New notes; null clears notes.' },
      },
      required: ['id'],
    },
    run: (args, context) => {
      const id = requiredPreservedText(args, 'id');
      const params: Record<string, unknown> = { id };
      let hasPatch = false;
      const origin = optionalPreservedText(args, 'origin');
      if (origin !== undefined) {
        params.origin = origin;
        hasPatch = true;
      }
      const username = optionalPreservedText(args, 'username');
      if (username !== undefined) {
        params.username = username;
        hasPatch = true;
      }
      const password = optionalRawText(args, 'password');
      if (password !== undefined) {
        params.password = password;
        hasPatch = true;
      }
      const notes = optionalNotesValue(args, true);
      if (notes !== undefined) {
        params.notes = notes;
        hasPatch = true;
      }
      if (!hasPatch) {
        throw new Error('at least one of origin, username, password or notes is required');
      }
      return context.browserIpcRequest('passwords.update', params);
    },
  },
  {
    name: 'env_browser_passwords_remove',
    description: 'Remove a password entry from the unlocked standalone browser vault (删除密码条目).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Password entry id.' } },
      required: ['id'],
    },
    run: (args, context) => {
      const id = requiredPreservedText(args, 'id');
      return context.browserIpcRequest('passwords.remove', { id });
    },
  },
  {
    name: 'env_browser_passwords_export_json',
    description: 'Export password entries as plaintext JSON from the unlocked vault (导出密码 JSON).',
    inputSchema: { type: 'object', properties: {} },
    run: (_args, context) => context.browserIpcRequest('passwords.exportJson', {}),
  },
  {
    name: 'env_browser_passwords_import_json',
    description: 'Import password entries from plaintext JSON into the unlocked vault (导入密码 JSON).',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'Plaintext password export JSON.' } },
      required: ['text'],
    },
    run: (args, context) => {
      const text = requiredPreservedText(args, 'text');
      return context.browserIpcRequest('passwords.importJson', { text });
    },
  },
];

const TOOL_MAP = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);

/**
 * MCP stdio server for the environment kernel. Reads newline-delimited JSON-RPC
 * 2.0 requests from stdin and writes responses to stdout; each tool call talks
 * to `<envRoot>/kernel/env.sock` using the token handshake. Never throws out of
 * the message loop: kernel/socket failures become tool errors with readable text.
 */
export default function envMcpServer(host: ServerHost, data: EnvMcpServerData = {}): EnvMcpServerController {
  if (!host || typeof host.require !== 'function') {
    throw new Error('env-session MCP server: host.require is missing');
  }
  const fs = host.require('node:fs') as NodeFsLike;
  const path = host.require('node:path') as NodePathLike;
  const join: JoinPath = (...parts: string[]): string => path.join(...parts);
  const env = host.env ?? readProcessEnv();
  const root = resolveServerEnvRoot(host, env, join);
  const tokenPath = join(root, 'kernel', 'token');
  const socketPath = computeSocketPath(root, host).socketPath;
  const sessionId = typeof env.ZCODE_SESSION_ID === 'string' ? env.ZCODE_SESSION_ID.trim() : '';
  const version =
    typeof data.clientVersion === 'string' && data.clientVersion.length > 0 ? data.clientVersion : '0.0.0';
  const browserIpcStateDir = envPaths(root, join).stateDir('browser', 'personal');
  const browserIpcDirs: BrowserIpcPaths = browserIpcPaths(browserIpcStateDir, join);
  const browserIpcFs = fs as unknown as BrowserIpcFs;
  const browserIpcTimeoutMs = resolveBrowserIpcTimeout(data, env);
  try {
    if (fs.existsSync(browserIpcDirs.root)) {
      cleanupStaleBrowserIpcFiles(browserIpcFs, browserIpcDirs, BROWSER_IPC_STALE_MS);
    }
  } catch {
    // Stale cleanup at startup is best effort.
  }

  const browserIpcRequest = async (
    action: string,
    params: Record<string, unknown> = {},
    options: { timeoutMs?: number } = {},
  ): Promise<unknown> => {
    if (typeof action !== 'string' || action.trim().length === 0) {
      throw new Error('browser IPC action must be a non-empty string');
    }
    const id = nextBrowserIpcRequestId(host);
    if (!isValidBrowserIpcId(id)) {
      throw new Error('failed to generate a safe browser IPC request id');
    }
    const requestedTimeout = options.timeoutMs;
    const timeoutMs =
      typeof requestedTimeout === 'number' && Number.isFinite(requestedTimeout) && requestedTimeout > 0
        ? Math.max(1, Math.floor(requestedTimeout))
        : browserIpcTimeoutMs;
    try {
      ensureBrowserIpcDirs(browserIpcFs, browserIpcDirs);
    } catch (error) {
      throw new Error(`failed to prepare browser IPC directory: ${errorMessage(error)}`);
    }
    try {
      cleanupStaleBrowserIpcFiles(browserIpcFs, browserIpcDirs, BROWSER_IPC_STALE_MS);
    } catch {
      // Stale cleanup per request is best effort.
    }
    const requestFile = browserIpcDirs.requestFile(id);
    const responseFile = browserIpcDirs.responseFile(id);
    const request: BrowserIpcRequest = {
      id,
      action,
      params: isPlainObject(params) ? params : {},
      createdAt: new Date().toISOString(),
    };
    try {
      writeBrowserIpcJson(browserIpcFs, requestFile, request);
    } catch (error) {
      throw new Error(`failed to write browser IPC request: ${errorMessage(error)}`);
    }
    const deadline = Date.now() + timeoutMs;
    try {
      for (;;) {
        const response = readBrowserIpcResponseFile(browserIpcFs, responseFile, id);
        if (response !== null) {
          removeBrowserIpcFile(browserIpcFs, responseFile);
          if (response.ok) return response.result;
          throw new Error(`browser ipc error (${response.error.code}): ${response.error.message}`);
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error(browserIpcTimeoutMessage(action, timeoutMs));
        }
        await delay(Math.min(DEFAULT_BROWSER_IPC_POLL_MS, Math.max(1, remaining)));
      }
    } finally {
      removeBrowserIpcFile(browserIpcFs, requestFile);
      if (fs.existsSync(responseFile)) removeBrowserIpcFile(browserIpcFs, responseFile);
    }
  };

  const context: ToolContext = {
    sessionId,
    root,
    host,
    fs,
    join,
    invoke: (method, params) => requestKernel(host, root, fs, path, method, params),
    browserIpcRequest,
  };

  const input =
    host.stdin ??
    (typeof process !== 'undefined' ? (process.stdin as unknown as ReadableStreamLike) : undefined);
  const stdout = host.stdout ?? (typeof process !== 'undefined' ? process.stdout : undefined);
  const useGlobalProcess = host.stdin === undefined && host.stdout === undefined;
  const proc: ProcessLike | undefined =
    host.process ??
    (useGlobalProcess && typeof process !== 'undefined' ? (process as unknown as ProcessLike) : undefined);

  let finished = false;
  let closingPromise: Promise<void> | null = null;
  let chain: Promise<void> = Promise.resolve();
  let readline: ReadlineInterfaceLike | undefined;
  let signalHandler: (() => void) | undefined;

  const writeResponse = (response: unknown): void => {
    if (finished || !stdout) return;
    try {
      stdout.write(`${JSON.stringify(response)}\n`);
    } catch {
      // A closed stdout must not crash the server.
    }
  };

  const handleMessage = async (message: unknown): Promise<JsonRpcResponse | null> => {
    if (!isPlainObject(message)) return rpcError(null, -32600, 'Invalid Request');
    const hasId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
    const rawId = message.id;
    const id = typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : null;
    if (hasId && typeof rawId !== 'string' && typeof rawId !== 'number' && rawId !== null) {
      return rpcError(null, -32600, 'Invalid Request');
    }
    const method = typeof message.method === 'string' ? message.method : '';
    if (method.length === 0) {
      return hasId ? rpcError(id, -32600, 'Invalid Request') : null;
    }
    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return hasId ? { jsonrpc: '2.0', id, result: {} } : null;
    }
    if (!hasId) return null;
    const params = isPlainObject(message.params) ? message.params : {};
    try {
      switch (method) {
        case 'initialize': {
          const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
          const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : '2024-11-05';
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: 'env-session', version },
            },
          };
        }
        case 'ping':
          return { jsonrpc: '2.0', id, result: {} };
        case 'tools/list':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              tools: TOOL_DEFINITIONS.map((tool) => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
              })),
            },
          };
        case 'tools/call': {
          const toolName = typeof params.name === 'string' ? params.name : '';
          if (toolName.length === 0) {
            return rpcError(id, -32602, 'tools/call requires a tool name');
          }
          const tool = TOOL_MAP.get(toolName);
          if (!tool) return rpcError(id, -32602, `Unknown tool: ${toolName}`);
          try {
            if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
              throw new Error('tool arguments must be a JSON object');
            }
            const args = isPlainObject(params.arguments) ? params.arguments : {};
            const result = await tool.run(args, context);
            let text: string;
            try {
              text = JSON.stringify(result) ?? 'null';
            } catch (error) {
              throw new Error(`cannot serialize tool result: ${errorMessage(error)}`);
            }
            return {
              jsonrpc: '2.0',
              id,
              result: { content: [{ type: 'text', text }] },
            };
          } catch (error) {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                isError: true,
                content: [{ type: 'text', text: formatToolError(error) }],
              },
            };
          }
        }
        default:
          return rpcError(id, -32601, `Method not found: ${method}`);
      }
    } catch (error) {
      return rpcError(id, -32603, formatToolError(error));
    }
  };

  const handleLine = async (rawLine: string): Promise<void> => {
    const line = rawLine.trim();
    if (line.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      writeResponse(rpcError(null, -32700, 'Parse error'));
      return;
    }
    try {
      const response = await handleMessage(parsed);
      if (response !== null) writeResponse(response);
    } catch (error) {
      writeResponse(rpcError(null, -32603, formatToolError(error)));
    }
  };

  const close = (): Promise<void> => {
    if (closingPromise) return closingPromise;
    closingPromise = Promise.resolve().then(async () => {
      try {
        readline?.close();
      } catch {
        // Already closed.
      }
      if (proc && signalHandler) {
        for (const event of ['SIGINT', 'SIGTERM']) {
          try {
            if (typeof proc.removeListener === 'function') proc.removeListener(event, signalHandler);
            else if (typeof proc.off === 'function') proc.off(event, signalHandler);
          } catch {
            // Ignore listener cleanup failures.
          }
        }
        signalHandler = undefined;
      }
      await chain.catch(() => undefined);
      finished = true;
    });
    return closingPromise;
  };

  if (input) {
    try {
      const readlineModule = host.require('node:readline') as ReadlineModuleLike;
      readline = readlineModule.createInterface({
        input,
        crlfDelay: Infinity,
        terminal: false,
      });
      readline.on('line', (line: string) => {
        chain = chain.then(() => handleLine(line)).catch(() => undefined);
      });
      readline.on('close', () => {
        void close();
      });
    } catch {
      // Leave stdio unattached; direct handleMessage calls still work.
    }
  }

  if (proc && typeof proc.on === 'function') {
    signalHandler = () => {
      void close();
      try {
        if (typeof proc.exit === 'function') proc.exit(0);
      } catch {
        // Best-effort exit.
      }
    };
    try {
      proc.on('SIGINT', signalHandler);
      proc.on('SIGTERM', signalHandler);
    } catch {
      signalHandler = undefined;
    }
  }

  return {
    serverName: 'env-session',
    root,
    socketPath,
    tokenPath,
    sessionId,
    browserIpcRequest,
    handleMessage,
    handleLine,
    close,
  };
}
