import {
  CHANNELS,
  isAppWindow,
  type SettingsView,
  type StateSnapshot,
} from '../../../src/payload-kit/bridge.js';
import { installRuntime } from '../../../src/payload-kit/flags.js';
import { fileLog, type LogFs } from '../../../src/payload-kit/log.js';
import { buildModelCatalog, type ModelCatalog } from '../../../src/payload-kit/model-catalog.js';
import { resolveToolPaths, watchDirectory } from '../../../src/payload-kit/paths.js';
import { computeState, type UnitCatalogEntry } from '../../../src/payload-kit/settings.js';
import {
  applySettingsPatch,
  isSettingsPatch,
  loadStore,
  writeJsonAtomic,
  type LoadedStore,
  type StoreFs,
} from '../../../src/payload-kit/store.js';

interface WebContentsLike {
  getURL(): string;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

interface IpcEvent {
  returnValue?: unknown;
  sender?: WebContentsLike;
}

export interface MainElectron {
  ipcMain: {
    handle(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => unknown): void;
    on(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => void): void;
  };
  webContents: { getAllWebContents(): WebContentsLike[] };
  safeStorage?: {
    isEncryptionAvailable(): boolean;
    encryptString(text: string): { toString(encoding: 'base64'): string };
    decryptString(data: { toString(encoding: 'base64'): string }): string;
  };
}

export interface MainHost {
  /** Node's `require` bound to the host bundle, created with `createRequire(import.meta.url)`. */
  require<T>(id: string): T;
}

type WatchableFs = StoreFs &
  LogFs & {
    watch(path: string, listener: () => void): { on(event: 'error', listener: (error: Error) => void): void };
  };

export interface MainData {
  version: string;
  catalog: UnitCatalogEntry[];
}

const SEALED_PREFIX = 'enc:safeStorage:';

function isAppEvent(event: IpcEvent): boolean {
  try {
    const sender = event.sender;
    return Boolean(sender && !sender.isDestroyed() && isAppWindow(sender.getURL()));
  } catch {
    return false;
  }
}

function requireAppEvent(event: IpcEvent): void {
  if (!isAppEvent(event)) throw new Error('zp: request from a non-app window');
}

/**
 * The one owner of the settings files. It reads them, watches them, answers
 * the renderer and hands secrets only to code running in this process.
 */
export default (host: MainHost, data: MainData): void => {
  const fs = host.require<WatchableFs>('node:fs');
  const electron = host.require<MainElectron>('electron');
  const paths = resolveToolPaths((id) => host.require(id));
  try {
    fs.mkdirSync(paths.patchesDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(paths.logDir, { recursive: true, mode: 0o700 });
  } catch {
    // Read-only home: the runtime still works from defaults.
  }
  const log = fileLog(`${paths.logDir}/main.log`, fs);
  const secretKeys = new Set(
    data.catalog.flatMap((unit) =>
      unit.settings.filter((setting) => setting.kind === 'secret').map((setting) => setting.key),
    ),
  );
  const safeStorage =
    electron.safeStorage && electron.safeStorage.isEncryptionAvailable() ? electron.safeStorage : undefined;

  let store: LoadedStore = loadStore(fs, paths);
  const runtime = installRuntime(data.version, data.catalog, stateOf(store));
  runtime.secret = readSecret;

  function stateOf(current: LoadedStore) {
    return computeState(current.settings.units, current.settings.values, data.catalog);
  }

  function readSecret(key: string): string | undefined {
    const value = store.secrets.secrets[key];
    if (!value) return undefined;
    if (!value.startsWith(SEALED_PREFIX)) return value;
    if (!safeStorage) return undefined;
    try {
      return safeStorage.decryptString(Buffer.from(value.slice(SEALED_PREFIX.length), 'base64'));
    } catch {
      return undefined;
    }
  }

  function seal(value: string): string {
    return safeStorage ? SEALED_PREFIX + safeStorage.encryptString(value).toString('base64') : value;
  }

  function modelCatalog(): ModelCatalog {
    const dataDir = paths.patchesDir.replace(/[/\\]zcode-patches\/?$/, '');
    const file = `${dataDir}/v2/provider_config.json`;
    try {
      if (!fs.existsSync(file)) return { providers: [] };
      return buildModelCatalog(JSON.parse(fs.readFileSync(file)));
    } catch {
      return { providers: [] };
    }
  }

  function secretsSet(): string[] {
    return Object.keys(store.secrets.secrets).filter((key) => readSecret(key) !== undefined);
  }

  function snapshot(): StateSnapshot {
    return {
      version: data.version,
      catalog: data.catalog,
      flags: { ...runtime.flags },
      values: { ...runtime.values },
      secretsSet: secretsSet(),
    };
  }

  function view(): SettingsView {
    return {
      version: data.version,
      catalog: data.catalog,
      state: { flags: { ...runtime.flags }, values: { ...runtime.values } },
      secretsSet: secretsSet(),
      problems: store.problems,
    };
  }

  function broadcast(): void {
    const state = { flags: runtime.flags, values: runtime.values };
    for (const contents of electron.webContents.getAllWebContents()) {
      try {
        if (!contents.isDestroyed() && isAppWindow(contents.getURL()))
          contents.send(CHANNELS.stateChanged, state);
      } catch {
        // A window that went away mid-iteration is not an error.
      }
    }
  }

  /** Make `next` the current store, tell every process-side unit, then every window. */
  function refresh(next: LoadedStore): void {
    store = next;
    runtime.apply(stateOf(store));
    broadcast();
  }

  electron.ipcMain.on(CHANNELS.state, (event) => {
    if (!isAppEvent(event)) {
      event.returnValue = undefined;
      return;
    }
    event.returnValue = snapshot();
  });
  electron.ipcMain.handle(CHANNELS.getSettings, (event) => {
    requireAppEvent(event);
    return view();
  });
  electron.ipcMain.handle(CHANNELS.modelCatalog, (event) => {
    requireAppEvent(event);
    return modelCatalog();
  });
  function requireWritableStore(): void {
    if (store.blocked) {
      throw new Error('settings files use a newer schemaVersion; update zcode-patches before editing');
    }
  }

  electron.ipcMain.handle(CHANNELS.updateSettings, (event, patch: unknown) => {
    requireAppEvent(event);
    requireWritableStore();
    if (!isSettingsPatch(patch)) throw new Error('malformed settings patch');
    const result = applySettingsPatch(store.settings, patch, data.catalog);
    if (result.problems.length > 0) throw new Error(result.problems.join('; '));
    writeJsonAtomic(fs, paths.settingsFile, result.settings);
    refresh({ ...store, settings: result.settings, problems: [] });
    log('settings updated');
    return view();
  });
  electron.ipcMain.handle(CHANNELS.setSecret, (event, input: unknown) => {
    requireAppEvent(event);
    requireWritableStore();
    const { key, value } = secretInput(input);
    if (!secretKeys.has(key)) throw new Error(`unknown secret ${key}`);
    store.secrets.secrets[key] = seal(value);
    writeJsonAtomic(fs, paths.secretsFile, store.secrets);
    refresh(store);
    log(`secret set ${key}`);
    return view();
  });
  electron.ipcMain.handle(CHANNELS.clearSecret, (event, input: unknown) => {
    requireAppEvent(event);
    requireWritableStore();
    const { key } = secretInput(input, false);
    if (!secretKeys.has(key)) throw new Error(`unknown secret ${key}`);
    delete store.secrets.secrets[key];
    writeJsonAtomic(fs, paths.secretsFile, store.secrets);
    refresh(store);
    log(`secret cleared ${key}`);
    return view();
  });

  watchDirectory(fs, paths.patchesDir, () => refresh(loadStore(fs, paths)));
  log(`runtime ready version=${data.version} units=${data.catalog.length}`);
};

function secretInput(input: unknown, withValue = true): { key: string; value: string } {
  if (typeof input !== 'object' || input === null) throw new Error('malformed secret request');
  const { key, value } = input as { key?: unknown; value?: unknown };
  if (typeof key !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(key))
    throw new Error('malformed secret key');
  if (withValue && (typeof value !== 'string' || !value)) throw new Error('malformed secret value');
  return { key, value: typeof value === 'string' ? value : '' };
}
