/**
 * Standalone MCP stdio server for event tasks. The CLI bundle materializes
 * this payload into `<dataDir>/zcode-patches/event-tasks/event-tasks-mcp-*.cjs`
 * and registers it as a built-in MCP server; every tool call forwards to the
 * main process over the local control socket.
 */

import { SOURCE_MODULE_GUIDE } from '../lib/source-guide.js';

export interface McpHost {
  loadModule(id: string): unknown;
}

export interface McpData {
  version?: string;
}

interface ReadableLike {
  on(event: 'data', listener: (chunk: unknown) => void): unknown;
  setEncoding?(encoding: string): unknown;
}

interface WritableLike {
  write(chunk: string): unknown;
}

interface ProcessLike {
  stdin?: ReadableLike;
  stdout?: WritableLike;
  stderr?: WritableLike;
  env?: Record<string, string | undefined>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  exit?(code?: number): unknown;
}

interface NetSocketLike {
  setEncoding(encoding: string): unknown;
  setTimeout(ms: number, callback: () => void): unknown;
  write(data: string): unknown;
  destroy(): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
}

interface NetModuleLike {
  createConnection(path: string): NetSocketLike;
}

interface ReadlineInterfaceLike {
  on(event: 'line', listener: (line: string) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  close(): void;
}

interface ReadlineModuleLike {
  createInterface(options: { input: unknown; crlfDelay?: number; terminal?: boolean }): ReadlineInterfaceLike;
}

interface FsModuleLike {
  readFileSync(path: string, encoding: 'utf8'): string;
  existsSync(path: string): boolean;
}

interface PathModuleLike {
  join(...parts: string[]): string;
}

interface OsModuleLike {
  homedir(): string;
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  run(args: Record<string, unknown>): Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveEventDir(processLike: ProcessLike, os: OsModuleLike, path: PathModuleLike): string {
  const explicit = processLike.env?.ZCODE_EVENT_TASKS_DIR?.trim();
  if (explicit) return explicit;
  const dataDir = processLike.env?.ZCODE_DATA_DIR?.trim();
  const base = dataDir && dataDir.startsWith('/') ? dataDir : path.join(os.homedir(), '.zcode');
  return path.join(base, 'zcode-patches', 'event-tasks');
}

function createClient(
  processLike: ProcessLike,
  fs: FsModuleLike,
  path: PathModuleLike,
  os: OsModuleLike,
  net: NetModuleLike,
) {
  const eventDir = resolveEventDir(processLike, os, path);
  return (op: string, params: Record<string, unknown> = {}): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let socketPath = '';
      try {
        const controlFile = path.join(eventDir, 'control.json');
        if (!fs.existsSync(controlFile)) {
          reject(
            new Error(
              '事件任务服务未启动：找不到 control.json，请确认 ZCode 正在运行且「事件任务」补丁已开启。',
            ),
          );
          return;
        }
        const parsed: unknown = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
        if (isRecord(parsed) && typeof parsed.socketPath === 'string') socketPath = parsed.socketPath;
      } catch (error) {
        reject(
          new Error(`读取事件任务控制信息失败：${error instanceof Error ? error.message : String(error)}`),
        );
        return;
      }
      if (!socketPath) {
        reject(new Error('control.json 缺少 socketPath'));
        return;
      }
      let settled = false;
      let buffer = '';
      const socket = net.createConnection(socketPath);
      const done = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        try {
          socket.destroy();
        } catch {
          // Already closed.
        }
        fn();
      };
      socket.setEncoding('utf8');
      socket.setTimeout(15_000, () => {
        done(() => reject(new Error('事件任务控制请求超时')));
      });
      socket.on('connect', () => {
        try {
          socket.write(`${JSON.stringify({ id: 1, op, ...params })}\n`);
        } catch (error) {
          done(() => reject(error instanceof Error ? error : new Error(String(error))));
        }
      });
      socket.on('data', (chunk: unknown) => {
        buffer += typeof chunk === 'string' ? chunk : '';
        const newline = buffer.indexOf('\n');
        if (newline < 0) return;
        const line = buffer.slice(0, newline).trim();
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch (error) {
          done(() =>
            reject(new Error(`控制响应不是 JSON：${error instanceof Error ? error.message : String(error)}`)),
          );
          return;
        }
        if (!isRecord(parsed)) {
          done(() => reject(new Error('控制响应格式无效')));
          return;
        }
        if (parsed.ok === true) {
          done(() => resolve(parsed.result));
        } else {
          done(() =>
            reject(new Error(typeof parsed.error === 'string' ? parsed.error : '事件任务控制请求失败')),
          );
        }
      });
      socket.on('error', (error: unknown) => {
        done(() =>
          reject(
            new Error(
              `无法连接事件任务服务：${error instanceof Error ? error.message : String(error)}。请确认 ZCode 正在运行且补丁已开启。`,
            ),
          ),
        );
      });
    });
}

