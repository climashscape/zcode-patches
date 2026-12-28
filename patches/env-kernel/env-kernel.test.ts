import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createAuditLog } from './lib/audit.js';
import { createCapabilityManager, validateCapabilityManifest, validateManifest } from './lib/capability.js';
import { createEnvKernel } from './lib/kernel.js';
import { envPaths, isSafeAbsolutePath, normalizeSafeRelativePath, resolveEnvPaths } from './lib/paths.js';
import {
  ENV_METHODS,
  parseEvent,
  parseRequest,
  parseResponse,
  type AppDescribeResult,
  type DocReadResult,
  type DocWriteResult,
  type PingResult,
} from './lib/protocol.js';
import { createEnvClient, createNodeEnvFs, readToken, startEnvServer, writeToken } from './lib/server.js';
import {
  CAPABILITY_PERMISSIONS,
  ENV_EVENTS,
  EnvError,
  isCapabilityPermission,
  type EnvEvent,
} from './lib/types.js';

const FIXED_NOW = new Date('2026-12-25T10:00:00.000Z');
const fixedNow = (): Date => new Date(FIXED_NOW.getTime());

const tempDirs: string[] = [];

function makeTemp(prefix = 'env-kernel-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sampleManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'demo.cap',
    version: '1.0.0',
    name: 'Demo',
    description: 'Demo capability',
    app: 'browser',
    page: [
      {
        matches: ['https://example.com/*'],
        runAt: 'document-idle',
        world: 'isolated',
        js: 'content.js',
        css: 'style.css',
      },
    ],
    background: 'background.js',
    ui: {
      toolbarButtons: ['action'],
      sidePanels: [],
      menus: [],
      newTabWidgets: [],
      settings: { enabled: true },
    },
    permissions: ['storage', 'net', 'bookmarks', 'history'],
    ...overrides,
  };
}

