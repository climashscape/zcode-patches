import type { ModelCatalog } from './model-catalog.js';
import type { RuntimeState, UnitCatalogEntry } from './settings.js';
import type { SettingsPatch } from './store.js';

export type { RuntimeState };

/**
 * Names of the IPC channels between the renderer, the preload bridge and the
 * main process. They are the only new IPC surface this tool introduces.
 * The prefix stays clear of `zcode-patches:` because the build verification
 * reads that as the marker of a patch unit.
 */
export const CHANNELS = {
  state: 'zp:state',
  stateChanged: 'zp:state-changed',
  getSettings: 'zp:get-settings',
  updateSettings: 'zp:update-settings',
  setSecret: 'zp:set-secret',
  clearSecret: 'zp:clear-secret',
  modelCatalog: 'zp:model-catalog',
} as const;

/** Answered synchronously so the renderer has its switches before React renders. */
export interface StateSnapshot extends RuntimeState {
  version: string;
  catalog: UnitCatalogEntry[];
  /** Keys of the secrets that are set and readable; the values never leave the main process. */
  secretsSet: string[];
}

/** What the settings page may see. Secret values are never part of it. */
export interface SettingsView {
  version: string;
  catalog: UnitCatalogEntry[];
  state: RuntimeState;
  /** Which secret keys are set. */
  secretsSet: string[];
  /** What was wrong with the stored files; defaults were used instead. */
  problems: string[];
}

export interface PatchBridge {
  stateSync(): StateSnapshot;
  getSettings(): Promise<SettingsView>;
  updateSettings(patch: SettingsPatch): Promise<SettingsView>;
  setSecret(key: string, value: string): Promise<SettingsView>;
  clearSecret(key: string): Promise<SettingsView>;
  getModelCatalog(): Promise<ModelCatalog>;
  onStateChanged(listener: (state: RuntimeState) => void): () => void;
}

export const BRIDGE_KEY = 'zcodePatches';

/**
 * The settings page and the preload bridge run in the app's own renderer, not
 * in embedded browser tabs. Units that accept messages from a window use this
 * to refuse anything else.
 */
export function isAppWindow(url: string): boolean {
  if (/^zcode-html:/i.test(url)) return false;
  // Only the app's own file bundle or a local dev server counts. Matching any
  // `/index.html` path would also accept remote pages that embed the app.
  if (/^file:\/\/.*\/out\/renderer\/index\.html(?:[?#]|$)/i.test(url)) return true;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(url);
}

/** The transport a bridge is built on; the preload adapter wraps ipcRenderer with it. */
export interface BridgeTransport {
  sendSync(channel: string): unknown;
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: (payload: unknown) => void): void;
  off(channel: string, listener: (payload: unknown) => void): void;
}

export function createBridge(transport: BridgeTransport): PatchBridge {
  return {
    stateSync: () => transport.sendSync(CHANNELS.state) as StateSnapshot,
    getSettings: () => transport.invoke(CHANNELS.getSettings) as Promise<SettingsView>,
    updateSettings: (patch) => transport.invoke(CHANNELS.updateSettings, patch) as Promise<SettingsView>,
    setSecret: (key, value) => transport.invoke(CHANNELS.setSecret, { key, value }) as Promise<SettingsView>,
    clearSecret: (key) => transport.invoke(CHANNELS.clearSecret, { key }) as Promise<SettingsView>,
    getModelCatalog: () => transport.invoke(CHANNELS.modelCatalog) as Promise<ModelCatalog>,
    onStateChanged(listener) {
      const handler = (payload: unknown) => {
        if (isState(payload)) listener(payload);
      };
      transport.on(CHANNELS.stateChanged, handler);
      return () => transport.off(CHANNELS.stateChanged, handler);
    },
  };
}

function isState(value: unknown): value is RuntimeState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { flags, values } = value as { flags?: unknown; values?: unknown };
  return typeof flags === 'object' && flags !== null && typeof values === 'object' && values !== null;
}
