import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { mkdtempSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  buildNodeReplEnv,
  cachePluginSdk,
  LINUX_CUA_ID,
  prepareNodeReplHost,
  resolvePluginRoot,
  type CuaHost,
  type CuaOs,
  type LinuxCuaData,
} from './lib/runtime.js';
import { NODE_REPL_HOST_PATCHES, patchNodeReplHostSource } from './lib/node-repl-host.js';
import { linuxCua } from './patch.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(`${os.tmpdir()}/zp-linux-cua-`);
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function hostFor(home: string): CuaHost {
  return {
    fs,
    path,
    os: { homedir: () => home } satisfies CuaOs,
  };
}

function addonData(content: string): LinuxCuaData {
  const bytes = Buffer.from(content, 'utf8');
  return {
    addonBase64: bytes.toString('base64'),
    addonSha256: createHash('sha256').update(bytes).digest('hex'),
    addonSize: bytes.length,
  };
}

function writeSettings(root: string, enabled: boolean): void {
  const dir = path.join(root, '.zcode', 'zcode-patches');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'settings.json'),
    `${JSON.stringify({ schemaVersion: 1, units: { [LINUX_CUA_ID]: enabled }, values: {} })}\n`,
  );
}

function writePlugin(root: string, version: string): string {
  const dir = path.join(
    root,
    '.zcode',
    'cli',
    'plugins',
    'cache',
    'zcode-plugins-official',
    'computer-use',
    version,
  );
  mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  mkdirSync(path.join(dir, 'docs'), { recursive: true });
  mkdirSync(path.join(dir, 'skills', 'computer-use'), { recursive: true });
  writeFileSync(path.join(dir, 'scripts', 'computer-use-client.mjs'), 'export const version = 1;\n');
  writeFileSync(path.join(dir, 'docs', 'computer-use.md'), '# Computer Use\n');
  writeFileSync(path.join(dir, 'skills', 'computer-use', 'SKILL.md'), '# Skill\n');
  writeFileSync(path.join(dir, 'package.json'), `{"version":"${version}"}\n`);
  return dir;
}

describe('linux-cua unit metadata', () => {
  it('is an opt-in experimental unit that requires runtime and supports 4.2.1', () => {
    expect(linuxCua.id).toBe('linux-cua');
    expect(linuxCua.defaultEnabled).toBe(false);
    expect(linuxCua.experimental).toBe(true);
    expect(linuxCua.requires).toEqual(['runtime']);
    expect(linuxCua.compat).toEqual(['4.2.1']);
    expect(linuxCua.targets).toEqual(expect.arrayContaining(['cli', 'main', 'host', 'rendererJs']));
  });
});

