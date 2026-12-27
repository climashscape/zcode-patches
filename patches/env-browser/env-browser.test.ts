import * as nodeCrypto from 'node:crypto';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';

import { describe, expect, it } from 'vitest';

import {
  BookmarkError,
  DEFAULT_SCRYPT_PARAMS,
  HistoryStore,
  addBookmark,
  addEntry,
  addFolder,
  base64ToBytes,
  buildCdpInjection,
  buildInlineInjectionHtml,
  buildPageInjection,
  bytesToBase64,
  cdpRunMode,
  createBookmarkRoot,
  createNodeVaultCrypto,
  createVaultStore,
  exportPlain,
  findBookmarkNode,
  flattenBookmarks,
  importFirefoxBookmarks,
  importFirefoxHistory,
  importFirefoxPasswords,
  importPlain,
  matchUrl,
  mergeImported,
  moveBookmarkNode,
  normalizePasswordOrigin,
  openVault,
  parseBookmarks,
  parseHistory,
  parseMatchPattern,
  parseNetscapeBookmarks,
  pruneHistory,
  recordVisit,
  removeBookmarkNode,
  removeEntry,
  removeHistory,
  sealVault,
  searchBookmarks,
  searchEntries,
  searchHistory,
  selectPageEntries,
  serializeBookmarks,
  serializeHistory,
  serializeNetscapeBookmarks,
  sortBookmarks,
  updateBookmarkNode,
  updateEntry,
  validatePasswordEntries,
  type CapabilityManifest,
  type FirefoxHistoryRecord,
  type FirefoxPasswordRecord,
  type HistoryEntry,
  type PageInjection,
  type PasswordEntry,
  type VaultBlob,
  type VaultFs,
} from './lib/index.js';

function captureError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected function to throw');
}

function expectCode(fn: () => unknown, code: string): void {
  const error = captureError(fn);
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({ code });
}