function writeSourcePackage(
  root: string,
  name: string,
  manifest: Record<string, unknown>,
  files: Record<string, string | Uint8Array> = {
    'content.js': 'console.log("content");',
    'style.css': 'body {}',
    'background.js': 'console.log("background");',
  },
): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  for (const [relative, content] of Object.entries(files)) {
    const target = join(dir, relative);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return dir;
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('capability manifest validation', () => {
  const actionEntry = { id: 'ping', label: 'Ping', js: 'action.js' };

  function fullManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return sampleManifest({
      page: [
        {
          matches: ['https://example.com/*'],
          runAt: 'document-idle',
          world: 'isolated',
          js: 'content.js',
          css: 'style.css',
          allFrames: true,
        },
      ],
      permissions: ['net', 'ai', 'main-world', 'open-external'],
      hosts: ['api.example.com', '*.example.com'],
      protocols: ['baiduyunguanjia'],
      services: [
        {
          id: 'local-api',
          file: '~/.config/example/bridge/endpoint.json',
          host: '127.0.0.1',
          portField: 'port',
          tokenField: 'localToken',
          pidField: 'pid',
          auth: 'bearer',
        },
      ],
      actions: [actionEntry],
      settings: [
        { key: 'enabled', type: 'boolean', label: 'Enabled', default: true },
        { key: 'endpoint', type: 'string', label: 'Endpoint', description: 'Where to send requests' },
        { key: 'retries', type: 'number', label: 'Retries', min: 0, max: 5, step: 1, default: 2 },
        {
          key: 'mode',
          type: 'select',
          label: 'Mode',
          options: [
            { value: 'fast', label: 'Fast' },
            { value: 'slow', label: 'Slow' },
          ],
          default: 'slow',
        },
        { key: 'channel', type: 'ai-channel', label: 'AI channel', default: 'default' },
      ],
      secrets: [{ key: 'api.token', label: 'API token', description: 'Bearer token' }],
      toolbar: [
        {
          id: 'ping-button',
          label: 'Ping',
          action: 'ping',
          icon: './icons/ping.svg',
          documentUrlPatterns: ['https://example.com/*', '<all_urls>', 'file:///*'],
        },
      ],
      contextMenus: [
        {
          id: 'ping-menu',
          label: 'Ping from here',
          contexts: ['page', 'selection'],
          action: 'ping',
          documentUrlPatterns: ['*://*/*'],
        },
      ],
      ...overrides,
    });
  }

  it('accepts a complete manifest and preserves every v2 field in the normalized output', () => {
    const result = validateCapabilityManifest(fullManifest());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const manifest = result.manifest;
    expect(manifest.id).toBe('demo.cap');
    expect(manifest.version).toBe('1.0.0');
    expect(manifest.permissions).toEqual(['net', 'ai', 'main-world', 'open-external']);
    expect(manifest.hosts).toEqual(['api.example.com', '*.example.com']);
    expect(manifest.protocols).toEqual(['baiduyunguanjia']);
    expect(manifest.services).toEqual([
      {
        id: 'local-api',
        file: '~/.config/example/bridge/endpoint.json',
        host: '127.0.0.1',
        portField: 'port',
        tokenField: 'localToken',
        pidField: 'pid',
        auth: 'bearer',
      },
    ]);
    expect(manifest.page?.[0]?.allFrames).toBe(true);
    expect(manifest.settings).toEqual([
      { key: 'enabled', type: 'boolean', label: 'Enabled', default: true },
      { key: 'endpoint', type: 'string', label: 'Endpoint', description: 'Where to send requests' },
      { key: 'retries', type: 'number', label: 'Retries', min: 0, max: 5, step: 1, default: 2 },
      {
        key: 'mode',
        type: 'select',
        label: 'Mode',
        options: [
          { value: 'fast', label: 'Fast' },
          { value: 'slow', label: 'Slow' },
        ],
        default: 'slow',
      },
      { key: 'channel', type: 'ai-channel', label: 'AI channel', default: 'default' },
    ]);
    expect(manifest.secrets).toEqual([{ key: 'api.token', label: 'API token', description: 'Bearer token' }]);
    expect(manifest.toolbar).toEqual([
      {
        id: 'ping-button',
        label: 'Ping',
        action: 'ping',
        icon: 'icons/ping.svg',
        documentUrlPatterns: ['https://example.com/*', '<all_urls>', 'file:///*'],
      },
    ]);
    expect(manifest.contextMenus).toEqual([
      {
        id: 'ping-menu',
        label: 'Ping from here',
        contexts: ['page', 'selection'],
        action: 'ping',
        documentUrlPatterns: ['*://*/*'],
      },
    ]);
  });

  it('accepts every permission in the enum', () => {
    const all = [...CAPABILITY_PERMISSIONS];
    const result = validateCapabilityManifest(
      sampleManifest({ permissions: all, protocols: ['baiduyunguanjia'] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.permissions).toEqual(all);
    expect(all.every((permission) => isCapabilityPermission(permission))).toBe(true);
    expect(isCapabilityPermission('passwords')).toBe(false);
    expect(isCapabilityPermission(undefined)).toBe(false);
    expect(isCapabilityPermission(42)).toBe(false);
    expect(validateManifest(sampleManifest()).ok).toBe(true);
    expect(validateCapabilityManifest({ ...sampleManifest(), version: '2.1.0-beta.1' }).ok).toBe(true);
  });

  it('keeps accepting a manifest without any v2 field', () => {
    const result = validateCapabilityManifest(sampleManifest());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.permissions).toEqual(['storage', 'net', 'bookmarks', 'history']);
    expect(result.manifest.page?.[0]).toEqual({
      matches: ['https://example.com/*'],
      runAt: 'document-idle',
      world: 'isolated',
      js: 'content.js',
      css: 'style.css',
    });
    for (const field of [
      'hosts',
      'protocols',
      'services',
      'settings',
      'secrets',
      'toolbar',
      'contextMenus',
    ]) {
      expect(Object.keys(result.manifest)).not.toContain(field);
    }
  });

  it('validates declared local services', () => {
    const valid = {
      id: 'local-api',
      file: '/tmp/endpoint.json',
      host: 'localhost',
      portField: 'port',
      tokenField: 'token',
    };
    const ok = validateCapabilityManifest(sampleManifest({ services: [valid] }));
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.manifest.services?.[0]).toEqual(valid);
    const cases: Array<[unknown, RegExp]> = [
      [[], /services: must be a non-empty array/],
      [[{ ...valid, host: 'example.com' }], /services\[0\]\.host: must be 127\.0\.0\.1, localhost or ::1/],
      [[{ ...valid, file: 'relative.json' }], /services\[0\]\.file: must be an absolute path/],
      [[{ ...valid, file: '~/../secret.json' }], /services\[0\]\.file: must be an absolute path/],
      [[{ ...valid, portField: 'bad field' }], /services\[0\]\.portField: must be a JSON key name/],
      [[{ ...valid, auth: 'basic' }], /services\[0\]\.auth: must be "bearer"/],
      [[{ ...valid, extra: true }], /services\[0\]: unknown field "extra"/],
      [[valid, { ...valid }], /services\[1\]\.id: duplicate service id "local-api"/],
    ];
    for (const [services, pattern] of cases) {
      const result = validateCapabilityManifest(sampleManifest({ services }));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.join('; ')).toMatch(pattern);
    }
  });

  it('rejects invalid v2 fields, enums and cross references', () => {
    const setting = (overrides: Record<string, unknown>): Record<string, unknown> => ({
      key: 'theme',
      type: 'string',
      label: 'Theme',
      ...overrides,
    });
    const toolbarButton = (overrides: Record<string, unknown>): Record<string, unknown> => ({
      id: 'open',
      label: 'Open',
      action: 'ping',
      ...overrides,
    });
    const contextMenu = (overrides: Record<string, unknown>): Record<string, unknown> => ({
      id: 'open',
      label: 'Open',
      contexts: ['page'],
      action: 'ping',
      ...overrides,
    });
    const option = { value: 'fast', label: 'Fast' };
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ ...sampleManifest(), permissions: ['storage', 'passwords'] }, /permissions\[1\]: must be one of/],
      [{ ...sampleManifest(), permissions: ['net', 'net'] }, /permissions\[1\]: duplicate permission "net"/],
      [{ ...sampleManifest(), page: [{ matches: ['x'], allFrames: 'yes' }] }, /allFrames: must be a boolean/],
      [{ ...sampleManifest(), page: [{ matches: ['x'], frames: true }] }, /unknown field "frames"/],
      [
        sampleManifest({ permissions: ['storage'], hosts: ['api.example.com'] }),
        /hosts: requires the "net" permission/,
      ],
      [{ ...sampleManifest(), hosts: ['Api.Example.com'] }, /hosts\[0\]: must be a lowercase hostname/],
      [{ ...sampleManifest(), hosts: ['https://api.example.com'] }, /hosts\[0\]: must be a lowercase/],
      [{ ...sampleManifest(), hosts: [] }, /hosts: must be a non-empty array/],
      [
        sampleManifest({ hosts: ['*.example.com', '*.example.com'] }),
        /hosts\[1\]: duplicate host "\*\.example\.com"/,
      ],
      [
        sampleManifest({ permissions: ['open-external'] }),
        /permissions: "open-external" requires "protocols"/,
      ],
      [
        sampleManifest({ permissions: ['storage'], protocols: ['baiduyunguanjia'] }),
        /protocols: requires the "open-external" permission/,
      ],
      [
        sampleManifest({ permissions: ['open-external'], protocols: ['Baidu://'] }),
        /protocols\[0\]: must be a lowercase URL scheme/,
      ],
      [
        sampleManifest({ permissions: ['open-external'], protocols: ['baiduyunguanjia', 'baiduyunguanjia'] }),
        /protocols\[1\]: duplicate protocol "baiduyunguanjia"/,
      ],
      [
        sampleManifest({ permissions: ['open-external'], protocols: [] }),
        /protocols: must be a non-empty array/,
      ],
      [sampleManifest({ settings: [] }), /settings: must be a non-empty array/],
      [sampleManifest({ settings: ['theme'] }), /settings\[0\]: must be an object/],
      [sampleManifest({ settings: [setting({}), setting({})] }), /settings\[1\]\.key: duplicate key "theme"/],
      [
        sampleManifest({ settings: [setting({})], secrets: [{ key: 'theme', label: 'Theme' }] }),
        /secrets\[0\]\.key: duplicate key "theme"/,
      ],
      [sampleManifest({ settings: [setting({ key: 'bad key' })] }), /settings\[0\]\.key: must be 1 to 64/],
      [
        sampleManifest({ settings: [setting({ type: 'color' })] }),
        /settings\[0\]\.type: must be boolean, string, number, select or ai-channel/,
      ],
      [
        sampleManifest({ settings: [setting({ label: '' })] }),
        /settings\[0\]\.label: must be a non-empty string/,
      ],
      [
        sampleManifest({ settings: [setting({ placeholder: 'x' })] }),
        /settings\[0\]: unknown field "placeholder"/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'boolean', default: 'yes' })] }),
        /settings\[0\]\.default: must be a boolean/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'number', default: '3' })] }),
        /settings\[0\]\.default: must be a finite number/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'number', min: 0, max: 5, default: 9 })] }),
        /settings\[0\]\.default: must lie between min and max/,
      ],
      [
        sampleManifest({
          settings: [setting({ type: 'select', options: [option], default: 'slow' })],
        }),
        /settings\[0\]\.default: must be the value of an option/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'select' })] }),
        /settings\[0\]\.options: must be an array of 1 to 50 options/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'select', options: [] })] }),
        /settings\[0\]\.options: must be an array of 1 to 50 options/,
      ],
      [
        sampleManifest({
          settings: [
            setting({
              type: 'select',
              options: [
                { value: 'a', label: 'A' },
                { value: 'a', label: 'B' },
              ],
            }),
          ],
        }),
        /settings\[0\]\.options\[1\]\.value: duplicate option value "a"/,
      ],
      [
        sampleManifest({
          settings: [
            setting({
              type: 'select',
              options: Array.from({ length: 51 }, (_, index) => ({
                value: `v${index}`,
                label: `V${index}`,
              })),
            }),
          ],
        }),
        /settings\[0\]\.options: must be an array of 1 to 50 options/,
      ],
      [
        sampleManifest({ settings: [setting({ options: [option] })] }),
        /settings\[0\]\.options: only select settings may declare options/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'number', min: 5, max: 1 })] }),
        /settings\[0\]\.min: must not be greater than max/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'number', step: 0 })] }),
        /settings\[0\]\.step: must be greater than 0/,
      ],
      [
        sampleManifest({ settings: [setting({ type: 'number', min: Number.POSITIVE_INFINITY })] }),
        /settings\[0\]\.min: must be a finite number/,
      ],
      [
        sampleManifest({ settings: [setting({ min: 1 })] }),
        /settings\[0\]\.min: only number settings may declare min/,
      ],
      [
        sampleManifest({
          settings: [
            setting({
              type: 'select',
              options: [{ value: 'a', label: 'A', extra: true }],
            }),
          ],
        }),
        /settings\[0\]\.options\[0\]: unknown field "extra"/,
      ],
      [sampleManifest({ secrets: [] }), /secrets: must be a non-empty array/],
      [
        sampleManifest({
          secrets: [
            { key: 'token', label: 'Token' },
            { key: 'token', label: 'Other token' },
          ],
        }),
        /secrets\[1\]\.key: duplicate key "token"/,
      ],
      [
        sampleManifest({ secrets: [{ key: 'token', label: 'Token', value: 'x' }] }),
        /secrets\[0\]: unknown field "value"/,
      ],
      [sampleManifest({ toolbar: [] }), /toolbar: must be a non-empty array/],
      [
        sampleManifest({ actions: [actionEntry], toolbar: [toolbarButton({ action: 'missing' })] }),
        /toolbar\[0\]\.action: must be the id of an action declared in "actions"/,
      ],
      [
        sampleManifest({ toolbar: [toolbarButton({})] }),
        /toolbar\[0\]\.action: must be the id of an action declared in "actions"/,
      ],
      [
        sampleManifest({ actions: [actionEntry], toolbar: [toolbarButton({}), toolbarButton({})] }),
        /toolbar\[1\]\.id: duplicate toolbar button id "open"/,
      ],
      [
        sampleManifest({ actions: [actionEntry], toolbar: [toolbarButton({ id: '../open' })] }),
        /toolbar\[0\]\.id: must be a non-empty path-safe identifier/,
      ],
      [
        sampleManifest({ actions: [actionEntry], toolbar: [toolbarButton({ label: ' ' })] }),
        /toolbar\[0\]\.label: must be a non-empty string/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          toolbar: [toolbarButton({ icon: '../escape.svg' })],
        }),
        /toolbar\[0\]\.icon: must be a safe relative package path/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          toolbar: [toolbarButton({ defaultVisible: 'yes' })],
        }),
        /toolbar\[0\]\.defaultVisible: must be a boolean/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          toolbar: [toolbarButton({ documentUrlPatterns: [] })],
        }),
        /toolbar\[0\]\.documentUrlPatterns: must be a non-empty array/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          toolbar: [toolbarButton({ documentUrlPatterns: ['example.com'] })],
        }),
        /toolbar\[0\]\.documentUrlPatterns\[0\]: must be "<all_urls>" or a match pattern/,
      ],
      [
        sampleManifest({ actions: [actionEntry], toolbar: [toolbarButton({ tooltip: 'x' })] }),
        /toolbar\[0\]: unknown field "tooltip"/,
      ],
      [sampleManifest({ contextMenus: [] }), /contextMenus: must be a non-empty array/],
      [
        sampleManifest({
          actions: [actionEntry],
          contextMenus: [contextMenu({ contexts: [] })],
        }),
        /contextMenus\[0\]\.contexts: must be a non-empty array/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          contextMenus: [contextMenu({ contexts: ['page', 'toolbar'] })],
        }),
        /contextMenus\[0\]\.contexts\[1\]: must be one of page, link, image, video, audio, selection, frame/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          contextMenus: [contextMenu({ contexts: ['page', 'page'] })],
        }),
        /contextMenus\[0\]\.contexts\[1\]: duplicate context "page"/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          contextMenus: [contextMenu({ action: 'missing' })],
        }),
        /contextMenus\[0\]\.action: must be the id of an action declared in "actions"/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          contextMenus: [contextMenu({}), contextMenu({ label: 'Open again' })],
        }),
        /contextMenus\[1\]\.id: duplicate context menu id "open"/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          contextMenus: [contextMenu({ documentUrlPatterns: ['not a pattern'] })],
        }),
        /contextMenus\[0\]\.documentUrlPatterns\[0\]: must be "<all_urls>" or a match pattern/,
      ],
      [
        sampleManifest({
          actions: [actionEntry],
          contextMenus: [contextMenu({ icon: 'x.svg' })],
        }),
        /contextMenus\[0\]: unknown field "icon"/,
      ],
    ];
    for (const [index, [candidate, pattern]] of cases.entries()) {
      const result = validateCapabilityManifest(candidate);
      expect(result.ok, `case ${index} should be rejected`).toBe(false);
      if (!result.ok) expect(result.issues.join('; '), `case ${index} issues`).toMatch(pattern);
    }
  });

  it('rejects missing fields, bad enums, unsafe paths and unknown top-level fields', () => {
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ ...sampleManifest(), app: undefined }, /app/],
      [{ ...sampleManifest(), id: '../escape' }, /id/],
      [{ ...sampleManifest(), version: '1.0' }, /version/],
      [{ ...sampleManifest(), page: [] }, /page/],
      [{ ...sampleManifest(), page: [{ matches: [] }] }, /matches/],
      [{ ...sampleManifest(), page: [{ matches: ['x'], runAt: 'start' }] }, /runAt/],
      [{ ...sampleManifest(), page: [{ matches: ['x'], world: 'page' }] }, /world/],
      [{ ...sampleManifest(), page: [{ matches: ['x'], js: '/abs/content.js' }] }, /js/],
      [{ ...sampleManifest(), page: [{ matches: ['x'], css: '../escape.css' }] }, /css/],
      [{ ...sampleManifest(), background: '../escape.js' }, /background/],
      [{ ...sampleManifest(), permissions: [123] }, /permissions/],
      [{ ...sampleManifest(), permissions: 'storage' }, /permissions/],
      [{ ...sampleManifest(), unknownField: true }, /unknown field/],
      [{ ...sampleManifest(), ui: { toolbarButtons: ['ok'], extra: [] } }, /unknown field/],
      [
        {
          ...sampleManifest(),
          ui: { settings: { nested: [1, Number.NaN] } },
        },
        /settings/,
      ],
    ];
    for (const [candidate, pattern] of cases) {
      const result = validateCapabilityManifest(candidate);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.join('; ')).toMatch(pattern);
    }
    expect(validateCapabilityManifest('not-json').ok).toBe(false);
  });

  it('reports every problem in one pass instead of stopping at the first', () => {
    const result = validateCapabilityManifest(
      sampleManifest({
        permissions: ['storage', 'passwords'],
        page: [{ matches: ['x'], allFrames: 'yes' }],
        settings: [{ key: 'theme', type: 'select', label: 'Theme' }],
        actions: [actionEntry],
        toolbar: [{ id: 'open', label: 'Open', action: 'missing' }],
        hosts: ['bad host'],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const joined = result.issues.join('\n');
    expect(joined).toMatch(/permissions\[1\]: must be one of/);
    expect(joined).toMatch(/page\[0\]\.allFrames: must be a boolean/);
    expect(joined).toMatch(/hosts\[0\]: must be a lowercase hostname/);
    expect(joined).toMatch(/hosts: requires the "net" permission/);
    expect(joined).toMatch(/settings\[0\]\.options: must be an array of 1 to 50 options/);
    expect(joined).toMatch(/toolbar\[0\]\.action: must be the id of an action declared in "actions"/);
  });

  it('installs a v2 manifest, persists the normalized fields and requires the icon asset', () => {
    const temp = makeTemp();
    const paths = envPaths(join(temp, 'env'));
    const manager = createCapabilityManager({ fs: createNodeEnvFs(), paths, now: fixedNow });
    const sources = join(temp, 'sources');
    const scripts = {
      'content.js': 'console.log("content");',
      'style.css': 'body {}',
      'background.js': 'console.log("background");',
      'action.js': 'console.log("action");',
    };

    const noIcon = writeSourcePackage(sources, 'v2-no-icon', fullManifest(), scripts);
    const missing = manager.installCapability('browser', noIcon);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.code).toBe('invalid-manifest');
      expect(missing.issues?.join('; ')).toMatch(/toolbar\[0\]\.icon: asset is missing from the package/);
    }

    const withIcon = writeSourcePackage(sources, 'v2', fullManifest(), {
      ...scripts,
      'icons/ping.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
    const installed = manager.installCapability('browser', withIcon);
    expect(installed.ok).toBe(true);
    if (!installed.ok) return;
    const manifest = installed.capability.manifest;
    expect(manifest.hosts).toEqual(['api.example.com', '*.example.com']);
    expect(manifest.protocols).toEqual(['baiduyunguanjia']);
    expect(manifest.settings).toHaveLength(5);
    expect(manifest.secrets).toHaveLength(1);
    expect(manifest.toolbar?.[0]?.icon).toBe('icons/ping.svg');
    expect(manifest.contextMenus?.[0]?.contexts).toEqual(['page', 'selection']);
    expect(manifest.page?.[0]?.allFrames).toBe(true);
    const persisted = JSON.parse(
      readFileSync(paths.capabilityManifestFile('browser', 'demo.cap', '1.0.0'), 'utf8'),
    ) as Record<string, unknown>;
    expect(persisted.hosts).toEqual(['api.example.com', '*.example.com']);
    expect(persisted.protocols).toEqual(['baiduyunguanjia']);
    expect(persisted.toolbar).toEqual(manifest.toolbar);
    expect(persisted.contextMenus).toEqual(manifest.contextMenus);
    expect(persisted.settings).toEqual(manifest.settings);
  });
});

describe('environment paths', () => {
  it('computes the env layout from $ZCODE_DATA_DIR with a safe fallback', () => {
    const layout = resolveEnvPaths({
      home: '/home/alice',
      env: { ZCODE_DATA_DIR: '/srv/zcode-data' },
      join,
    });
    expect(layout.root).toBe('/srv/zcode-data/env');
    expect(layout.docFile('browser', 'personal', 'main')).toBe(
      '/srv/zcode-data/env/apps/browser/instances/personal/state/main.json',
    );
    expect(layout.capabilityVersionDir('browser', 'demo.cap', '1.0.0')).toBe(
      '/srv/zcode-data/env/apps/browser/capabilities/demo.cap/versions/1.0.0',
    );
    expect(layout.auditFile('2026-12-25')).toBe('/srv/zcode-data/env/audit/2026-12-25.jsonl');

    const fallback = resolveEnvPaths({
      home: '/home/alice',
      env: { ZCODE_DATA_DIR: '../relative/data' },
      join,
    });
    expect(fallback.root).toBe('/home/alice/.zcode/env');
  });

  it('rejects absolute traversal and relative package escapes', () => {
    expect(isSafeAbsolutePath('/safe/path')).toBe(true);
    expect(isSafeAbsolutePath('relative/path')).toBe(false);
    expect(isSafeAbsolutePath('/safe/../escape')).toBe(false);
    expect(normalizeSafeRelativePath('./ui/panel.js')).toBe('ui/panel.js');
    expect(normalizeSafeRelativePath('content.js')).toBe('content.js');
    expect(normalizeSafeRelativePath('/etc/passwd')).toBeNull();
    expect(normalizeSafeRelativePath('../escape.js')).toBeNull();
    expect(normalizeSafeRelativePath('ui/../../escape.js')).toBeNull();
    expect(normalizeSafeRelativePath('ui\\panel.js')).toBeNull();
    expect(() => envPaths('/safe/../bad')).toThrow(EnvError);
  });
});

describe('environment kernel', () => {
  it('uses the Node filesystem when no adapter is injected', () => {
    const temp = makeTemp();
    const kernel = createEnvKernel({ root: join(temp, 'env'), now: fixedNow });
    const described = kernel.invoke(ENV_METHODS.APP_DESCRIBE, { appId: 'browser' });
    expect(described.ok).toBe(true);
    expect(existsSync(join(temp, 'env', 'kernel', 'instances.json'))).toBe(true);
  });

  it('ensures the default browser instance and supports document CAS, conflicts and events', () => {
    const temp = makeTemp();
    const root = join(temp, 'env');
    const kernel = createEnvKernel({ root, fs: createNodeEnvFs(), now: fixedNow });
    const events: EnvEvent[] = [];
    const unsubscribe = kernel.subscribe((event) => events.push(event));

    const described = kernel.invoke(ENV_METHODS.APP_DESCRIBE, { appId: 'browser' });
    expect(described.ok).toBe(true);
    if (!described.ok) return;
    const view = described.result as AppDescribeResult;
    expect(view.app.appId).toBe('browser');
    expect(view.instance?.id).toBe('browser:personal');
    expect(view.instances.map((instance) => instance.id)).toEqual(['browser:personal']);

    const listedApps = kernel.invoke(ENV_METHODS.APP_LIST, {});
    expect(listedApps.ok).toBe(true);
    if (listedApps.ok) expect((listedApps.result as { apps: unknown[] }).apps).toHaveLength(1);

    const newWrite = kernel.invoke(ENV_METHODS.DOC_WRITE, {
      appId: 'browser',
      instanceId: 'personal',
      docId: 'notes',
      data: { count: 1 },
      sessionId: 'session-1',
    });
    expect(newWrite.ok).toBe(true);
    if (!newWrite.ok) return;
    const firstDoc = (newWrite.result as DocWriteResult).doc;
    expect(firstDoc.revision).toBe(1);

    const stale = kernel.invoke(ENV_METHODS.DOC_WRITE, {
      appId: 'browser',
      instanceId: 'personal',
      docId: 'notes',
      baseRevision: 0,
      data: { count: 2 },
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('conflict');
      const details = stale.error.details as { current: { revision: number } | null };
      expect(details.current?.revision).toBe(1);
    }

    const update = kernel.invoke(ENV_METHODS.DOC_WRITE, {
      appId: 'browser',
      instanceId: 'personal',
      docId: 'notes',
      baseRevision: 1,
      data: { count: 2, nested: [true, null, 'x'] },
    });
    expect(update.ok).toBe(true);
    if (!update.ok) return;
    expect((update.result as DocWriteResult).doc.revision).toBe(2);

    const missingBase = kernel.invoke(ENV_METHODS.DOC_WRITE, {
      appId: 'browser',
      instanceId: 'personal',
      docId: 'notes',
      data: { count: 3 },
    });
    expect(missingBase.ok).toBe(false);
    if (!missingBase.ok) expect(missingBase.error.code).toBe('conflict');

    const read = kernel.invoke(ENV_METHODS.DOC_READ, {
      appId: 'browser',
      instanceId: 'personal',
      docId: 'notes',
    });
    expect(read.ok).toBe(true);
    if (read.ok) {
      const doc = (read.result as DocReadResult).doc;
      expect(doc?.revision).toBe(2);
      expect(doc?.data).toEqual({ count: 2, nested: [true, null, 'x'] });
      expect(doc?.schemaVersion).toBe(1);
    }

    const missingRead = kernel.invoke(ENV_METHODS.DOC_READ, {
      appId: 'browser',
      instanceId: 'personal',
      docId: 'missing',
    });
    expect(missingRead.ok).toBe(true);
    if (missingRead.ok) expect((missingRead.result as DocReadResult).doc).toBeNull();

    const docs = kernel.invoke(ENV_METHODS.DOC_LIST, {
      appId: 'browser',
      instanceId: 'personal',
    });
    expect(docs.ok).toBe(true);
    if (docs.ok) {
      const list = (docs.result as { documents: Array<{ docId: string; revision: number }> }).documents;
      expect(list).toEqual([{ docId: 'notes', revision: 2, updatedAt: FIXED_NOW.toISOString() }]);
    }

    expect(events).toHaveLength(2);
    expect(events.map((event) => event.seq)).toEqual([1, 2]);
    expect(events[0]?.event).toBe(ENV_EVENTS.DOC_CHANGED);
    const payload = events[1]?.payload as {
      revision: number;
      previousRevision: number;
      doc: { revision: number };
    };
    expect(payload.revision).toBe(2);
    expect(payload.previousRevision).toBe(1);
    expect(payload.doc.revision).toBe(2);

    const file = envPaths(root).docFile('browser', 'personal', 'notes');
    const persisted = JSON.parse(readFileSync(file, 'utf8')) as { schemaVersion: number; revision: number };
    expect(persisted.schemaVersion).toBe(1);
    expect(persisted.revision).toBe(2);
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const audit = kernel.invoke(ENV_METHODS.AUDIT_LIST, { date: '2026-12-25' });
    expect(audit.ok).toBe(true);
    if (audit.ok) {
      const entries = (audit.result as { entries: Array<{ action: string; outcome: string }> }).entries;
      expect(entries.some((entry) => entry.action === 'doc.write' && entry.outcome === 'ok')).toBe(true);
      expect(entries.some((entry) => entry.action === 'doc.write' && entry.outcome === 'error')).toBe(true);
    }
    unsubscribe();
  });

  it('binds sessions idempotently, validates ids and unbinds', () => {
    const kernel = createEnvKernel({ root: join(makeTemp(), 'env'), fs: createNodeEnvFs(), now: fixedNow });
    const events: EnvEvent[] = [];
    kernel.subscribe((event) => events.push(event));

    const first = kernel.invoke(ENV_METHODS.BINDING_BIND, {
      sessionId: 'session-1',
      instanceId: 'browser:personal',
    });
    expect(first.ok).toBe(true);
    if (first.ok) expect((first.result as { created: boolean }).created).toBe(true);

    const duplicate = kernel.invoke(ENV_METHODS.BINDING_BIND, {
      sessionId: 'session-1',
      instanceId: 'browser:personal',
    });
    expect(duplicate.ok).toBe(true);
    if (duplicate.ok) expect((duplicate.result as { created: boolean }).created).toBe(false);

    const invalid = kernel.invoke(ENV_METHODS.BINDING_BIND, {
      sessionId: ' ',
      instanceId: 'browser:personal',
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe('invalid-params');

    const listed = kernel.invoke(ENV_METHODS.BINDING_LIST, { sessionId: 'session-1' });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      const bindings = (listed.result as { bindings: Array<{ instanceId: string }> }).bindings;
      expect(bindings.map((binding) => binding.instanceId)).toEqual(['browser:personal']);
    }

    const unbound = kernel.invoke(ENV_METHODS.BINDING_UNBIND, { sessionId: 'session-1' });
    expect(unbound.ok).toBe(true);
    if (unbound.ok) expect(unbound.result).toEqual({ unbound: true, removed: 1 });

    const empty = kernel.invoke(ENV_METHODS.BINDING_LIST, {});
    expect(empty.ok).toBe(true);
    if (empty.ok) expect((empty.result as { bindings: unknown[] }).bindings).toEqual([]);

    const again = kernel.invoke(ENV_METHODS.BINDING_UNBIND, { sessionId: 'session-1' });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.result).toEqual({ unbound: false, removed: 0 });

    expect(events.filter((event) => event.event === ENV_EVENTS.BINDING_CHANGED)).toHaveLength(2);
  });

  it('installs, toggles, rolls back and removes capabilities with audit and events', () => {
    const temp = makeTemp();
    const root = join(temp, 'env');
    const kernel = createEnvKernel({ root, fs: createNodeEnvFs(), now: fixedNow });
    const events: EnvEvent[] = [];
    kernel.subscribe((event) => events.push(event));
    const sources = join(temp, 'sources');
    const v1 = writeSourcePackage(sources, 'v1', sampleManifest());
    const v2 = writeSourcePackage(
      sources,
      'v2',
      sampleManifest({
        version: '2.0.0',
        page: [{ matches: ['https://example.com/*'], js: 'content.js' }],
        background: 'background.js',
      }),
      {
        'content.js': 'console.log("v2");',
        'background.js': 'console.log("bg");',
        'assets/icon.bin': new Uint8Array([0, 1, 2, 255]),
      },
    );

    const installed1 = kernel.invoke(ENV_METHODS.CAPABILITY_INSTALL, {
      appId: 'browser',
      sourceDir: v1,
    });
    expect(installed1.ok).toBe(true);
    if (!installed1.ok) return;
    const cap1 = (
      installed1.result as { capability: { version: string; enabled: boolean; previous: string[] } }
    ).capability;
    expect(cap1.version).toBe('1.0.0');
    expect(cap1.enabled).toBe(true);
    expect(cap1.previous).toEqual([]);

    const installed2 = kernel.invoke(ENV_METHODS.CAPABILITY_INSTALL, {
      appId: 'browser',
      sourceDir: v2,
    });
    expect(installed2.ok).toBe(true);
    if (!installed2.ok) return;
    const cap2 = (
      installed2.result as { capability: { version: string; previous: string[]; versions: string[] } }
    ).capability;
    expect(cap2.version).toBe('2.0.0');
    expect(cap2.previous).toEqual(['1.0.0']);
    expect(cap2.versions).toEqual(['1.0.0', '2.0.0']);

    const paths = envPaths(root);
    const activeFile = paths.capabilityActiveFile('browser', 'demo.cap');
    const active = JSON.parse(readFileSync(activeFile, 'utf8')) as {
      schemaVersion: number;
      enabled: boolean;
    };
    expect(active.schemaVersion).toBe(1);
    expect(active.enabled).toBe(true);
    expect(statSync(activeFile).mode & 0o777).toBe(0o600);

    const copied = readFileSync(
      join(paths.capabilityVersionDir('browser', 'demo.cap', '2.0.0'), 'assets/icon.bin'),
    );
    expect([...copied]).toEqual([0, 1, 2, 255]);
    expect(
      JSON.parse(readFileSync(paths.capabilityManifestFile('browser', 'demo.cap', '2.0.0'), 'utf8')),
    ).toMatchObject({ id: 'demo.cap', version: '2.0.0', app: 'browser' });

    const listed = kernel.invoke(ENV_METHODS.CAPABILITY_LIST, { appId: 'browser' });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      const capabilities = (listed.result as { capabilities: Array<{ id: string; version: string }> })
        .capabilities;
      expect(capabilities.map((capability) => [capability.id, capability.version])).toEqual([
        ['demo.cap', '2.0.0'],
      ]);
    }

    const duplicate = kernel.invoke(ENV_METHODS.CAPABILITY_INSTALL, {
      appId: 'browser',
      sourceDir: v1,
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.code).toBe('version-exists');

    const disabled = kernel.invoke(ENV_METHODS.CAPABILITY_DISABLE, {
      appId: 'browser',
      capabilityId: 'demo.cap',
    });
    expect(disabled.ok).toBe(true);
    if (disabled.ok) {
      expect((disabled.result as { capability: { enabled: boolean } }).capability.enabled).toBe(false);
    }
    const enabled = kernel.invoke(ENV_METHODS.CAPABILITY_ENABLE, {
      appId: 'browser',
      capabilityId: 'demo.cap',
    });
    expect(enabled.ok).toBe(true);
    if (enabled.ok) {
      expect((enabled.result as { capability: { enabled: boolean } }).capability.enabled).toBe(true);
    }

    const rolledBack = kernel.invoke(ENV_METHODS.CAPABILITY_ROLLBACK, {
      appId: 'browser',
      capabilityId: 'demo.cap',
    });
    expect(rolledBack.ok).toBe(true);
    if (rolledBack.ok) {
      const capability = (rolledBack.result as { capability: { version: string; previous: string[] } })
        .capability;
      expect(capability.version).toBe('1.0.0');
      expect(capability.previous).toEqual([]);
    }
    const noPrevious = kernel.invoke(ENV_METHODS.CAPABILITY_ROLLBACK, {
      appId: 'browser',
      capabilityId: 'demo.cap',
    });
    expect(noPrevious.ok).toBe(false);
    if (!noPrevious.ok) expect(noPrevious.error.code).toBe('no-previous-version');

    const removed = kernel.invoke(ENV_METHODS.CAPABILITY_REMOVE, {
      appId: 'browser',
      capabilityId: 'demo.cap',
    });
    expect(removed.ok).toBe(true);
    expect(existsSync(paths.capabilityDir('browser', 'demo.cap'))).toBe(false);
    const empty = kernel.invoke(ENV_METHODS.CAPABILITY_LIST, { appId: 'browser' });
    expect(empty.ok).toBe(true);
    if (empty.ok) expect((empty.result as { capabilities: unknown[] }).capabilities).toEqual([]);

    const capabilityEvents = events.filter((event) => event.event === ENV_EVENTS.CAPABILITY_CHANGED);
    expect(capabilityEvents.map((event) => event.seq)).toEqual(
      [...capabilityEvents.map((event) => event.seq)].sort((a, b) => a - b),
    );
    expect(capabilityEvents).toHaveLength(6);

    const audit = kernel.invoke(ENV_METHODS.AUDIT_LIST, {});
    expect(audit.ok).toBe(true);
    if (audit.ok) {
      const actions = (audit.result as { entries: Array<{ action: string; outcome: string }> }).entries
        .filter((entry) => entry.outcome === 'ok')
        .map((entry) => entry.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'capability.install',
          'capability.disable',
          'capability.enable',
          'capability.rollback',
          'capability.remove',
        ]),
      );
    }
  });

  it('rejects manifest mismatches, missing assets and symlinks during install', () => {
    const temp = makeTemp();
    const root = join(temp, 'env');
    const paths = envPaths(root);
    const manager = createCapabilityManager({ fs: createNodeEnvFs(), paths, now: fixedNow });
    const sources = join(temp, 'sources');

    const wrongApp = writeSourcePackage(sources, 'wrong-app', sampleManifest({ app: 'other' }));
    const mismatch = manager.installCapability('browser', wrongApp);
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe('invalid-manifest');

    const missingAsset = writeSourcePackage(sources, 'missing-asset', sampleManifest(), {});
    const missing = manager.installCapability('browser', missingAsset);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('invalid-manifest');

    const escaped = writeSourcePackage(
      sources,
      'escaped',
      sampleManifest({ page: [{ matches: ['x'], js: '../outside.js' }] }),
      { 'content.js': 'x' },
    );
    const pathEscape = manager.installCapability('browser', escaped);
    expect(pathEscape.ok).toBe(false);
    if (!pathEscape.ok) expect(pathEscape.code).toBe('invalid-manifest');

    const outside = join(temp, 'outside.js');
    writeFileSync(outside, 'outside');
    const linked = writeSourcePackage(sources, 'linked', sampleManifest(), {
      'content.js': 'x',
      'style.css': 'x',
      'background.js': 'x',
    });
    symlinkSync(outside, join(linked, 'evil-link.js'));
    const symlink = manager.installCapability('browser', linked);
    expect(symlink.ok).toBe(false);
    if (!symlink.ok) expect(symlink.code).toBe('unsafe-symlink');
  });
});

