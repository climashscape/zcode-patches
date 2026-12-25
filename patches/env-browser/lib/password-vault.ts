/**
 * Local password vault model and versioned authenticated-encryption format.
 * Crypto is injected so browser and Node hosts can share the exact same logic.
 */

export const VAULT_SCHEMA_VERSION = 1;
export const VAULT_CIPHER_ALGORITHM = 'aes-256-gcm';
export const VAULT_SALT_BYTES = 16;
export const VAULT_IV_BYTES = 12;
export const VAULT_AUTH_TAG_BYTES = 16;
export const VAULT_KEY_BYTES = 32;
export const VAULT_VERIFIER_BYTES = 32;

export interface VaultKdfParams {
  name: 'scrypt';
  N: number;
  r: number;
  p: number;
}

export const DEFAULT_SCRYPT_PARAMS: Readonly<VaultKdfParams> = Object.freeze({
  name: 'scrypt',
  N: 16384,
  r: 8,
  p: 1,
});

export interface PasswordEntry {
  id: string;
  origin: string;
  username: string;
  password: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface VaultBlob {
  schemaVersion: number;
  salt: string;
  iv: string;
  ciphertext: string;
  authTag: string;
  kdf: VaultKdfParams;
  verifier?: string;
}

export interface VaultCipher {
  update(data: Uint8Array): Uint8Array;
  final(): Uint8Array;
  getAuthTag(): Uint8Array;
  setAAD?(data: Uint8Array): void;
}

export interface VaultDecipher {
  update(data: Uint8Array): Uint8Array;
  final(): Uint8Array;
  setAuthTag(tag: Uint8Array): void;
  setAAD?(data: Uint8Array): void;
}

export interface VaultCrypto {
  randomBytes(length: number): Uint8Array;
  scrypt(password: Uint8Array, salt: Uint8Array, params: VaultKdfParams): Uint8Array;
  createCipheriv(algorithm: 'aes-256-gcm', key: Uint8Array, iv: Uint8Array): VaultCipher;
  createDecipheriv(algorithm: 'aes-256-gcm', key: Uint8Array, iv: Uint8Array): VaultDecipher;
}

export type VaultErrorCode =
  | 'invalid-format'
  | 'unsupported-schema'
  | 'unsupported-kdf'
  | 'invalid-passphrase'
  | 'tampered'
  | 'crypto-failure'
  | 'invalid-entry'
  | 'duplicate-entry'
  | 'not-found'
  | 'io-error';

export class VaultError extends Error {
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VaultError';
    this.code = code;
  }
}

