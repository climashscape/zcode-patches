import {
  buildServerConfig,
  type EnvSessionData,
  type RuntimeHost,
  type ServerConfig,
} from '../lib/runtime.js';

interface EnvSessionGlobal {
  serverConfig(sessionId?: string): Record<string, ServerConfig> | null;
}

declare global {
  var __zcodeEnvSession: EnvSessionGlobal | undefined;
}

/**
 * CLI-side entry for env-session. Installed at the top of the CLI bundle; the
 * settings file is re-read on every server resolution so toggling the unit
 * takes effect for the next session without a restart.
 */
export default function install(host: RuntimeHost, data: EnvSessionData = {}): void {
  globalThis.__zcodeEnvSession = {
    serverConfig: (sessionId?: string) =>
      buildServerConfig(host, data, sessionId, typeof process !== 'undefined' ? process.env : {}),
  };
}
