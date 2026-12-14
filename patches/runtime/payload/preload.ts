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
  // ipcRenderer delivers (event, payload), so each listener is wrapped. The
  // wrapper is keyed by the caller's listener because removeListener matches by
  // reference: handing it the unwrapped function removes nothing and leaks the
  // ipcRenderer listener (and every closure it holds).
  const wrappers: Array<{
    channel: string;
    listener: (payload: unknown) => void;
    wrapped: (event: unknown, payload: unknown) => void;
  }> = [];
  const transport: BridgeTransport = {
    sendSync: (channel) => ipcRenderer.sendSync(channel),
    invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    on: (channel, listener) => {
      const wrapped = (event: unknown, payload: unknown) => listener(payload);
      wrappers.push({ channel, listener, wrapped });
      ipcRenderer.on(channel, wrapped);
    },
    off: (channel, listener) => {
      const index = wrappers.findIndex((entry) => entry.channel === channel && entry.listener === listener);
      if (index < 0) {
        ipcRenderer.removeListener(channel, listener);
        return;
      }
      const [entry] = wrappers.splice(index, 1);
      if (entry) ipcRenderer.removeListener(channel, entry.wrapped);
    },
  };
  contextBridge.exposeInMainWorld(BRIDGE_KEY, createBridge(transport));
};

export type { PatchBridge };