export interface AddPasswordEntryInput {
  id?: string;
  origin: string;
  username: string;
  password: string;
  notes?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface UpdatePasswordEntryPatch {
  origin?: string;
  username?: string;
  password?: string;
  notes?: string | null;
}

export interface PasswordEntryMutationOptions {
  now?: number;
}

export interface SearchPasswordEntriesOptions {
  limit?: number;
  origin?: string;
  includePassword?: boolean;
}

export interface SealVaultOptions {
  kdf?: Partial<Pick<VaultKdfParams, 'N' | 'r' | 'p'>>;
}

export interface VaultFs {
  existsSync?(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string, options?: { encoding?: 'utf8'; mode?: number }): void;
  renameSync?(oldPath: string, newPath: string): void;
  unlinkSync?(path: string): void;
}

export interface VaultStoreOptions {
  fs: VaultFs;
  path: string;
  crypto: VaultCrypto;
  kdf?: Partial<Pick<VaultKdfParams, 'N' | 'r' | 'p'>>;
}

export interface VaultStore {
  readonly path: string;
  exists(): boolean;
  readBlob(): string | null;
  writeBlob(blob: string): void;
  save(entries: readonly PasswordEntry[], passphrase: string): string;
  load(passphrase: string): PasswordEntry[];
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUES = new Int16Array(128).fill(-1);
for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
  BASE64_VALUES[BASE64_ALPHABET.charCodeAt(index)] = index;
}

let utf8EncoderInstance: TextEncoder | undefined;
let utf8DecoderInstance: TextDecoder | undefined;

function getUtf8Encoder(): TextEncoder {
  utf8EncoderInstance ??= new TextEncoder();
  return utf8EncoderInstance;
}

function getUtf8Decoder(): TextDecoder {
  utf8DecoderInstance ??= new TextDecoder('utf-8', { fatal: true });
  return utf8DecoderInstance;
}

function encodeUtf8(value: string): Uint8Array {
  return getUtf8Encoder().encode(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hash32(value: string, seed: number): string {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function uniqueId(base: string, used: ReadonlySet<string>): string {
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!;
    const second = index + 1 < bytes.length ? bytes[index + 1]! : 0;
    const third = index + 2 < bytes.length ? bytes[index + 2]! : 0;
    const triple = (first << 16) | (second << 8) | third;
    out += BASE64_ALPHABET[(triple >> 18) & 63]!;
    out += BASE64_ALPHABET[(triple >> 12) & 63]!;
    out += index + 1 < bytes.length ? BASE64_ALPHABET[(triple >> 6) & 63]! : '=';
    out += index + 2 < bytes.length ? BASE64_ALPHABET[triple & 63]! : '=';
  }
  return out;
}

function base64Value(char: string | undefined): number {
  if (!char) return -1;
  const code = char.charCodeAt(0);
  const value = code < BASE64_VALUES.length ? BASE64_VALUES[code] : undefined;
  return value === undefined ? -1 : value;
}

export function base64ToBytes(value: string): Uint8Array {
  if (typeof value !== 'string') {
    throw new VaultError('invalid-format', 'base64 field must be a string');
  }
  if (!value) return new Uint8Array(0);
  if (value.length % 4 !== 0) {
    throw new VaultError('invalid-format', 'base64 field has an invalid length');
  }
  let padding = 0;
  if (value.endsWith('==')) padding = 2;
  else if (value.endsWith('=')) padding = 1;
  const body = padding ? value.slice(0, -padding) : value;
  if (body.includes('=')) {
    throw new VaultError('invalid-format', 'base64 padding is in the wrong place');
  }
  const chunks = value.length / 4;
  const outputLength = chunks * 3 - padding;
  const bytes = new Uint8Array(outputLength);
  let outputIndex = 0;
  for (let chunk = 0; chunk < chunks; chunk += 1) {
    const offset = chunk * 4;
    const c0 = base64Value(value[offset]);
    const c1 = base64Value(value[offset + 1]);
    if (c0 < 0 || c1 < 0) {
      throw new VaultError('invalid-format', 'base64 field contains invalid characters');
    }
    const char2 = value[offset + 2];
    const char3 = value[offset + 3];
    let c2 = 0;
    let c3 = 0;
    if (char2 === '=') {
      if (char3 !== '=' || chunk !== chunks - 1) {
        throw new VaultError('invalid-format', 'base64 padding is in the wrong place');
      }
    } else {
      c2 = base64Value(char2);
      if (c2 < 0) {
        throw new VaultError('invalid-format', 'base64 field contains invalid characters');
      }
      if (char3 === '=') {
        if (chunk !== chunks - 1) {
          throw new VaultError('invalid-format', 'base64 padding is in the wrong place');
        }
      } else {
        c3 = base64Value(char3);
        if (c3 < 0) {
          throw new VaultError('invalid-format', 'base64 field contains invalid characters');
        }
      }
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outputIndex < outputLength) bytes[outputIndex++] = (triple >> 16) & 0xff;
    if (outputIndex < outputLength) bytes[outputIndex++] = (triple >> 8) & 0xff;
    if (outputIndex < outputLength) bytes[outputIndex++] = triple & 0xff;
  }
  if (outputIndex !== outputLength) {
    throw new VaultError('invalid-format', 'base64 field has an invalid length');
  }
  return bytes;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}

function expectBytes(value: unknown, length: number | undefined, label: string): Uint8Array {
  if (!(value instanceof Uint8Array)) {
    throw new VaultError('crypto-failure', `${label} did not return a Uint8Array`);
  }
  if (length !== undefined && value.length !== length) {
    throw new VaultError('crypto-failure', `${label} returned ${value.length} bytes, expected ${length}`);
  }
  return value;
}

function ensureTimestamp(value: unknown, field: string, code: VaultErrorCode): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new VaultError(code, `${field} must be a finite non-negative timestamp`);
  }
  return value;
}

export function normalizePasswordOrigin(origin: string): string {
  if (typeof origin !== 'string') return '';
  const trimmed = origin.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'ftp:' ||
      parsed.protocol === 'ws:' ||
      parsed.protocol === 'wss:'
    ) {
      return parsed.origin !== 'null' ? parsed.origin.toLowerCase() : trimmed;
    }
    if (parsed.protocol === 'file:') return 'file://';
    return trimmed;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function validateEntry(value: unknown, label: string, code: VaultErrorCode): PasswordEntry {
  if (!isRecord(value)) throw new VaultError(code, `${label} must be an object`);
  if (typeof value.id !== 'string' || !value.id.trim()) {
    throw new VaultError(code, `${label}.id must be a non-empty string`);
  }
  if (typeof value.origin !== 'string') {
    throw new VaultError(code, `${label}.origin must be a string`);
  }
  const origin = normalizePasswordOrigin(value.origin);
  if (!origin) throw new VaultError(code, `${label}.origin must be a non-empty origin`);
  if (typeof value.username !== 'string') {
    throw new VaultError(code, `${label}.username must be a string`);
  }
  if (typeof value.password !== 'string') {
    throw new VaultError(code, `${label}.password must be a string`);
  }
  if (value.notes !== undefined && typeof value.notes !== 'string') {
    throw new VaultError(code, `${label}.notes must be a string when present`);
  }
  const createdAt = ensureTimestamp(value.createdAt, `${label}.createdAt`, code);
  const updatedAt = ensureTimestamp(value.updatedAt, `${label}.updatedAt`, code);
  if (updatedAt < createdAt) {
    throw new VaultError(code, `${label}.updatedAt cannot be earlier than createdAt`);
  }
  const entry: PasswordEntry = {
    id: value.id.trim(),
    origin,
    username: value.username,
    password: value.password,
    createdAt,
    updatedAt,
  };
  if (value.notes !== undefined) entry.notes = value.notes;
  return entry;
}

export function validatePasswordEntries(value: unknown): PasswordEntry[] {
  if (!Array.isArray(value)) {
    throw new VaultError('invalid-entry', 'password entries must be an array');
  }
  const ids = new Set<string>();
  return value.map((item, index) => {
    const entry = validateEntry(item, `entries[${index}]`, 'invalid-entry');
    if (ids.has(entry.id)) {
      throw new VaultError('duplicate-entry', `duplicate password entry id: ${entry.id}`);
    }
    ids.add(entry.id);
    return entry;
  });
}

export function addEntry(
  entries: readonly PasswordEntry[],
  input: AddPasswordEntryInput,
  options: PasswordEntryMutationOptions = {},
): PasswordEntry[] {
  const current = validatePasswordEntries(entries);
  if (!isRecord(input)) throw new VaultError('invalid-entry', 'password entry input must be an object');
  const now = ensureTimestamp(options.now ?? Date.now(), 'now', 'invalid-entry');
  if (typeof input.origin !== 'string') {
    throw new VaultError('invalid-entry', 'password entry origin must be a string');
  }
  const origin = normalizePasswordOrigin(input.origin);
  if (!origin) throw new VaultError('invalid-entry', 'password entry origin must be non-empty');
  if (typeof input.username !== 'string') {
    throw new VaultError('invalid-entry', 'password entry username must be a string');
  }
  if (typeof input.password !== 'string') {
    throw new VaultError('invalid-entry', 'password entry password must be a string');
  }
  if (input.notes !== undefined && typeof input.notes !== 'string') {
    throw new VaultError('invalid-entry', 'password entry notes must be a string');
  }
  const createdAt = ensureTimestamp(input.createdAt ?? now, 'createdAt', 'invalid-entry');
  const updatedAt = ensureTimestamp(input.updatedAt ?? now, 'updatedAt', 'invalid-entry');
  if (updatedAt < createdAt) {
    throw new VaultError('invalid-entry', 'updatedAt cannot be earlier than createdAt');
  }
  const ids = new Set(current.map((entry) => entry.id));
  let id: string;
  if (input.id !== undefined) {
    if (typeof input.id !== 'string' || !input.id.trim()) {
      throw new VaultError('invalid-entry', 'password entry id must be a non-empty string');
    }
    id = input.id.trim();
    if (ids.has(id)) throw new VaultError('duplicate-entry', `duplicate password entry id: ${id}`);
  } else {
    const seed = `${origin}|${input.username}|${input.password}|${createdAt}|${current.length}`;
    id = uniqueId(`pw-${hash32(seed, 0x9e3779b9)}${hash32(seed, 0x85ebca6b)}`, ids);
  }
  const entry: PasswordEntry = {
    id,
    origin,
    username: input.username,
    password: input.password,
    createdAt,
    updatedAt,
  };
  if (input.notes !== undefined) entry.notes = input.notes;
  return [...current, entry];
}

export function updateEntry(
  entries: readonly PasswordEntry[],
  id: string,
  patch: UpdatePasswordEntryPatch,
  options: PasswordEntryMutationOptions = {},
): PasswordEntry[] {
  const current = validatePasswordEntries(entries);
  const index = current.findIndex((entry) => entry.id === id);
  if (index === -1) throw new VaultError('not-found', `password entry not found: ${id}`);
  const previous = current[index]!;
  if (!isRecord(patch)) throw new VaultError('invalid-entry', 'password entry patch must be an object');
  let nextOrigin = previous.origin;
  if (patch.origin !== undefined) {
    if (typeof patch.origin !== 'string') {
      throw new VaultError('invalid-entry', 'password entry origin must be a string');
    }
    nextOrigin = normalizePasswordOrigin(patch.origin);
    if (!nextOrigin) throw new VaultError('invalid-entry', 'password entry origin must be non-empty');
  }
  let nextUsername = previous.username;
  if (patch.username !== undefined) {
    if (typeof patch.username !== 'string') {
      throw new VaultError('invalid-entry', 'password entry username must be a string');
    }
    nextUsername = patch.username;
  }
  let nextPassword = previous.password;
  if (patch.password !== undefined) {
    if (typeof patch.password !== 'string') {
      throw new VaultError('invalid-entry', 'password entry password must be a string');
    }
    nextPassword = patch.password;
  }
  let nextNotes = previous.notes;
  if (patch.notes === null) {
    nextNotes = undefined;
  } else if (patch.notes !== undefined) {
    if (typeof patch.notes !== 'string') {
      throw new VaultError('invalid-entry', 'password entry notes must be a string or null');
    }
    nextNotes = patch.notes;
  }
  const changed =
    nextOrigin !== previous.origin ||
    nextUsername !== previous.username ||
    nextPassword !== previous.password ||
    nextNotes !== previous.notes;
  if (!changed) return current;
  const now = ensureTimestamp(options.now ?? Date.now(), 'now', 'invalid-entry');
  const updatedAt = Math.max(now, previous.createdAt);
  const nextEntry: PasswordEntry = {
    ...previous,
    origin: nextOrigin,
    username: nextUsername,
    password: nextPassword,
    updatedAt,
  };
  if (nextNotes === undefined) delete nextEntry.notes;
  else nextEntry.notes = nextNotes;
  return current.map((entry, entryIndex) => (entryIndex === index ? nextEntry : entry));
}

export function removeEntry(entries: readonly PasswordEntry[], id: string): PasswordEntry[] {
  return validatePasswordEntries(entries).filter((entry) => entry.id !== id);
}

export function searchEntries(
  entries: readonly PasswordEntry[],
  query: string,
  options: SearchPasswordEntriesOptions = {},
): PasswordEntry[] {
  const current = validatePasswordEntries(entries);
  const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const originFilter = options.origin ? normalizePasswordOrigin(options.origin) : '';
  const matched = current.filter((entry) => {
    if (originFilter && entry.origin !== originFilter) return false;
    if (!wanted) return true;
    const fields = [entry.origin, entry.username, entry.notes ?? ''];
    if (options.includePassword) fields.push(entry.password);
    return fields.join('\n').toLowerCase().includes(wanted);
  });
  matched.sort((left, right) => {
    const originOrder = compareText(left.origin.toLowerCase(), right.origin.toLowerCase());
    if (originOrder !== 0) return originOrder;
    const userOrder = compareText(left.username.toLowerCase(), right.username.toLowerCase());
    if (userOrder !== 0) return userOrder;
    return compareText(left.id, right.id);
  });
  const limited =
    options.limit === undefined
      ? matched
      : matched.slice(0, Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : 0);
  return limited.map((entry) => ({ ...entry }));
}

/** Explicit plaintext export for user-driven backup. Caller owns the returned data. */
export function exportPlain(entries: readonly PasswordEntry[]): string {
  return JSON.stringify({ schemaVersion: VAULT_SCHEMA_VERSION, entries: validatePasswordEntries(entries) });
}

export function importPlain(json: string): PasswordEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new VaultError('invalid-format', 'plain password export is malformed JSON', { cause: error });
  }
  if (!isRecord(parsed)) {
    throw new VaultError('invalid-format', 'plain password export must be an object');
  }
  if (parsed.schemaVersion !== VAULT_SCHEMA_VERSION) {
    throw new VaultError('unsupported-schema', 'unsupported plain password export schema version');
  }
  try {
    return validatePasswordEntries(parsed.entries);
  } catch (error) {
    if (error instanceof VaultError) {
      throw new VaultError('invalid-format', error.message, { cause: error });
    }
    throw error;
  }
}

