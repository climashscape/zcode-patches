/**
 * Software WebAuthn authenticator used by ZCode Browser.
 *
 * The module is pure: no Node imports and no I/O. The main process supplies a
 * crypto facade (createNodeWebAuthnCrypto) and persists the returned
 * credentials; the guest-page shim serializes `navigator.credentials` options
 * into the JSON shapes below and re-hydrates the returned buffers.
 */

export const PASSKEY_STORE_SCHEMA_VERSION = 1 as const;

/** ES256 (ECDSA P-256 with SHA-256). */
export const ES256_ALGORITHM = -7 as const;

export interface PasskeyCredential {
  /** base64url credential id (32 random bytes). */
  id: string;
  rpId: string;
  /** base64url user handle, empty when the site sent none. */
  userHandle: string;
  userName: string;
  userDisplayName: string;
  /** base64url PKCS#8 DER private key. */
  privateKey: string;
  /** base64url SPKI DER public key. */
  publicKey: string;
  signCount: number;
  transports: string[];
  createdAt: number;
}

export interface PasskeyStore {
  schemaVersion: typeof PASSKEY_STORE_SCHEMA_VERSION;
  credentials: PasskeyCredential[];
}

export interface WebAuthnCryptoFacade {
  randomBytes(length: number): Uint8Array;
  sha256(data: Uint8Array): Uint8Array;
  generateP256(): {
    privateKeyDer: Uint8Array;
    publicKeyDer: Uint8Array;
    x: Uint8Array;
    y: Uint8Array;
  };
  /** ECDSA-SHA256 signature in ASN.1 DER form. */
  signP256(privateKeyDer: Uint8Array, data: Uint8Array): Uint8Array;
}

export class WebAuthnError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

export interface RegistrationOptionsJson {
  challenge?: unknown;
  rp?: unknown;
  user?: unknown;
  pubKeyCredParams?: unknown;
  excludeCredentials?: unknown;
  authenticatorSelection?: unknown;
  attestation?: unknown;
  timeout?: unknown;
}

export interface AssertionOptionsJson {
  challenge?: unknown;
  rpId?: unknown;
  allowCredentials?: unknown;
  userVerification?: unknown;
  timeout?: unknown;
}

export interface PublicKeyCredentialAttestationJson {
  id: string;
  rawId: string;
  type: 'public-key';
  authenticatorAttachment: 'platform';
  clientDataJSON: string;
  attestationObject: string;
  authenticatorData: string;
  publicKeyAlgorithm: number;
  publicKey: string;
  transports: string[];
}

export interface PublicKeyCredentialAssertionJson {
  id: string;
  rawId: string;
  type: 'public-key';
  authenticatorAttachment: 'platform';
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  userHandle: string | null;
}

export interface WebAuthnOrigin {
  /** Serialized origin, e.g. `https://www.npmjs.com`. */
  origin: string;
  hostname: string;
}

export interface CreatePasskeyInput {
  origin: string;
  hostname: string;
  options: RegistrationOptionsJson;
  credentials: readonly PasskeyCredential[];
  crypto: WebAuthnCryptoFacade;
  now: number;
}

export interface CreatePasskeyResult {
  credential: PasskeyCredential;
  publicKeyCredential: PublicKeyCredentialAttestationJson;
}

export interface GetPasskeyAssertionInput {
  origin: string;
  hostname: string;
  options: AssertionOptionsJson;
  credentials: readonly PasskeyCredential[];
  crypto: WebAuthnCryptoFacade;
  now: number;
}

export interface GetPasskeyAssertionResult {
  updated: PasskeyCredential;
  publicKeyCredential: PublicKeyCredentialAssertionJson;
}

