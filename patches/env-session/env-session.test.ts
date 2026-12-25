import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import { buildArchive } from '../../src/engine/build.js';
import { buildFixtureArchive } from '../../src/engine/asar/fixture.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { clientFixture, MAIN, withFile } from '../../test/helpers/client.js';
import { loadPayloads } from '../../test/helpers/payloads.js';
import { envKernel } from '../env-kernel/patch.js';
import { createEnvKernel } from '../env-kernel/lib/kernel.js';
import { startEnvServer, writeToken } from '../env-kernel/lib/server.js';
import { computeSocketPath } from '../env-kernel/payload/util.js';
import { runtime } from '../runtime/patch.js';
import { envSession } from './patch.js';
import envMcpServer, {
  type EnvMcpServerController,
  type JsonRpcResponse,
  type ServerHost,
} from './payload/server.js';

const requireFixture = createRequire(import.meta.url);
const originalEnv = { ...process.env };
const tempDirs: string[] = [];

const CLI_SOURCE = `#!/usr/bin/env node
"use strict";
const Y={plugins:[]},a="/workspace",xg=()=>"generated-session";
function YBi(){return{}}
globalThis.__fixtureCreateSession=function(e){
  if(!e?.providerRegistry)throw new Error("createZCodeApp requires a Provider Registry");
  let o=e.sessionId??xg(),Ie=YBi({pluginOutcome:Y,workingDirectory:a});
  return {sessionId:o,servers:Ie};
};
`;

const EXPECTED_TOOLS = [
  'env_ping',
  'env_list_apps',
  'env_describe_app',
  'env_list_documents',
  'env_read_document',
  'env_write_document',
  'env_list_capabilities',
  'env_install_capability',
  'env_set_capability_enabled',
  'env_rollback_capability',
  'env_remove_capability',
  'env_reload_capability',
  'env_capability_guide',
  'env_bind',
  'env_unbind',
  'env_list_bindings',
  'env_list_audit',
  'env_browser_bookmarks_list',
  'env_browser_bookmark_add',
  'env_browser_bookmark_add_folder',
  'env_browser_bookmark_update',
  'env_browser_bookmark_remove',
  'env_browser_bookmarks_import_html',
  'env_browser_bookmarks_export_html',
  'env_browser_history_search',
  'env_browser_history_remove',
  'env_browser_history_clear',
  'env_browser_passwords_status',
  'env_browser_passwords_unlock',
  'env_browser_passwords_lock',
  'env_browser_passwords_list',
  'env_browser_passwords_add',
  'env_browser_passwords_update',
  'env_browser_passwords_remove',
  'env_browser_passwords_export_json',
  'env_browser_passwords_import_json',
];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zp-env-session-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  process.env = { ...originalEnv };
  delete (globalThis as { __zcodeEnvSession?: unknown }).__zcodeEnvSession;
  delete (globalThis as { __fixtureCreateSession?: unknown }).__fixtureCreateSession;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function buildFixtureCli(dir: string, sourceText: string) {
  const registry = await loadPayloads();
  const files = withFile(
    withFile(
      clientFixture(),
      MAIN,
      'import{createRequire as gB}from"node:module";import{dirname as hB,join as wB}from"node:path";const keep=1;\n',
    ),
    '/package.json',
    '{"name":"client","version":"4.2.1"}',
  );
  const sourcePath = join(dir, 'official.asar');
  writeFileSync(sourcePath, buildFixtureArchive(files));
  const outputPath = join(dir, 'patched.asar');
  const cliOutput = join(dir, 'zcode.cjs');
  const manifestPath = join(dir, 'build.json');
  const result = buildArchive({
    sourcePath,
    outputPath,
    manifestPath,
    queue: [runtime, envKernel, envSession],
    selection: { only: [envSession.id] },
    inputs: { buildSettings: {}, skillUsage: {} },
    toolVersion: 'test',
    payloadOf: (unit, name) => registry.get(unit, name),
    cli: { sourceText, outputPath: cliOutput },
  });
  return { result, outputPath, cliOutput, manifestPath };
}

function writeSettings(dataDir: string, enabled: boolean): void {
  mkdirSync(join(dataDir, 'zcode-patches'), { recursive: true });
  writeFileSync(
    join(dataDir, 'zcode-patches', 'settings.json'),
    `${JSON.stringify({
      schemaVersion: 1,
      units: { [envSession.id]: enabled },
      values: {},
    })}\n`,
  );
}

interface FixtureCreateSession {
  (options: { providerRegistry?: boolean; sessionId?: string }): {
    sessionId: string;
    servers: Record<string, Record<string, unknown>>;
  };
}

function runCliFixture(cliOutput: string): FixtureCreateSession {
  requireFixture(cliOutput);
  const fixture = (globalThis as { __fixtureCreateSession?: FixtureCreateSession }).__fixtureCreateSession;
  if (!fixture) throw new Error('fixture session factory was not installed');
  return fixture;
}