function validateKdfParams(value: unknown): VaultKdfParams {
  if (!isRecord(value)) throw new VaultError('invalid-format', 'vault kdf header must be an object');
  if (value.name !== 'scrypt') {
    throw new VaultError('unsupported-kdf', 'only scrypt vault kdf is supported');
  }
  const { N, r, p } = value;
  if (typeof N !== 'number' || !Number.isInteger(N) || N < 1024 || N > 1048576 || (N & (N - 1)) !== 0) {
    throw new VaultError('invalid-format', 'scrypt N must be a power of two between 1024 and 1048576');
  }
  if (typeof r !== 'number' || !Number.isInteger(r) || r < 1 || r > 32) {
    throw new VaultError('invalid-format', 'scrypt r must be an integer between 1 and 32');
  }
  if (typeof p !== 'number' || !Number.isInteger(p) || p < 1 || p > 16) {
    throw new VaultError('invalid-format', 'scrypt p must be an integer between 1 and 16');
  }
  if (128 * N * r > 512 * 1024 * 1024) {
    throw new VaultError('invalid-format', 'scrypt parameters exceed the local vault memory budget');
  }
  return { name: 'scrypt', N, r, p };
}

function resolveKdf(override?: Partial<Pick<VaultKdfParams, 'N' | 'r' | 'p'>>): VaultKdfParams {
  if (override !== undefined && !isRecord(override)) {
    throw new VaultError('invalid-format', 'vault kdf override must be an object');
  }
  return validateKdfParams({ ...DEFAULT_SCRYPT_PARAMS, ...(override ?? {}), name: 'scrypt' });
}