describe('audit log', () => {
  it('appends JSONL with schema-safe metadata and rejects unknown or oversized fields', () => {
    const temp = makeTemp();
    const paths = envPaths(join(temp, 'env'));
    const log = createAuditLog({ fs: createNodeEnvFs(), paths, now: fixedNow });

    const appended = log.append({
      sessionId: 'session-1',
      appId: 'browser',
      capabilityId: 'demo.cap',
      action: 'doc.write',
      target: 'browser:personal/notes',
      outcome: 'ok',
    });
    expect(appended.ok).toBe(true);
    if (!appended.ok) return;
    expect(appended.file).toBe(paths.auditFile('2026-12-25'));
    expect(statSync(appended.file).mode & 0o777).toBe(0o600);
    const lines = readFileSync(appended.file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      ts: FIXED_NOW.toISOString(),
      sessionId: 'session-1',
      appId: 'browser',
      capabilityId: 'demo.cap',
      action: 'doc.write',
      target: 'browser:personal/notes',
      outcome: 'ok',
    });

    const unknown = log.append({
      action: 'doc.write',
      outcome: 'ok',
      payload: { huge: 'x'.repeat(10_000) },
    } as never);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.code).toBe('invalid-audit-entry');

    const oversized = log.append({
      action: 'doc.write',
      target: 'x'.repeat(600),
      outcome: 'ok',
    });
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) expect(oversized.code).toBe('invalid-audit-entry');

    const listed = log.list({ date: '2026-12-25' });
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.entries).toHaveLength(1);
  });
});