describe('bookmarks', () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>My Bookmarks</TITLE>
<H1>My Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000100">Work &amp; Dev</H3>
    <DL><p>
        <DT><A HREF="https://example.com/a?x=1&amp;y=2" ADD_DATE="1700000010">A &amp; B &lt;tag&gt; &quot;q&quot; &#20013;&#x6587;</A>
        <DT><H3 ADD_DATE="1700000020">Nested</H3>
        <DL><p>
            <DT><A HREF="https://nested.example/&#39;path&#39;" ADD_DATE="1700000030">Nested Bookmark</A>
        </DL><p>
    </DL><p>
    <DT><A HREF="https://root.example/" ADD_DATE="1700000040">Root Item</A>
</DL><p>
`;

  it('parses nested Netscape HTML with entities and timestamps', () => {
    const now = 1700000000000;
    const tree = parseNetscapeBookmarks(html, { now });
    expect(tree.title).toBe('My Bookmarks');
    expect(tree.children).toHaveLength(2);
    const folder = tree.children[0];
    expect(folder?.kind).toBe('folder');
    if (!folder || folder.kind !== 'folder') throw new Error('expected folder');
    expect(folder.title).toBe('Work & Dev');
    expect(folder.addedAt).toBe(1700000000000);
    expect(folder.updatedAt).toBe(1700000100000);
    expect(folder.children[0]).toMatchObject({
      kind: 'bookmark',
      title: 'A & B <tag> "q" 中文',
      url: 'https://example.com/a?x=1&y=2',
      addedAt: 1700000010000,
      updatedAt: 1700000010000,
    });
    const nested = folder.children[1];
    expect(nested?.kind).toBe('folder');
    if (!nested || nested.kind !== 'folder') throw new Error('expected nested folder');
    expect(nested.title).toBe('Nested');
    expect(nested.children[0]).toMatchObject({
      title: 'Nested Bookmark',
      url: "https://nested.example/'path'",
    });
    expect(tree.children[1]).toMatchObject({ title: 'Root Item', url: 'https://root.example/' });
    const flat = flattenBookmarks(tree);
    expect(flat.map((entry) => entry.folderPath)).toEqual([['Work & Dev'], ['Work & Dev', 'Nested'], []]);
  });

  it('recovers from malformed tags and unclosed structures', () => {
    const broken = `<div>junk</div>
<DL><p>
  <DT><H3>Unclosed Folder
  <DL><p>
     <DT><A HREF="https://one.example/" ADD_DATE="invalid">One <b>Bold</b>
     <DT><A HREF="https://two.example/">Two</A>
     <DT><A ADD_DATE="1">No Href</A>
  </DL><p>
  <DT><A HREF="https://after.example/">After</A>
</DL><p>
</DL>`;
    const tree = parseNetscapeBookmarks(broken, { now: 1700000000000 });
    expect(tree.children).toHaveLength(2);
    const folder = tree.children[0];
    if (!folder || folder.kind !== 'folder') throw new Error('expected folder');
    expect(folder.title).toBe('Unclosed Folder');
    const flat = flattenBookmarks(tree);
    expect(flat.map((entry) => entry.title)).toEqual(['One Bold', 'Two', 'After']);
    expect(flat[0]?.folderPath).toEqual(['Unclosed Folder']);
    expect(flat[2]?.folderPath).toEqual([]);
  });

  it('round-trips through Netscape HTML without drifting ids or fields', () => {
    const now = 1700000000000;
    const first = parseNetscapeBookmarks(html, { now });
    const exported = serializeNetscapeBookmarks(first);
    expect(exported).toContain('&amp;');
    expect(exported).toContain('&lt;tag&gt;');
    const second = parseNetscapeBookmarks(exported, { now });
    expect(second).toEqual(first);
    expect(serializeNetscapeBookmarks(second)).toBe(exported);
  });

  it('supports add, update, move, remove, search, sorting and JSON validation', () => {
    const now = 1700000000000;
    let tree = createBookmarkRoot({ title: 'Root', now });
    const folderResult = addFolder(tree, tree.id, { title: 'Dev' }, { id: 'folder-dev', now: now + 1000 });
    tree = folderResult.tree;
    expect(folderResult.node).toMatchObject({ kind: 'folder', id: 'folder-dev', title: 'Dev' });
    const first = addBookmark(
      tree,
      'folder-dev',
      { title: 'MDN', url: 'https://developer.mozilla.org/' },
      { id: 'bm-mdn', now: now + 2000 },
    );
    tree = first.tree;
    tree = addBookmark(
      tree,
      'folder-dev',
      { title: 'Zeta', url: 'https://zeta.example/' },
      { id: 'bm-zeta', now: now + 3000 },
    ).tree;
    expectCode(
      () =>
        addBookmark(tree, 'folder-dev', { title: 'Dup', url: 'https://dup.example/' }, { id: 'bm-mdn', now }),
      'duplicate-id',
    );
    tree = updateBookmarkNode(
      tree,
      'bm-mdn',
      { title: 'MDN Updated', url: 'https://developer.mozilla.org/en-US/' },
      { now: now + 4000 },
    );
    expect(findBookmarkNode(tree, 'bm-mdn')).toMatchObject({
      title: 'MDN Updated',
      url: 'https://developer.mozilla.org/en-US/',
      updatedAt: now + 4000,
    });
    expect(tree.updatedAt).toBe(now + 4000);
    tree = moveBookmarkNode(tree, 'bm-zeta', tree.id, 0, { now: now + 5000 });
    expect(tree.children[0]).toMatchObject({ id: 'bm-zeta', updatedAt: now + 5000 });
    expectCode(() => moveBookmarkNode(tree, 'folder-dev', 'folder-dev'), 'invalid-move');
    expectCode(() => moveBookmarkNode(tree, 'bm-mdn', 'bm-zeta'), 'invalid-parent');
    expect(searchBookmarks(tree, 'updated')).toMatchObject([
      { id: 'bm-mdn', url: 'https://developer.mozilla.org/en-US/', folderPath: ['Dev'] },
    ]);
    expect(searchBookmarks(tree, 'dev')).toMatchObject([{ id: 'bm-mdn', folderPath: ['Dev'] }]);
    expect(searchBookmarks(tree, 'example', 1)).toHaveLength(1);

    const sortedInput = createBookmarkRoot({ now });
    let sorted = addBookmark(
      sortedInput,
      sortedInput.id,
      { title: 'zeta', url: 'https://z.example/' },
      { now, id: 'z' },
    ).tree;
    sorted = addBookmark(
      sorted,
      sorted.id,
      { title: 'Alpha', url: 'https://a.example/' },
      { now, id: 'a' },
    ).tree;
    sorted = addFolder(sorted, sorted.id, { title: 'Beta' }, { now, id: 'b' }).tree;
    const sortedByTitle = sortBookmarks(sorted, { by: 'title', foldersFirst: true });
    expect(sortedByTitle.children.map((child) => child.title)).toEqual(['Beta', 'Alpha', 'zeta']);
    const sortedDesc = sortBookmarks(sorted, { by: 'title', descending: true, foldersFirst: false });
    expect(sortedDesc.children.map((child) => child.title)).toEqual(['zeta', 'Beta', 'Alpha']);

    const json = serializeBookmarks(tree);
    expect(parseBookmarks(json)).toEqual(tree);
    const wrongVersion = json.replace('"schemaVersion":1', '"schemaVersion":2');
    expectCode(() => parseBookmarks(wrongVersion), 'invalid-json');
    expectCode(() => parseBookmarks('{not json'), 'invalid-json');
    const duplicate = structuredClone(tree);
    const duplicateFolder = duplicate.children.find((child) => child.kind === 'folder');
    if (duplicateFolder && duplicateFolder.kind === 'folder') duplicateFolder.id = duplicate.id;
    expect(() => serializeBookmarks(duplicate)).toThrow(BookmarkError);

    const removed = removeBookmarkNode(tree, 'folder-dev', { now: now + 6000 });
    expect(removed.removed).toMatchObject({ kind: 'folder', id: 'folder-dev' });
    expect(findBookmarkNode(removed.tree, 'folder-dev')).toBeNull();
    expectCode(() => removeBookmarkNode(tree, 'missing'), 'not-found');
    expectCode(() => removeBookmarkNode(tree, tree.id), 'root-protected');
  });
});

describe('history', () => {
  it('merges visits by url, search sorts by time, and mutations work', () => {
    let entries: HistoryEntry[] = [];
    entries = recordVisit(entries, { url: 'https://a.example/', title: 'A' }, { now: 1000 });
    entries = recordVisit(entries, { url: 'https://b.example/', title: 'B' }, { now: 2000 });
    entries = recordVisit(entries, { url: 'https://a.example/', title: 'A New' }, { now: 3000 });
    expect(entries[0]).toMatchObject({ url: 'https://a.example/', title: 'A New', visitCount: 2 });
    expect(entries[0]?.firstVisitAt).toBe(1000);
    expect(entries[0]?.lastVisitAt).toBe(3000);
    entries = recordVisit(entries, { url: 'https://a.example/', title: 'Older title', visitedAt: 500 });
    expect(entries[0]).toMatchObject({ title: 'A New', visitCount: 3, firstVisitAt: 500, lastVisitAt: 3000 });

    expect(searchHistory(entries, 'new')).toHaveLength(1);
    expect(searchHistory(entries, 'B.EXAMPLE')).toMatchObject([{ url: 'https://b.example/' }]);
    expect(searchHistory(entries, 'example', 1)).toHaveLength(1);
    expect(searchHistory(entries, 'missing')).toEqual([]);

    const withoutB = removeHistory(entries, 'https://b.example/');
    expect(withoutB).toHaveLength(1);
    const aId = entries.find((entry) => entry.url === 'https://a.example/')!.id;
    expect(removeHistory(withoutB, aId)).toEqual([]);
    expect(pruneHistory(entries, 2500).map((entry) => entry.url)).toEqual(['https://a.example/']);
    expect(pruneHistory(entries, 3500)).toEqual([]);
    expectCode(() => recordVisit(entries, { url: '  ' }), 'invalid-url');
  });

  it('merges imported records and validates serialization', () => {
    let entries = recordVisit([], { url: 'https://a.example/', title: 'A', visitedAt: 1000 });
    entries = recordVisit(entries, { url: 'https://b.example/', title: 'B', visitedAt: 2000 });
    entries = recordVisit(entries, { url: 'https://a.example/', title: 'A', visitedAt: 1500 });
    const merged = mergeImported(
      entries,
      [
        { url: 'https://a.example/', title: 'Imported A', visitCount: 2, lastVisitAt: 4000 },
        { url: 'https://c.example/', title: 'C', visitCount: 3, lastVisitAt: 2500 },
        { url: 'https://c.example/', title: 'C2', visitCount: 1, lastVisitAt: 3500 },
      ],
      { now: 9999 },
    );
    expect(merged[0]).toMatchObject({
      url: 'https://a.example/',
      title: 'Imported A',
      visitCount: 4,
      firstVisitAt: 1000,
      lastVisitAt: 4000,
    });
    const c = merged.find((entry) => entry.url === 'https://c.example/');
    expect(c).toMatchObject({ title: 'C2', visitCount: 4, firstVisitAt: 2500, lastVisitAt: 3500 });

    // Import rows without a positive visit timestamp are not visited pages and are skipped.
    const withInvalid = mergeImported(
      entries,
      [
        { url: 'https://zero.example/', title: 'Zero', visitCount: 1, lastVisitAt: 0 },
        { url: 'https://missing.example/', title: 'Missing' },
      ],
      { now: 9999 },
    );
    expect(withInvalid.map((entry) => entry.url)).toEqual(entries.map((entry) => entry.url));

    // Legacy zero-timestamp rows in an old history file are dropped on load.
    const legacy = JSON.stringify({
      schemaVersion: 1,
      entries: [
        {
          id: 'h-legacy',
          url: 'https://old.example/',
          title: 'Old',
          visitCount: 1,
          firstVisitAt: 0,
          lastVisitAt: 0,
        },
        {
          id: 'h-real',
          url: 'https://real.example/',
          title: 'Real',
          visitCount: 1,
          firstVisitAt: 1000,
          lastVisitAt: 1000,
        },
        {
          id: 'h-first-zero',
          url: 'https://first-zero.example/',
          title: 'First Zero',
          visitCount: 2,
          firstVisitAt: 0,
          lastVisitAt: 2000,
        },
      ],
    });
    const parsedLegacy = parseHistory(legacy);
    expect(parsedLegacy.map((entry) => entry.url)).toEqual([
      'https://real.example/',
      'https://first-zero.example/',
    ]);
    expect(parsedLegacy[1]).toMatchObject({ firstVisitAt: 2000, lastVisitAt: 2000 });
    expectCode(
      () =>
        serializeHistory([
          { id: 'z', url: 'https://z.example/', title: '', visitCount: 1, firstVisitAt: 0, lastVisitAt: 0 },
        ]),
      'invalid-entry',
    );

    const json = serializeHistory(entries);
    expect(parseHistory(json)).toEqual(entries);
    expectCode(() => parseHistory('{bad'), 'invalid-json');
    expectCode(
      () =>
        serializeHistory([
          { id: 'x', url: 'https://x.example/', title: '', visitCount: 0, firstVisitAt: 1, lastVisitAt: 2 },
        ]),
      'invalid-entry',
    );
  });

  it('drives a deterministic HistoryStore', () => {
    let clock = 100;
    const store = new HistoryStore([], { now: () => clock });
    const first = store.recordVisit({ url: 'https://s.example/', title: 'S' });
    expect(first).toMatchObject({ visitCount: 1, firstVisitAt: 100, lastVisitAt: 100 });
    clock = 200;
    const second = store.recordVisit({ url: 'https://s.example/', title: 'S2' });
    expect(second).toMatchObject({ visitCount: 2, title: 'S2', lastVisitAt: 200 });
    expect(store.searchHistory('s2')).toHaveLength(1);
    expect(store.removeHistory(first.id)).toBe(true);
    expect(store.removeHistory('missing')).toBe(false);
    clock = 300;
    store.recordVisit({ url: 'https://t.example/', title: 'T' });
    expect(
      store.mergeImported([{ url: 'https://u.example/', title: 'U', visitCount: 2, lastVisitAt: 400 }]),
    ).toBe(1);
    expect(store.pruneHistory(350)).toBe(1);
    const parsed = HistoryStore.parse(store.serialize(), { now: () => clock });
    expect(parsed.snapshot()).toEqual(store.snapshot());
  });
});

describe('password vault', () => {
  const crypto = createNodeVaultCrypto(nodeCrypto);
  const fastKdf = { N: 1024, r: 8, p: 1 };
  const passphrase = 'vault-passphrase-9f3a';
  // Generated per run so no credential-like literal lives in the source.
  const firstPassword = `correct horse battery staple ${globalThis.crypto.randomUUID()}`;
  const secondPassword = `s3cr3t-password-value-${globalThis.crypto.randomUUID()}`;
  const entries: PasswordEntry[] = [
    {
      id: 'e1',
      origin: 'https://vault-secret.example',
      username: 'alice-unique-user-9f3a',
      password: firstPassword,
      notes: 'private note 5e8b',
      createdAt: 1000,
      updatedAt: 2000,
    },
    {
      id: 'e2',
      origin: 'https://bank.example',
      username: 'bob',
      password: secondPassword,
      createdAt: 3000,
      updatedAt: 3000,
    },
  ];

  it('seals and opens with injected crypto, and leaks no plaintext into the blob', () => {
    expect(DEFAULT_SCRYPT_PARAMS).toEqual({ name: 'scrypt', N: 16384, r: 8, p: 1 });
    const blob = sealVault(entries, passphrase, crypto, { kdf: fastKdf });
    const parsed = JSON.parse(blob) as VaultBlob;
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.kdf).toEqual({ name: 'scrypt', ...fastKdf });
    expect(parsed.salt).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(parsed.iv).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(parsed.authTag).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(parsed.verifier).toBeTruthy();
    expect(blob).not.toContain(firstPassword);
    expect(blob).not.toContain('alice-unique-user-9f3a');
    expect(blob).not.toContain('vault-secret.example');
    expect(blob).not.toContain('private note 5e8b');
    expect(Object.keys(parsed).sort()).toEqual(
      ['authTag', 'ciphertext', 'iv', 'kdf', 'salt', 'schemaVersion', 'verifier'].sort(),
    );
    expect(openVault(blob, passphrase, crypto)).toEqual(entries);
    expect(openVault(parsed, passphrase, crypto)).toEqual(entries);
    const defaultBlob = sealVault(entries, passphrase, crypto);
    expect((JSON.parse(defaultBlob) as VaultBlob).kdf).toEqual(DEFAULT_SCRYPT_PARAMS);
    expect(openVault(defaultBlob, passphrase, crypto)).toEqual(entries);
  });

  it('reports structured errors for wrong passphrases, tampering and malformed blobs', () => {
    const blob = sealVault(entries, passphrase, crypto, { kdf: fastKdf });
    const parsed = JSON.parse(blob) as VaultBlob;
    expectCode(() => openVault(blob, 'wrong-passphrase', crypto), 'invalid-passphrase');
    const flipped = (value: string): string => {
      const bytes = base64ToBytes(value);
      bytes[0] = (bytes[0] ?? 0) ^ 0xff;
      return bytesToBase64(bytes);
    };
    expectCode(
      () =>
        openVault(JSON.stringify({ ...parsed, ciphertext: flipped(parsed.ciphertext) }), passphrase, crypto),
      'tampered',
    );
    expectCode(
      () => openVault(JSON.stringify({ ...parsed, authTag: flipped(parsed.authTag) }), passphrase, crypto),
      'tampered',
    );
    expectCode(() => openVault('{bad json', passphrase, crypto), 'invalid-format');
    expectCode(
      () => openVault(JSON.stringify({ ...parsed, schemaVersion: 99 }), passphrase, crypto),
      'unsupported-schema',
    );
    expectCode(
      () =>
        openVault(JSON.stringify({ ...parsed, kdf: { ...parsed.kdf, name: 'pbkdf2' } }), passphrase, crypto),
      'unsupported-kdf',
    );
  });

  it('supports entry CRUD, safe search, plaintext export and validation', () => {
    let list: PasswordEntry[] = [];
    list = addEntry(
      list,
      { origin: 'https://Example.com/login', username: 'alice', password: 'pw1', notes: 'work' },
      { now: 1000 },
    );
    expect(list[0]).toMatchObject({ origin: 'https://example.com', username: 'alice', createdAt: 1000 });
    list = addEntry(
      list,
      { id: 'custom', origin: 'https://other.example', username: 'bob', password: 'pw2', notes: 'temp' },
      { now: 2000 },
    );
    expectCode(
      () =>
        addEntry(
          list,
          { id: 'custom', origin: 'https://dup.example', username: 'x', password: 'y' },
          { now: 2000 },
        ),
      'duplicate-entry',
    );
    const firstId = list[0]!.id;
    list = updateEntry(list, firstId, { password: 'pw3', notes: 'updated note' }, { now: 3000 });
    expect(list[0]).toMatchObject({
      password: 'pw3',
      notes: 'updated note',
      createdAt: 1000,
      updatedAt: 3000,
    });
    list = updateEntry(list, 'custom', { notes: null }, { now: 2500 });
    const custom = list.find((entry) => entry.id === 'custom')!;
    expect('notes' in custom).toBe(false);
    expect(custom.updatedAt).toBe(2500);
    expectCode(() => updateEntry(list, 'missing', { username: 'x' }), 'not-found');

    expect(searchEntries(list, 'Example.COM')).toMatchObject([{ username: 'alice' }]);
    expect(searchEntries(list, 'pw3')).toEqual([]);
    expect(searchEntries(list, 'pw3', { includePassword: true })).toHaveLength(1);
    expect(searchEntries(list, 'updated')).toHaveLength(1);
    expect(searchEntries(list, '', { origin: 'https://other.example' })).toEqual([custom]);
    expect(searchEntries(list, '', { limit: 1 })).toHaveLength(1);

    list = removeEntry(list, 'custom');
    expect(list.map((entry) => entry.id)).not.toContain('custom');
    const plain = exportPlain(list);
    expect(plain).toContain('pw3');
    expect(importPlain(plain)).toEqual(list);
    expectCode(() => importPlain('{bad'), 'invalid-format');
    expectCode(() => validatePasswordEntries('nope'), 'invalid-entry');
    expect(normalizePasswordOrigin('https://Example.com/login')).toBe('https://example.com');
  });

  it('persists encrypted blobs through an injected fs store', () => {
    const files = new Map<string, string>();
    const fs: VaultFs = {
      existsSync: (path) => files.has(path),
      readFileSync(path) {
        const value = files.get(path);
        if (value === undefined) {
          const error = new Error(`ENOENT: ${path}`) as Error & { code?: string };
          error.code = 'ENOENT';
          throw error;
        }
        return value;
      },
      writeFileSync(path, data) {
        files.set(path, data);
      },
      renameSync(oldPath, newPath) {
        const value = files.get(oldPath);
        if (value === undefined) throw new Error('ENOENT');
        files.set(newPath, value);
        files.delete(oldPath);
      },
      unlinkSync(path) {
        files.delete(path);
      },
    };
    const vaultPath = '/home/test/vault.json';
    const store = createVaultStore({ fs, path: vaultPath, crypto, kdf: fastKdf });
    expect(store.exists()).toBe(false);
    expect(store.readBlob()).toBeNull();
    expectCode(() => store.load(passphrase), 'io-error');
    const blob = store.save(entries, passphrase);
    expect(store.exists()).toBe(true);
    expect(files.get(vaultPath)).toBe(blob);
    expect(files.has(`${vaultPath}.tmp`)).toBe(false);
    expect(blob).not.toContain(firstPassword);
    expect(store.load(passphrase)).toEqual(entries);
    expectCode(() => store.load('wrong-passphrase'), 'invalid-passphrase');
  });
});

describe('firefox import', () => {
  it('flattens bookmark paths from Netscape HTML', () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<H1>Firefox</H1>
<DL><p>
<DT><H3 ADD_DATE="1700000000">Bookmarks Menu</H3>
<DL><p>
<DT><H3 ADD_DATE="1700000001">Reading</H3>
<DL><p>
<DT><A HREF="https://ff.example/one?a=1&amp;b=2" ADD_DATE="1700000002">One &amp; Only</A>
</DL><p>
<DT><A HREF="https://ff.example/two" ADD_DATE="1700000003">Two</A>
</DL><p>
</DL><p>`;
    const imported = importFirefoxBookmarks(html, { now: 1700000000000 });
    expect(imported).toHaveLength(2);
    expect(imported[0]).toMatchObject({
      title: 'One & Only',
      url: 'https://ff.example/one?a=1&b=2',
      folderPath: ['Bookmarks Menu', 'Reading'],
      addedAt: 1700000002000,
    });
    expect(imported[1]?.folderPath).toEqual(['Bookmarks Menu']);
  });

  it('dedupes decrypted Firefox login records and creates vault entries', () => {
    const records: FirefoxPasswordRecord[] = [
      { origin: 'https://Example.com/login', username: 'alice', password: 'old' },
      { origin: 'https://example.com', username: 'alice', password: 'new' },
      { origin: 'https://example.com', username: 'bob', password: 'bobpw' },
      { origin: 'https://example.com', username: 'alice', password: 'latest' },
      { origin: '', username: 'ignored', password: 'x' },
    ];
    const imported = importFirefoxPasswords(records, { now: 5000 });
    expect(imported).toHaveLength(2);
    const alice = imported.find((entry) => entry.username === 'alice');
    const bob = imported.find((entry) => entry.username === 'bob');
    expect(alice).toMatchObject({
      origin: 'https://example.com',
      password: 'latest',
      createdAt: 5000,
      updatedAt: 5000,
    });
    expect(bob).toMatchObject({ origin: 'https://example.com', password: 'bobpw' });
  });

  it('converts and dedupes extracted Firefox history rows', () => {
    const records: FirefoxHistoryRecord[] = [
      { url: 'https://a.example/', title: 'A old', visitCount: 2, lastVisitAt: 1000 },
      { url: 'https://a.example/', title: 'A new', visitCount: 5, lastVisitAt: 3000 },
      { url: 'https://b.example/', title: 'B', visitCount: 1, lastVisitAt: 2000 },
      { url: '', title: 'bad', visitCount: 1, lastVisitAt: 1 },
      { url: 'https://bad.example/', title: 'bad', visitCount: 1, lastVisitAt: -1 },
      { url: 'https://zero.example/', title: 'zero', visitCount: 1, lastVisitAt: 0 },
      { url: 'https://none.example/', title: 'none', visitCount: 1 } as unknown as FirefoxHistoryRecord,
    ];
    const imported = importFirefoxHistory(records);
    expect(imported).toHaveLength(2);
    expect(imported[0]).toMatchObject({
      url: 'https://a.example/',
      title: 'A new',
      visitCount: 5,
      firstVisitAt: 1000,
      lastVisitAt: 3000,
    });
    expect(imported[1]).toMatchObject({ url: 'https://b.example/', visitCount: 1, lastVisitAt: 2000 });
  });
});

