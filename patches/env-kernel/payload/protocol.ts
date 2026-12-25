export const UNIT_ID = 'env-kernel';
export const KERNEL_SERVICE_NAME = 'zcode-env-kernel';
export const BRIDGE_KEY = 'zcodeEnvKernel';

/** IPC channels stay under the `zp:` prefix; markers use `zcode-patches:`. */
export const IPC_CHANNELS = {
  status: 'zp:env-kernel:status',
  restart: 'zp:env-kernel:restart',
} as const;

export interface EnvKernelConnection {
  socketPath: string;
  /** Read from `<envRoot>/kernel/token`; never log this value. */
  token: string;
}

export interface EnvKernelStatus {
  enabled: boolean;
  ready: boolean;
  running: boolean;
  quitting: boolean;
  pid: number | null;
  restarts: number;
  root: string;
  socketPath: string;
  tokenPath: string;
  socketFallback: boolean;
  lastError: string | null;
}

/** Main-process API exposed to other patch units through `globalThis.__zcodeEnvKernel`. */
export interface EnvKernelGlobal {
  root: string;
  socketPath: string;
  tokenPath: string;
  connection(): EnvKernelConnection | null;
  status(): EnvKernelStatus;
  restart(): void;
  stop(): void;
}