describe('linux-cua CLI runtime', () => {
  it('does nothing while the unit switch is off', () => {
    const root = tempDir();
    writeSettings(root, false);
    const env = {
      HOME: root,
      ZCODE_DATA_DIR: path.join(root, '.zcode'),
      XDG_CACHE_HOME: path.join(root, '.cache'),
    };
    const result = buildNodeReplEnv(hostFor(root), addonData('addon-bytes'), {}, env);
    expect(result).toEqual({});
    expect(fs.existsSync(path.join(root, '.cache', 'zcode-patches', 'linux-cua'))).toBe(false);
  });

  it('materializes the addon privately and resolves the official plugin root', () => {
    const root = tempDir();
    writeSettings(root, true);
    const pluginRoot = writePlugin(root, '0.6.6');
    writePlugin(root, '0.6.10');
    const env = {
      HOME: root,
      ZCODE_DATA_DIR: path.join(root, '.zcode'),
      XDG_CACHE_HOME: path.join(root, '.cache'),
    };
    const data = addonData('fake-native-addon-bytes');
    const result = buildNodeReplEnv(hostFor(root), data, { cuaPlugin: path.join(root, 'missing') }, env);
    expect(result.ZCODE_CUA_PERMISSION_BROKER_SOCKET).toBe('in-process');
    expect(result.ZCODE_CUA_PLUGIN_AUTHORITY).toMatch(/^[0-9a-f]{32}$/u);
    expect(result.ZCODE_CUA_NODE_REPL_HOST).toBe('1');
    expect(result.ZCODE_PLUGIN_ID).toBe('computer-use@zcode-plugins-official');
    expect(result.ZCODE_CUA_PLUGIN_ROOT).toBe(
      path.join(
        root,
        '.zcode',
        'cli',
        'plugins',
        'cache',
        'zcode-plugins-official',
        'computer-use',
        '0.6.10',
      ),
    );
    expect(result.ZCODE_CUA_PLUGIN_ROOT).not.toBe(pluginRoot);
    const addonPath = result.ZCODE_CUA_HELPER_ADDON!;
    expect(addonPath).toMatch(/ax_native-[0-9a-f]{16}\.node$/u);
    expect(fs.readFileSync(addonPath, 'utf8')).toBe('fake-native-addon-bytes');
    expect(statSync(addonPath).mode & 0o777).toBe(0o600);
    expect(statSync(path.dirname(addonPath)).mode & 0o777).toBe(0o700);
    expect(
      fs.existsSync(
        path.join(
          root,
          '.cache',
          'zcode-patches',
          'linux-cua',
          'plugin',
          'scripts',
          'computer-use-client.mjs',
        ),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(root, '.cache', 'zcode-patches', 'linux-cua', 'plugin', 'docs', 'computer-use.md'),
      ),
    ).toBe(true);
    // A second call reuses the already materialized addon.
    expect(buildNodeReplEnv(hostFor(root), data, {}, env).ZCODE_CUA_HELPER_ADDON).toBe(addonPath);
  });

  it('falls back to the cached plugin copy when the official plugin directory disappears', () => {
    const root = tempDir();
    writeSettings(root, true);
    const pluginRoot = writePlugin(root, '0.6.6');
    const env = {
      HOME: root,
      ZCODE_DATA_DIR: path.join(root, '.zcode'),
      XDG_CACHE_HOME: path.join(root, '.cache'),
    };
    const host = hostFor(root);
    const first = buildNodeReplEnv(host, addonData('addon-one'), {}, env);
    expect(first.ZCODE_CUA_PLUGIN_ROOT).toBe(pluginRoot);
    rmSync(pluginRoot, { recursive: true, force: true });
    const resolved = resolvePluginRoot(host.fs, host.path, host.os, env);
    expect(resolved?.fromCache).toBe(true);
    expect(resolved?.root).toBe(path.join(root, '.cache', 'zcode-patches', 'linux-cua', 'plugin'));
    const second = buildNodeReplEnv(host, addonData('addon-one'), {}, env);
    expect(second.ZCODE_CUA_PLUGIN_ROOT).toBe(resolved?.root);
    expect(second.ZCODE_CUA_PERMISSION_BROKER_SOCKET).toBe('in-process');
  });

  it('ignores missing optional plugin files when caching the SDK', () => {
    const root = tempDir();
    const pluginRoot = path.join(root, 'plugin');
    mkdirSync(path.join(pluginRoot, 'scripts'), { recursive: true });
    writeFileSync(path.join(pluginRoot, 'scripts', 'computer-use-client.mjs'), 'export {};\n');
    cachePluginSdk(fs, path, pluginRoot, path.join(root, 'cache'));
    expect(
      fs.existsSync(path.join(root, 'cache', 'linux-cua', 'plugin', 'scripts', 'computer-use-client.mjs')),
    ).toBe(true);
    expect(fs.existsSync(path.join(root, 'cache', 'linux-cua', 'plugin', 'docs', 'computer-use.md'))).toBe(
      false,
    );
  });
});

describe('linux-cua node-repl-host runtime patch', () => {
  const sourceFixture = (): string => NODE_REPL_HOST_PATCHES.map((patch) => patch.find).join('\n');

  it('patches every anchor exactly once and rejects missing or duplicate anchors', () => {
    const source = sourceFixture();
    const patched = patchNodeReplHostSource(source);
    const firstPatch = NODE_REPL_HOST_PATCHES[0]!;
    expect(patched).not.toBeNull();
    for (const patch of NODE_REPL_HOST_PATCHES) {
      expect(patched).toContain(patch.replace);
    }
    expect(patchNodeReplHostSource(`${source}\n${firstPatch.find}`)).toBeNull();
    expect(patchNodeReplHostSource(source.replace(firstPatch.find, ''))).toBeNull();
    expect(patchNodeReplHostSource('')).toBeNull();
  });

  it('materializes a cached patched server copy only while the unit is enabled', () => {
    const root = tempDir();
    writeSettings(root, true);
    const official = path.join(root, 'node-repl-host', '0.7.2');
    mkdirSync(path.join(official, 'dist', 'mcp'), { recursive: true });
    const sourceFile = path.join(official, 'dist', 'mcp', 'server.js');
    writeFileSync(sourceFile, sourceFixture(), 'utf8');
    const env = {
      HOME: root,
      ZCODE_DATA_DIR: path.join(root, '.zcode'),
      XDG_CACHE_HOME: path.join(root, '.cache'),
    };
    const patchedRoot = prepareNodeReplHost(hostFor(root), official, env);
    expect(patchedRoot).toBeDefined();
    expect(patchedRoot).toContain('node-repl-host-0.7.2-');
    const patchedFile = path.join(patchedRoot!, 'dist', 'mcp', 'server.js');
    const patched = fs.readFileSync(patchedFile, 'utf8');
    for (const patch of NODE_REPL_HOST_PATCHES) {
      expect(patched).toContain(patch.replace);
    }
    expect(prepareNodeReplHost(hostFor(root), official, env)).toBe(patchedRoot);

    writeFileSync(sourceFile, 'unrelated', 'utf8');
    expect(prepareNodeReplHost(hostFor(root), official, env)).toBeUndefined();

    writeSettings(root, false);
    writeFileSync(sourceFile, sourceFixture(), 'utf8');
    expect(prepareNodeReplHost(hostFor(root), official, env)).toBeUndefined();
  });
});
