import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TOOL_VERSION } from '../../src/version.js';
import hostPayload from './payload/host.js';

const io = vi.hoisted(() => ({
  files: new Map<string, string>(),
  dirs: new Set<string>(),
  watchers: [] as Array<() => void>,
}));

vi.mock('node:fs', () => ({
  existsSync: (path: string) => io.files.has(path) || io.dirs.has(path),
  readFileSync: (path: string) => io.files.get(path)!,
  watch: (_path: string, listener: () => void) => {
    io.watchers.push(listener);
    return { on: () => undefined };
  },
}));
vi.mock('node:os', () => ({ homedir: () => '/home/tester' }));

const SETTINGS = '/home/tester/.zcode/zcode-patches/settings.json';
const CATALOG = [
  {
    id: 'idea',
    title: { zh: '', en: '' },
    description: { zh: '', en: '' },
    defaultEnabled: false,
    experimental: true,
    settings: [],
  },
];

describe('runtime host payload', () => {
  beforeEach(() => {
    io.files.clear();
    io.dirs.add('/home/tester/.zcode/zcode-patches');
    io.watchers.length = 0;
    globalThis.__zcodePatches = undefined;
  });

  it('reads the switches the main process wrote and follows the file', async () => {
    io.files.set(SETTINGS, JSON.stringify({ version: 1, units: { idea: true }, values: {} }));
    await hostPayload(undefined, { version: TOOL_VERSION, catalog: CATALOG });
    expect(globalThis.__zcodePatches).toMatchObject({ version: TOOL_VERSION, flags: { idea: true } });

    io.files.set(SETTINGS, JSON.stringify({ version: 1, units: { idea: false }, values: {} }));
    expect(io.watchers).toHaveLength(1);
    // The watcher lets the directory settle before re-reading the file.
    io.watchers[0]!();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(globalThis.__zcodePatches?.flags.idea).toBe(false);
  });

  it('starts from defaults when no settings exist or the file is unreadable', async () => {
    await hostPayload(undefined, { version: TOOL_VERSION, catalog: CATALOG });
    expect(globalThis.__zcodePatches?.flags).toEqual({ idea: false });

    io.files.set(SETTINGS, '{not json');
    await hostPayload(undefined, { version: TOOL_VERSION, catalog: CATALOG });
    expect(globalThis.__zcodePatches?.flags).toEqual({ idea: false });
  });
});