interface McpClient {
  controller: EnvMcpServerController;
  request(method: string, params?: unknown): Promise<JsonRpcResponse>;
  notify(method: string, params?: unknown): void;
  callTool(
    name: string,
    args?: unknown,
  ): Promise<{
    response: JsonRpcResponse;
    isError: boolean;
    text: string;
    data: unknown;
  }>;
  extraResponses(): JsonRpcResponse[];
  close(): Promise<void>;
}

function createMcpClient(
  env: Record<string, string | undefined>,
  data: Record<string, unknown> = {},
): McpClient {
  const input = new PassThrough();
  const output = new PassThrough();
  let buffer = '';
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: JsonRpcResponse) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();
  const extra: JsonRpcResponse[] = [];
  output.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    for (;;) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.length === 0) continue;
      const response = JSON.parse(line) as JsonRpcResponse;
      if (typeof response.id === 'number' && pending.has(response.id)) {
        const waiter = pending.get(response.id)!;
        pending.delete(response.id);
        clearTimeout(waiter.timer);
        waiter.resolve(response);
      } else {
        extra.push(response);
      }
    }
  });
  const host: ServerHost = {
    require: createRequire(import.meta.url),
    stdin: input,
    stdout: output,
    env,
  };
  const controller = envMcpServer(host, { clientVersion: '4.2.1', ...data });
  const writeMessage = (value: unknown): void => {
    input.write(`${JSON.stringify(value)}\n`);
  };
  return {
    controller,
    request(method, params) {
      const id = nextId;
      nextId += 1;
      return new Promise<JsonRpcResponse>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`timed out waiting for response to ${method}`));
        }, 10_000);
        pending.set(id, { resolve, reject, timer });
        const message: Record<string, unknown> = { jsonrpc: '2.0', id, method };
        if (params !== undefined) message.params = params;
        writeMessage(message);
      });
    },
    notify(method, params) {
      const message: Record<string, unknown> = { jsonrpc: '2.0', method };
      if (params !== undefined) message.params = params;
      writeMessage(message);
    },
    async callTool(name, args) {
      const response = await this.request('tools/call', { name, arguments: args ?? {} });
      if ('error' in response) {
        return { response, isError: true, text: response.error.message, data: null };
      }
      const result = response.result as {
        isError?: boolean;
        content?: Array<{ type: string; text: string }>;
      };
      const text = result.content?.[0]?.text ?? '';
      const isError = result.isError === true;
      let data: unknown = null;
      if (!isError && text.length > 0) data = JSON.parse(text);
      return { response, isError, text, data };
    },
    extraResponses() {
      return [...extra];
    },
    async close() {
      await controller.close();
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('client closed'));
      }
      pending.clear();
      input.end();
    },
  };
}

async function startKernelForTest(root: string, token: string) {
  const kernelDir = join(root, 'kernel');
  mkdirSync(kernelDir, { recursive: true, mode: 0o700 });
  writeToken(join(kernelDir, 'token'), token);
  const kernel = createEnvKernel({ root });
  kernel.ensureInstance('browser', 'personal', 'Browser');
  const socketPath = join(kernelDir, 'env.sock');
  const server = await startEnvServer({ socketPath, token, kernel });
  return { kernel, server, kernelDir };
}

describe('env-session unit metadata', () => {
  it('is an opt-in experimental CLI unit that requires runtime and env-kernel', () => {
    expect(envSession.id).toBe('env-session');
    expect(envSession.defaultEnabled).toBe(false);
    expect(envSession.experimental).toBe(true);
    expect(envSession.requires).toEqual(['runtime', 'env-kernel']);
    expect(envSession.compat).toEqual(['4.2.1']);
    expect(envSession.targets).toEqual(['cli']);
  });
});

