import {
  BRIDGE_KEY,
  createBridge,
  type BridgeTransport,
  type PatchBridge,
} from '../../../src/payload-kit/bridge.js';

export interface PreloadElectron {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: {
    sendSync(channel: string, ...args: unknown[]): unknown;
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  };
}

/**
 * Expose the settings bridge to the renderer. Everything crosses the context
 * isolation boundary as plain data; no object or function is shared.
 */
export default (host: { electron: PreloadElectron }): void => {
  const { contextBridge, ipcRenderer } = host.electron;
  const transport: BridgeTransport = {
    sendSync: (channel) => ipcRenderer.sendSync(channel),
    invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    on: (channel, listener) => {
      ipcRenderer.on(channel, (event, payload) => listener(payload));
    },
    off: (channel, listener) => {
      ipcRenderer.removeListener(channel, listener);
    },
  };
  contextBridge.exposeInMainWorld(BRIDGE_KEY, createBridge(transport));
};

export type { PatchBridge };