// ---------------------------------------------------------------------------
// base64url
// ---------------------------------------------------------------------------

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const B64URL_VALUES: readonly number[] = (() => {
  const table = new Array<number>(128).fill(-1);
  for (let index = 0; index < B64URL_ALPHABET.length; index += 1) {
    table[B64URL_ALPHABET.charCodeAt(index)] = index;
  }
  return table;
})();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!;
    const second = index + 1 < bytes.length ? bytes[index + 1]! : 0;
    const third = index + 2 < bytes.length ? bytes[index + 2]! : 0;
    const triple = (first << 16) | (second << 8) | third;
    out += B64URL_ALPHABET[(triple >> 18) & 63]!;
    out += B64URL_ALPHABET[(triple >> 12) & 63]!;
    if (index + 1 < bytes.length) out += B64URL_ALPHABET[(triple >> 6) & 63]!;
    if (index + 2 < bytes.length) out += B64URL_ALPHABET[triple & 63]!;
  }
  return out;
}

export function base64UrlToBytes(value: string): Uint8Array {
  if (typeof value !== 'string') {
    throw new WebAuthnError('DataError', 'base64url value must be a string');
  }
  const cleaned = value.replace(/=+$/u, '');
  if (cleaned.length % 4 === 1) {
    throw new WebAuthnError('DataError', 'base64url value has an invalid length');
  }
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let index = 0; index < cleaned.length; index += 1) {
    const code = cleaned.charCodeAt(index);
    const digit = code < 128 ? B64URL_VALUES[code] : undefined;
    if (digit === undefined || digit < 0) {
      throw new WebAuthnError('DataError', 'base64url value has an invalid character');
    }
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) {
    throw new WebAuthnError('DataError', 'base64url value has a non-canonical tail');
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------
// CBOR (only what attestationObject and COSE_Key need)
// ---------------------------------------------------------------------------

export type CborValue = number | string | Uint8Array | CborValue[] | Map<CborValue, CborValue>;

function cborHead(major: number, value: number, out: number[]): void {
  const prefix = major << 5;
  if (value < 24) {
    out.push(prefix | value);
    return;
  }
  if (value <= 0xff) {
    out.push(prefix | 24, value);
    return;
  }
  if (value <= 0xffff) {
    out.push(prefix | 25, (value >> 8) & 0xff, value & 0xff);
    return;
  }
  if (value <= 0xffffffff) {
    out.push(prefix | 26, (value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
    return;
  }
  throw new WebAuthnError('DataError', 'CBOR integer is out of range');
}

function pushBytes(out: number[], bytes: Uint8Array): void {
  for (let index = 0; index < bytes.length; index += 1) out.push(bytes[index]!);
}

function encodeCborInto(value: CborValue, out: number[]): void {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw new WebAuthnError('DataError', 'CBOR numbers must be integers');
    if (value >= 0) cborHead(0, value, out);
    else cborHead(1, -value - 1, out);
    return;
  }
  if (typeof value === 'string') {
    const bytes = new TextEncoder().encode(value);
    cborHead(3, bytes.length, out);
    pushBytes(out, bytes);
    return;
  }
  if (value instanceof Uint8Array) {
    cborHead(2, value.length, out);
    pushBytes(out, value);
    return;
  }
  if (Array.isArray(value)) {
    cborHead(4, value.length, out);
    for (const item of value) encodeCborInto(item, out);
    return;
  }
  if (value instanceof Map) {
    cborHead(5, value.size, out);
    for (const [key, item] of value) {
      encodeCborInto(key, out);
      encodeCborInto(item, out);
    }
    return;
  }
  throw new WebAuthnError('DataError', 'unsupported CBOR value');
}

export function encodeCbor(value: CborValue): Uint8Array {
  const out: number[] = [];
  encodeCborInto(value, out);
  return Uint8Array.from(out);
}

/** COSE_Key for ES256: {1:2, 3:-7, -1:1, -2:x, -3:y} in canonical key order. */
export function encodeCoseEs256Key(x: Uint8Array, y: Uint8Array): Uint8Array {
  if (x.length !== 32 || y.length !== 32) {
    throw new WebAuthnError('DataError', 'P-256 coordinates must be 32 bytes each');
  }
  return encodeCbor(
    new Map<CborValue, CborValue>([
      [1, 2],
      [3, ES256_ALGORITHM],
      [-1, 1],
      [-2, x],
      [-3, y],
    ]),
  );
}

// ---------------------------------------------------------------------------
// Origin / RP ID validation
// ---------------------------------------------------------------------------

/** Multi-label public suffixes that would otherwise become registrable domains. */
const SECOND_LEVEL_PUBLIC_SUFFIXES = new Set([
  'ac.uk',
  'co.uk',
  'gov.uk',
  'ltd.uk',
  'me.uk',
  'net.uk',
  'nhs.uk',
  'org.uk',
  'plc.uk',
  'police.uk',
  'sch.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'ac.cn',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'asn.au',
  'id.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'go.jp',
  'ed.jp',
  'gr.jp',
  'lg.jp',
  'com.hk',
  'edu.hk',
  'gov.hk',
  'net.hk',
  'org.hk',
  'idv.hk',
  'com.tw',
  'edu.tw',
  'gov.tw',
  'net.tw',
  'org.tw',
  'idv.tw',
  'co.kr',
  'or.kr',
  'ne.kr',
  're.kr',
  'go.kr',
  'mil.kr',
  'ac.kr',
  'com.br',
  'net.br',
  'org.br',
  'gov.br',
  'edu.br',
  'com.mx',
  'org.mx',
  'gob.mx',
  'edu.mx',
  'net.mx',
  'co.in',
  'net.in',
  'org.in',
  'gov.in',
  'gen.in',
  'firm.in',
  'ind.in',
  'ac.in',
  'edu.in',
  'com.sg',
  'edu.sg',
  'gov.sg',
  'net.sg',
  'org.sg',
  'com.tr',
  'net.tr',
  'org.tr',
  'gov.tr',
  'edu.tr',
  'co.za',
  'org.za',
  'net.za',
  'gov.za',
  'ac.za',
  'co.nz',
  'net.nz',
  'org.nz',
  'govt.nz',
  'ac.nz',
  'com.ar',
  'net.ar',
  'org.ar',
  'gov.ar',
  'edu.ar',
  'com.ru',
  'net.ru',
  'org.ru',
  'pp.ru',
  'com.my',
  'net.my',
  'org.my',
  'gov.my',
  'edu.my',
  'com.ph',
  'net.ph',
  'org.ph',
  'gov.ph',
  'edu.ph',
  'com.vn',
  'net.vn',
  'org.vn',
  'gov.vn',
  'edu.vn',
  'com.ua',
  'net.ua',
  'org.ua',
  'gov.ua',
  'edu.ua',
  'co.il',
  'org.il',
  'net.il',
  'ac.il',
  'gov.il',
  'com.co',
  'net.co',
  'org.co',
  'edu.co',
  'com.pe',
  'net.pe',
  'org.pe',
  'gob.pe',
  'edu.pe',
  'com.ve',
  'net.ve',
  'org.ve',
  'gob.ve',
  'edu.ve',
  'com.uy',
  'net.uy',
  'org.uy',
  'gub.uy',
  'edu.uy',
  'com.ec',
  'net.ec',
  'org.ec',
  'gob.ec',
  'edu.ec',
  'com.sa',
  'net.sa',
  'org.sa',
  'gov.sa',
  'edu.sa',
  'co.id',
  'or.id',
  'ac.id',
  'go.id',
  'net.id',
  'web.id',
  'my.id',
  'biz.id',
  'com.pk',
  'net.pk',
  'org.pk',
  'gov.pk',
  'edu.pk',
  'com.eg',
  'net.eg',
  'org.eg',
  'gov.eg',
  'edu.eg',
  'com.ng',
  'net.ng',
  'org.ng',
  'gov.ng',
  'edu.ng',
  'co.ke',
  'or.ke',
  'ne.ke',
  'go.ke',
  'ac.ke',
  'com.np',
  'net.np',
  'org.np',
  'gov.np',
  'edu.np',
  'com.bd',
  'net.bd',
  'org.bd',
  'gov.bd',
  'edu.bd',
]);

const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

export function normalizeHostname(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.$/u, '');
}

function isValidDnsHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  if (host.startsWith('.') || host.includes('..')) return false;
  if (host.startsWith('[') || host.endsWith(']')) return false;
  const labels = host.split('.');
  return labels.every((label) => HOST_LABEL.test(label));
}