describe('protocol parsing', () => {
  it('validates request, response and event shapes', () => {
    expect(parseRequest({ id: 1, method: 'ping', params: {} }).ok).toBe(true);
    expect(parseRequest({ id: 'a', method: 'app.list' }).ok).toBe(true);
    expect(parseRequest({ id: true, method: 'ping' }).ok).toBe(false);
    expect(parseRequest({ id: 1, method: '' }).ok).toBe(false);
    expect(parseRequest({ id: 1, method: 'ping', params: [] }).ok).toBe(false);
    expect(parseRequest(null).ok).toBe(false);

    const success = parseResponse({ id: 1, ok: true, result: { pong: true } });
    expect(success.ok).toBe(true);
    if (success.ok) expect(success.value.result).toEqual({ pong: true });
    expect(parseResponse({ id: null, ok: false, error: { code: 'unauthorized', message: 'no' } }).ok).toBe(
      true,
    );
    expect(parseResponse({ id: 1, ok: false, error: {} }).ok).toBe(false);
    expect(parseResponse({ id: 1, ok: true, error: { code: 'x', message: 'y' } }).ok).toBe(false);

    const event = parseEvent({
      event: 'doc.changed',
      seq: 1,
      payload: { appId: 'browser' },
    });
    expect(event.ok).toBe(true);
    expect(parseEvent({ event: 'doc.changed', seq: -1, payload: {} }).ok).toBe(false);
    expect(parseEvent({ event: '', seq: 1, payload: {} }).ok).toBe(false);
    expect(parseEvent({ event: 'x', seq: 1 }).ok).toBe(false);
  });
});