function encodePassphrase(passphrase: string): Uint8Array {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new VaultError('invalid-passphrase', 'vault passphrase must be a non-empty string');
  }
  return encodeUtf8(passphrase);
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return getUtf8Decoder().decode(bytes);
  } catch (error) {
    throw new VaultError('invalid-format', 'vault plaintext is not valid UTF-8', { cause: error });
  }
}

function canonicalAad(
  schemaVersion: number,
  kdf: VaultKdfParams,
  salt: string,
  iv: string,
  verifier: string | undefined,
): Uint8Array {
  return encodeUtf8(
    JSON.stringify({
      schemaVersion,
      kdf: { name: kdf.name, N: kdf.N, r: kdf.r, p: kdf.p },
      salt,
      iv,
      verifier: verifier ?? null,
    }),
  );
}

function applyAad(codec: { setAAD?(data: Uint8Array): void }, aad: Uint8Array): void {
  if (typeof codec.setAAD === 'function') codec.setAAD(aad);
}

function deriveVaultMaterial(
  passBytes: Uint8Array,
  salt: Uint8Array,
  kdf: VaultKdfParams,
  crypto: VaultCrypto,
): { key: Uint8Array; verifierBytes: Uint8Array } {
  try {
    const key = expectBytes(crypto.scrypt(passBytes, salt, kdf), VAULT_KEY_BYTES, 'scrypt(key)');
    const verifierSalt = concatBytes([salt, encodeUtf8(':env-browser:vault:verifier:v1')]);
    const verifierBytes = expectBytes(
      crypto.scrypt(passBytes, verifierSalt, kdf),
      VAULT_VERIFIER_BYTES,
      'scrypt(verifier)',
    );
    return { key, verifierBytes };
  } catch (error) {
    if (error instanceof VaultError) throw error;
    throw new VaultError('crypto-failure', 'failed to derive vault key', { cause: error });
  }
}