describe('env-session CLI patch build', () => {
  it('injects the helper, merges env_kernel and passes the build gates', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, CLI_SOURCE);
    expect(built.result.manifest.units.map((unit) => unit.id)).toEqual([
      'runtime',
      'env-kernel',
      'env-session',
    ]);
    expect(built.result.manifest.cli?.path).toBe(CLI_ENTRY);
    const record = built.result.manifest.cli?.units.find((unit) => unit.id === envSession.id);
    expect(record?.markers[CLI_ENTRY]).toBeGreaterThan(0);

    const text = readFileSync(built.cliOutput, 'utf8');
    expect(text).toContain('globalThis.__zcodeEnvSession?.serverConfig?.(o)');
    expect(text).toContain('serverHash');
    expect(text).toContain('serverCode');
    expect(text).toContain('env-mcp-');
    expect(text.slice(0, 400)).toContain('zcode-patches:env-session:begin');
    const checked = spawnSync(process.execPath, ['--check', built.cliOutput], { encoding: 'utf8' });
    expect(checked.status, checked.stderr).toBe(0);
  });

  it('stops the build when the session id or built-in MCP table is missing or duplicated', async () => {
    const missingDir = tempDir();
    const missingSource = CLI_SOURCE.replace('o=e.sessionId??xg(),', '');
    await expect(buildFixtureCli(missingDir, missingSource)).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    expect(existsSync(join(missingDir, 'patched.asar'))).toBe(false);
    expect(existsSync(join(missingDir, 'zcode.cjs'))).toBe(false);

    const duplicateDir = tempDir();
    const duplicateSource = CLI_SOURCE.replace(
      'return {sessionId:o,servers:Ie};',
      'const dup=YBi({pluginOutcome:Y,workingDirectory:a});return {sessionId:o,servers:Ie,dup};',
    );
    await expect(buildFixtureCli(duplicateDir, duplicateSource)).rejects.toMatchObject({
      code: 'anchor-count',
    });
    expect(existsSync(join(duplicateDir, 'zcode.cjs'))).toBe(false);

    const duplicateSessionDir = tempDir();
    const duplicateSession = CLI_SOURCE.replace(
      'let o=e.sessionId??xg(),',
      'let z=e.sessionId??xg(),o=e.sessionId??xg(),',
    );
    await expect(buildFixtureCli(duplicateSessionDir, duplicateSession)).rejects.toMatchObject({
      code: 'anchor-count',
    });
  });
});

describe('env-session CLI helper behavior', () => {
  it('follows settings, materializes a private content-hashed server and avoids rewrites', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, CLI_SOURCE);
    const home = join(dir, 'home');
    const dataDir = join(dir, 'data');
    mkdirSync(home, { recursive: true });
    process.env = { ...originalEnv, HOME: home, ZCODE_DATA_DIR: dataDir };
    writeSettings(dataDir, false);
    const createSession = runCliFixture(built.cliOutput);

    const disabled = createSession({ providerRegistry: true, sessionId: 'sess-off' });
    expect(disabled.sessionId).toBe('sess-off');
    expect(disabled.servers).toEqual({});
    expect(existsSync(join(dataDir, 'env'))).toBe(false);

    writeSettings(dataDir, true);
    const enabled = createSession({ providerRegistry: true, sessionId: 'sess-on' });
    const config = enabled.servers.env_kernel as {
      type: string;
      command: string;
      args: string[];
      env: Record<string, string>;
      timeoutMs: number;
      isolation: string;
      protocolVersion: string;
      source: { kind: string };
    };
    const registry = await loadPayloads();
    const serverCode = registry.get('env-session', 'server');
    const expectedHash = createHash('sha256').update(serverCode).digest('hex').slice(0, 12);
    const envRoot = join(dataDir, 'env');
    const scriptPath = join(envRoot, 'kernel', `env-mcp-${expectedHash}.cjs`);

    expect(config).toMatchObject({
      type: 'stdio',
      command: process.execPath,
      args: ['--no-warnings', scriptPath],
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        ZCODE_SESSION_ID: 'sess-on',
        ZCODE_ENV_ROOT: envRoot,
      },
      timeoutMs: 600000,
      isolation: 'session',
      protocolVersion: 'legacy',
      source: { kind: 'builtin' },
    });
    expect(statSync(join(envRoot, 'kernel')).mode & 0o777).toBe(0o700);
    expect(statSync(scriptPath).mode & 0o777).toBe(0o600);
    const content = readFileSync(scriptPath, 'utf8');
    expect(content.startsWith("'use strict';\n(")).toBe(true);
    expect(content).toContain('({require: require}, {"clientVersion":"4.2.1"});');

    const oldTime = new Date('2020-01-01T00:00:00.000Z');
    utimesSync(scriptPath, oldTime, oldTime);
    const before = statSync(scriptPath);
    const again = createSession({ providerRegistry: true, sessionId: 'sess-on' });
    expect((again.servers.env_kernel as { args: string[] }).args[1]).toBe(scriptPath);
    const after = statSync(scriptPath);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(after.mode & 0o777).toBe(0o600);

    writeSettings(dataDir, false);
    expect(createSession({ providerRegistry: true, sessionId: 'sess-on' }).servers).toEqual({});

    writeFileSync(join(dataDir, 'zcode-patches', 'settings.json'), '{broken');
    expect(createSession({ providerRegistry: true, sessionId: 'sess-on' }).servers).toEqual({});
  });

  it('computes the fallback socket path for long environment roots like env-kernel', async () => {
    const dir = tempDir();
    const longRoot = join(dir, 'a'.repeat(120), 'env');
    const client = createMcpClient({ ZCODE_ENV_ROOT: longRoot, ZCODE_SESSION_ID: 's' });
    const expected = computeSocketPath(longRoot, {
      require: createRequire(import.meta.url),
    }).socketPath;
    const processLike = process as { getuid?: () => number };
    const uid = typeof processLike.getuid === 'function' ? processLike.getuid() : 0;
    expect(client.controller.root).toBe(longRoot);
    expect(client.controller.socketPath).toBe(expected);
    expect(client.controller.socketPath).toBe(join(tmpdir(), `zcode-env-${uid}.sock`));
    await client.close();
  });
});