const SOURCE_GUIDE_SUMMARY =
  '事件源没有预设类型：source 要么提供 code（内联 ESM 模块源码），要么提供 module（本地绝对路径 .mjs），另可提供 config（JSON 对象，作为 ctx.config 传入）。默认导出初始化函数 (ctx) => ({ start?, stop? })，用 ctx.emit({id, summary, data}) 上报事件，id 必须稳定唯一（最多 512 字符）；data 需为可序列化 JSON 对象且序列化后不超过 16KB；ctx.getState/setState 持久化模块状态（JSON 对象，序列化后不超过 128KB）；ctx.isSeen/markSeen 管理已看事件；ctx.onExternalEvent 接收外部事件。详细契约与示例先调用 event_task_source_guide。';

const MODEL_SELECTION_SCHEMA = {
  type: 'object',
  description: '{providerId, modelId, options?:{reasoningLevel}}；省略则跟随项目默认模型',
  properties: {
    providerId: { type: 'string' },
    modelId: { type: 'string' },
    options: {
      type: 'object',
      properties: { reasoningLevel: { type: 'string' } },
    },
  },
  required: ['providerId', 'modelId'],
};

const CREATE_SCHEMA: ToolDefinition['inputSchema'] = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '任务标题；省略时从 prompt 截取' },
    prompt: { type: 'string', description: '事件发生后在新会话里交给 agent 的任务指令（必填）' },
    workspacePath: { type: 'string', description: '工作区绝对路径；省略时用当前会话工作区' },
    workspaceIdentity: { type: 'string', description: '工作区标识（可选，远端/多标识工作区需要）' },
    projectId: { type: 'string', description: '项目 ID（可选）' },
    source: {
      type: 'object',
      description: SOURCE_GUIDE_SUMMARY,
      properties: {
        code: { type: 'string', description: '内联 ESM 事件源模块源码（与 module 二选一）' },
        module: {
          type: 'string',
          description: '本地事件源模块绝对路径（与 code 二选一；修改文件会自动重启事件源）',
        },
        config: { type: 'object', description: '传给事件源模块的 JSON 参数，成为 ctx.config' },
      },
    },
    debounceMs: { type: 'number', description: '防抖毫秒数，默认 2000，0 表示不防抖' },
    busyPolicy: { type: 'string', enum: ['merge', 'queue', 'drop'], description: '任务忙时的处理策略' },
    maxPerHour: { type: 'number', description: '每小时最多触发次数，0 表示不限' },
    maxQueue: { type: 'number', description: '忙时排队上限，默认 20' },
    modelSelection: MODEL_SELECTION_SCHEMA,
    mode: {
      type: 'string',
      enum: [
        'default',
        'build',
        'edit',
        'plan',
        'guarded',
        'yolo',
        'auto',
        'acceptEdits',
        'autoEdit',
        'dontAsk',
        'bypassPermissions',
      ],
      description: '权限模式：build（默认）、plan、guarded、yolo 等',
    },
    enabled: { type: 'boolean', description: '创建后是否立即启用，默认 true' },
  },
  required: ['prompt', 'source'],
};

