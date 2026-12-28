import { SYNC_CHANNEL } from './sync.js';

export const SYNC_BRIDGE_KEY = 'zcodePatchesGitScopeSync';

interface PreloadElectron {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  };
}

export default function install(host: { electron: PreloadElectron }): void {
  const { contextBridge, ipcRenderer } = host.electron;
  contextBridge.exposeInMainWorld(SYNC_BRIDGE_KEY, {
    sync: (state: unknown): Promise<unknown> =>
      Promise.resolve(ipcRenderer.invoke(SYNC_CHANNEL, state)).catch(() => undefined),
  });
}
