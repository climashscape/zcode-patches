// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import guestPreloadPayload from './payload/guestPreload.js';
import { ENV_BROWSER_IPC } from './payload/protocol.js';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length(): number {
      return data.size;
    },
    key(index: number): string | null {
      return [...data.keys()][index] ?? null;
    },
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, String(value));
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    clear(): void {
      data.clear();
    },
  };
}

Object.defineProperty(window, 'localStorage', {
  value: memoryStorage(),
  configurable: true,
  writable: true,
});
Object.defineProperty(window, 'sessionStorage', {
  value: memoryStorage(),
  configurable: true,
  writable: true,
});

function resetDocument(): void {
  document.documentElement.removeAttribute('class');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-color-mode');
  document.documentElement.removeAttribute('data-bs-theme');
  document.body.removeAttribute('class');
  window.localStorage.clear();
  window.sessionStorage.clear();
}

beforeEach(resetDocument);
afterEach(resetDocument);

describe('guest preload site theme sync', () => {
  it('applies the bootstrap theme and follows main-process theme updates', () => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    guestPreloadPayload({
      electron: {
        contextBridge: {
          exposeInMainWorld() {},
        },
        ipcRenderer: {
          invoke() {
            return Promise.resolve({ ok: true });
          },
          on(channel: string, listener: (...args: unknown[]) => void) {
            const list = listeners.get(channel) ?? [];
            list.push(listener);
            listeners.set(channel, list);
            return {};
          },
          sendSync() {
            return { scripts: [], mainScripts: [], siteTheme: 'dark' };
          },
        },
      },
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    const handlers = listeners.get(ENV_BROWSER_IPC.siteTheme) ?? [];
    expect(handlers).toHaveLength(1);
    handlers[0]!({}, { theme: 'light' });

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
