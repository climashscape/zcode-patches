/**
 * Cross-process cookie synchronization between the standalone ZCode Browser
 * runtime and the ZCode host that owns the embedded browser partition. Both
 * Chromium network services share one Cookies SQLite file, but each caches its
 * cookie jar in memory; this bridge forwards changed cookies in both directions
 * through small private spool files so logins made in one browser appear in the
 * other without restarting the network service.
 */

export interface SyncCookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  session: boolean;
  sameSite?: string;
  expirationDate?: number;
}

export interface SyncCookieChange {
  removed: boolean;
  cookie: SyncCookie;
}

export interface CookieSyncMessage {
  schemaVersion: 1;
  version: number;
  changes: SyncCookieChange[];
}

export interface CookieSyncFs {
  existsSync(path: string): boolean;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): unknown;
  readFileSync(path: string, encoding: string): string;
  writeFileSync(path: string, data: string, options?: { mode?: number }): unknown;
  renameSync?(oldPath: string, newPath: string): unknown;
  chmodSync?(path: string, mode: number): unknown;
  rmSync?(path: string, options?: { force?: boolean }): unknown;
}

export interface CookieSyncPath {
  join(...parts: string[]): string;
}

export interface SyncCookieStore {
  set(details: Record<string, unknown>): unknown;
  remove(url: string, name: string): unknown;
  flushStore?(): unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface CookieSyncBridgeOptions {
  fs: CookieSyncFs;
  path: CookieSyncPath;
  stateDir: string;
  cookies: SyncCookieStore;
  /** Which side of the bridge this process is; spool filenames are fixed. */
  role: 'standalone' | 'zcode';
  /** Whether the peer process is alive; when false, local changes only hit SQLite. */
  peerRunning?: () => boolean;
  /** Called after remote cookie changes were applied; domains have no leading dot. */
  onRemoteChanges?: (domains: string[]) => void;
  log?: (message: string) => void;
  debounceMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
}

export interface CookieSyncBridge {
  /** Write pending local cookie changes now (used on app quit). */
  flush(): void;
  /** Poll the peer spool now (mainly for tests). */
  poll(): void;
  dispose(): void;
}

const MAX_SYNC_CHANGES = 4000;
const SAME_SITE_VALUES = new Set(['unspecified', 'no_restriction', 'lax', 'strict']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeSameSite(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const lower = value.trim().toLowerCase();
  return SAME_SITE_VALUES.has(lower) ? lower : undefined;
}

/** Validate an Electron cookie-like object and keep only sync-relevant fields. */
export function normalizeSyncCookie(raw: unknown): SyncCookie | null {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name : '';
  if (!name) return null;
  const domainRaw = typeof raw.domain === 'string' ? raw.domain.trim() : '';
  if (!domainRaw || !cookieDomainBase(domainRaw)) return null;
  const value = typeof raw.value === 'string' ? raw.value : '';
  const pathRaw = typeof raw.path === 'string' ? raw.path.trim() : '';
  const cookiePath = pathRaw.startsWith('/') ? pathRaw : '/';
  const expirationDate =
    typeof raw.expirationDate === 'number' && Number.isFinite(raw.expirationDate) && raw.expirationDate > 0
      ? raw.expirationDate
      : undefined;
  const session = raw.session === true || expirationDate === undefined;
  const cookie: SyncCookie = {
    name,
    value,
    domain: domainRaw,
    hostOnly: raw.hostOnly === true || !domainRaw.startsWith('.'),
    path: cookiePath,
    secure: raw.secure === true,
    httpOnly: raw.httpOnly === true,
    session,
  };
  const sameSite = normalizeSameSite(raw.sameSite);
  if (sameSite) cookie.sameSite = sameSite;
  if (!session && expirationDate !== undefined) cookie.expirationDate = expirationDate;
  return cookie;
}

/** Stable identity of a cookie independent of its value and attributes. */
export function cookieKey(cookie: SyncCookie): string {
  return JSON.stringify([
    cookie.hostOnly ? 'host' : 'domain',
    cookieDomainBase(cookie.domain),
    cookie.path,
    cookie.name,
  ]);
}

export function cookieDomainBase(domain: string): string {
  return String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '');
}

export function cookieSetDetails(cookie: SyncCookie): Record<string, unknown> | null {
  const host = cookieDomainBase(cookie.domain);
  if (!host) return null;
  const cookiePath = cookie.path.startsWith('/') ? cookie.path : '/';
  const details: Record<string, unknown> = {
    url: `${cookie.secure ? 'https' : 'http'}://${host}${cookiePath}`,
    name: cookie.name,
    value: cookie.value,
    path: cookiePath,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
  };
  if (!cookie.hostOnly) {
    details.domain = cookie.domain.startsWith('.') ? cookie.domain : `.${cookie.domain}`;
  }
  if (!cookie.session && typeof cookie.expirationDate === 'number' && cookie.expirationDate > 0) {
    details.expirationDate = cookie.expirationDate;
  }
  const sameSite = normalizeSameSite(cookie.sameSite);
  if (sameSite) details.sameSite = sameSite;
  return details;
}

/** True when a URL host is the cookie domain itself or one of its subdomains. */
export function urlMatchesCookieDomains(url: string, domains: readonly string[]): boolean {
  let host = '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    host = parsed.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host) return false;
  for (const rawDomain of domains) {
    const domain = cookieDomainBase(rawDomain);
    if (!domain) continue;
    if (host === domain || host.endsWith(`.${domain}`)) return true;
  }
  return false;
}

export function parseCookieSyncMessage(rawText: string): CookieSyncMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.schemaVersion !== 1) return null;
  const version = parsed.version;
  if (typeof version !== 'number' || !Number.isFinite(version) || version <= 0) return null;
  if (!Array.isArray(parsed.changes)) return null;
  const changes: SyncCookieChange[] = [];
  for (const item of parsed.changes.slice(0, MAX_SYNC_CHANGES)) {
    if (!isRecord(item)) continue;
    const cookie = normalizeSyncCookie(item.cookie);
    if (!cookie) continue;
    changes.push({ removed: item.removed === true, cookie });
  }
  return { schemaVersion: 1, version, changes };
}

