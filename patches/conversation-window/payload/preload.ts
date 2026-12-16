export interface PreloadElectron {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: {
    sendSync(channel: string, ...args: unknown[]): unknown;
    send(channel: string, ...args: unknown[]): void;
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  };
}

/**
 * Expose the controlled bridge used by the detached conversation window
 * feature. Everything crossing the isolation boundary is plain data; the main
 * process validates the sender and payload before acting on each request.
 */
export default (host: { electron: PreloadElectron }): void => {
  const { contextBridge, ipcRenderer } = host.electron;
  contextBridge.exposeInMainWorld('zcodeDetach', {
    stateSync: (): unknown => ipcRenderer.sendSync('zp:detach:state'),
    open: (payload: unknown): Promise<unknown> => ipcRenderer.invoke('zp:detach:open', payload),
    focus: (key: unknown): Promise<unknown> => ipcRenderer.invoke('zp:detach:focus', key),
    takeBack: (key: unknown): Promise<unknown> => ipcRenderer.invoke('zp:detach:take-back', key),
    closeSelf: (): Promise<unknown> => ipcRenderer.invoke('zp:detach:close-self'),
    setAlwaysOnTop: (value: unknown): Promise<unknown> =>
      ipcRenderer.invoke('zp:detach:always-on-top', value),
    reportRunning: (value: unknown): void => {
      ipcRenderer.send('zp:detach:running', value);
    },
    reportView: (value: unknown): void => {
      ipcRenderer.send('zp:detach:view', value);
    },
    pushSidePane: (value: unknown): void => {
      ipcRenderer.send('zp:detach:side-pane', value);
    },
    onSidePane: (listener: (payload: unknown) => void): (() => void) => {
      const wrapped = (event: unknown, payload: unknown) => listener(payload);
      ipcRenderer.on('zp:detach:side-pane', wrapped);
      return () => ipcRenderer.removeListener('zp:detach:side-pane', wrapped);
    },
    onChanged: (listener: (payload: unknown) => void): (() => void) => {
      const wrapped = (event: unknown, payload: unknown) => listener(payload);
      ipcRenderer.on('zp:detach:changed', wrapped);
      return () => ipcRenderer.removeListener('zp:detach:changed', wrapped);
    },
  });
};
