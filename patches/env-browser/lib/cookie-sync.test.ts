const nodeFs = await import('node:fs');
const pathModule = await import('node:path');
const osModule = await import('node:os');
const existsSync = (path: string): boolean => nodeFs.existsSync(path);
const mkdirSync = (path: string, options?: { recursive?: boolean; mode?: number }): void => {
  nodeFs.mkdirSync(path, options);
};
const mkdtempSync = (prefix: string): string => nodeFs.mkdtempSync(prefix);
const readFileSync = (path: string, encoding: BufferEncoding): string => nodeFs.readFileSync(path, encoding);
const rmSync = (path: string, options?: { recursive?: boolean; force?: boolean }): void => {
  nodeFs.rmSync(path, options);
};
const writeFileSync = (path: string, data: string, options?: { mode?: number }): void => {
  nodeFs.writeFileSync(path, data, options);
};
const tmpdir = (): string => osModule.tmpdir();
const join = (...parts: string[]): string => pathModule.join(...parts);

import { afterEach, describe, expect, it } from 'vitest';

import {
  cookieKey,
  cookieSetDetails,
  installCookieSyncBridge,
  normalizeSyncCookie,
  parseCookieSyncMessage,
  urlMatchesCookieDomains,
  type CookieSyncBridge,
  type CookieSyncFs,
  type SyncCookieStore,
} from './cookie-sync.js';

const syncFs = nodeFs as unknown as CookieSyncFs;

const tempDirs: string[] = [];
const bridges: CookieSyncBridge[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zp-cookie-sync-'));
  tempDirs.push(dir);
  return dir;
}

function makeDirCleanup(): void {
  for (const bridge of bridges.splice(0)) bridge.dispose();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

class FakeCookies implements SyncCookieStore {
  readonly sets: Array<Record<string, unknown>> = [];
  readonly expiredSets: Array<Record<string, unknown>> = [];
  readonly removes: Array<{ url: string; name: string }> = [];
  readonly setAttempts: string[] = [];
  readonly removeAttempts: string[] = [];
  flushed = 0;
  private readonly listeners = new Set<(...args: unknown[]) => void>();
  private readonly stored = new Map<string, Record<string, unknown>>();
  private readonly failures = new Map<string, number>();

  failNext(name: string, times = 1): void {
    this.failures.set(name, (this.failures.get(name) ?? 0) + times);
  }

  private takeFailure(name: string): boolean {
    const left = this.failures.get(name) ?? 0;
    if (left <= 0) return false;
    if (left === 1) this.failures.delete(name);
    else this.failures.set(name, left - 1);
    return true;
  }

  on(event: string, listener: (...args: unknown[]) => void): void {
    if (event === 'changed') this.listeners.add(listener);
  }

  removeListener(event: string, listener: (...args: unknown[]) => void): void {
    if (event === 'changed') this.listeners.delete(listener);
  }

  set(details: Record<string, unknown>): Promise<void> {
    const name = typeof details.name === 'string' ? details.name : '';
    this.setAttempts.push(name);
    if (this.takeFailure(name)) return Promise.reject(new Error('set failed'));
    if (details.expirationDate === 1) {
      this.expiredSets.push(details);
      const parsed = new URL(String(details.url));
      const domain = typeof details.domain === 'string' ? details.domain : parsed.hostname;
      const pathValue = typeof details.path === 'string' ? details.path : '/';
      const key = `${domain}\u0000${pathValue}\u0000${name}`;
      const existing = this.stored.get(key);
      if (!existing) return Promise.resolve();
      this.stored.delete(key);
      this.emitChange({ ...existing }, true, 'expired-overwrite');
      return Promise.resolve();
    }
    this.sets.push(details);
    const cookie: Record<string, unknown> = {
      name: details.name,
      value: details.value,
      domain: details.domain ?? new URL(String(details.url)).hostname,
      path: details.path,
      secure: details.secure,
      httpOnly: details.httpOnly,
      session: details.expirationDate === undefined,
    };
    if (details.expirationDate !== undefined) cookie.expirationDate = details.expirationDate;
    if (details.sameSite !== undefined) cookie.sameSite = details.sameSite;
    const key = `${String(cookie.domain)}\u0000${String(cookie.path)}\u0000${String(cookie.name)}`;
    const existing = this.stored.get(key);
    if (existing) this.emitChange({ ...existing }, true, 'overwrite');
    this.stored.set(key, cookie);
    this.emitChange(cookie, false, existing ? 'inserted-no-change-overwrite' : 'inserted');
    return Promise.resolve();
  }

  remove(url: string, name: string): Promise<void> {
    this.removeAttempts.push(name);
    if (this.takeFailure(name)) return Promise.reject(new Error('remove failed'));
    this.removes.push({ url, name });
    const parsed = new URL(url);
    const host = parsed.hostname;
    let foundKey = '';
    let found: Record<string, unknown> | undefined;
    for (const [key, cookie] of this.stored) {
      const domain = typeof cookie.domain === 'string' ? cookie.domain : '';
      if (cookie.name === name && (domain === host || domain === `.${host}` || host.endsWith(domain))) {
        foundKey = key;
        found = cookie;
        break;
      }
    }
    if (foundKey) this.stored.delete(foundKey);
    this.emitChange(
      found
        ? { ...found, value: '' }
        : {
            name,
            value: '',
            domain: host,
            path: parsed.pathname,
            secure: parsed.protocol === 'https:',
            httpOnly: false,
            session: false,
          },
      true,
    );
    return Promise.resolve();
  }

  flushStore(): Promise<void> {
    this.flushed += 1;
    return Promise.resolve();
  }

  emitChange(cookie: Record<string, unknown>, removed = false, cause = 'explicit'): void {
    for (const listener of [...this.listeners]) {
      listener({}, cookie, cause, removed);
    }
  }
}

async function waitFor(check: () => boolean, timeout = 1500): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('condition not reached');
}