function parseChangedEvent(args: unknown[]): { cookie: SyncCookie; removed: boolean; cause: string } | null {
  // Electron: (event, cookie, cause, removed). Tests may use (cookie, removed).
  let rawCookie: unknown = args[0];
  let removed = false;
  let cause = '';
  if (args.length >= 4) {
    rawCookie = args[1];
    cause = typeof args[2] === 'string' ? args[2] : '';
    removed = args[3] === true;
  } else if (args.length === 3 && typeof args[2] === 'boolean') {
    cause = typeof args[1] === 'string' ? args[1] : '';
    removed = args[2];
  } else if (args.length === 2 && typeof args[1] === 'boolean') {
    removed = args[1];
  } else if (args.length >= 2 && isRecord(args[1]) && typeof args[1].name === 'string') {
    rawCookie = args[1];
    cause = typeof args[2] === 'string' ? args[2] : '';
    removed = args[3] === true;
  }
  const cookie = normalizeSyncCookie(rawCookie);
  return cookie ? { cookie, removed, cause } : null;
}

export function installCookieSyncBridge(options: CookieSyncBridgeOptions): CookieSyncBridge {
  const { fs, path, stateDir, cookies, role } = options;
  const log = options.log ?? (() => undefined);
  const now = options.now ?? (() => Date.now());
  const debounceMs = options.debounceMs ?? 300;
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const syncDir = path.join(stateDir, 'cookie-sync');
  try {
    fs.mkdirSync(syncDir, { recursive: true, mode: 0o700 });
    fs.chmodSync?.(syncDir, 0o700);
  } catch {
    // Spool directory failures disable only the cross-process bridge.
  }
  // Fixed filenames keep the spool confined to the private sync directory.
  const ownPath =
    role === 'standalone' ? path.join(syncDir, 'standalone.json') : path.join(syncDir, 'zcode.json');
  const peerPath =
    role === 'standalone' ? path.join(syncDir, 'zcode.json') : path.join(syncDir, 'standalone.json');
  // A reader atomically renames the peer spool here while applying it so a
  // concurrent peer write can never be deleted by an in-flight cleanup.
  const ownClaimPath =
    role === 'standalone'
      ? path.join(syncDir, 'standalone.claim.json')
      : path.join(syncDir, 'zcode.claim.json');
  const peerClaimPath =
    role === 'standalone'
      ? path.join(syncDir, 'zcode.claim.json')
      : path.join(syncDir, 'standalone.claim.json');
  const ownTempPath = ownPath.replace(/\.json$/u, '') + '.tmp';
  const peerTempPath = peerPath.replace(/\.json$/u, '') + '.tmp';

  const readSpool = (isOwn: boolean): { text: string; message: CookieSyncMessage | null } => {
    try {
      const target = isOwn ? ownPath : peerPath;
      if (!fs.existsSync(target)) return { text: '', message: null };
      const text = fs.readFileSync(target, 'utf8');
      return { text, message: parseCookieSyncMessage(text) };
    } catch {
      return { text: '', message: null };
    }
  };

  const writeOwnSpool = (text: string): boolean => {
    try {
      fs.writeFileSync(ownTempPath, text, { mode: 0o600 });
      try {
        fs.chmodSync?.(ownTempPath, 0o600);
      } catch {
        // Mode is best-effort on filesystems without POSIX permissions.
      }
      if (typeof fs.renameSync === 'function') {
        fs.renameSync(ownTempPath, ownPath);
      } else {
        fs.writeFileSync(ownPath, text, { mode: 0o600 });
        fs.rmSync?.(ownTempPath, { force: true });
      }
      try {
        fs.chmodSync?.(ownPath, 0o600);
      } catch {
        // Mode is best-effort.
      }
      return true;
    } catch {
      try {
        fs.rmSync?.(ownTempPath, { force: true });
      } catch {
        // ignore cleanup failures
      }
      return false;
    }
  };

  const removeFile = (target: string): void => {
    try {
      fs.rmSync?.(target, { force: true });
    } catch {
      // Best-effort cleanup.
    }
  };

  const removeClaimFile = (): void => {
    removeFile(peerClaimPath);
  };

  const claimPeerSpool = (): boolean => {
    try {
      if (fs.existsSync(peerClaimPath)) return true;
      if (!fs.existsSync(peerPath)) return false;
      if (typeof fs.renameSync === 'function') {
        fs.renameSync(peerPath, peerClaimPath);
        return true;
      }
      const text = fs.readFileSync(peerPath, 'utf8');
      if (text) {
        fs.writeFileSync(peerClaimPath, text, { mode: 0o600 });
        try {
          fs.chmodSync?.(peerClaimPath, 0o600);
        } catch {
          // Mode is best-effort.
        }
      }
      fs.rmSync?.(peerPath, { force: true });
      return fs.existsSync(peerClaimPath);
    } catch {
      return false;
    }
  };

  const initialOwn = readSpool(true);
  let ownVersion = initialOwn.message?.version ?? 0;
  const initialPeer = readSpool(false);
  // Raw-text baseline: anything in the peer spool before this process starts is
  // ignored because shared Cookies SQLite already carries those cookies; the
  // text stays tracked so a failed delete cannot replay the same batch.
  let lastHandledPeerText: string | null = initialPeer.text || null;
  let retryState: { text: string; appliedKeys: Set<string> } | null = null;
  let retryAttempts = 0;
  let retryNotBefore = 0;
  let spoolWriteFailed = false;

  let disposed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let remoteRunning = false;
  const echoKeys = new Map<string, { expires: number; value: string; removed: boolean }>();
  const pending = new Map<string, SyncCookieChange>();

  const peerAlive = (): boolean => {
    try {
      return options.peerRunning ? options.peerRunning() === true : true;
    } catch {
      return false;
    }
  };

  // Baseline cleanup: remove the ignored peer spool so plaintext cookie values
  // do not linger on disk. Without a live peer, own unread spool is stale too
  // because the next peer start reads the shared SQLite database.
  const peerRunningAtStart = peerAlive();
  removeClaimFile();
  removeFile(ownTempPath);
  if (!peerRunningAtStart) {
    removeFile(ownPath);
    removeFile(peerPath);
    removeFile(ownClaimPath);
    removeFile(peerTempPath);
    removeClaimFile();
    ownVersion = 0;
  } else if (initialPeer.text) {
    if (claimPeerSpool()) {
      try {
        if (fs.readFileSync(peerClaimPath, 'utf8') === initialPeer.text) removeClaimFile();
      } catch {
        // poll() cleans up or retries a broken claim on the next tick.
      }
    }
  }

  const flush = (): void => {
    if (disposed) return;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (pending.size === 0) return;
    const pendingChanges = [...pending.values()];
    pending.clear();
    try {
      const flushed = cookies.flushStore?.();
      if (flushed && typeof (flushed as Promise<unknown>).catch === 'function') {
        void (flushed as Promise<unknown>).catch(() => {});
      }
    } catch {
      // Chromium also commits cookie changes after mutations settle.
    }
    if (!peerAlive()) {
      // The peer is not running and reads shared cookies on its next start.
      removeFile(ownPath);
      return;
    }
    // Merge unread changes still sitting in our spool file: a slow poller must
    // never lose an earlier login cookie behind a later batch.
    const existing = readSpool(true);
    const merged = new Map<string, SyncCookieChange>();
    for (const change of existing.message?.changes ?? []) {
      merged.set(cookieKey(change.cookie), change);
    }
    for (const change of pendingChanges) {
      merged.set(cookieKey(change.cookie), change);
    }
    const changes = [...merged.values()].slice(-MAX_SYNC_CHANGES);
    ownVersion = Math.max(Math.floor(now()), ownVersion + 1, (existing.message?.version ?? 0) + 1);
    const written = writeOwnSpool(`${JSON.stringify({ schemaVersion: 1, version: ownVersion, changes })}\n`);
    if (!written) {
      for (const change of pendingChanges) {
        const key = cookieKey(change.cookie);
        if (!pending.has(key)) pending.set(key, change);
      }
      if (!spoolWriteFailed) {
        spoolWriteFailed = true;
        log('cookie sync spool write failed; retrying');
      }
      scheduleFlush();
      return;
    }
    spoolWriteFailed = false;
  };

  const scheduleFlush = (): void => {
    if (disposed || debounceTimer !== null) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      flush();
    }, debounceMs);
    const timer = debounceTimer as unknown as { unref?: () => void };
    timer.unref?.();
  };

  const onCookieChanged = (...args: unknown[]): void => {
    if (disposed) return;
    const parsed = parseChangedEvent(args);
    if (!parsed) return;
    // Replacing a cookie emits a transient removal of the old value (cause
    // "overwrite") right before the inserted/updated event. It is not a
    // logout and must never be mirrored back to the other process.
    if (parsed.removed && parsed.cause === 'overwrite') return;
    const key = cookieKey(parsed.cookie);
    const expected = echoKeys.get(key);
    if (expected) {
      if (expected.expires <= now()) {
        echoKeys.delete(key);
      } else if (
        expected.removed === parsed.removed &&
        (parsed.removed || expected.value === parsed.cookie.value)
      ) {
        echoKeys.delete(key);
        return;
      }
    }
    pending.set(key, { removed: parsed.removed, cookie: parsed.cookie });
    scheduleFlush();
  };

  try {
    cookies.on?.('changed', onCookieChanged);
  } catch (error) {
    log(`cookie sync listener failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  const poll = (): void => {
    if (disposed || remoteRunning) return;
    if (!claimPeerSpool()) return;
    let text: string;
    try {
      text = fs.readFileSync(peerClaimPath, 'utf8');
    } catch {
      removeClaimFile();
      return;
    }
    if (!text) {
      removeClaimFile();
      return;
    }
    if (text === lastHandledPeerText) {
      removeClaimFile();
      return;
    }
    if (retryState && retryState.text !== text) {
      retryState = null;
      retryAttempts = 0;
      retryNotBefore = 0;
    }
    if (retryState && now() < retryNotBefore) return;
    const message = parseCookieSyncMessage(text);
    if (!message) {
      removeClaimFile();
      return;
    }
    if (message.changes.length === 0) {
      lastHandledPeerText = text;
      retryState = null;
      retryAttempts = 0;
      retryNotBefore = 0;
      removeClaimFile();
      return;
    }
    remoteRunning = true;
    void (async () => {
      const domains = new Set<string>();
      const newlyAppliedKeys: string[] = [];
      const appliedKeys = retryState && retryState.text === text ? retryState.appliedKeys : new Set<string>();
      let failures = 0;
      let finished = false;
      try {
        for (const change of message.changes) {
          if (disposed) break;
          const cookie = change.cookie;
          const key = cookieKey(cookie);
          if (appliedKeys.has(key)) continue;
          echoKeys.set(key, {
            expires: now() + 2000,
            value: cookie.value,
            removed: change.removed,
          });
          const domain = cookieDomainBase(cookie.domain);
          try {
            if (change.removed) {
              // cookies.remove(url, name) matches every same-name cookie in the
              // URL scope; an expired set at the exact variant's domain/path
              // deletes only that host-only/domain and path combination.
              const removal = cookieSetDetails(cookie);
              if (!removal) throw new Error('cookie has no usable domain');
              removal.value = '';
              removal.expirationDate = 1;
              await cookies.set(removal);
            } else {
              const details = cookieSetDetails(cookie);
              if (!details) throw new Error('cookie has no usable domain');
              await cookies.set(details);
            }
            appliedKeys.add(key);
            newlyAppliedKeys.push(key);
            if (domain) domains.add(domain);
          } catch (error) {
            failures += 1;
            echoKeys.delete(key);
            log(
              `cookie sync apply failed for ${cookie.name}@${cookie.domain}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
        if (!disposed) {
          try {
            const flushed = cookies.flushStore?.();
            if (flushed && typeof (flushed as Promise<unknown>).catch === 'function') {
              await (flushed as Promise<unknown>).catch(() => {});
            }
          } catch {
            // Best-effort flush.
          }
          finished = true;
        }
      } finally {
        remoteRunning = false;
        if (finished) {
          if (failures === 0) {
            lastHandledPeerText = text;
            retryState = null;
            retryAttempts = 0;
            retryNotBefore = 0;
            removeClaimFile();
          } else {
            // Keep the claimed spool and retry the failed changes with backoff;
            // keys already applied for this text are skipped on the next pass.
            retryState = { text, appliedKeys };
            retryAttempts = Math.min(retryAttempts + 1, 6);
            retryNotBefore = now() + Math.min(30_000, pollIntervalMs * 2 ** Math.max(1, retryAttempts));
          }
        }
        if (newlyAppliedKeys.length > 0) {
          const cleanup = setTimeout(() => {
            for (const key of newlyAppliedKeys) echoKeys.delete(key);
          }, 2100);
          (cleanup as unknown as { unref?: () => void }).unref?.();
        }
      }
      if (domains.size > 0 && !disposed) {
        try {
          options.onRemoteChanges?.([...domains]);
        } catch (error) {
          log(
            `cookie sync reload callback failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    })().catch((error: unknown) => {
      remoteRunning = false;
      log(`cookie sync apply failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  // Always poll: the peer browser may start after this process (and its spool
  // appears later), while `flush` still stays silent with no live peer.
  pollTimer = setInterval(poll, pollIntervalMs);
  (pollTimer as unknown as { unref?: () => void }).unref?.();

  return {
    flush,
    poll,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      echoKeys.clear();
      pending.clear();
      retryState = null;
      removeClaimFile();
      try {
        cookies.removeListener?.('changed', onCookieChanged);
      } catch {
        // ignore
      }
    },
  };
}
