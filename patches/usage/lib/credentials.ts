export interface CredentialHost {
  require<T>(id: string): T;
}

export interface AutoCredentials {
  startPlan: { token: string; deviceMid: string };
  local: { apiKey: string };
}

type Env = Record<string, string | undefined>;

interface FsLike {
  readFileSync(path: string, encoding: 'utf8'): string;
}

interface PathLike {
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
  dirname(path: string): string;
}

interface OsLike {
  homedir(): string;
  platform(): string;
  userInfo(): { username: string };
}

interface HashLike {
  update(data: string | Buffer): HashLike;
  digest(encoding: 'hex'): string;
}

interface DecipherLike {
  setAuthTag(tag: Buffer): void;
  update(data: Buffer): Buffer;
  final(): Buffer;
}

interface CryptoLike {
  createHash(algorithm: string): HashLike;
  createDecipheriv(algorithm: string, key: Buffer, iv: Buffer): DecipherLike;
}

interface KeyringEntryLike {
  getPassword(): Promise<string | null>;
}

interface KeyringModuleLike {
  AsyncEntry?: new (
    service: string,
    username: string,
    options?: { linux?: { store?: string } },
  ) => KeyringEntryLike;
}

function emptyCredentials(): AutoCredentials {
  return { startPlan: { token: '', deviceMid: '' }, local: { apiKey: '' } };
}