afterEach(makeDirCleanup);

describe('cookie sync helpers', () => {
  it('normalizes cookies, builds set/remove details and matches URL domains', () => {
    const normalized = normalizeSyncCookie({
      name: 'user_session',
      value: 'secret',
      domain: '.github.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      session: false,
      expirationDate: 1900000000,
      sameSite: 'lax',
    });
    expect(normalized).toMatchObject({
      name: 'user_session',
      domain: '.github.com',
      hostOnly: false,
      secure: true,
      httpOnly: true,
      session: false,
      sameSite: 'lax',
      expirationDate: 1900000000,
    });
    expect(normalizeSyncCookie({ name: '', domain: '.github.com' })).toBeNull();
    expect(normalizeSyncCookie({ name: 'x' })).toBeNull();

    expect(cookieSetDetails(normalized!)).toEqual({
      url: 'https://github.com/',
      name: 'user_session',
      value: 'secret',
      domain: '.github.com',
      path: '/',
      secure: true,
      httpOnly: true,
      expirationDate: 1900000000,
      sameSite: 'lax',
    });
    expect(urlMatchesCookieDomains('https://github.com/climashscape', ['.github.com'])).toBe(true);
    expect(urlMatchesCookieDomains('https://api.github.com/repos', ['.github.com'])).toBe(true);
    expect(urlMatchesCookieDomains('https://evilgithub.com/', ['.github.com'])).toBe(false);
    expect(urlMatchesCookieDomains('file:///github.com', ['.github.com'])).toBe(false);
  });

  it('rejects malformed sync messages', () => {
    expect(parseCookieSyncMessage('not json')).toBeNull();
    expect(parseCookieSyncMessage(JSON.stringify({ schemaVersion: 2, version: 1, changes: [] }))).toBeNull();
    expect(parseCookieSyncMessage(JSON.stringify({ schemaVersion: 1, version: 0, changes: [] }))).toBeNull();
    expect(
      parseCookieSyncMessage(
        JSON.stringify({
          schemaVersion: 1,
          version: 1,
          changes: [{ removed: false, cookie: { name: 'x' } }],
        }),
      ),
    ).toEqual({ schemaVersion: 1, version: 1, changes: [] });
  });
});