function isPublicSuffix(host: string): boolean {
  const labels = host.split('.');
  if (labels.length < 2) return true;
  const lastTwo = labels.slice(-2).join('.');
  if (SECOND_LEVEL_PUBLIC_SUFFIXES.has(lastTwo) && labels.length < 3) return true;
  return false;
}

/**
 * WebAuthn RP ID rule: rpId must equal the host or be a domain suffix of it,
 * and must not be a public suffix (otherwise `evil.com` could claim `com`).
 */
export function validateRpId(hostname: string, rpId: string): boolean {
  const host = normalizeHostname(hostname);
  const target = normalizeHostname(rpId);
  if (!host || !target) return false;
  if (IPV4_HOST.test(host)) return host === target;
  if (!isValidDnsHostname(host) || !isValidDnsHostname(target)) return false;
  if (!(host === target || host.endsWith(`.${target}`))) return false;
  return !isPublicSuffix(target);
}

/** Browsers only expose WebAuthn on secure origins (`https`, or loopback http). */
export function normalizeWebAuthnOrigin(rawUrl: string): WebAuthnOrigin | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const hostname = normalizeHostname(url.hostname);
  if (!hostname) return null;
  if (url.protocol === 'https:') return { origin: url.origin, hostname };
  if (
    url.protocol === 'http:' &&
    (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
  ) {
    return { origin: url.origin, hostname };
  }
  return null;
}

