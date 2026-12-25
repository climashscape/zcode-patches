import { BRIDGE_KEY, IPC_CHANNELS } from './protocol.js';

export interface PreloadElectronLike {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: { invoke(channel: string, ...args: unknown[]): Promise<unknown> };
}

export default function preloadPayload(host: { electron: PreloadElectronLike }): void {
  const { contextBridge, ipcRenderer } = host.electron;
  contextBridge.exposeInMainWorld(BRIDGE_KEY, {
    status: (): Promise<string> => ipcRenderer.invoke(IPC_CHANNELS.status) as Promise<string>,
    restart: (): Promise<boolean> => ipcRenderer.invoke(IPC_CHANNELS.restart) as Promise<boolean>,
  });
}