function buildTools(
  call: (op: string, params?: Record<string, unknown>) => Promise<unknown>,
): ToolDefinition[] {
  return [
    {
      name: 'event_task_status',
      description: '查看事件任务服务状态（是否开启、任务数量、控制 socket 路径）。',
      inputSchema: { type: 'object', properties: {} },
      run: () => call('status'),
    },
    {
      name: 'event_task_list',
      description: '列出全部事件任务；可按 workspacePath 过滤。',
      inputSchema: {
        type: 'object',
        properties: { workspacePath: { type: 'string', description: '可选，只看该工作区的任务' } },
      },
      run: async (args) => {
        const result = await call('list');
        if (!isRecord(result) || !Array.isArray(result.tasks)) return result;
        const filter = typeof args.workspacePath === 'string' ? args.workspacePath : '';
        const tasks = filter
          ? result.tasks.filter((item) => isRecord(item) && item.workspacePath === filter)
          : result.tasks;
        return { tasks };
      },
    },
    {
      name: 'event_task_get',
      description: '读取单个事件任务的完整定义和运行历史。',
      inputSchema: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
      },
      run: (args) => call('get', { taskId: args.taskId }),
    },
    {
      name: 'event_task_source_guide',
      description:
        '读取事件源模块契约与示例代码（文件变化、Maildir、系统通知/微信、HTTP 轮询、外部事件等，全是示例而非预设类型）。',
      inputSchema: { type: 'object', properties: {} },
      run: () => Promise.resolve({ guide: SOURCE_MODULE_GUIDE }),
    },
    {
      name: 'event_task_create',
      description: [
        '创建一个事件任务：事件源完全由任务的 source 模块定义，没有预设类型；模块决定什么算一件事发生并调用 ctx.emit 上报稳定 id，触发后自动开启新会话执行 prompt 并记住已看过的事件。',
        '创建前建议先调用 event_task_source_guide 获取契约与示例，再用 event_task_models 查可用模型。',
        SOURCE_GUIDE_SUMMARY,
      ].join('\n'),
      inputSchema: CREATE_SCHEMA,
      run: async (args) => {
        const input: Record<string, unknown> = { ...args };
        delete input.patch;
        const defaultWorkspace = process.env.ZCODE_EVENT_TASKS_WORKSPACE?.trim();
        if (!input.workspacePath && defaultWorkspace) input.workspacePath = defaultWorkspace;
        if (!input.workspacePath) {
          throw new Error('缺少 workspacePath，请提供工作区绝对路径');
        }
        if (!input.mode) input.mode = 'build';
        return call('create', { input });
      },
    },
    {
      name: 'event_task_update',
      description: [
        '修改一个事件任务。先 event_task_get 读取当前任务，再提交要改的字段；source 需提交完整新定义（code 或 module 二选一，可带 config）。',
        '支持字段：title、prompt、workspacePath、workspaceIdentity、source、debounceMs、busyPolicy、maxPerHour、maxQueue、modelSelection、mode、enabled。',
        SOURCE_GUIDE_SUMMARY,
      ].join('\n'),
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          patch: {
            type: 'object',
            description: '要修改的字段（与 taskId 同级的字段也可直接传入，会合并进 patch）',
          },
          title: { type: 'string' },
          prompt: { type: 'string' },
          workspacePath: { type: 'string' },
          workspaceIdentity: { type: 'string' },
          source: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              module: { type: 'string' },
              config: { type: 'object' },
            },
          },
          debounceMs: { type: 'number' },
          busyPolicy: { type: 'string', enum: ['merge', 'queue', 'drop'] },
          maxPerHour: { type: 'number' },
          maxQueue: { type: 'number' },
          modelSelection: { type: ['object', 'null'] },
          mode: { type: 'string' },
          enabled: { type: 'boolean' },
        },
        required: ['taskId'],
      },
      run: async (args) => {
        const patch: Record<string, unknown> = isRecord(args.patch) ? { ...args.patch } : {};
        for (const [key, value] of Object.entries(args)) {
          if (key === 'taskId' || key === 'patch') continue;
          if (value !== undefined) patch[key] = value;
        }
        if (Object.keys(patch).length === 0) throw new Error('没有提供要修改的字段');
        return call('update', { taskId: args.taskId, input: patch });
      },
    },
    {
      name: 'event_task_delete',
      description: '删除一个事件任务及其事件源模块。',
      inputSchema: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
      },
      run: (args) => call('delete', { taskId: args.taskId }),
    },
    {
      name: 'event_task_set_enabled',
      description: '启用或停用一个事件任务。',
      inputSchema: {
        type: 'object',
        properties: { taskId: { type: 'string' }, enabled: { type: 'boolean' } },
        required: ['taskId', 'enabled'],
      },
      run: (args) => call('setEnabled', { taskId: args.taskId, enabled: args.enabled }),
    },
    {
      name: 'event_task_run_now',
      description: '立即手动运行一次事件任务，在指定工作区开新会话执行 prompt。',
      inputSchema: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
      },
      run: (args) => call('runNow', { taskId: args.taskId }),
    },
    {
      name: 'event_task_history',
      description: '读取事件任务的运行历史（触发事件、状态、会话 ID、错误）。',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          limit: { type: 'number', description: '最多返回条数，默认 50（上限 50）' },
        },
        required: ['taskId'],
      },
      run: (args) =>
        call('history', {
          taskId: args.taskId,
          ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
        }),
    },
    {
      name: 'event_task_clear_seen',
      description:
        '清除任务已看过的事件记录与事件源模块私有状态（之后同一事件再次出现会重新触发；模块可借此重新建立基线）。',
      inputSchema: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
      },
      run: (args) => call('clearSeen', { taskId: args.taskId }),
    },
    {
      name: 'event_task_emit',
      description: [
        '向某个事件任务投递一个外部事件（也可由外部程序经控制 socket 的 emit 操作发送）。',
        '若该任务的事件源模块注册了 ctx.onExternalEvent 监听，则转交给监听函数决定是否转成 ctx.emit；否则直接作为事件进入任务并按 id 去重。',
      ].join('\n'),
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          id: { type: 'string', description: '事件 ID（最多 512 字符）；相同 ID 不会重复触发' },
          summary: { type: 'string', description: '事件摘要' },
          at: { type: 'number', description: '事件时间（毫秒时间戳，可选）' },
          data: { type: 'object', description: '附加数据（可序列化 JSON 对象，序列化后最多 16KB）' },
        },
        required: ['taskId'],
      },
      run: (args) => call('emit', { ...args }),
    },
    {
      name: 'event_task_models',
      description: '列出当前可用模型与思考档位，供创建/修改事件任务时填写 modelSelection。',
      inputSchema: { type: 'object', properties: {} },
      run: () => call('models'),
    },
  ];
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function runServer(host: McpHost, data: McpData): void {
  const processLike = (typeof process !== 'undefined' ? process : {}) as unknown as ProcessLike;
  const fs = host.loadModule('node:fs') as FsModuleLike;
  const path = host.loadModule('node:path') as PathModuleLike;
  const os = host.loadModule('node:os') as OsModuleLike;
  const net = host.loadModule('node:net') as NetModuleLike;
  const call = createClient(processLike, fs, path, os, net);
  const tools = buildTools(call);
  const toolMap = new Map(tools.map((tool) => [tool.name, tool]));
  const version = typeof data?.version === 'string' && data.version ? data.version : '1.0.0';
  const stdout = processLike.stdout;

  const writeResponse = (response: unknown): void => {
    try {
      stdout?.write(`${JSON.stringify(response)}\n`);
    } catch {
      // Broken pipe; the peer is gone.
    }
  };

  const handleMessage = async (message: unknown): Promise<unknown | null> => {
    if (!isRecord(message)) return rpcError(null, -32600, 'Invalid Request');
    const hasId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
    const rawId = message.id;
    const id = typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : null;
    if (hasId && typeof rawId !== 'string' && typeof rawId !== 'number' && rawId !== null) {
      return rpcError(null, -32600, 'Invalid Request');
    }
    const method = typeof message.method === 'string' ? message.method : '';
    if (!method) return hasId ? rpcError(id, -32600, 'Invalid Request') : null;
    if (method.startsWith('notifications/')) {
      return hasId ? { jsonrpc: '2.0', id, result: {} } : null;
    }
    if (!hasId) return null;
    const params = isRecord(message.params) ? message.params : {};
    try {
      switch (method) {
        case 'initialize': {
          const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
          const supported = new Set(['2024-11-05', '2025-03-26', '2025-06-18']);
          const protocolVersion = supported.has(requested) ? requested : '2024-11-05';
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: 'event-tasks', version },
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
              tools: tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
              })),
            },
          };
        case 'tools/call': {
          const toolName = typeof params.name === 'string' ? params.name : '';
          if (!toolName) return rpcError(id, -32602, 'tools/call requires a tool name');
          const tool = toolMap.get(toolName);
          if (!tool) return rpcError(id, -32602, `Unknown tool: ${toolName}`);
          try {
            if (params.arguments !== undefined && !isRecord(params.arguments)) {
              throw new Error('tool arguments must be a JSON object');
            }
            const args = isRecord(params.arguments) ? params.arguments : {};
            const result = await tool.run(args);
            let text: string;
            try {
              text = JSON.stringify(result) ?? 'null';
            } catch (error) {
              throw new Error(`cannot serialize tool result: ${errorText(error)}`);
            }
            return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } };
          } catch (error) {
            return {
              jsonrpc: '2.0',
              id,
              result: { isError: true, content: [{ type: 'text', text: errorText(error) }] },
            };
          }
        }
        default:
          return rpcError(id, -32601, `Method not found: ${method}`);
      }
    } catch (error) {
      return rpcError(id, -32603, errorText(error));
    }
  };

  const stdin = processLike.stdin;
  if (!stdin) return;
  let chain: Promise<void> = Promise.resolve();
  const readline = (host.loadModule('node:readline') as ReadlineModuleLike).createInterface({
    input: stdin,
    crlfDelay: Infinity,
    terminal: false,
  });
  readline.on('line', (raw: string) => {
    const line = raw.trim();
    if (!line) return;
    chain = chain
      .then(async () => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          writeResponse(rpcError(null, -32700, 'Parse error'));
          return;
        }
        const response = await handleMessage(parsed);
        if (response !== null) writeResponse(response);
      })
      .catch(() => undefined);
  });
  readline.on('close', () => {
    void chain.finally(() => {
      processLike.exit?.(0);
    });
  });
}

export default function install(host: McpHost, data: McpData = {}): void {
  try {
    runServer(host, data);
  } catch (error) {
    try {
      process.stderr.write(`event-tasks MCP server failed: ${errorText(error)}\n`);
    } catch {
      // Ignore stderr failures.
    }
  }
}