/** Space/comma separated `env-browser.passkeyDomains`; empty allows every host. */
export function hostAllowedByDomainList(hostname: string, rawList: string): boolean {
  const entries = rawList
    .split(/[\s,;]+/u)
    .map((item) => normalizeHostname(item.replace(/^\*\./u, '')))
    .filter((item) => item.length > 0);
  if (entries.length === 0) return true;
  const host = normalizeHostname(hostname);
  return entries.some((pattern) => host === pattern || host.endsWith(`.${pattern}`));
}

// ---------------------------------------------------------------------------
// Credential store helpers
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function createEmptyPasskeyStore(): PasskeyStore {
  return { schemaVersion: PASSKEY_STORE_SCHEMA_VERSION, credentials: [] };
}

function normalizeCredential(raw: unknown): PasskeyCredential | null {
  const record = asRecord(raw);
  if (!record) return null;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const rpId = typeof record.rpId === 'string' ? normalizeHostname(record.rpId) : '';
  const privateKey = typeof record.privateKey === 'string' ? record.privateKey : '';
  if (!id || !rpId || !privateKey) return null;
  const signCount =
    typeof record.signCount === 'number' && Number.isFinite(record.signCount) && record.signCount >= 0
      ? Math.floor(record.signCount)
      : 0;
  const transports = Array.isArray(record.transports)
    ? record.transports.filter((item): item is string => typeof item === 'string')
    : ['internal'];
  return {
    id,
    rpId,
    userHandle: typeof record.userHandle === 'string' ? record.userHandle : '',
    userName: typeof record.userName === 'string' ? record.userName : '',
    userDisplayName: typeof record.userDisplayName === 'string' ? record.userDisplayName : '',
    privateKey,
    publicKey: typeof record.publicKey === 'string' ? record.publicKey : '',
    signCount,
    transports: transports.length > 0 ? transports : ['internal'],
    createdAt:
      typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
  };
}

