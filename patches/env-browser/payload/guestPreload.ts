import { ENV_BROWSER_BOOTSTRAP_CHANNEL } from '../lib/bootstrap.js';
import { ENV_BROWSER_IPC } from './protocol.js';

export interface GuestPreloadWebFrameLike {
  executeJavaScript?(code: string): unknown;
}

export interface GuestPreloadElectronLike {
  contextBridge: {
    exposeInMainWorld(key: string, api: unknown): void;
    executeInMainWorld?(details: { func: (...args: unknown[]) => unknown; args?: unknown[] }): unknown;
  };
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    sendSync?(channel: string, ...args: unknown[]): unknown;
  };
  webFrame?: GuestPreloadWebFrameLike;
}

export interface GuestPreloadHost {
  electron: GuestPreloadElectronLike;
  webFrame?: GuestPreloadWebFrameLike;
}

function extractBootstrapScripts(response: unknown): string[] {
  let list: unknown = [];
  if (Array.isArray(response)) {
    list = response;
  } else if (response && typeof response === 'object') {
    const scripts = (response as { scripts?: unknown }).scripts;
    if (Array.isArray(scripts)) list = scripts;
  }
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

/** Read the current page URL without assuming a DOM global exists in tests. */
function currentLocationHref(): string {
  try {
    if (typeof location === 'undefined' || !location) return '';
    return typeof location.href === 'string' ? location.href : '';
  } catch {
    return '';
  }
}

function isUsableBootstrapUrl(url: string): boolean {
  const trimmed = url.trim();
  return trimmed.length > 0 && trimmed.toLowerCase() !== 'about:blank';
}

/**
 * Sandboxed webview guest preload. Exposes only the capability host bridge
 * expected by the injected page scripts (`globalThis.__envBrowserHost.request`)
 * and fetches document-start capability scripts synchronously before page
 * scripts run.
 */
export default function guestPreloadPayload(host: GuestPreloadHost, _data?: unknown): void {
  const { contextBridge, ipcRenderer } = host.electron;
  contextBridge.exposeInMainWorld('__envBrowserHost', {
    request: (payload: unknown): Promise<unknown> => ipcRenderer.invoke(ENV_BROWSER_IPC.capRequest, payload),
  });

  const executeInMainWorld = (code: string): void => {
    try {
      if (typeof contextBridge.executeInMainWorld === 'function') {
        const result = contextBridge.executeInMainWorld({
          func: (...args: unknown[]) => {
            const source = args[0];
            if (typeof source === 'string') (0, eval)(source);
          },
          args: [code],
        });
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => {});
        }
        return;
      }
    } catch {
      // Fall through to webFrame when executeInMainWorld is unavailable or throws.
    }
    try {
      const webFrame = host.electron.webFrame ?? host.webFrame;
      if (webFrame && typeof webFrame.executeJavaScript === 'function') {
        const result = webFrame.executeJavaScript?.(code);
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => {});
        }
      }
    } catch {
      // Preload bootstrap must never block page loading.
    }
  };

  if (typeof ipcRenderer.sendSync !== 'function') return;
  let bootstrapDone = false;
  const tryBootstrap = (): boolean => {
    if (bootstrapDone) return true;
    const url = currentLocationHref();
    if (!isUsableBootstrapUrl(url)) return false;
    bootstrapDone = true;
    let response: unknown;
    try {
      response = ipcRenderer.sendSync?.(ENV_BROWSER_BOOTSTRAP_CHANNEL, { url });
    } catch {
      return true;
    }
    for (const code of extractBootstrapScripts(response)) executeInMainWorld(code);
    return true;
  };

  if (tryBootstrap()) return;
  const retry = (): void => {
    tryBootstrap();
  };
  try {
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('readystatechange', retry);
      document.addEventListener('DOMContentLoaded', retry, { once: true });
    }
  } catch {
    // Ignore missing DOM listeners; the timer below remains a best-effort retry.
  }
  if (typeof setTimeout === 'function') {
    try {
      setTimeout(retry, 0);
    } catch {
      // Ignore timer failures in restricted preload environments.
    }
  }
}
