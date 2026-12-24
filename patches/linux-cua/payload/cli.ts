import {
  buildNodeReplEnv,
  prepareNodeReplHost,
  type CuaHost,
  type LinuxCuaData,
  type NodeReplEnvArgs,
} from '../lib/runtime.js';

declare global {
  var __zcodePatchesLinuxCua:
    | {
        nodeReplEnv?: (args?: NodeReplEnvArgs) => Record<string, string>;
        nodeReplHostRoot?: (officialRoot: string) => string | undefined;
      }
    | undefined;
}

/**
 * CLI-side entry for linux-cua. Installed at the top of the CLI bundle before
 * any MCP server is resolved; env construction stays lazy so a disabled unit
 * never creates cache directories or writes the addon.
 */
export default function install(host: CuaHost, data: LinuxCuaData): void {
  globalThis.__zcodePatchesLinuxCua = {
    nodeReplEnv: (args?: NodeReplEnvArgs) => buildNodeReplEnv(host, data, args ?? {}),
    nodeReplHostRoot: (officialRoot: string) => prepareNodeReplHost(host, officialRoot),
  };
}