export function parsePasskeyStore(raw: string | null | undefined): PasskeyStore {
  if (typeof raw !== 'string' || raw.trim().length === 0) return createEmptyPasskeyStore();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createEmptyPasskeyStore();
  }
  const record = asRecord(parsed);
  if (
    !record ||
    record.schemaVersion !== PASSKEY_STORE_SCHEMA_VERSION ||
    !Array.isArray(record.credentials)
  ) {
    return createEmptyPasskeyStore();
  }
  const credentials: PasskeyCredential[] = [];
  for (const item of record.credentials) {
    const credential = normalizeCredential(item);
    if (credential) credentials.push(credential);
  }
  return { schemaVersion: PASSKEY_STORE_SCHEMA_VERSION, credentials };
}

export function serializePasskeyStore(store: PasskeyStore): string {
  return `${JSON.stringify(
    { schemaVersion: PASSKEY_STORE_SCHEMA_VERSION, credentials: store.credentials },
    null,
    2,
  )}\n`;
}

export function appendPasskeyCredential(store: PasskeyStore, credential: PasskeyCredential): PasskeyStore {
  return {
    schemaVersion: PASSKEY_STORE_SCHEMA_VERSION,
    credentials: [...store.credentials, credential],
  };
}

export function replacePasskeyCredential(store: PasskeyStore, credential: PasskeyCredential): PasskeyStore {
  return {
    schemaVersion: PASSKEY_STORE_SCHEMA_VERSION,
    credentials: store.credentials.map((item) => (item.id === credential.id ? credential : item)),
  };
}

// ---------------------------------------------------------------------------
// Authenticator ceremonies
// ---------------------------------------------------------------------------

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function uint16(value: number): Uint8Array {
  return Uint8Array.of((value >>> 8) & 0xff, value & 0xff);
}

function uint32(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function readChallenge(value: unknown): Uint8Array {
  if (typeof value !== 'string' || value.length === 0) {
    throw new WebAuthnError('DataError', 'challenge is missing');
  }
  const bytes = base64UrlToBytes(value);
  if (bytes.length === 0) throw new WebAuthnError('DataError', 'challenge is empty');
  return bytes;
}

function readRpId(raw: unknown, hostname: string): string {
  const rpId = typeof raw === 'string' && raw.trim().length > 0 ? normalizeHostname(raw) : hostname;
  if (!validateRpId(hostname, rpId)) {
    throw new WebAuthnError('SecurityError', `rpId ${rpId} does not match origin host ${hostname}`);
  }
  return rpId;
}

function readCredentialIds(raw: unknown): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(raw)) return ids;
  for (const item of raw) {
    const record = asRecord(item);
    if (record && typeof record.id === 'string' && record.id.length > 0) ids.add(record.id);
  }
  return ids;
}

const UP_FLAG = 0x01;
const UV_FLAG = 0x04;
const AT_FLAG = 0x40;