function readJson(fs: FsLike, filePath: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function sha256Hex(crypto: CryptoLike, value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function openEnvelope(crypto: CryptoLike, sealed: string, key: Buffer): string {
  const parts = sealed.split('.');
  if (parts.length !== 3) throw new Error('bad credential envelope');
  const [ivPart, tagPart, dataPart] = parts;
  if (!ivPart || !tagPart || !dataPart) throw new Error('bad credential envelope');
  const iv = Buffer.from(ivPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');
  const data = Buffer.from(dataPart, 'base64url');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('bad credential envelope');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function managedSecret(fs: FsLike, path: PathLike, credentialPath: string, env: Env): string | null {
  const direct = env.ZCODE_CREDENTIAL_SECRET;
  if (direct) return direct;
  const secretPath =
    env.ZCODE_CREDENTIAL_SECRET_FILE ||
    path.join(path.dirname(path.resolve(credentialPath)), 'credential-secret');
  let text: string;
  try {
    text = fs.readFileSync(secretPath, 'utf8');
  } catch {
    return null;
  }
  const bytes = Buffer.byteLength(text, 'utf8');
  return bytes >= 32 && bytes <= 4096 ? text : null;
}

function withTimeout<T>(task: Promise<T>, fallback: T, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([task.catch(() => fallback), expired]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function keyringPassword(
  host: CredentialHost,
  path: PathLike,
  credentialPath: string,
  crypto: CryptoLike,
): Promise<string> {
  const task = (async () => {
    const mod = host.require<KeyringModuleLike>('@napi-rs/keyring');
    const Entry = mod?.AsyncEntry;
    if (typeof Entry !== 'function') return '';
    const entry = new Entry('ZCode Credential Encryption', sha256Hex(crypto, path.resolve(credentialPath)), {
      linux: { store: 'secret-service' },
    });
    const password = await entry.getPassword();
    return typeof password === 'string' ? password.trim() : '';
  })();
  return withTimeout(task, '', 4000);
}

async function decryptToken(
  raw: string,
  credentialPath: string,
  host: CredentialHost,
  fs: FsLike,
  path: PathLike,
  os: OsLike,
  crypto: CryptoLike,
  env: Env,
): Promise<string> {
  if (raw.startsWith('enc:v2:')) {
    const rest = raw.slice('enc:v2:'.length);
    const first = rest.indexOf(':');
    const second = first < 0 ? -1 : rest.indexOf(':', first + 1);
    if (first < 0 || second < 0) throw new Error('bad credential envelope');
    const source = rest.slice(0, first);
    const fingerprint = rest.slice(first + 1, second);
    const sealed = rest.slice(second + 1);
    let key: Buffer | null = null;
    if (source === 'env') {
      const secret = managedSecret(fs, path, credentialPath, env);
      if (secret) key = Buffer.from(sha256Hex(crypto, secret), 'hex');
    } else if (source === 'os') {
      const password = await keyringPassword(host, path, credentialPath, crypto);
      if (password) {
        const decoded = Buffer.from(password, 'base64url');
        if (decoded.length === 32) key = decoded;
      }
    } else {
      throw new Error('unsupported credential source');
    }
    if (!key || key.length !== 32) throw new Error('credential key unavailable');
    if (sha256Hex(crypto, key).slice(0, 24) !== fingerprint) {
      throw new Error('credential key mismatch');
    }
    return openEnvelope(crypto, sealed, key);
  }
  if (raw.startsWith('enc:v1:')) {
    const sealed = raw.slice('enc:v1:'.length);
    const fallback = `zcode-credential-fallback:${os.platform()}:${os.homedir()}:${os.userInfo().username}`;
    const candidates = [env.ZCODE_CREDENTIAL_SECRET?.trim(), fallback].filter((secret): secret is string =>
      Boolean(secret),
    );
    for (const secret of new Set(candidates)) {
      try {
        return openEnvelope(crypto, sealed, Buffer.from(sha256Hex(crypto, secret), 'hex'));
      } catch {
        // Try the next candidate key; a v1 envelope carries no fingerprint.
      }
    }
    throw new Error('cannot decrypt credential');
  }
  if (raw.startsWith('enc:')) throw new Error('unsupported credential envelope');
  return raw;
}

/**
 * Resolve the credentials the usage panel can find by itself:
 * - Start Plan: ZCode's stored `zcodejwttoken` (plain or `enc:v1:` / `enc:v2:`)
 *   and the local `deviceMid`;
 * - local usage: the VibeCafe CLI config's `apiKey`.
 *
 * Missing or undecryptable files yield empty values instead of throwing, so a
 * locked keyring only marks the channel unconfigured. Secrets stay in the main
 * process and are never included in a snapshot.
 */
export async function resolveAutoCredentials(
  host: CredentialHost,
  env: Env = typeof process === 'undefined' ? {} : process.env,
): Promise<AutoCredentials> {
  let fs: FsLike;
  let path: PathLike;
  let os: OsLike;
  let crypto: CryptoLike;
  try {
    fs = host.require<FsLike>('node:fs');
    path = host.require<PathLike>('node:path');
    os = host.require<OsLike>('node:os');
    crypto = host.require<CryptoLike>('node:crypto');
  } catch {
    return emptyCredentials();
  }

  let home = '';
  try {
    home = os.homedir();
  } catch {
    home = '';
  }
  const dataDir = env.ZCODE_DATA_DIR?.trim() || (home ? path.join(home, '.zcode') : '');
  let token = '';
  let deviceMid = '';
  if (dataDir) {
    const credentialPath = path.join(dataDir, 'v2', 'credentials.json');
    const stored = readJson(fs, credentialPath);
    const raw = stored && typeof stored.zcodejwttoken === 'string' ? stored.zcodejwttoken : '';
    if (raw) {
      try {
        token = (await decryptToken(raw, credentialPath, host, fs, path, os, crypto, env)).trim();
      } catch {
        token = '';
      }
    }
    for (const name of ['telemetry-state.json', 'onboarding-record.json']) {
      const state = readJson(fs, path.join(dataDir, 'v2', name));
      const mid = state && typeof state.deviceMid === 'string' ? state.deviceMid.trim() : '';
      if (mid) {
        deviceMid = mid;
        break;
      }
    }
  }

  let apiKey = '';
  const configPath =
    env.ZCODE_VIBE_CONFIG?.trim() || (home ? path.join(home, '.vibe-usage', 'config.json') : '');
  if (configPath) {
    const config = readJson(fs, configPath);
    if (config && typeof config.apiKey === 'string') apiKey = config.apiKey.trim();
  }

  return { startPlan: { token, deviceMid }, local: { apiKey } };
}