describe('capability runtime', () => {
  const manifest: CapabilityManifest = {
    id: 'demo-ext',
    entries: [
      {
        id: 'match-example',
        matches: '*://*.example.com/path*',
        excludeMatches: 'https://skip.example.com/*',
        runAt: 'document_start',
        world: 'isolated',
      },
      { id: 'main-script', matches: 'https://example.com/*', runAt: 'document-end', world: 'MAIN' },
      { id: 'disabled', matches: '<all_urls>', enabled: false },
      { id: 'all', matches: '<all_urls>', excludeMatches: 'file:///*', runAt: 'document_idle' },
    ],
  };

  it('parses and matches extension-style URL patterns', () => {
    expect(parseMatchPattern('<all_urls>')).toMatchObject({ allUrls: true, scheme: 'all' });
    expect(matchUrl('<all_urls>', 'https://x.test/a')).toBe(true);
    expect(matchUrl('<all_urls>', 'file:///tmp/a')).toBe(true);
    expect(matchUrl('<all_urls>', 'ws://socket.example/')).toBe(true);
    expect(matchUrl('<all_urls>', 'javascript:alert(1)')).toBe(false);
    expect(matchUrl('<all_urls>', 'data:text/plain,hello')).toBe(false);
    expect(matchUrl('*://*.example.com/path*', 'http://example.com/path/x?q=1')).toBe(true);
    expect(matchUrl('*://*.example.com/path*', 'https://sub.example.com/path')).toBe(true);
    expect(matchUrl('*://*.example.com/path*', 'https://badexample.com/path')).toBe(false);
    expect(matchUrl('*://*.example.com/path*', 'https://example.com/other')).toBe(false);
    expect(matchUrl('*://*.example.com/path*', 'ftp://example.com/path')).toBe(false);
    expect(matchUrl('https://example.com/*', 'https://example.com/a/b?x=1')).toBe(true);
    expect(matchUrl('https://example.com/*', 'http://example.com/a')).toBe(false);
    expect(matchUrl('https://example.com/*', 'https://sub.example.com/a')).toBe(false);
    expect(matchUrl('file:///*', 'file:///tmp/a')).toBe(true);
    expect(matchUrl('*://*/*', 'https://anything.example/')).toBe(true);
    expectCode(() => parseMatchPattern('https://example.com'), 'invalid-pattern');
    expectCode(() => parseMatchPattern('chrome://settings/*'), 'invalid-pattern');
    expectCode(() => parseMatchPattern('*://foo*bar.com/*'), 'invalid-pattern');
  });

  it('selects matching enabled entries and applies excludes', () => {
    expect(selectPageEntries(manifest, 'https://example.com/path/a?x=1').map((entry) => entry.id)).toEqual([
      'match-example',
      'main-script',
      'all',
    ]);
    expect(selectPageEntries(manifest, 'https://skip.example.com/path/a').map((entry) => entry.id)).toEqual([
      'all',
    ]);
    expect(selectPageEntries(manifest, 'file:///tmp/a')).toEqual([]);
    expect(selectPageEntries(manifest, 'http://sub.example.com/path').map((entry) => entry.id)).toEqual([
      'match-example',
      'all',
    ]);
  });

  it('wraps page injections with isolated/main markers and a GM-style bridge', async () => {
    const entry = manifest.entries[0]!;
    const source = 'window.__ranCapability = cap.id; window.__capRef = cap;';
    const injection = buildPageInjection(manifest, entry, source, '.x { color: red; }', {
      token: 'grant-token',
    });
    expect(injection).toMatchObject({
      capabilityId: 'match-example',
      manifestId: 'demo-ext',
      marker: 'env-browser:demo-ext:match-example',
      world: 'isolated',
      mainWorld: false,
      runAt: 'document_start',
      css: '.x { color: red; }',
    });
    expect(injection.javascript).toContain('world=isolated');
    expect(injection.javascript).toContain('env-browser capability=env-browser:demo-ext:match-example');

    interface HostRequest {
      token: string | null;
      capabilityId: string;
      manifestId: string | null;
      entryId: string;
      channel: string;
      payload: Record<string, unknown>;
    }
    interface CapabilityBridge {
      id: string;
      manifestId: string | null;
      world: string;
      runAt: string;
      url: string | null;
      storage: {
        get(key: string, callback?: (error: unknown, value: unknown) => void): Promise<unknown> | undefined;
        set(
          key: string,
          value: unknown,
          callback?: (error: unknown, value: unknown) => void,
        ): Promise<unknown> | undefined;
        remove(key: string): Promise<unknown> | undefined;
        keys(): Promise<unknown> | undefined;
        clear(): Promise<unknown> | undefined;
      };
      notify(message: unknown, options?: unknown): Promise<unknown> | undefined;
      sendMessage(message: unknown, options?: unknown): Promise<unknown> | undefined;
      openExternal(url: unknown, callback?: unknown): Promise<unknown> | undefined;
    }
    const calls: HostRequest[] = [];
    const subscriptions: Array<{ token: unknown; event: string; listener: (payload: unknown) => void }> = [];
    const sandbox: Record<string, unknown> = {
      window: {},
      __envCapHost: {
        request(request: HostRequest): unknown {
          calls.push(request);
          if (request.channel === 'storage.get') return { theme: 'dark' };
          if (request.channel === 'assets.source') {
            return { path: 'pages/x.js', source: 'globalThis.__loadedCap = cap.id;' };
          }
          return true;
        },
        subscribe(token: unknown, event: string, listener: (payload: unknown) => void): () => void {
          const entry = { token, event, listener };
          subscriptions.push(entry);
          return () => {
            const index = subscriptions.indexOf(entry);
            if (index >= 0) subscriptions.splice(index, 1);
          };
        },
      },
    };
    const context = vm.createContext(sandbox);
    new vm.Script(injection.javascript).runInContext(context);
    new vm.Script(injection.javascript).runInContext(context);
    const win = sandbox.window as {
      __envCapability?: unknown;
      __ranCapability?: string;
      __capRef?: CapabilityBridge;
    };
    expect(win.__ranCapability).toBe('match-example');
    expect(win.__envCapability).toBeUndefined();
    const cap = win.__capRef!;
    expect(cap).toBeDefined();
    expect(cap).toMatchObject({
      id: 'match-example',
      manifestId: 'demo-ext',
      world: 'isolated',
      runAt: 'document_start',
      url: null,
    });
    await expect(cap.storage.get('theme')).resolves.toEqual({ theme: 'dark' });
    expect(calls[0]).toEqual({
      token: 'grant-token',
      capabilityId: 'match-example',
      manifestId: 'demo-ext',
      entryId: 'match-example',
      channel: 'storage.get',
      payload: { key: 'theme' },
    });
    const callbackResult = await new Promise<{ error: unknown; value: unknown }>((resolve) => {
      void cap.storage.set('theme', 'light', (error, value) => resolve({ error, value }));
    });
    expect(callbackResult).toEqual({ error: null, value: true });
    await expect(cap.notify('hello')).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({ channel: 'notify', payload: { message: 'hello', options: null } });
    await expect(cap.sendMessage({ ping: 1 }, { timeout: 10 })).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({
      channel: 'sendMessage',
      payload: { message: { ping: 1 }, options: { timeout: 10 } },
    });
    await expect(cap.openExternal('baiduyunguanjia://evoked-sharelink/?param=x')).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({
      channel: 'openExternal',
      payload: { url: 'baiduyunguanjia://evoked-sharelink/?param=x' },
    });
    expect(injection.javascript).toContain('globalThis.__envCapHost');
    expect(injection.javascript).not.toContain('__envBrowserHost');

    // Anchors, settings, secrets, net, AI, theme and UI channels all go through the same request path.
    const extended = cap as unknown as Record<
      string,
      {
        (arg: unknown, callback?: unknown): Promise<unknown> | undefined;
      }
    >;
    await expect(
      (extended.settings as unknown as { get(key: string): Promise<unknown> }).get('mode'),
    ).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({ channel: 'settings.get', payload: { key: 'mode' } });
    await expect(
      (extended.secrets as unknown as { isSet(key: string): Promise<unknown> }).isSet('apiKey'),
    ).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({ channel: 'secrets.isSet', payload: { key: 'apiKey' } });
    await expect((extended.theme as unknown as { get(): Promise<unknown> }).get()).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({ channel: 'theme.get', payload: {} });
    await expect(
      (
        extended.net as unknown as {
          request(options: Record<string, unknown>): Promise<unknown>;
        }
      ).request({ url: 'https://api.example.com/x' }),
    ).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({
      channel: 'net.request',
      payload: { url: 'https://api.example.com/x' },
    });
    await expect(
      (
        extended.ai as unknown as {
          complete(options: Record<string, unknown>): Promise<unknown>;
        }
      ).complete({ messages: [{ role: 'user', content: 'hi' }] }),
    ).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({ channel: 'ai.complete' });
    await expect(
      (
        extended.ui as unknown as {
          setState(state: Record<string, unknown>): Promise<unknown>;
        }
      ).setState({ buttonId: 'toggle', state: { active: true } }),
    ).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({
      channel: 'ui.setState',
      payload: { buttonId: 'toggle', state: { active: true } },
    });
    await expect(
      (
        extended.assets as unknown as {
          url(path: string): Promise<unknown>;
        }
      ).url('pages/x.js'),
    ).resolves.toBe(true);
    expect(calls.at(-1)).toMatchObject({ channel: 'assets.url', payload: { path: 'pages/x.js' } });
    await (extended.assets as unknown as { load(path: string): Promise<unknown> }).load('pages/x.js');
    expect(calls.at(-1)).toMatchObject({ channel: 'assets.source', payload: { path: 'pages/x.js' } });
    expect(sandbox.__loadedCap).toBe('match-example');

    // Event push: subscriptions are scoped to the grant token and the event name.
    const received: unknown[] = [];
    const unsubscribe = (
      cap as unknown as {
        storage: { onChanged(callback: (payload: unknown) => void): () => void };
      }
    ).storage.onChanged((payload) => received.push(payload));
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0]).toMatchObject({ token: 'grant-token', event: 'storage' });
    subscriptions[0]!.listener({ key: 'a', oldValue: null, newValue: 1 });
    expect(received).toEqual([{ key: 'a', oldValue: null, newValue: 1 }]);
    unsubscribe();
    expect(subscriptions).toHaveLength(0);
    expect(sandbox.__runCount).toBeUndefined();

    // The idempotence guard sets a per-world marker and returns before the body on a second run.
    const guardCheck = injection.javascript.indexOf(
      'if (__markers["env-browser:demo-ext:match-example"]) return;',
    );
    const guardSet = injection.javascript.indexOf('__markers["env-browser:demo-ext:match-example"] = true;');
    expect(guardCheck).toBeGreaterThan(0);
    expect(guardSet).toBeGreaterThan(guardCheck);
    expect(injection.javascript).toContain(
      'globalThis.__zcodeCapabilityMarkers = globalThis.__zcodeCapabilityMarkers || {}',
    );

    const based = buildPageInjection(manifest, entry, source, '', {
      token: 'grant-token',
      assetBase: 'zcode-cap://cap/demo-ext/1.0.0/',
    });
    expect(based.javascript).toContain('"assetBase":"zcode-cap://cap/demo-ext/1.0.0/"');
    expect(based.javascript).toContain('"host":"__envCapHost"');

    const main = buildPageInjection(manifest, manifest.entries[1]!, 'var mainValue = 1;');
    expect(main).toMatchObject({ world: 'main', mainWorld: true, runAt: 'document_end' });
    expect(main.javascript).toContain('world=main');
    expect(main.javascript).toContain('"world":"main"');
    expect(main.javascript).toContain('globalThis.__envBrowserHost');
    expect(() => new vm.Script(main.javascript)).not.toThrow();

    const noHostSandbox: Record<string, unknown> = { window: {} };
    new vm.Script(injection.javascript).runInContext(vm.createContext(noHostSandbox));
    const noHostCap = (noHostSandbox.window as { __capRef?: CapabilityBridge }).__capRef!;
    const failure = await Promise.resolve(noHostCap.storage.get('x')).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: 'ENV_BRIDGE_UNAVAILABLE' });
  });

  it('builds inline HTML only when closing tags are safely rejected', () => {
    const source = 'var ok = 1;';
    const injection: PageInjection = buildPageInjection(
      manifest,
      manifest.entries[0]!,
      source,
      '.x { color: red; }',
    );
    const html = buildInlineInjectionHtml(injection);
    expect(html).toContain('<style data-env-browser-capability="env-browser:demo-ext:match-example"');
    expect(html).toContain('<script data-env-browser-capability="env-browser:demo-ext:match-example"');
    expect(html).toContain('data-env-browser-world="isolated"');
    const unsafeScript = buildPageInjection(manifest, manifest.entries[0]!, 'var x = "</script>";');
    expectCode(() => buildInlineInjectionHtml(unsafeScript), 'unsafe-inline-content');
    const unsafeCss = buildPageInjection(
      manifest,
      manifest.entries[0]!,
      source,
      'body { content: "</style>"; }',
    );
    expectCode(() => buildInlineInjectionHtml(unsafeCss), 'unsafe-inline-content');
    expectCode(
      () => buildPageInjection({ ...manifest, id: 'bad id' }, manifest.entries[0]!, source),
      'invalid-id',
    );
  });

  it('builds CDP injection entries with start/idle/end modes and escaped CSS', () => {
    const entry = manifest.entries[0]!;
    const url = 'https://example.com/path/a';
    const scripts = buildCdpInjection(entry, url, {
      sourceCode: 'globalThis.__cdpCapability = cap.id;',
      cssText: '.a { content: "</style>"; }',
    });
    expect(scripts).toHaveLength(2);
    expect(Object.keys(scripts[0]!)).toEqual(['source', 'worldName']);
    expect(Object.keys(scripts[1]!)).toEqual(['source', 'worldName']);
    expect(scripts[0]?.worldName).toBe('env-browser:match-example');
    expect(scripts[1]?.worldName).toBe('env-browser:match-example');
    expect(scripts[0]?.source).not.toContain('</style>');
    expect(scripts[0]?.source).toContain('\\u003c/style');
    expect(scripts[1]?.source).toContain('world=isolated');
    expect(scripts[1]?.source).toContain('runAt=document_start');
    expect(scripts[1]?.source).toContain(url);
    expect(scripts[1]?.source).toContain('"url":"https://example.com/path/a"');
    expect(() => new vm.Script(scripts[0]!.source)).not.toThrow();
    expect(() => new vm.Script(scripts[1]!.source)).not.toThrow();

    const main = buildCdpInjection(
      { id: 'main-cap', matches: '<all_urls>', world: 'main', runAt: 'document_idle' },
      'https://example.com/',
      'var mainValue = 1;',
    );
    expect(main).toHaveLength(1);
    expect(main[0]?.worldName).toBeUndefined();
    expect('worldName' in main[0]!).toBe(false);
    expect(main[0]?.source).toContain('world=main');
    expect(main[0]?.source).toContain('"url":"https://example.com/"');
    expect(cdpRunMode('document_start')).toBe('addScriptToEvaluateOnNewDocument');
    expect(cdpRunMode('document-start')).toBe('addScriptToEvaluateOnNewDocument');
    expect(cdpRunMode('document_idle')).toBe('executeJavaScript');
    expect(cdpRunMode('document-end')).toBe('executeJavaScript');
    expectCode(() => buildCdpInjection(entry, 'not a url', 'var x = 1;'), 'invalid-url');
  });
});

describe('module boundaries', () => {
  it('keeps runtime node module imports out of the shared lib', () => {
    const libDir = fileURLToPath(new URL('./lib/', import.meta.url));
    const runtimeNodeImport = /^\s*import\s+(?!type\b)[^;]*from\s+['"]node:/m;
    for (const name of nodeFs.readdirSync(libDir)) {
      if (!name.endsWith('.ts')) continue;
      const source = nodeFs.readFileSync(nodePath.join(libDir, name), 'utf8');
      expect(source, `${name} should not import node modules at runtime`).not.toMatch(runtimeNodeImport);
    }
  });
});