export function createPasskey(input: CreatePasskeyInput): CreatePasskeyResult {
  const { origin, hostname, options, crypto } = input;
  const challenge = readChallenge(options.challenge);
  const rp = asRecord(options.rp) ?? {};
  const rpId = readRpId(rp.id, hostname);

  const params = Array.isArray(options.pubKeyCredParams) ? options.pubKeyCredParams : [];
  if (params.length > 0) {
    const algs = params
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null)
      .map((item) => item.alg)
      .filter((alg): alg is number => typeof alg === 'number' && Number.isFinite(alg));
    if (algs.length > 0 && !algs.includes(ES256_ALGORITHM)) {
      throw new WebAuthnError('NotSupportedError', 'only ES256 is supported');
    }
  }

  const excluded = readCredentialIds(options.excludeCredentials);
  if (excluded.size > 0) {
    const alreadyRegistered = input.credentials.some(
      (credential) => credential.rpId === rpId && excluded.has(credential.id),
    );
    if (alreadyRegistered) {
      throw new WebAuthnError('InvalidStateError', 'this security key is already registered');
    }
  }

  const user = asRecord(options.user) ?? {};
  const userHandleBytes =
    typeof user.id === 'string' && user.id.length > 0 ? base64UrlToBytes(user.id) : new Uint8Array(0);

  const credentialId = crypto.randomBytes(32);
  const id = bytesToBase64Url(credentialId);
  const pair = crypto.generateP256();

  const rpIdHash = crypto.sha256(new TextEncoder().encode(rpId));
  const signCount = 0;
  const attestedCredentialData = concatBytes([
    new Uint8Array(16),
    uint16(credentialId.length),
    credentialId,
    encodeCoseEs256Key(pair.x, pair.y),
  ]);
  const authData = concatBytes([
    rpIdHash,
    Uint8Array.of(UP_FLAG | UV_FLAG | AT_FLAG),
    uint32(signCount),
    attestedCredentialData,
  ]);
  const attestationObject = encodeCbor(
    new Map<CborValue, CborValue>([
      ['fmt', 'none'],
      ['attStmt', new Map<CborValue, CborValue>()],
      ['authData', authData],
    ]),
  );
  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: 'webauthn.create',
      challenge: bytesToBase64Url(challenge),
      origin,
      crossOrigin: false,
    }),
  );

  const credential: PasskeyCredential = {
    id,
    rpId,
    userHandle: bytesToBase64Url(userHandleBytes),
    userName: typeof user.name === 'string' ? user.name : '',
    userDisplayName: typeof user.displayName === 'string' ? user.displayName : '',
    privateKey: bytesToBase64Url(pair.privateKeyDer),
    publicKey: bytesToBase64Url(pair.publicKeyDer),
    signCount,
    transports: ['internal'],
    createdAt: input.now,
  };

  return {
    credential,
    publicKeyCredential: {
      id,
      rawId: id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientDataJSON: bytesToBase64Url(clientDataJSON),
      attestationObject: bytesToBase64Url(attestationObject),
      authenticatorData: bytesToBase64Url(authData),
      publicKeyAlgorithm: ES256_ALGORITHM,
      publicKey: bytesToBase64Url(pair.publicKeyDer),
      transports: ['internal'],
    },
  };
}

export function getPasskeyAssertion(input: GetPasskeyAssertionInput): GetPasskeyAssertionResult {
  const { origin, hostname, options, crypto } = input;
  const challenge = readChallenge(options.challenge);
  const rpId = readRpId(options.rpId, hostname);

  const allowedIds = readCredentialIds(options.allowCredentials);
  const candidates = input.credentials.filter((credential) => credential.rpId === rpId);
  let chosen: PasskeyCredential | undefined;
  if (allowedIds.size > 0) {
    chosen = candidates.find((credential) => allowedIds.has(credential.id));
  } else {
    chosen = [...candidates].sort((a, b) => b.createdAt - a.createdAt)[0];
  }
  if (!chosen) {
    throw new WebAuthnError('NotAllowedError', 'no matching passkey for this site');
  }

  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: bytesToBase64Url(challenge),
      origin,
      crossOrigin: false,
    }),
  );
  const signCount = (chosen.signCount + 1) >>> 0;
  const rpIdHash = crypto.sha256(new TextEncoder().encode(rpId));
  const authData = concatBytes([rpIdHash, Uint8Array.of(UP_FLAG | UV_FLAG), uint32(signCount)]);
  const clientDataHash = crypto.sha256(clientDataJSON);
  const signature = crypto.signP256(
    base64UrlToBytes(chosen.privateKey),
    concatBytes([authData, clientDataHash]),
  );

  return {
    updated: { ...chosen, signCount },
    publicKeyCredential: {
      id: chosen.id,
      rawId: chosen.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientDataJSON: bytesToBase64Url(clientDataJSON),
      authenticatorData: bytesToBase64Url(authData),
      signature: bytesToBase64Url(signature),
      userHandle: chosen.userHandle.length > 0 ? chosen.userHandle : null,
    },
  };
}