describe('unix socket server and client', () => {
  it('round-trips requests, rejects bad tokens, pushes subscribed events and cleans up', async () => {
    const temp = makeTemp();
    const root = join(temp, 'env');
    const kernel = createEnvKernel({ root, fs: createNodeEnvFs(), now: fixedNow });
    const paths = envPaths(root);
    const token = 'test-token-123';
    writeToken(paths.tokenFile, token);
    expect(readToken(paths.tokenFile)).toBe(token);
    expect(statSync(paths.tokenFile).mode & 0o777).toBe(0o600);

    const socketPath = join(temp, 'run', 'env.sock');
    const server = await startEnvServer({ socketPath, token, kernel });
    expect(existsSync(socketPath)).toBe(true);
    expect(statSync(socketPath).mode & 0o777).toBe(0o600);
    expect(statSync(join(temp, 'run')).mode & 0o777).toBe(0o700);

    const events: EnvEvent[] = [];
    const client = createEnvClient({ socketPath, token });
    const unsubscribe = client.subscribe((event) => events.push(event));
    try {
      const pong = await client.request<PingResult>(ENV_METHODS.PING);
      expect(pong.pong).toBe(true);

      const written = await client.request<DocWriteResult>(ENV_METHODS.DOC_WRITE, {
        appId: 'browser',
        instanceId: 'personal',
        docId: 'socket-doc',
        data: { hello: 'world' },
      });
      expect(written.doc.revision).toBe(1);
      await waitUntil(() => events.length >= 1);
      expect(events[0]?.event).toBe(ENV_EVENTS.DOC_CHANGED);
      expect(events[0]?.seq).toBe(1);
      expect((events[0]?.payload as { docId: string }).docId).toBe('socket-doc');

      await client.request(ENV_METHODS.DOC_WRITE, {
        appId: 'browser',
        instanceId: 'personal',
        docId: 'socket-doc',
        baseRevision: 1,
        data: { hello: 'again' },
      });
      await waitUntil(() => events.length >= 2);
      expect(events[1]?.seq).toBeGreaterThan(events[0]?.seq ?? 0);

      const badClient = createEnvClient({ socketPath, token: 'wrong-token' });
      const rejection = await badClient.request(ENV_METHODS.PING).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(rejection).toBeInstanceOf(EnvError);
      expect((rejection as EnvError).code).toBe('unauthorized');
      badClient.close();
    } finally {
      unsubscribe();
      client.close();
      await server.close();
    }
    expect(existsSync(socketPath)).toBe(false);
  });
});