export function sealVault(
  entries: readonly PasswordEntry[],
  passphrase: string,
  crypto: VaultCrypto,
  options: SealVaultOptions = {},
): string {
  const validated = validatePasswordEntries(entries);
  const passBytes = encodePassphrase(passphrase);
  const kdf = resolveKdf(options.kdf);
  const salt = expectBytes(crypto.randomBytes(VAULT_SALT_BYTES), VAULT_SALT_BYTES, 'randomBytes(salt)');
  const iv = expectBytes(crypto.randomBytes(VAULT_IV_BYTES), VAULT_IV_BYTES, 'randomBytes(iv)');
  const { key, verifierBytes } = deriveVaultMaterial(passBytes, salt, kdf, crypto);
  const saltValue = bytesToBase64(salt);
  const ivValue = bytesToBase64(iv);
  const verifierValue = bytesToBase64(verifierBytes);
  const aad = canonicalAad(VAULT_SCHEMA_VERSION, kdf, saltValue, ivValue, verifierValue);
  const plaintext = encodeUtf8(JSON.stringify({ schemaVersion: VAULT_SCHEMA_VERSION, entries: validated }));
  let ciphertext: Uint8Array;
  let authTag: Uint8Array;
  try {
    const cipher = crypto.createCipheriv(VAULT_CIPHER_ALGORITHM, key, iv);
    applyAad(cipher, aad);
    const first = expectBytes(cipher.update(plaintext), undefined, 'cipher.update');
    const last = expectBytes(cipher.final(), undefined, 'cipher.final');
    ciphertext = concatBytes([first, last]);
    authTag = expectBytes(cipher.getAuthTag(), VAULT_AUTH_TAG_BYTES, 'cipher.getAuthTag');
  } catch (error) {
    if (error instanceof VaultError) throw error;
    throw new VaultError('crypto-failure', 'failed to encrypt vault', { cause: error });
  }
  const blob: VaultBlob = {
    schemaVersion: VAULT_SCHEMA_VERSION,
    salt: saltValue,
    iv: ivValue,
    ciphertext: bytesToBase64(ciphertext),
    authTag: bytesToBase64(authTag),
    kdf,
    verifier: verifierValue,
  };
  return JSON.stringify(blob);
}

