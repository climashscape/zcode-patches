import {
  BRIDGE_KEY,
  CALL_EVENT,
  CHANNELS,
  type CaptureOutcome,
  type CaptureRequest,
  type CallResult,
} from './protocol.js';

export interface PreloadElectron {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    send(channel: string, ...args: unknown[]): void;
    on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  };
}

/**
 * Expose the long-shot bridge to the page. Everything crosses the context
 * isolation boundary as plain data; no object or function is shared.
 */
export default (host: { electron: PreloadElectron }): void => {
  const { contextBridge, ipcRenderer } = host.electron;
  contextBridge.exposeInMainWorld(BRIDGE_KEY, {
    start: (request: CaptureRequest): Promise<CaptureOutcome> =>
      ipcRenderer.invoke(CHANNELS.capture, request) as Promise<CaptureOutcome>,
    reply: (result: CallResult): void => ipcRenderer.send(CHANNELS.result, result),
  });
  // The main process pushes calls to the page. They are re-raised as a window
  // event carrying JSON text, the one form both worlds can read.
  ipcRenderer.on(CHANNELS.call, (_event, call: unknown) => {
    const target = globalThis as {
      window?: {
        CustomEvent?: new (type: string, init: object) => Event;
        dispatchEvent(event: Event): boolean;
      };
    };
    if (!target.window?.CustomEvent) return;
    target.window.dispatchEvent(new target.window.CustomEvent(CALL_EVENT, { detail: JSON.stringify(call) }));
  });
};