describe('env-session MCP stdio server', () => {
  it('serves initialize, tools/list and kernel tools against a live env-kernel socket', async () => {
    const dir = tempDir();
    const root = join(dir, 'env');
    const token = 'a'.repeat(64);
    const { kernel, server, kernelDir } = await startKernelForTest(root, token);
    const client = createMcpClient({ ZCODE_ENV_ROOT: root, ZCODE_SESSION_ID: 'sess-test' });
    try {
      expect(client.controller.root).toBe(root);
      expect(client.controller.tokenPath).toBe(join(kernelDir, 'token'));
      expect(client.controller.socketPath).toBe(join(kernelDir, 'env.sock'));

      const initialized = await client.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      });
      expect(initialized).toMatchObject({
        jsonrpc: '2.0',
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'env-session', version: '4.2.1' },
        },
      });
      client.notify('notifications/initialized');

      const listed = await client.request('tools/list');
      if ('error' in listed) throw new Error(listed.error.message);
      const tools = (listed.result as { tools: Array<{ name: string; inputSchema: { type: string } }> })
        .tools;
      expect(tools.map((tool) => tool.name)).toEqual(EXPECTED_TOOLS);
      expect(tools.every((tool) => tool.inputSchema.type === 'object')).toBe(true);
      expect(client.extraResponses()).toEqual([]);

      const pong = await client.callTool('env_ping');
      expect(pong.isError).toBe(false);
      expect(pong.data).toMatchObject({ pong: true });

      const apps = await client.callTool('env_list_apps');
      expect(apps.isError).toBe(false);
      const appsData = apps.data as { apps: Array<{ id: string }> };
      expect(appsData.apps.map((instance) => instance.id)).toContain('browser:personal');

      const written = await client.callTool('env_write_document', {
        appId: 'browser',
        instanceId: 'personal',
        docId: 'notes',
        data: { title: 'hello', items: [1, 2] },
      });
      expect(written.isError).toBe(false);
      expect(written.data).toMatchObject({
        doc: {
          appId: 'browser',
          instanceId: 'personal',
          docId: 'notes',
          revision: 1,
          data: { title: 'hello', items: [1, 2] },
        },
      });

      const capabilities = await client.callTool('env_list_capabilities', { appId: 'browser' });
      expect(capabilities.isError).toBe(false);
      expect(capabilities.data).toEqual({ capabilities: [] });
      const allCapabilities = await client.callTool('env_list_capabilities');
      expect(allCapabilities.isError).toBe(false);
      expect(allCapabilities.data).toEqual({ capabilities: [] });

      const guide = await client.callTool('env_capability_guide');
      expect(guide.isError).toBe(false);
      expect(guide.text).toContain('env_install_capability');
      expect(guide.text).toContain('env_reload_capability');
      expect(guide.text).toContain('manifest');
      expect(guide.text).toContain('cap.storage');
      expect(guide.text).toContain(root);
      expect(guide.data).toMatchObject({ guide: expect.stringContaining('browser') });

      const reloadFile = join(
        root,
        'apps',
        'browser',
        'instances',
        'personal',
        'state',
        'capability-reload.json',
      );
      const stateDir = join(root, 'apps', 'browser', 'instances', 'personal', 'state');
      expect(existsSync(reloadFile)).toBe(false);
      const reloaded = await client.callTool('env_reload_capability', {
        appId: 'browser',
        capabilityId: 'demo',
      });
      expect(reloaded.isError).toBe(false);
      expect(reloaded.data).toEqual({
        ok: true,
        appId: 'browser',
        capabilityId: 'demo',
        requested: true,
      });
      expect(existsSync(reloadFile)).toBe(true);
      expect(statSync(stateDir).mode & 0o777).toBe(0o700);
      expect(statSync(reloadFile).mode & 0o777).toBe(0o600);
      const firstReload = JSON.parse(readFileSync(reloadFile, 'utf8')) as {
        schemaVersion: number;
        capabilityId: string;
        requestedAt: string;
        nonce: string;
      };
      expect(firstReload).toMatchObject({ schemaVersion: 1, capabilityId: 'demo' });
      expect(Number.isNaN(Date.parse(firstReload.requestedAt))).toBe(false);
      expect(firstReload.nonce.length).toBeGreaterThan(0);

      const reloadedAgain = await client.callTool('env_reload_capability', {
        appId: 'browser',
        capabilityId: 'demo',
      });
      expect(reloadedAgain.isError).toBe(false);
      const secondReload = JSON.parse(readFileSync(reloadFile, 'utf8')) as typeof firstReload;
      expect(secondReload.nonce).not.toBe(firstReload.nonce);
      expect(secondReload.requestedAt).not.toBe(firstReload.requestedAt);
      expect(Date.parse(secondReload.requestedAt)).toBeGreaterThan(Date.parse(firstReload.requestedAt));

      const unsupported = await client.callTool('env_reload_capability', {
        appId: 'notes',
        capabilityId: 'demo',
      });
      expect(unsupported.isError).toBe(true);
      expect(unsupported.text).toMatch(/unsupported|only supports|browser/i);
      const invalidId = await client.callTool('env_reload_capability', {
        appId: 'browser',
        capabilityId: '../escape',
      });
      expect(invalidId.isError).toBe(true);
      expect(JSON.parse(readFileSync(reloadFile, 'utf8'))).toEqual(secondReload);

      const audit = await client.callTool('env_list_audit', { appId: 'browser' });
      expect(audit.isError).toBe(false);
      const entries = (audit.data as { entries: Array<Record<string, unknown>> }).entries;
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'doc.write',
            appId: 'browser',
            sessionId: 'sess-test',
            outcome: 'ok',
          }),
        ]),
      );

      const bound = await client.callTool('env_bind', {
        appId: 'browser',
        instanceId: 'personal',
      });
      expect(bound.isError).toBe(false);
      expect(bound.data).toMatchObject({
        binding: { sessionId: 'sess-test', instanceId: 'browser:personal' },
        created: true,
      });
      const bindings = await client.callTool('env_list_bindings');
      expect(bindings.isError).toBe(false);
      expect(bindings.data).toMatchObject({
        bindings: [{ sessionId: 'sess-test', instanceId: 'browser:personal' }],
      });
      const unbound = await client.callTool('env_unbind', {
        appId: 'browser',
        instanceId: 'personal',
      });
      expect(unbound.isError).toBe(false);
      expect(unbound.data).toMatchObject({ unbound: true, removed: 1 });

      const docViaKernel = kernel.invoke('doc.read', {
        appId: 'browser',
        instanceId: 'personal',
        docId: 'notes',
      });
      expect(docViaKernel.ok).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  }, 60_000);

  it('returns readable tool errors for a wrong token or missing kernel files', async () => {
    const dir = tempDir();
    const root = join(dir, 'env');
    const token = 'b'.repeat(64);
    const { server, kernelDir } = await startKernelForTest(root, token);
    const client = createMcpClient({ ZCODE_ENV_ROOT: root, ZCODE_SESSION_ID: 'sess-test' });
    try {
      writeFileSync(join(kernelDir, 'token'), `${'c'.repeat(64)}\n`, { mode: 0o600 });
      const rejected = await client.callTool('env_ping');
      expect(rejected.isError).toBe(true);
      expect(rejected.text).toMatch(/unauthorized|invalid token/i);

      writeFileSync(join(kernelDir, 'token'), `${token}\n`, { mode: 0o600 });
      const ok = await client.callTool('env_ping');
      expect(ok.isError).toBe(false);
    } finally {
      await client.close();
      await server.close();
    }

    const emptyDir = tempDir();
    const missingRoot = join(emptyDir, 'env');
    const missingClient = createMcpClient({
      ZCODE_ENV_ROOT: missingRoot,
      ZCODE_SESSION_ID: 'sess-test',
    });
    try {
      const noToken = await missingClient.callTool('env_ping');
      expect(noToken.isError).toBe(true);
      expect(noToken.text).toContain('token not found');

      mkdirSync(join(missingRoot, 'kernel'), { recursive: true, mode: 0o700 });
      writeFileSync(join(missingRoot, 'kernel', 'token'), `${'d'.repeat(64)}\n`, {
        mode: 0o600,
      });
      const noSocket = await missingClient.callTool('env_ping');
      expect(noSocket.isError).toBe(true);
      expect(noSocket.text).toContain('socket not found');

      const listed = await missingClient.request('tools/list');
      expect('result' in listed).toBe(true);

      const offlineGuide = await missingClient.callTool('env_capability_guide');
      expect(offlineGuide.isError).toBe(false);
      expect(offlineGuide.text).toContain('env_install_capability');
      expect(offlineGuide.text).toContain('manifest');
      const offlineReload = await missingClient.callTool('env_reload_capability', {
        appId: 'browser',
        capabilityId: 'offline-demo',
      });
      expect(offlineReload.isError).toBe(false);
      expect(
        existsSync(
          join(missingRoot, 'apps', 'browser', 'instances', 'personal', 'state', 'capability-reload.json'),
        ),
      ).toBe(true);
    } finally {
      await missingClient.close();
    }
  }, 60_000);

  it('runs the materialized script as a child process and exits cleanly on stdin end', async () => {
    const dir = tempDir();
    const built = await buildFixtureCli(dir, CLI_SOURCE);
    const home = join(dir, 'home');
    const dataDir = join(dir, 'data');
    mkdirSync(home, { recursive: true });
    process.env = { ...originalEnv, HOME: home, ZCODE_DATA_DIR: dataDir };
    writeSettings(dataDir, true);

    const root = join(dataDir, 'env');
    const token = 'e'.repeat(64);
    const { server } = await startKernelForTest(root, token);
    const createSession = runCliFixture(built.cliOutput);
    const config = createSession({ providerRegistry: true, sessionId: 'sess-spawn' }).servers.env_kernel as {
      command: string;
      args: string[];
      env: Record<string, string>;
    };
    try {
      const child = spawn(config.command, config.args, {
        env: { ...process.env, ...config.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'spawn-test', version: '1' },
          },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'env_ping', arguments: {} },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'env_capability_guide', arguments: {} },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'env_reload_capability',
            arguments: { appId: 'browser', capabilityId: 'spawn-demo' },
          },
        })}\n`,
      );
      child.stdin.end();
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error(`child process did not exit; stderr=${stderr}`));
        }, 10_000);
        child.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on('exit', (code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
      expect(exitCode, stderr).toBe(0);
      const lines = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as JsonRpcResponse);
      expect(lines).toHaveLength(4);
      expect(lines[0]).toMatchObject({
        id: 1,
        result: { serverInfo: { name: 'env-session' } },
      });
      const second = lines[1] as { id: number; result: { content: Array<{ text: string }> } };
      expect(second.id).toBe(2);
      expect(JSON.parse(second.result.content[0]!.text)).toMatchObject({ pong: true });
      const third = lines[2] as { id: number; result: { content: Array<{ text: string }> } };
      expect(third.id).toBe(3);
      const guideText = third.result.content[0]!.text;
      expect(guideText).toContain('env_install_capability');
      expect(guideText).toContain('env_reload_capability');
      expect(guideText).toContain('manifest');
      const fourth = lines[3] as { id: number; result: { content: Array<{ text: string }> } };
      expect(fourth.id).toBe(4);
      expect(JSON.parse(fourth.result.content[0]!.text)).toEqual({
        ok: true,
        appId: 'browser',
        capabilityId: 'spawn-demo',
        requested: true,
      });
      const reloadFile = join(
        root,
        'apps',
        'browser',
        'instances',
        'personal',
        'state',
        'capability-reload.json',
      );
      expect(existsSync(reloadFile)).toBe(true);
      expect(JSON.parse(readFileSync(reloadFile, 'utf8'))).toMatchObject({
        schemaVersion: 1,
        capabilityId: 'spawn-demo',
      });
    } finally {
      await server.close();
    }
  }, 60_000);
});

interface BrowserIpcRequestRecord {
  id: string;
  action: string;
  params: Record<string, unknown>;
  createdAt: string;
}

type BrowserIpcMockReply =
  { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };

function browserIpcDirPaths(root: string) {
  const stateDir = join(root, 'apps', 'browser', 'instances', 'personal', 'state');
  const base = join(stateDir, 'browser-ipc');
  return {
    stateDir,
    base,
    requestsDir: join(base, 'requests'),
    responsesDir: join(base, 'responses'),
  };
}

function listJsonFiles(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')) : [];
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function startMockBrowser(
  root: string,
  reply: (request: BrowserIpcRequestRecord) => BrowserIpcMockReply,
): { seen: BrowserIpcRequestRecord[]; stop: () => void } {
  const dirs = browserIpcDirPaths(root);
  const seen: BrowserIpcRequestRecord[] = [];
  const timer = setInterval(() => {
    if (!existsSync(dirs.requestsDir)) return;
    let names: string[];
    try {
      names = readdirSync(dirs.requestsDir)
        .filter((name) => name.endsWith('.json'))
        .sort();
    } catch {
      return;
    }
    for (const name of names) {
      const file = join(dirs.requestsDir, name);
      let request: BrowserIpcRequestRecord;
      try {
        request = JSON.parse(readFileSync(file, 'utf8')) as BrowserIpcRequestRecord;
      } catch {
        continue;
      }
      if (typeof request.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(request.id)) continue;
      seen.push(request);
      const outcome = reply(request);
      mkdirSync(dirs.responsesDir, { recursive: true, mode: 0o700 });
      writeFileSync(
        join(dirs.responsesDir, `${request.id}.json`),
        `${JSON.stringify({ id: request.id, ...outcome })}\n`,
        { mode: 0o600 },
      );
      rmSync(file, { force: true });
    }
  }, 10);
  const maybeUnref = (timer as unknown as { unref?: () => void }).unref;
  if (typeof maybeUnref === 'function') maybeUnref.call(timer);
  return {
    seen,
    stop: () => clearInterval(timer),
  };
}

describe('env-session browser MCP tools', () => {
  it('dispatches browser requests over file IPC and maps remote failures to isError', async () => {
    const dir = tempDir();
    const root = join(dir, 'env');
    const mock = startMockBrowser(root, (request) => {
      switch (request.action) {
        case 'bookmarks.list':
          return { ok: true, result: { id: 'root', kind: 'folder', title: '书签', children: [] } };
        case 'bookmarks.exportHtml':
          return { ok: true, result: '<!DOCTYPE NETSCAPE-Bookmark-file-1>' };
        case 'bookmarks.add':
          return { ok: true, result: { kind: 'bookmark', id: 'b1', ...request.params } };
        case 'history.search':
          return { ok: true, result: [{ id: 'h1', url: 'https://example.com/', title: 'Example' }] };
        case 'passwords.status':
          return { ok: true, result: { unlocked: false } };
        case 'passwords.unlock':
          return { ok: true, result: { ok: true } };
        case 'passwords.list':
          return { ok: false, error: { code: 'locked', message: '密码库已锁定，请先在浏览器密码页解锁' } };
        default:
          return { ok: false, error: { code: 'unsupported', message: request.action } };
      }
    });
    const client = createMcpClient({
      ZCODE_ENV_ROOT: root,
      ZCODE_SESSION_ID: 'sess-browser',
      ZCODE_ENV_BROWSER_IPC_TIMEOUT_MS: '1500',
    });
    try {
      expect(typeof client.controller.browserIpcRequest).toBe('function');
      const tree = await client.callTool('env_browser_bookmarks_list');
      expect(tree.isError).toBe(false);
      expect(tree.data).toMatchObject({ id: 'root', kind: 'folder', children: [] });

      const exported = await client.callTool('env_browser_bookmarks_export_html');
      expect(exported.isError).toBe(false);
      expect(exported.data).toBe('<!DOCTYPE NETSCAPE-Bookmark-file-1>');

      const added = await client.callTool('env_browser_bookmark_add', {
        title: 'Example',
        url: 'https://example.com/',
      });
      expect(added.isError).toBe(false);
      expect(added.data).toMatchObject({ kind: 'bookmark', title: 'Example', url: 'https://example.com/' });

      const history = await client.callTool('env_browser_history_search', { query: 'example', limit: 5 });
      expect(history.isError).toBe(false);
      expect(history.data).toEqual([{ id: 'h1', url: 'https://example.com/', title: 'Example' }]);
      const searchRequest = mock.seen.find((item) => item.action === 'history.search');
      expect(searchRequest?.params).toEqual({ query: 'example', limit: 5 });

      const status = await client.callTool('env_browser_passwords_status');
      expect(status.isError).toBe(false);
      expect(status.data).toEqual({ unlocked: false });

      const unlocked = await client.callTool('env_browser_passwords_unlock', { passphrase: 'secret-pass' });
      expect(unlocked.isError).toBe(false);
      expect(unlocked.data).toEqual({ ok: true });
      const unlockRequest = mock.seen.find((item) => item.action === 'passwords.unlock');
      expect(unlockRequest?.params).toEqual({ passphrase: 'secret-pass' });
      expect(unlocked.text).not.toContain('secret-pass');

      const locked = await client.callTool('env_browser_passwords_list');
      expect(locked.isError).toBe(true);
      expect(locked.text).toContain('browser ipc error (locked)');
      expect(locked.text).toContain('密码库已锁定');

      const dirs = browserIpcDirPaths(root);
      expect(statSync(dirs.base).mode & 0o777).toBe(0o700);
      expect(statSync(dirs.requestsDir).mode & 0o777).toBe(0o700);
      expect(statSync(dirs.responsesDir).mode & 0o777).toBe(0o700);
      expect(listJsonFiles(dirs.requestsDir)).toEqual([]);
      expect(listJsonFiles(dirs.responsesDir)).toEqual([]);

      const seenBeforeInvalid = mock.seen.length;
      const missingUrl = await client.callTool('env_browser_bookmark_add', { title: 'No URL' });
      expect(missingUrl.isError).toBe(true);
      expect(missingUrl.text).toContain('url');
      const missingPassword = await client.callTool('env_browser_passwords_add', {
        origin: 'https://example.com',
        username: 'alice',
      });
      expect(missingPassword.isError).toBe(true);
      expect(missingPassword.text).toContain('password');
      const badQuery = await client.callTool('env_browser_history_search', { query: 42 });
      expect(badQuery.isError).toBe(true);
      expect(badQuery.text).toContain('query');
      const badLimit = await client.callTool('env_browser_history_search', { limit: 0 });
      expect(badLimit.isError).toBe(true);
      expect(badLimit.text).toContain('limit');
      const emptyUpdate = await client.callTool('env_browser_bookmark_update', { id: 'b1' });
      expect(emptyUpdate.isError).toBe(true);
      expect(emptyUpdate.text).toContain('title or url');
      const emptyPasswordPatch = await client.callTool('env_browser_passwords_update', { id: 'p1' });
      expect(emptyPasswordPatch.isError).toBe(true);
      expect(emptyPasswordPatch.text).toContain('at least one');
      await sleepMs(30);
      expect(mock.seen.length).toBe(seenBeforeInvalid);
    } finally {
      mock.stop();
      await client.close();
    }
  }, 30_000);

  it('writes a private request file, times out with a readable error and cleans it up', async () => {
    const dir = tempDir();
    const root = join(dir, 'env');
    const client = createMcpClient({
      ZCODE_ENV_ROOT: root,
      ZCODE_SESSION_ID: 'sess-timeout',
      ZCODE_ENV_BROWSER_IPC_TIMEOUT_MS: '80',
    });
    try {
      const dirs = browserIpcDirPaths(root);
      const pending = client.controller.browserIpcRequest(
        'bookmarks.exportHtml',
        { unused: true },
        { timeoutMs: 250 },
      );
      await sleepMs(30);
      const files = listJsonFiles(dirs.requestsDir);
      expect(files).toHaveLength(1);
      const requestFile = join(dirs.requestsDir, files[0]!);
      expect(statSync(requestFile).mode & 0o777).toBe(0o600);
      const request = JSON.parse(readFileSync(requestFile, 'utf8')) as {
        id: string;
        action: string;
        params: Record<string, unknown>;
        createdAt: string;
      };
      expect(files[0]).toBe(`${request.id}.json`);
      expect(request.id).toMatch(/^[A-Za-z0-9_-]{1,80}$/);
      expect(request).toMatchObject({ action: 'bookmarks.exportHtml', params: { unused: true } });
      expect(Number.isNaN(Date.parse(request.createdAt))).toBe(false);
      await expect(pending).rejects.toThrow(/浏览器应用未运行或未响应/);
      expect(listJsonFiles(dirs.requestsDir)).toEqual([]);
      expect(listJsonFiles(dirs.responsesDir)).toEqual([]);

      const started = Date.now();
      const timedOut = await client.callTool('env_browser_bookmarks_list');
      const elapsed = Date.now() - started;
      expect(timedOut.isError).toBe(true);
      expect(timedOut.text).toContain('浏览器应用未运行或未响应');
      expect(timedOut.text).toMatch(/not running|did not respond/);
      expect(elapsed).toBeLessThan(1500);

      const dataClient = createMcpClient(
        { ZCODE_ENV_ROOT: root, ZCODE_SESSION_ID: 'sess-data' },
        { browserIpcTimeoutMs: 40 },
      );
      try {
        const overridden = await dataClient.callTool('env_browser_passwords_status');
        expect(overridden.isError).toBe(true);
        expect(overridden.text).toContain('40ms');
      } finally {
        await dataClient.close();
      }
    } finally {
      await client.close();
    }
  }, 30_000);

  it('cleans stale browser IPC files older than 60s before sending a request', async () => {
    const dir = tempDir();
    const root = join(dir, 'env');
    const dirs = browserIpcDirPaths(root);
    mkdirSync(dirs.requestsDir, { recursive: true, mode: 0o700 });
    mkdirSync(dirs.responsesDir, { recursive: true, mode: 0o700 });
    const oldRequest = join(dirs.requestsDir, 'old-request.json');
    const oldResponse = join(dirs.responsesDir, 'old-response.json');
    writeFileSync(oldRequest, '{}\n', { mode: 0o600 });
    writeFileSync(oldResponse, '{}\n', { mode: 0o600 });
    const oldTime = new Date(Date.now() - 5 * 60_000);
    utimesSync(oldRequest, oldTime, oldTime);
    utimesSync(oldResponse, oldTime, oldTime);
    const mock = startMockBrowser(root, () => ({ ok: true, result: { unlocked: false } }));
    const client = createMcpClient({
      ZCODE_ENV_ROOT: root,
      ZCODE_SESSION_ID: 'sess-stale',
      ZCODE_ENV_BROWSER_IPC_TIMEOUT_MS: '1000',
    });
    try {
      const status = await client.callTool('env_browser_passwords_status');
      expect(status.isError).toBe(false);
      expect(existsSync(oldRequest)).toBe(false);
      expect(existsSync(oldResponse)).toBe(false);
    } finally {
      mock.stop();
      await client.close();
    }
  }, 30_000);
});
