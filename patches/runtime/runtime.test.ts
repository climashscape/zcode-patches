import { describe, expect, it } from 'vitest';

import {
  CHANNELS,
  type PatchBridge,
  type RuntimeState,
  type SettingsView,
  type StateSnapshot,
} from '../../src/payload-kit/bridge.js';
import type { ModelCatalog } from '../../src/payload-kit/model-catalog.js';
import { toolPaths, type StoreFs } from '../../src/payload-kit/store.js';
import { TOOL_VERSION } from '../../src/version.js';
import {
  buildFixture,
  CLIENT_VERSION,
  HOST,
  MAIN,
  PRELOAD,
  readPackageVersion,
  RENDERER_JS,
} from '../../test/helpers/client.js';
import mainPayload from './payload/main.js';
import preloadPayload from './payload/preload.js';
import rendererPayload from './payload/renderer.js';
import { runtime } from './patch.js';

type Handler = (
  event: {
    returnValue?: unknown;
    sender?: { getURL(): string; isDestroyed(): boolean };
  },
  ...args: unknown[]
) => unknown;

interface MemoryFs extends StoreFs {
  files: Map<string, { text: string; mode: number }>;
  appendFileSync(path: string, text: string): void;
  watch(): { on(): void };
}

function memoryFs(): MemoryFs {
  const files = new Map<string, { text: string; mode: number }>();
  return {
    files,
    existsSync: (path) => files.has(path),
    readFileSync: (path) => files.get(path)!.text,
    writeFileSync: (path, text, options) => void files.set(path, { text, mode: options.mode }),
    appendFileSync: (path, text) =>
      void files.set(path, { text: (files.get(path)?.text ?? '') + text, mode: 0o600 }),
    mkdirSync: () => undefined,
    renameSync: (from, to) => {
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    watch: () => ({ on: () => undefined }),
  };
}

function mainHarness(sealed: boolean) {
  const fs = memoryFs();
  const handlers = new Map<string, Handler>();
  const sent: Array<{ url: string; channel: string; payload: unknown }> = [];
  const windows = ['file:///app/out/renderer/index.html', 'zcode-html://abc/index.html'];
  const electron = {
    ipcMain: {
      handle: (channel: string, handler: Handler) => void handlers.set(channel, handler),
      on: (channel: string, handler: Handler) => void handlers.set(channel, handler),
    },
    webContents: {
      getAllWebContents: () =>
        windows.map((url) => ({
          getURL: () => url,
          isDestroyed: () => false,
          send: (channel: string, ...args: unknown[]) => void sent.push({ url, channel, payload: args[0] }),
        })),
    },
    safeStorage: sealed
      ? {
          isEncryptionAvailable: () => true,
          encryptString: (text: string) => ({ toString: () => Buffer.from(text).toString('base64') }),
          decryptString: (data: { toString: () => string }) =>
            Buffer.from(data.toString(), 'base64').toString('utf8'),
        }
      : undefined,
  };
  const modules: Record<string, unknown> = {
    'node:fs': fs,
    'node:os': { homedir: () => '/home/tester' },
    'node:path': { join: (...parts: string[]) => parts.join('/') },
    electron,
  };
  const paths = toolPaths({
    dataDir: '/home/tester/.zcode',
    cacheHome: '/home/tester/.cache',
    env: process.env,
    join: (...parts: string[]) => parts.join('/'),
  });
  mainPayload(
    { require: <T>(id: string) => modules[id] as T },
    {
      version: TOOL_VERSION,
      catalog: [
        {
          id: 'runtime',
          title: { zh: '', en: '' },
          description: { zh: '', en: '' },
          defaultEnabled: true,
          experimental: false,
          settings: [{ key: 'sample.token', kind: 'secret', label: { zh: '', en: '' } }],
        },
        {
          id: 'idea',
          title: { zh: '', en: '' },
          description: { zh: '', en: '' },
          defaultEnabled: false,
          experimental: true,
          settings: [{ key: 'idea.count', kind: 'number', label: { zh: '', en: '' }, default: 3, max: 10 }],
        },
      ],
    },
  );
  const appSender = () => ({
    getURL: () => 'file:///app/out/renderer/index.html',
    isDestroyed: () => false,
  });
  const invoke = async (channel: string, event: object, ...args: unknown[]) => {
    const returned = await handlers.get(channel)!(event, ...args);
    return returned === undefined ? (event as { returnValue?: unknown }).returnValue : returned;
  };
  const call = async (channel: string, ...args: unknown[]) =>
    invoke(channel, { sender: appSender() }, ...args);
  const callFrom = async (channel: string, url: string, ...args: unknown[]) =>
    invoke(channel, { sender: { getURL: () => url, isDestroyed: () => false } }, ...args);
  return { fs, handlers, sent, paths, call, callFrom };
}

describe('runtime unit build', () => {
  it('installs a payload into the main, host, preload and renderer bundles', async () => {
    const build = await buildFixture([runtime]);
    expect(build.manifest.entries.map((entry) => entry.path).sort()).toEqual(
      [HOST, MAIN, PRELOAD, RENDERER_JS].sort(),
    );
    expect(build.manifest.clientVersion).toBe(CLIENT_VERSION);
    for (const entry of build.manifest.entries) {
      const text = build.files.get(entry.path)!;
      expect(text).toContain('/*zcode-patches:runtime:begin*/');
      expect(text).toContain('/*zcode-patches:runtime:end*/}catch(error){}');
    }
    expect(build.files.get(MAIN)).toContain('gB(import.meta.url)');
    expect(build.files.get(PRELOAD)).toContain('require("electron")');
  });

  it('keeps the tool version in sync with package.json', () => {
    expect(TOOL_VERSION).toBe(readPackageVersion());
  });
});

describe('runtime main payload', () => {
  it('answers the synchronous state request with defaults before any setting exists', async () => {
    const { call } = mainHarness(false);
    const snapshot = (await call(CHANNELS.state)) as StateSnapshot;
    expect(snapshot.flags).toEqual({ runtime: true, idea: false });
    expect(snapshot.values).toEqual({ 'idea.count': 3 });
    expect(snapshot.secretsSet).toEqual([]);
    expect(snapshot.catalog.map((unit) => unit.id)).toEqual(['runtime', 'idea']);
  });

  it('reads the provider config into a model catalog', async () => {
    const { call, fs } = mainHarness(false);
    fs.files.set('/home/tester/.zcode/v2/provider_config.json', {
      mode: 0o600,
      text: JSON.stringify({
        config: {
          providerOrder: ['p1', 'p2', 'disabled'],
          providerConfigRules: {
            providerRules: [
              {
                providerId: 'p1',
                providerName: 'Provider One',
                enabled: true,
                config: { modelOrder: ['m1', 'm2'], personalModelIds: [] },
              },
              {
                providerId: 'p2',
                enabled: true,
                config: { modelOrder: [], personalModelIds: ['m3'] },
              },
              { providerId: 'disabled', enabled: false, config: { modelOrder: ['mx'] } },
            ],
          },
          modelConfigRules: {
            providerModelRules: [
              {
                providerId: 'p1',
                modelId: 'm1',
                config: {
                  enabled: true,
                  optionSpecs: { reasoningLevel: { values: ['low', 'high'] } },
                },
              },
            ],
            manualProviderModelRules: [{ providerId: 'p2', modelId: 'm3', config: { enabled: true } }],
          },
        },
      }),
    });
    const catalog = (await call(CHANNELS.modelCatalog)) as ModelCatalog;
    expect(catalog).toEqual({
      providers: [
        {
          providerId: 'p1',
          providerName: 'Provider One',
          models: [{ modelId: 'm1', reasoningLevels: ['low', 'high'] }],
        },
        { providerId: 'p2', models: [{ modelId: 'm3', reasoningLevels: [] }] },
      ],
    });
  });

  it('refuses zp:* requests from non-app windows', async () => {
    const { callFrom } = mainHarness(false);
    expect(await callFrom(CHANNELS.state, 'zcode-html://abc/index.html')).toBeUndefined();
    for (const url of ['https://evil.example/index.html', 'file:///tmp/evil/index.html']) {
      await expect(callFrom(CHANNELS.updateSettings, url, { units: { idea: true } })).rejects.toThrow(
        /non-app window/,
      );
      await expect(callFrom(CHANNELS.getSettings, url)).rejects.toThrow(/non-app window/);
      await expect(callFrom(CHANNELS.setSecret, url, { key: 'sample.token', value: 'x' })).rejects.toThrow(
        /non-app window/,
      );
      await expect(callFrom(CHANNELS.modelCatalog, url)).rejects.toThrow(/non-app window/);
    }
  });

  it('writes a settings patch, flips the switch and tells only app windows', async () => {
    const { call, fs, sent, paths } = mainHarness(false);
    const view = (await call(CHANNELS.updateSettings, {
      units: { idea: true },
      values: { 'idea.count': 7 },
    })) as SettingsView;
    expect(view.state.flags.idea).toBe(true);
    expect(view.state.values['idea.count']).toBe(7);
    expect(fs.files.get(paths.settingsFile)?.mode).toBe(0o600);
    expect(sent).toEqual([
      {
        url: 'file:///app/out/renderer/index.html',
        channel: CHANNELS.stateChanged,
        payload: { flags: { runtime: true, idea: true }, values: { 'idea.count': 7 } },
      },
    ]);
  });

  it('clamps a number to the range its setting declares', async () => {
    const { call } = mainHarness(false);
    const view = (await call(CHANNELS.updateSettings, { values: { 'idea.count': 999 } })) as SettingsView;
    expect(view.state.values['idea.count']).toBe(10);
  });

  it('refuses unknown units and keys without touching the file', async () => {
    const { call, fs, paths } = mainHarness(false);
    await expect(call(CHANNELS.updateSettings, { units: { ghost: true } })).rejects.toThrow(
      /unknown unit ghost/,
    );
    await expect(call(CHANNELS.updateSettings, { values: { 'sample.token': 'x' } })).rejects.toThrow(
      /is a secret/,
    );
    await expect(call(CHANNELS.updateSettings, 'nonsense')).rejects.toThrow(/malformed/);
    expect(fs.files.has(paths.settingsFile)).toBe(false);
  });

  it('never returns a secret value and seals it when the keychain is available', async () => {
    const sealed = mainHarness(true);
    const view = (await sealed.call(CHANNELS.setSecret, {
      key: 'sample.token',
      value: 's3cret',
    })) as SettingsView;
    expect(view.secretsSet).toEqual(['sample.token']);
    expect(JSON.stringify(view)).not.toContain('s3cret');
    expect(sealed.fs.files.get(sealed.paths.secretsFile)!.text).toContain('enc:safeStorage:');
    expect(sealed.fs.files.get(sealed.paths.secretsFile)!.text).not.toContain('s3cret');

    const plain = mainHarness(false);
    await plain.call(CHANNELS.setSecret, { key: 'sample.token', value: 's3cret' });
    expect(plain.fs.files.get(plain.paths.secretsFile)!.text).toContain('s3cret');
    expect(plain.fs.files.get(plain.paths.secretsFile)!.mode).toBe(0o600);
    await expect(plain.call(CHANNELS.setSecret, { key: '../escape', value: 'x' })).rejects.toThrow(
      /malformed|unknown secret/,
    );
    const cleared = (await plain.call(CHANNELS.clearSecret, { key: 'sample.token' })) as SettingsView;
    expect(cleared.secretsSet).toEqual([]);
  });
});

describe('runtime preload and renderer payloads', () => {
  it('exposes a bridge whose calls cross the transport as plain data', async () => {
    const calls: unknown[][] = [];
    const listeners = new Map<string, (event: unknown, ...args: unknown[]) => void>();
    let exposed: unknown;
    preloadPayload({
      electron: {
        contextBridge: { exposeInMainWorld: (key, api) => void (exposed = { key, api }) },
        ipcRenderer: {
          sendSync: (channel) => (
            calls.push(['sendSync', channel]),
            { version: 'v', catalog: [], flags: {}, values: {}, secretsSet: [] }
          ),
          invoke: (channel, ...args) => (calls.push(['invoke', channel, ...args]), Promise.resolve({})),
          on: (channel, listener) => void listeners.set(channel, listener),
          removeListener: (channel, listener) => {
            // EventEmitter semantics: remove only the exact reference that was
            // added, so a wrapper/identity mismatch fails this test instead of
            // being hidden by a channel-wide delete.
            if (listeners.get(channel) === listener) listeners.delete(channel);
          },
        },
      },
    });
    const bridge = (exposed as { key: string; api: PatchBridge }).api;
    expect(exposed).toMatchObject({ key: 'zcodePatches' });
    expect(bridge.stateSync()).toMatchObject({ version: 'v' });
    await bridge.setSecret('sample.token', 's3cret');
    expect(calls.at(-1)).toEqual(['invoke', CHANNELS.setSecret, { key: 'sample.token', value: 's3cret' }]);
    await bridge.getModelCatalog();
    expect(calls.at(-1)).toEqual(['invoke', CHANNELS.modelCatalog]);
    const seen: RuntimeState[] = [];
    const stop = bridge.onStateChanged((state) => void seen.push(state));
    listeners.get(CHANNELS.stateChanged)!({}, { flags: { idea: true }, values: {} });
    listeners.get(CHANNELS.stateChanged)!({}, { not: 'a state' });
    expect(seen).toEqual([{ flags: { idea: true }, values: {} }]);
    stop();
    expect(listeners.size).toBe(0);
  });

  it('installs the runtime from the snapshot and follows later changes', () => {
    const previous = globalThis.__zcodePatches;
    let changed: ((state: RuntimeState) => void) | undefined;
    const catalog = [
      {
        id: 'idea',
        title: { zh: '', en: '' },
        description: { zh: '', en: '' },
        defaultEnabled: false,
        experimental: true,
        settings: [],
      },
    ];
    (globalThis as { zcodePatches?: unknown }).zcodePatches = {
      stateSync: () => ({ version: 'v', catalog, flags: { idea: true }, values: {}, secretsSet: [] }),
      onStateChanged: (listener: (state: RuntimeState) => void) => void (changed = listener),
    };
    try {
      rendererPayload();
      expect(globalThis.__zcodePatches?.flags).toEqual({ idea: true });
      changed!({ flags: { idea: false }, values: {} });
      expect(globalThis.__zcodePatches?.flags).toEqual({ idea: false });
    } finally {
      globalThis.__zcodePatches = previous;
      delete (globalThis as { zcodePatches?: unknown }).zcodePatches;
    }
  });

  it('leaves pages without the bridge alone', () => {
    const previous = globalThis.__zcodePatches;
    globalThis.__zcodePatches = undefined;
    try {
      rendererPayload();
      expect(globalThis.__zcodePatches).toBeUndefined();
    } finally {
      globalThis.__zcodePatches = previous;
    }
  });
});