describe('cookie sync bridge', () => {
  it('forwards local changes through the spool and merges unread batches', async () => {
    const stateDir = tempDir();
    const cookies = new FakeCookies();
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies,
      role: 'standalone',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(bridge);

    cookies.emitChange({
      name: 'a',
      value: '1',
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      session: false,
      expirationDate: 1900000000,
    });
    await waitFor(() => {
      const file = join(stateDir, 'cookie-sync', 'standalone.json');
      return existsSync(file) && parseCookieSyncMessage(readFileSync(file, 'utf8'))?.changes.length === 1;
    });
    bridge.flush();

    cookies.emitChange({
      name: 'b',
      value: '2',
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: false,
      session: false,
      expirationDate: 1900000000,
    });
    await waitFor(() => {
      const message = parseCookieSyncMessage(
        readFileSync(join(stateDir, 'cookie-sync', 'standalone.json'), 'utf8'),
      );
      return message?.changes.length === 2;
    });
    const message = parseCookieSyncMessage(
      readFileSync(join(stateDir, 'cookie-sync', 'standalone.json'), 'utf8'),
    );
    expect(message?.changes.map((item) => item.cookie.name)).toEqual(['a', 'b']);
  });

  it('skips the spool when the peer process is not running', async () => {
    const stateDir = tempDir();
    const cookies = new FakeCookies();
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies,
      role: 'zcode',
      peerRunning: () => false,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(bridge);
    cookies.emitChange({
      name: 'x',
      value: '1',
      domain: 'example.com',
      hostOnly: true,
      path: '/',
      secure: true,
      httpOnly: true,
      session: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(existsSync(join(stateDir, 'cookie-sync', 'zcode.json'))).toBe(false);
  });

  it('retries the local spool write without dropping the pending batch', async () => {
    const stateDir = tempDir();
    const cookies = new FakeCookies();
    let failDrops = 1;
    const failingFs: CookieSyncFs = {
      existsSync: (target) => existsSync(target),
      mkdirSync: (target, options) => mkdirSync(target, options),
      readFileSync: (target, encoding) => readFileSync(target, encoding as BufferEncoding),
      writeFileSync: (target, data, options) => {
        if (failDrops > 0 && target.endsWith('.tmp')) {
          failDrops -= 1;
          throw new Error('disk full');
        }
        writeFileSync(target, data, options);
      },
      renameSync: (from, to) => nodeFs.renameSync(from, to),
      chmodSync: (target, mode) => nodeFs.chmodSync(target, mode),
      rmSync: (target, options) => rmSync(target, options),
    };
    const bridge = installCookieSyncBridge({
      fs: failingFs,
      path: { join },
      stateDir,
      cookies,
      role: 'standalone',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 1_000_000,
    });
    bridges.push(bridge);
    cookies.emitChange({
      name: 'retry',
      value: '1',
      domain: 'example.com',
      hostOnly: true,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    });
    await waitFor(() => {
      const file = join(stateDir, 'cookie-sync', 'standalone.json');
      return (
        existsSync(file) &&
        parseCookieSyncMessage(readFileSync(file, 'utf8'))?.changes[0]?.cookie.name === 'retry'
      );
    }, 1500);
    expect(failDrops).toBe(0);
  });

  it('applies remote cookies and removals without echoing a change back', async () => {
    const stateDir = tempDir();
    const standalone = new FakeCookies();
    const zcode = new FakeCookies();
    const standaloneBridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies: standalone,
      role: 'standalone',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    const zcodeBridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies: zcode,
      role: 'zcode',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(standaloneBridge, zcodeBridge);

    standalone.emitChange({
      name: 'user_session',
      value: 'abc',
      domain: '.github.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      session: false,
      expirationDate: 1900000000,
      sameSite: 'lax',
    });
    await waitFor(() => zcode.sets.length === 1);
    expect(zcode.sets[0]).toMatchObject({
      name: 'user_session',
      value: 'abc',
      domain: '.github.com',
      url: 'https://github.com/',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
    });

    // Wait for the apply-triggered `changed` event to be suppressed and the
    // reverse spool to stay empty.
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(existsSync(join(stateDir, 'cookie-sync', 'zcode.json'))).toBe(false);
    expect(standalone.sets).toHaveLength(0);

    zcode.emitChange(
      {
        name: 'user_session',
        value: '',
        domain: '.github.com',
        hostOnly: false,
        path: '/',
        secure: true,
        httpOnly: true,
        session: false,
        expirationDate: 1900000000,
      },
      true,
    );
    await waitFor(() => standalone.expiredSets.length === 1);
    expect(standalone.expiredSets[0]).toMatchObject({
      name: 'user_session',
      value: '',
      expirationDate: 1,
      url: 'https://github.com/',
      domain: '.github.com',
      path: '/',
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(existsSync(join(stateDir, 'cookie-sync', 'standalone.json'))).toBe(false);
    expect(standalone.sets).toHaveLength(0);
  });

  it('does not echo transient overwrite removals back to the peer', async () => {
    const stateDir = tempDir();
    const standalone = new FakeCookies();
    const zcode = new FakeCookies();
    const standaloneBridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies: standalone,
      role: 'standalone',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    const zcodeBridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies: zcode,
      role: 'zcode',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(standaloneBridge, zcodeBridge);
    const syncDir = join(stateDir, 'cookie-sync');
    mkdirSync(syncDir, { recursive: true });
    const peerSpool = join(syncDir, 'standalone.json');
    const peerClaim = join(syncDir, 'standalone.claim.json');
    const message = (value: string): string =>
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now(),
        changes: [
          {
            removed: false,
            cookie: {
              name: 'user_session',
              value,
              domain: '.bilibili.com',
              hostOnly: false,
              path: '/',
              secure: false,
              httpOnly: false,
              session: false,
              expirationDate: 1900000000,
            },
          },
        ],
      });
    writeFileSync(peerSpool, message('v1'));
    await waitFor(() => zcode.sets.length === 1 && !existsSync(peerClaim), 3000);
    writeFileSync(peerSpool, message('v2'));
    await waitFor(() => zcode.sets.length === 2 && !existsSync(peerClaim), 3000);
    expect(zcode.sets.map((item) => item.value)).toEqual(['v1', 'v2']);
    await new Promise((resolve) => setTimeout(resolve, 160));
    expect(existsSync(join(syncDir, 'zcode.json'))).toBe(false);
    expect(existsSync(join(syncDir, 'zcode.claim.json'))).toBe(false);
    expect(standalone.expiredSets).toHaveLength(0);
  });

  it('ignores the peer spool version seen at startup', async () => {
    const stateDir = tempDir();
    const cookies = new FakeCookies();
    const syncDir = join(stateDir, 'cookie-sync');
    mkdirSync(syncDir, { recursive: true });
    writeFileSync(
      join(syncDir, 'standalone.json'),
      JSON.stringify({
        schemaVersion: 1,
        version: 100,
        changes: [
          {
            removed: false,
            cookie: {
              name: 'old',
              value: '1',
              domain: '.example.com',
              hostOnly: false,
              path: '/',
              secure: true,
              httpOnly: false,
              session: true,
            },
          },
        ],
      }),
    );
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies,
      role: 'zcode',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(bridge);
    expect(existsSync(join(syncDir, 'standalone.json'))).toBe(false);
    bridge.poll();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(cookies.sets).toHaveLength(0);
  });

  it('cleans both stale spools when the peer is not running', () => {
    const stateDir = tempDir();
    const syncDir = join(stateDir, 'cookie-sync');
    mkdirSync(syncDir, { recursive: true });
    writeFileSync(
      join(syncDir, 'standalone.json'),
      JSON.stringify({ schemaVersion: 1, version: 1, changes: [] }),
    );
    writeFileSync(join(syncDir, 'zcode.json'), JSON.stringify({ schemaVersion: 1, version: 2, changes: [] }));
    writeFileSync(join(syncDir, 'standalone.claim.json'), '{}');
    writeFileSync(join(syncDir, 'zcode.claim.json'), '{}');
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies: new FakeCookies(),
      role: 'standalone',
      peerRunning: () => false,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(bridge);
    expect(existsSync(join(syncDir, 'standalone.json'))).toBe(false);
    expect(existsSync(join(syncDir, 'zcode.json'))).toBe(false);
    expect(existsSync(join(syncDir, 'standalone.claim.json'))).toBe(false);
    expect(existsSync(join(syncDir, 'zcode.claim.json'))).toBe(false);
  });

  it('retries failed cookie applies without dropping or reapplying the batch', async () => {
    const stateDir = tempDir();
    const cookies = new FakeCookies();
    const callbacks: string[][] = [];
    let clock = 1000;
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies,
      role: 'zcode',
      peerRunning: () => true,
      onRemoteChanges: (domains) => callbacks.push(domains),
      debounceMs: 10,
      pollIntervalMs: 1_000_000,
      now: () => clock,
    });
    bridges.push(bridge);
    const syncDir = join(stateDir, 'cookie-sync');
    mkdirSync(syncDir, { recursive: true });
    const peerSpool = join(syncDir, 'standalone.json');
    const claimPath = join(syncDir, 'standalone.claim.json');
    const cookie = (name: string, value: string): Record<string, unknown> => ({
      name,
      value,
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    });
    cookies.failNext('first', 2);
    cookies.failNext('third', 1);
    writeFileSync(
      peerSpool,
      JSON.stringify({
        schemaVersion: 1,
        version: 1,
        changes: [
          { removed: false, cookie: cookie('second', '2') },
          { removed: true, cookie: cookie('third', '') },
          { removed: false, cookie: cookie('first', '1') },
        ],
      }),
    );
    bridge.poll();
    await waitFor(() => cookies.setAttempts.includes('first'), 1500);
    expect(cookies.sets.map((item) => item.name)).toEqual(['second']);
    expect(cookies.expiredSets).toHaveLength(0);
    expect(existsSync(peerSpool)).toBe(false);
    expect(existsSync(claimPath)).toBe(true);

    clock += 1_000_000;
    bridge.poll();
    await waitFor(
      () =>
        cookies.expiredSets.length === 1 &&
        cookies.setAttempts.filter((name) => name === 'first').length === 2 &&
        callbacks.length === 2,
      1500,
    );
    expect(cookies.sets.map((item) => item.name)).toEqual(['second']);
    expect(existsSync(claimPath)).toBe(true);

    clock += 1_000_000;
    bridge.poll();
    await waitFor(() => cookies.sets.length === 2 && !existsSync(claimPath) && callbacks.length === 3, 1500);
    expect(cookies.sets.map((item) => item.name)).toEqual(['second', 'first']);
    expect(cookies.expiredSets.map((item) => item.name)).toEqual(['third']);
    expect(cookies.setAttempts.filter((name) => name === 'second')).toHaveLength(1);
    expect(cookies.setAttempts.filter((name) => name === 'third')).toHaveLength(2);
    expect(cookies.setAttempts.filter((name) => name === 'first')).toHaveLength(3);
    expect(cookies.removes).toHaveLength(0);
    expect(existsSync(peerSpool)).toBe(false);
    expect(existsSync(claimPath)).toBe(false);
    expect(callbacks.length).toBeGreaterThan(0);
    expect(callbacks.flat()).toContain('example.com');
  });

  it('holds a failed claim while newer peer batches wait without reapplying successes', async () => {
    const stateDir = tempDir();
    const cookies = new FakeCookies();
    let clock = 1000;
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies,
      role: 'zcode',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 1_000_000,
      now: () => clock,
    });
    bridges.push(bridge);
    const syncDir = join(stateDir, 'cookie-sync');
    mkdirSync(syncDir, { recursive: true });
    const peerSpool = join(syncDir, 'standalone.json');
    const claimPath = join(syncDir, 'standalone.claim.json');
    const cookie = (name: string): Record<string, unknown> => ({
      name,
      value: name,
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    });
    cookies.failNext('bad', 2);
    writeFileSync(
      peerSpool,
      JSON.stringify({
        schemaVersion: 1,
        version: 1,
        changes: [
          { removed: false, cookie: cookie('good1') },
          { removed: false, cookie: cookie('bad') },
        ],
      }),
    );
    bridge.poll();
    await waitFor(() => cookies.setAttempts.includes('bad'), 1500);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cookies.sets.map((item) => item.name)).toEqual(['good1']);
    expect(existsSync(claimPath)).toBe(true);
    expect(existsSync(peerSpool)).toBe(false);

    writeFileSync(
      peerSpool,
      JSON.stringify({
        schemaVersion: 1,
        version: 2,
        changes: [{ removed: false, cookie: cookie('good2') }],
      }),
    );
    clock += 1_000_000;
    bridge.poll();
    await waitFor(() => cookies.setAttempts.filter((name) => name === 'bad').length === 2, 1500);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cookies.sets.map((item) => item.name)).toEqual(['good1']);
    expect(cookies.setAttempts.filter((name) => name === 'good1')).toHaveLength(1);
    expect(parseCookieSyncMessage(readFileSync(peerSpool, 'utf8'))?.changes[0]?.cookie.name).toBe('good2');

    clock += 1_000_000;
    bridge.poll();
    await waitFor(() => cookies.sets.length === 2 && !existsSync(claimPath), 1500);
    expect(cookies.sets.map((item) => item.name)).toEqual(['good1', 'bad']);
    expect(existsSync(peerSpool)).toBe(true);
    bridge.poll();
    await waitFor(() => cookies.sets.length === 3 && !existsSync(claimPath), 1500);
    expect(cookies.sets.map((item) => item.name)).toEqual(['good1', 'bad', 'good2']);
    expect(cookies.setAttempts.filter((name) => name === 'good1')).toHaveLength(1);
  });

  it('keeps host-only and domain cookies with the same name apart', async () => {
    const hostOnly = normalizeSyncCookie({
      name: 'sid',
      value: 'a',
      domain: 'example.com',
      hostOnly: true,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    })!;
    const domainCookie = normalizeSyncCookie({
      name: 'sid',
      value: 'b',
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    })!;
    expect(cookieKey(hostOnly)).not.toBe(cookieKey(domainCookie));

    const stateDir = tempDir();
    const cookies = new FakeCookies();
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies,
      role: 'zcode',
      peerRunning: () => true,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(bridge);
    const syncDir = join(stateDir, 'cookie-sync');
    mkdirSync(syncDir, { recursive: true });
    writeFileSync(
      join(syncDir, 'standalone.json'),
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now(),
        changes: [
          { removed: false, cookie: hostOnly },
          { removed: false, cookie: domainCookie },
        ],
      }),
    );
    await waitFor(() => cookies.sets.length === 2 && !existsSync(join(syncDir, 'standalone.claim.json')));
    expect(cookies.sets.map((item) => item.value)).toEqual(['a', 'b']);
    expect(cookies.sets.map((item) => item.domain)).toEqual([undefined, '.example.com']);

    cookies.emitChange({
      name: 'sid',
      value: 'c',
      domain: 'example.com',
      hostOnly: true,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    });
    cookies.emitChange({
      name: 'sid',
      value: 'd',
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: false,
      session: true,
    });
    await waitFor(() => {
      const file = join(syncDir, 'zcode.json');
      return existsSync(file) && parseCookieSyncMessage(readFileSync(file, 'utf8'))?.changes.length === 2;
    });

    writeFileSync(
      join(syncDir, 'standalone.json'),
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now() + 1000,
        changes: [
          { removed: true, cookie: hostOnly },
          { removed: true, cookie: domainCookie },
        ],
      }),
    );
    await waitFor(() => cookies.expiredSets.length === 2);
    expect(cookies.expiredSets[0]).toMatchObject({
      name: 'sid',
      value: '',
      expirationDate: 1,
      url: 'https://example.com/',
      path: '/',
    });
    expect(cookies.expiredSets[0]!.domain).toBeUndefined();
    expect(cookies.expiredSets[1]).toMatchObject({
      name: 'sid',
      value: '',
      expirationDate: 1,
      url: 'https://example.com/',
      domain: '.example.com',
      path: '/',
    });
  });

  it('keeps polling when the peer starts after this process', async () => {
    const stateDir = tempDir();
    const cookies = new FakeCookies();
    let peerRunning = false;
    const bridge = installCookieSyncBridge({
      fs: syncFs,
      path: { join },
      stateDir,
      cookies,
      role: 'zcode',
      peerRunning: () => peerRunning,
      debounceMs: 10,
      pollIntervalMs: 20,
    });
    bridges.push(bridge);
    peerRunning = true;
    mkdirSync(join(stateDir, 'cookie-sync'), { recursive: true });
    writeFileSync(
      join(stateDir, 'cookie-sync', 'standalone.json'),
      JSON.stringify({
        schemaVersion: 1,
        version: Date.now(),
        changes: [
          {
            removed: false,
            cookie: {
              name: 'late_peer',
              value: '1',
              domain: '.example.com',
              hostOnly: false,
              path: '/',
              secure: true,
              httpOnly: false,
              session: true,
            },
          },
        ],
      }),
    );
    await waitFor(() => cookies.sets.length === 1);
    expect(cookies.sets[0]).toMatchObject({ name: 'late_peer', value: '1' });
  });
});