interface ParsedVaultBlob {
  schemaVersion: 1;
  kdf: VaultKdfParams;
  salt: string;
  iv: string;
  verifier?: string;
  saltBytes: Uint8Array;
  ivBytes: Uint8Array;
  ciphertextBytes: Uint8Array;
  authTagBytes: Uint8Array;
  verifierBytes?: Uint8Array;
  aad: Uint8Array;
}

function parseVaultBlob(blob: string | VaultBlob): ParsedVaultBlob {
  let raw: unknown;
  if (typeof blob === 'string') {
    try {
      raw = JSON.parse(blob);
    } catch (error) {
      throw new VaultError('invalid-format', 'vault blob is malformed JSON', { cause: error });
    }
  } else {
    raw = blob;
  }
  if (!isRecord(raw)) throw new VaultError('invalid-format', 'vault blob must be an object');
  if (raw.schemaVersion !== VAULT_SCHEMA_VERSION) {
    throw new VaultError(
      typeof raw.schemaVersion === 'number' ? 'unsupported-schema' : 'invalid-format',
      'unsupported or missing vault schema version',
    );
  }
  if (!isRecord(raw.kdf)) {
    throw new VaultError('invalid-format', 'vault blob is missing its kdf header');
  }
  if (raw.kdf.name !== 'scrypt') {
    throw new VaultError('unsupported-kdf', 'only scrypt vault kdf is supported');
  }
  const kdf = validateKdfParams(raw.kdf);
  const required = ['salt', 'iv', 'ciphertext', 'authTag'] as const;
  for (const field of required) {
    if (typeof raw[field] !== 'string') {
      throw new VaultError('invalid-format', `vault blob field ${field} must be a string`);
    }
  }
  const salt = raw.salt as string;
  const iv = raw.iv as string;
  const ciphertext = raw.ciphertext as string;
  const authTag = raw.authTag as string;
  let verifier: string | undefined;
  if (raw.verifier !== undefined) {
    if (typeof raw.verifier !== 'string') {
      throw new VaultError('invalid-format', 'vault blob field verifier must be a string');
    }
    verifier = raw.verifier;
  }
  const saltBytes = base64ToBytes(salt);
  const ivBytes = base64ToBytes(iv);
  const ciphertextBytes = base64ToBytes(ciphertext);
  const authTagBytes = base64ToBytes(authTag);
  if (saltBytes.length !== VAULT_SALT_BYTES) {
    throw new VaultError('invalid-format', 'vault salt has an unexpected length');
  }
  if (ivBytes.length !== VAULT_IV_BYTES) {
    throw new VaultError('invalid-format', 'vault iv has an unexpected length');
  }
  if (authTagBytes.length !== VAULT_AUTH_TAG_BYTES) {
    throw new VaultError('invalid-format', 'vault authTag has an unexpected length');
  }
  let verifierBytes: Uint8Array | undefined;
  if (verifier !== undefined) {
    verifierBytes = base64ToBytes(verifier);
    if (verifierBytes.length !== VAULT_VERIFIER_BYTES) {
      throw new VaultError('invalid-format', 'vault verifier has an unexpected length');
    }
  }
  return {
    schemaVersion: VAULT_SCHEMA_VERSION,
    kdf,
    salt,
    iv,
    verifier,
    saltBytes,
    ivBytes,
    ciphertextBytes,
    authTagBytes,
    verifierBytes,
    aad: canonicalAad(VAULT_SCHEMA_VERSION, kdf, salt, iv, verifier),
  };
}

