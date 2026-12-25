import { createHash } from 'node:crypto';

import { fail } from '../../src/engine/errors.js';
import { locateOne, locateOneIn, within } from '../../src/engine/locate.js';
import { CLI, CLI_ENTRY, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';
import { ENV_SESSION_ID } from './lib/runtime.js';

const ID = ENV_SESSION_ID;

/** Bounds the session-id lookup to the createZCodeApp body that owns the MCP table. */
const SESSION_CREATE_MARKER = /createZCodeApp requires a Provider Registry/;

/** `o=e.sessionId??xg()` inside createZCodeApp. */
const SESSION_ID = /(?<sessionId>[\w$]+)=(?<options>[\w$]+)\.sessionId\?\?(?<generator>[\w$]+)\(\)/;

/** The single built-in MCP server table construction in createZCodeApp. */
const BUILTIN_MCP_TABLE =
  /(?<builtins>[\w$]+)=(?<resolver>[\w$]+)\(\{pluginOutcome:(?<pluginOutcome>[\w$]+),workingDirectory:(?<workingDirectory>[\w$]+)\}\)/;

/**
 * Environment session tools. CLI patch: registers the env_kernel built-in MCP
 * stdio server for each session, backed by a content-addressed helper script
 * under `<envRoot>/kernel/` that talks to the env-kernel Unix socket.
 */
export const envSession: PatchUnit = {
  id: ID,
  title: { zh: '环境会话工具', en: 'Environment session tools' },
  description: {
    zh: 'CLI 补丁：开启时在会话中注册 env_kernel 内置 MCP stdio server，把环境内核的应用、文档、能力、绑定与审计操作暴露为 mcp__env_kernel__* 工具；关闭时不写文件、不注册服务。',
    en: 'CLI patch: when enabled, registers the env_kernel built-in MCP stdio server for each session, exposing environment kernel app, document, capability, binding and audit operations as mcp__env_kernel__* tools; when off, writes no files and registers no server.',
  },
  targets: [CLI],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime', 'env-kernel'],
  compat: ['4.2.1'],
  apply(ctx: PatchContext): void {
    const serverCode = ctx.payload('server');
    if (!serverCode) {
      return fail('payload-missing', `${ID} needs the compiled MCP server payload`, {
        payload: 'server',
      });
    }
    const serverHash = createHash('sha256').update(serverCode).digest('hex').slice(0, 12);

    const cliText = ctx.text(CLI_ENTRY);
    const marker = locateOne(cliText, SESSION_CREATE_MARKER, 'env-session session creation marker');
    const builtinTable = locateOne(cliText, BUILTIN_MCP_TABLE, 'env-session built-in MCP table');
    if (marker.start >= builtinTable.start) {
      return fail('anchor-mismatch', `${ID}: built-in MCP table is not inside createZCodeApp`);
    }
    const sessionId = locateOneIn(
      within(cliText, marker.start, builtinTable.start),
      SESSION_ID,
      'env-session session id',
    );
    const sid = sessionId.groups.sessionId;
    const builtins = builtinTable.groups.builtins;
    const resolver = builtinTable.groups.resolver;
    const pluginOutcome = builtinTable.groups.pluginOutcome;
    const workingDirectory = builtinTable.groups.workingDirectory;
    if (!sid || !builtins || !resolver || !pluginOutcome || !workingDirectory) {
      return fail('anchor-shape', `${ID}: session anchors did not capture all identifiers`);
    }

    // Keep the official table and merge env_kernel only when the helper is on.
    ctx.replace(
      CLI_ENTRY,
      builtinTable,
      `${builtins}={...${resolver}({pluginOutcome:${pluginOutcome},workingDirectory:${workingDirectory}}),...((globalThis.__zcodeEnvSession?.serverConfig?.(${sid}))??{})}`,
      'env-session built-in MCP table',
    );

    ctx.prependPayload(CLI_ENTRY, 'cli', {
      host: {
        fs: 'require("node:fs")',
        path: 'require("node:path")',
        os: 'require("node:os")',
      },
      data: {
        serverCode,
        serverHash,
        clientVersion: ctx.inputs.clientVersion,
      },
    });
  },
};
