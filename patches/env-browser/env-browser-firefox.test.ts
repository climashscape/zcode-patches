import { spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  FIREFOX_BOOKMARKS_SCRIPT,
  FIREFOX_HISTORY_SCRIPT,
  FIREFOX_LOGINS_SCRIPT,
  findFirefoxProfiles,
  readFirefoxBookmarks,
  readFirefoxHistory,
  readFirefoxLogins,
  type FirefoxProfileFs,
  type FirefoxRunner,
} from './lib/firefox-profile.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), 'zcode-firefox-test-'));
  tempDirs.push(dir);
  return dir;
}

function writeFile(filePath: string, content: string): void {
  nodeFs.mkdirSync(nodePath.dirname(filePath), { recursive: true });
  nodeFs.writeFileSync(filePath, content, 'utf8');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    nodeFs.rmSync(dir, { recursive: true, force: true });
  }
});

const nodeFsAdapter: FirefoxProfileFs = {
  existsSync: (p) => nodeFs.existsSync(p),
  readFileSync: (p, encoding) => nodeFs.readFileSync(p, encoding),
};

const nodePathAdapter = {
  join: (...parts: string[]): string => nodePath.join(...parts),
};

function runPython(script: string, args: string[]): string {
  const result = spawnSync('python3', ['-c', script, ...args], { encoding: 'utf8', timeout: 20_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`python3 failed: ${result.stderr}`);
  return result.stdout;
}

const pythonRunner: FirefoxRunner = (script, args) => {
  const result = spawnSync('python3', ['-c', script, ...args], { encoding: 'utf8', timeout: 20_000 });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
};

function createSqlite(path: string, sql: string): void {
  const script = [
    'import sqlite3, sys',
    'connection = sqlite3.connect(sys.argv[1])',
    'try:',
    '    connection.executescript(sys.argv[2])',
    'finally:',
    '    connection.close()',
  ].join('\n');
  runPython(script, [path, sql]);
}

function compilePython(script: string): void {
  const result = spawnSync(
    'python3',
    ['-c', 'import sys; compile(sys.stdin.read(), "<firefox-profile>", "exec")'],
    { input: script, encoding: 'utf8', timeout: 20_000 },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
}

describe('findFirefoxProfiles', () => {
  it('parses legacy profiles.ini defaults and rejects unsafe or corrupt entries', () => {
    const home = makeTempDir();
    const root = nodePath.join(home, '.mozilla', 'firefox');
    writeFile(
      nodePath.join(root, 'profiles.ini'),
      [
        '[Profile0]',
        'Name=alternate',
        'IsRelative=1',
        'Path=abc.alt',
        '',
        '[Profile1]',
        'Name=default',
        'IsRelative=1',
        'Path=abc.default',
        'Default=1',
        '',
        'garbage line without equals',
        '[Profile2]',
        'Name=escape',
        'IsRelative=1',
        'Path=../escape',
        '',
        '[Profile3]',
        'Name=absolute',
        'IsRelative=0',
        'Path=/tmp/absolute-profile',
        '[Broken',
      ].join('\n'),
    );
    const profiles = findFirefoxProfiles({ home, fs: nodeFsAdapter, path: nodePathAdapter });
    expect(profiles).toEqual([
      {
        id: 'Profile1',
        name: 'default',
        path: nodePath.join(root, 'abc.default'),
        isDefault: true,
        root,
      },
      {
        id: 'Profile0',
        name: 'alternate',
        path: nodePath.join(root, 'abc.alt'),
        isDefault: false,
        root,
      },
      {
        id: 'Profile3',
        name: 'absolute',
        path: '/tmp/absolute-profile',
        isDefault: false,
        root,
      },
    ]);
  });

  it('selects default from Install sections and orders candidate roots without duplicates', () => {
    const home = makeTempDir();
    const root = nodePath.join(home, '.mozilla', 'firefox');
    writeFile(
      nodePath.join(root, 'profiles.ini'),
      [
        '[Install4F96D1932A9F858E]',
        'Default=abc.default-release',
        'Locked=1',
        '',
        '[Profile1]',
        'Name=default-release',
        'IsRelative=1',
        'Path=abc.default-release',
        '',
        '[Profile0]',
        'Name=default',
        'IsRelative=1',
        'Path=abc.default',
      ].join('\n'),
    );
    const snapRoot = nodePath.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox');
    writeFile(
      nodePath.join(snapRoot, 'profiles.ini'),
      ['[Profile0]', 'Name=snap-default', 'IsRelative=1', 'Path=snaplib.default'].join('\n'),
    );
    const flatpakRoot = nodePath.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox');
    writeFile(
      nodePath.join(flatpakRoot, 'profiles.ini'),
      ['[Profile0]', 'Name=flatpak-default', 'IsRelative=1', 'Path=flatpak.default', 'Default=1'].join('\n'),
    );

    const profiles = findFirefoxProfiles({
      home,
      env: { MOZ_PROFILE_DIR: root },
      fs: nodeFsAdapter,
      path: nodePathAdapter,
    });
    expect(profiles.map((profile) => [profile.id, profile.name, profile.isDefault, profile.root])).toEqual([
      ['Profile1', 'default-release', true, root],
      ['Profile0', 'snap-default', true, snapRoot],
      ['Profile0', 'flatpak-default', true, flatpakRoot],
      ['Profile0', 'default', false, root],
    ]);
    expect(profiles[0]!.path).toBe(nodePath.join(root, 'abc.default-release'));
    expect(profiles[1]!.path).toBe(nodePath.join(snapRoot, 'snaplib.default'));
    expect(profiles[2]!.path).toBe(nodePath.join(flatpakRoot, 'flatpak.default'));
    expect(profiles[3]!.path).toBe(nodePath.join(root, 'abc.default'));
  });

  it('discovers modern XDG config profiles and honors XDG_CONFIG_HOME', () => {
    const home = makeTempDir();
    const xdgRoot = nodePath.join(home, '.config', 'mozilla', 'firefox');
    writeFile(
      nodePath.join(xdgRoot, 'profiles.ini'),
      [
        '[Install4F96D1932A9F858E]',
        'Default=abc.default-release',
        'Locked=1',
        '',
        '[Profile0]',
        'Name=default-release',
        'IsRelative=1',
        'Path=abc.default-release',
        '',
        '[Profile1]',
        'Name=default',
        'IsRelative=1',
        'Path=abc.default',
        'Default=1',
      ].join('\n'),
    );
    const profiles = findFirefoxProfiles({ home, fs: nodeFsAdapter, path: nodePathAdapter });
    expect(profiles).toEqual([
      {
        id: 'Profile0',
        name: 'default-release',
        path: nodePath.join(xdgRoot, 'abc.default-release'),
        isDefault: true,
        root: xdgRoot,
      },
      {
        id: 'Profile1',
        name: 'default',
        path: nodePath.join(xdgRoot, 'abc.default'),
        isDefault: false,
        root: xdgRoot,
      },
    ]);

    const customXdg = nodePath.join(home, 'custom-config');
    const customRoot = nodePath.join(customXdg, 'mozilla', 'firefox');
    writeFile(
      nodePath.join(customRoot, 'profiles.ini'),
      ['[Profile0]', 'Name=custom-xdg', 'IsRelative=1', 'Path=custom.default', 'Default=1'].join('\n'),
    );
    expect(
      findFirefoxProfiles({
        home,
        env: { XDG_CONFIG_HOME: customXdg },
        fs: nodeFsAdapter,
        path: nodePathAdapter,
      }).map((profile) => [profile.name, profile.isDefault, profile.root]),
    ).toEqual([['custom-xdg', true, customRoot]]);
  });

  it('returns an empty list when roots or profiles.ini are missing', () => {
    const home = makeTempDir();
    expect(findFirefoxProfiles({ home, fs: nodeFsAdapter, path: nodePathAdapter })).toEqual([]);
    nodeFs.mkdirSync(nodePath.join(home, '.mozilla', 'firefox'), { recursive: true });
    expect(findFirefoxProfiles({ home, fs: nodeFsAdapter, path: nodePathAdapter })).toEqual([]);
  });

  it('handles MOZ_PROFILE_DIR roots and direct profile directories while ignoring unsafe paths', () => {
    const base = makeTempDir();
    const customRoot = nodePath.join(base, 'custom-root');
    writeFile(
      nodePath.join(customRoot, 'profiles.ini'),
      ['[Profile0]', 'Name=custom', 'IsRelative=1', 'Path=custom.default', 'Default=1'].join('\n'),
    );
    const home = nodePath.join(base, 'empty-home');
    nodeFs.mkdirSync(home, { recursive: true });
    expect(
      findFirefoxProfiles({
        home,
        env: { MOZ_PROFILE_DIR: customRoot },
        fs: nodeFsAdapter,
        path: nodePathAdapter,
      }),
    ).toEqual([
      {
        id: 'Profile0',
        name: 'custom',
        path: nodePath.join(customRoot, 'custom.default'),
        isDefault: true,
        root: customRoot,
      },
    ]);

    const directProfile = nodePath.join(base, 'direct-profile');
    nodeFs.mkdirSync(directProfile, { recursive: true });
    expect(
      findFirefoxProfiles({
        home,
        env: { MOZ_PROFILE_DIR: directProfile },
        fs: nodeFsAdapter,
        path: nodePathAdapter,
      }),
    ).toEqual([
      {
        id: 'direct-profile',
        name: 'direct-profile',
        path: directProfile,
        isDefault: true,
        root: base,
      },
    ]);

    expect(
      findFirefoxProfiles({
        home,
        env: { MOZ_PROFILE_DIR: '../unsafe-profile' },
        fs: nodeFsAdapter,
        path: nodePathAdapter,
      }),
    ).toEqual([]);
  });
});

describe('readFirefoxHistory', () => {
  it('reads http, https and file rows from a sqlite snapshot in descending visit order', () => {
    const profile = makeTempDir();
    createSqlite(
      nodePath.join(profile, 'places.sqlite'),
      [
        'CREATE TABLE moz_places (',
        '  id INTEGER PRIMARY KEY,',
        '  url TEXT NOT NULL,',
        '  title TEXT,',
        '  visit_count INTEGER NOT NULL,',
        '  last_visit_date INTEGER',
        ');',
        'INSERT INTO moz_places (url, title, visit_count, last_visit_date) VALUES',
        "  ('https://example.com/newest', 'Newest', 5, 1700000002000000),",
        "  ('http://example.com/plain', NULL, 2, 1700000001000000),",
        "  ('file:///home/user/doc.html', 'Local', 1, 1700000000000000),",
        "  ('ftp://example.com/file', 'FTP', 9, 1700000003000000),",
        "  ('moz-extension://abc/page.html', 'Extension', 1, 1700000004000000),",
        "  ('httpfoo://example.com/odd', 'Odd', 1, 1700000005000000),",
        "  ('https://unvisited.example/', 'Bookmark only', 0, NULL),",
        "  ('https://nodate.example/', 'No date', 2, NULL),",
        "  ('https://zerodate.example/', 'Zero date', 1, 0);",
      ].join('\n'),
    );

    const result = readFirefoxHistory(profile, pythonRunner);
    if (!result.ok) throw new Error(result.error);
    expect(result.records).toEqual([
      {
        url: 'https://example.com/newest',
        title: 'Newest',
        visitCount: 5,
        lastVisitAt: 1700000002000,
      },
      {
        url: 'http://example.com/plain',
        title: '',
        visitCount: 2,
        lastVisitAt: 1700000001000,
      },
      {
        url: 'file:///home/user/doc.html',
        title: 'Local',
        visitCount: 1,
        lastVisitAt: 1700000000000,
      },
    ]);
    const limited = readFirefoxHistory(profile, pythonRunner, { limit: 2 });
    if (!limited.ok) throw new Error(limited.error);
    expect(limited.records).toHaveLength(2);
  });

  it('returns a failure result for missing or corrupt databases', () => {
    const empty = makeTempDir();
    const missing = readFirefoxHistory(empty, pythonRunner);
    expect(missing).toMatchObject({ ok: false });
    if (missing.ok) throw new Error('expected missing places.sqlite to fail');
    expect(missing.error).toContain('missing-places-db');

    const corrupt = makeTempDir();
    writeFile(nodePath.join(corrupt, 'places.sqlite'), 'not a sqlite database');
    const broken = readFirefoxHistory(corrupt, pythonRunner);
    expect(broken).toMatchObject({ ok: false });
    if (broken.ok) throw new Error('expected corrupt places.sqlite to fail');
    expect(broken.error).toContain('sqlite-error');
  });
});

describe('readFirefoxBookmarks', () => {
  it('walks parent chains into folder paths and skips empty urls', () => {
    const profile = makeTempDir();
    createSqlite(
      nodePath.join(profile, 'places.sqlite'),
      [
        'CREATE TABLE moz_places (',
        '  id INTEGER PRIMARY KEY,',
        '  url TEXT NOT NULL,',
        '  title TEXT',
        ');',
        'CREATE TABLE moz_bookmarks (',
        '  id INTEGER PRIMARY KEY,',
        '  type INTEGER NOT NULL,',
        '  fk INTEGER,',
        '  parent INTEGER NOT NULL,',
        '  title TEXT,',
        '  dateAdded INTEGER NOT NULL,',
        '  lastModified INTEGER NOT NULL',
        ');',
        'INSERT INTO moz_places (id, url, title) VALUES',
        "  (1, 'https://example.com/work', 'Example Work'),",
        "  (2, '', 'Empty URL page');",
        'INSERT INTO moz_bookmarks (id, type, fk, parent, title, dateAdded, lastModified) VALUES',
        "  (1, 2, NULL, 0, 'root', 0, 0),",
        "  (2, 2, NULL, 1, 'Bookmarks Toolbar', 0, 0),",
        "  (3, 2, NULL, 1, 'Bookmarks Menu', 0, 0),",
        "  (10, 2, NULL, 2, 'Work', 0, 0),",
        "  (11, 1, 1, 10, 'Work Link', 1700000000000000, 1700000005000000),",
        "  (12, 1, 2, 2, 'Empty', 1700000000000000, 1700000005000000),",
        '  (13, 1, 1, 2, NULL, 1700000001000000, 1700000006000000),',
        "  (20, 2, NULL, 3, 'Deeper', 0, 0),",
        "  (21, 2, NULL, 20, 'Sub', 0, 0),",
        "  (22, 1, 1, 21, 'Deep Link', 1700000002000000, 1700000007000000),",
        '  (30, 2, NULL, 1, NULL, 0, 0),',
        "  (31, 1, 1, 30, 'Rootless', 1700000003000000, 1700000008000000);",
      ].join('\n'),
    );

    const result = readFirefoxBookmarks(profile, pythonRunner);
    if (!result.ok) throw new Error(result.error);
    expect(result.records).toEqual([
      {
        title: 'Work Link',
        url: 'https://example.com/work',
        folderPath: ['Bookmarks Toolbar', 'Work'],
        addedAt: 1700000000000,
        updatedAt: 1700000005000,
      },
      {
        title: 'Example Work',
        url: 'https://example.com/work',
        folderPath: ['Bookmarks Toolbar'],
        addedAt: 1700000001000,
        updatedAt: 1700000006000,
      },
      {
        title: 'Deep Link',
        url: 'https://example.com/work',
        folderPath: ['Bookmarks Menu', 'Deeper', 'Sub'],
        addedAt: 1700000002000,
        updatedAt: 1700000007000,
      },
      {
        title: 'Rootless',
        url: 'https://example.com/work',
        folderPath: [],
        addedAt: 1700000003000,
        updatedAt: 1700000008000,
      },
    ]);
  });

  it('fails cleanly when the database is missing or moz_bookmarks is absent', () => {
    const empty = makeTempDir();
    const missing = readFirefoxBookmarks(empty, pythonRunner);
    expect(missing).toMatchObject({ ok: false });
    if (missing.ok) throw new Error('expected missing database to fail');
    expect(missing.error).toContain('missing-places-db');

    const noTable = makeTempDir();
    createSqlite(nodePath.join(noTable, 'places.sqlite'), 'CREATE TABLE something (id INTEGER);');
    const failed = readFirefoxBookmarks(noTable, pythonRunner);
    expect(failed).toMatchObject({ ok: false });
    if (failed.ok) throw new Error('expected missing moz_bookmarks to fail');
    expect(failed.error).toContain('sqlite-error');
  });
});

describe('readFirefoxLogins', () => {
  it('parses decrypted-looking records through the injected runner', () => {
    const calls: Array<{ script: string; args: string[] }> = [];
    const runner: FirefoxRunner = (script, args) => {
      calls.push({ script, args });
      return {
        status: 0,
        stdout: JSON.stringify({
          ok: true,
          records: [
            {
              origin: 'https://example.com',
              username: 'alice',
              password: 's3cret',
              formSubmitURL: 'https://example.com/login',
              httpRealm: null,
            },
            { origin: '', username: 'skip', password: 'x' },
            { origin: 'https://other.test', username: 'bob' },
          ],
        }),
        stderr: '',
      };
    };
    const result = readFirefoxLogins('/tmp/fake-profile', runner);
    expect(calls).toEqual([{ script: FIREFOX_LOGINS_SCRIPT, args: ['/tmp/fake-profile'] }]);
    expect(result).toEqual({
      ok: true,
      records: [
        {
          origin: 'https://example.com',
          username: 'alice',
          password: 's3cret',
          formSubmitURL: 'https://example.com/login',
          httpRealm: null,
        },
      ],
    });
  });

  it('surfaces master password errors and runner failures as result values', () => {
    const masterPassword = readFirefoxLogins('/tmp/fake-profile', () => ({
      status: 0,
      stdout: JSON.stringify({ ok: false, error: 'master-password-required' }),
      stderr: '',
    }));
    expect(masterPassword).toEqual({ ok: false, error: 'master-password-required' });

    const exited = readFirefoxLogins('/tmp/fake-profile', () => ({
      status: 1,
      stdout: '',
      stderr: 'libnss3 missing\nsecond line',
    }));
    expect(exited).toMatchObject({ ok: false });
    if (exited.ok) throw new Error('expected non-zero runner status to fail');
    expect(exited.error).toContain('status 1');
    expect(exited.error).toContain('libnss3 missing');

    const thrown = readFirefoxLogins('/tmp/fake-profile', () => {
      throw new Error('spawn failed');
    });
    expect(thrown).toMatchObject({ ok: false });
    if (thrown.ok) throw new Error('expected runner exception to be captured');
    expect(thrown.error).toContain('spawn failed');

    const invalidJson = readFirefoxLogins('/tmp/fake-profile', () => ({
      status: 0,
      stdout: 'not json',
      stderr: '',
    }));
    expect(invalidJson).toMatchObject({ ok: false });
    if (invalidJson.ok) throw new Error('expected invalid JSON to fail');
    expect(invalidJson.error).toContain('invalid JSON');
  });

  it('reports missing key4.db or logins.json from the real Python script', () => {
    const empty = makeTempDir();
    const missingKey = readFirefoxLogins(empty, pythonRunner);
    expect(missingKey).toEqual({ ok: false, error: 'missing-key4-db' });

    const missingLogins = makeTempDir();
    writeFile(nodePath.join(missingLogins, 'key4.db'), 'not a real key database');
    expect(readFirefoxLogins(missingLogins, pythonRunner)).toEqual({
      ok: false,
      error: 'missing-logins-json',
    });

    const invalidJson = makeTempDir();
    writeFile(nodePath.join(invalidJson, 'key4.db'), 'not a real key database');
    writeFile(nodePath.join(invalidJson, 'logins.json'), '{broken');
    expect(readFirefoxLogins(invalidJson, pythonRunner)).toEqual({
      ok: false,
      error: 'invalid-logins-json',
    });
  });

  it('keeps every exported Python script syntactically valid', () => {
    expect(FIREFOX_HISTORY_SCRIPT).toContain('moz_places');
    expect(FIREFOX_HISTORY_SCRIPT).toContain('p.last_visit_date > 0');
    expect(FIREFOX_BOOKMARKS_SCRIPT).toContain('moz_bookmarks');
    expect(FIREFOX_LOGINS_SCRIPT).toContain('PK11SDR_Decrypt');
    expect(FIREFOX_LOGINS_SCRIPT).toContain('encryptedUsername');
    expect(FIREFOX_LOGINS_SCRIPT).toContain('encryptedPassword');
    expect(FIREFOX_LOGINS_SCRIPT).toContain('load_bundled_nss');
    compilePython(FIREFOX_HISTORY_SCRIPT);
    compilePython(FIREFOX_BOOKMARKS_SCRIPT);
    compilePython(FIREFOX_LOGINS_SCRIPT);
  });
});