export function openVault(
  blob: string | VaultBlob,
  passphrase: string,
  crypto: VaultCrypto,
): PasswordEntry[] {
  const parsed = parseVaultBlob(blob);
  const passBytes = encodePassphrase(passphrase);
  const derived = deriveVaultMaterial(passBytes, parsed.saltBytes, parsed.kdf, crypto);
  if (parsed.verifierBytes && !constantTimeEqual(parsed.verifierBytes, derived.verifierBytes)) {
    throw new VaultError('invalid-passphrase', 'vault passphrase is incorrect');
  }
  const key = derived.key;
  let plaintextBytes: Uint8Array;
  try {
    const decipher = crypto.createDecipheriv(VAULT_CIPHER_ALGORITHM, key, parsed.ivBytes);
    applyAad(decipher, parsed.aad);
    decipher.setAuthTag(parsed.authTagBytes);
    const first = expectBytes(decipher.update(parsed.ciphertextBytes), undefined, 'decipher.update');
    const last = expectBytes(decipher.final(), undefined, 'decipher.final');
    plaintextBytes = concatBytes([first, last]);
  } catch (error) {
    if (error instanceof VaultError && error.code === 'crypto-failure') throw error;
    throw new VaultError('tampered', 'vault authentication failed', { cause: error });
  }
  const plaintext = decodeUtf8(plaintextBytes);
  let payload: unknown;
  try {
    payload = JSON.parse(plaintext);
  } catch (error) {
    throw new VaultError('invalid-format', 'vault plaintext is malformed JSON', { cause: error });
  }
  if (!isRecord(payload)) throw new VaultError('invalid-format', 'vault plaintext must be an object');
  if (payload.schemaVersion !== VAULT_SCHEMA_VERSION) {
    throw new VaultError('unsupported-schema', 'unsupported vault plaintext schema version');
  }
  try {
    return validatePasswordEntries(payload.entries);
  } catch (error) {
    if (error instanceof VaultError) {
      throw new VaultError('invalid-format', error.message, { cause: error });
    }
    throw error;
  }
}

function isEnoent(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return 'code' in error && (error as { code?: unknown }).code === 'ENOENT';
}

export function createVaultStore(options: VaultStoreOptions): VaultStore {
  if (!options || !options.fs || typeof options.fs.readFileSync !== 'function') {
    throw new VaultError('invalid-format', 'vault store requires an fs implementation');
  }
  const path = typeof options.path === 'string' ? options.path.trim() : '';
  if (!path) throw new VaultError('invalid-format', 'vault store path must be non-empty');
  if (!options.crypto) throw new VaultError('invalid-format', 'vault store requires crypto');
  const crypto = options.crypto;
  const fs = options.fs;
  const kdf = resolveKdf(options.kdf);
  const readBlob = (): string | null => {
    try {
      if (fs.existsSync && !fs.existsSync(path)) return null;
      return fs.readFileSync(path, 'utf8');
    } catch (error) {
      if (isEnoent(error)) return null;
      throw new VaultError('io-error', 'failed to read vault file', { cause: error });
    }
  };
  const writeBlob = (blob: string): void => {
    if (typeof blob !== 'string') throw new VaultError('invalid-format', 'vault blob must be a string');
    const tempPath = `${path}.tmp`;
    try {
      if (fs.renameSync) {
        fs.writeFileSync(tempPath, blob, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tempPath, path);
      } else {
        fs.writeFileSync(path, blob, { encoding: 'utf8', mode: 0o600 });
      }
    } catch (error) {
      if (fs.unlinkSync) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Best-effort cleanup of an incomplete temporary file.
        }
      }
      throw new VaultError('io-error', 'failed to write vault file', { cause: error });
    }
  };
  return {
    path,
    exists(): boolean {
      if (fs.existsSync) return Boolean(fs.existsSync(path));
      return readBlob() !== null;
    },
    readBlob,
    writeBlob,
    save(entries: readonly PasswordEntry[], passphrase: string): string {
      const blob = sealVault(entries, passphrase, crypto, { kdf });
      writeBlob(blob);
      return blob;
    },
    load(passphrase: string): PasswordEntry[] {
      const blob = readBlob();
      if (blob === null) throw new VaultError('io-error', 'vault file does not exist');
      return openVault(blob, passphrase, crypto);
    },
  };
}
