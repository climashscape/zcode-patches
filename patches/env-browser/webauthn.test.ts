import * as nodeCrypto from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { createNodeWebAuthnCrypto } from './lib/node-crypto.js';
import {
  WebAuthnError,
  appendPasskeyCredential,
  base64UrlToBytes,
  bytesToBase64Url,
  createEmptyPasskeyStore,
  createPasskey,
  encodeCbor,
  encodeCoseEs256Key,
  getPasskeyAssertion,
  hostAllowedByDomainList,
  normalizeWebAuthnOrigin,
  parsePasskeyStore,
  replacePasskeyCredential,
  serializePasskeyStore,
  validateRpId,
} from './lib/webauthn.js';

const webCrypto = createNodeWebAuthnCrypto(nodeCrypto);

function errorName(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.name : '';
  }
  throw new Error('expected function to throw');
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function registerWith(credentials: ReturnType<typeof createPasskey>['credential'][] = []) {
  return createPasskey({
    origin: 'https://www.npmjs.com',
    hostname: 'www.npmjs.com',
    options: {
      challenge: bytesToBase64Url(nodeCrypto.randomBytes(32)),
      rp: { id: 'npmjs.com', name: 'npm' },
      user: {
        id: bytesToBase64Url(Buffer.from('user-1')),
        name: 'climashscape',
        displayName: 'climashscape',
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      excludeCredentials: [],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      attestation: 'none',
    },
    credentials,
    crypto: webCrypto,
    now: 1_700_000_000_000,
  });
}

describe('webauthn base64url and CBOR', () => {
  it('round-trips base64url without padding and rejects invalid input', () => {
    for (const bytes of [
      new Uint8Array(0),
      Uint8Array.of(0),
      Uint8Array.of(0xff, 0xfe, 0xfd),
      new Uint8Array(nodeCrypto.randomBytes(32)),
    ]) {
      const encoded = bytesToBase64Url(bytes);
      expect(encoded).not.toMatch(/[+/=]/u);
      expect(base64UrlToBytes(encoded)).toEqual(bytes);
    }
    expect(() => base64UrlToBytes('a')).toThrow(WebAuthnError);
    expect(() => base64UrlToBytes('!!')).toThrow(WebAuthnError);
  });

  it('encodes a COSE ES256 key in canonical byte order', () => {
    const x = new Uint8Array(32).fill(0x11);
    const y = new Uint8Array(32).fill(0x22);
    const cose = encodeCoseEs256Key(x, y);
    expect(hex(cose)).toBe(`a5010203262001215820${'11'.repeat(32)}225820${'22'.repeat(32)}`);
  });

  it('encodes text maps and byte strings', () => {
    const encoded = encodeCbor(
      new Map<number | string | Uint8Array, number | string | Uint8Array>([
        ['fmt', 'none'],
        ['count', 24],
        ['data', Uint8Array.of(1, 2)],
        ['neg', -7],
      ]),
    );
    expect(encoded[0]).toBe(0xa4);
    expect(Buffer.from(encoded).toString('utf8')).toContain('none');
    expect(encoded).toContain(0x18);
    expect(encoded).toContain(0x26);
    expect(encoded).toContain(0x42);
  });
});

describe('webauthn origin and RP ID validation', () => {
  it('accepts registrable subdomains and rejects public suffixes', () => {
    expect(validateRpId('www.npmjs.com', 'npmjs.com')).toBe(true);
    expect(validateRpId('www.npmjs.com', 'www.npmjs.com')).toBe(true);
    expect(validateRpId('a.b.example.com', 'b.example.com')).toBe(true);
    expect(validateRpId('a.b.example.com', 'example.com')).toBe(true);
    expect(validateRpId('www.npmjs.com', 'registry.npmjs.com')).toBe(false);
    expect(validateRpId('evil.com', 'com')).toBe(false);
    expect(validateRpId('www.foo.co.uk', 'co.uk')).toBe(false);
    expect(validateRpId('www.foo.co.uk', 'foo.co.uk')).toBe(true);
    expect(validateRpId('127.0.0.1', '127.0.0.1')).toBe(true);
  });

  it('only treats HTTPS and loopback HTTP as WebAuthn origins', () => {
    expect(normalizeWebAuthnOrigin('https://www.npmjs.com/settings/climashscape/tfa')).toEqual({
      origin: 'https://www.npmjs.com',
      hostname: 'www.npmjs.com',
    });
    expect(normalizeWebAuthnOrigin('http://www.npmjs.com/')).toBeNull();
    expect(normalizeWebAuthnOrigin('http://localhost:3000/page')).toEqual({
      origin: 'http://localhost:3000',
      hostname: 'localhost',
    });
    expect(normalizeWebAuthnOrigin('file:///etc/passwd')).toBeNull();
  });

  it('matches the optional domain allowlist', () => {
    expect(hostAllowedByDomainList('www.npmjs.com', '')).toBe(true);
    expect(hostAllowedByDomainList('www.npmjs.com', 'npmjs.com')).toBe(true);
    expect(hostAllowedByDomainList('npmjs.com', 'npmjs.com, github.com')).toBe(true);
    expect(hostAllowedByDomainList('evil.com', 'npmjs.com')).toBe(false);
  });
});

describe('webauthn registration and assertion', () => {
  it('creates an attestation with a valid authData layout', () => {
    const created = registerWith();
    expect(created.credential.rpId).toBe('npmjs.com');
    expect(created.credential.userHandle).toBe(bytesToBase64Url(Buffer.from('user-1')));
    expect(created.credential.signCount).toBe(0);
    expect(created.publicKeyCredential.id).toBe(created.credential.id);
    expect(created.publicKeyCredential.authenticatorAttachment).toBe('platform');

    const clientData = JSON.parse(
      Buffer.from(base64UrlToBytes(created.publicKeyCredential.clientDataJSON)).toString('utf8'),
    ) as Record<string, unknown>;
    expect(clientData).toEqual({
      type: 'webauthn.create',
      challenge: expect.any(String),
      origin: 'https://www.npmjs.com',
      crossOrigin: false,
    });

    const authData = base64UrlToBytes(created.publicKeyCredential.authenticatorData);
    expect(hex(authData.subarray(0, 32))).toBe(
      nodeCrypto.createHash('sha256').update('npmjs.com').digest('hex'),
    );
    expect(authData[32]).toBe(0x45);
    expect(hex(authData.subarray(33, 37))).toBe('00000000');
    expect(hex(authData.subarray(37, 53))).toBe('00'.repeat(16));
    const credentialLength = (authData[53]! << 8) | authData[54]!;
    expect(credentialLength).toBe(32);
    expect(hex(authData.subarray(55, 55 + credentialLength))).toBe(
      hex(base64UrlToBytes(created.credential.id)),
    );

    const attestation = Buffer.from(base64UrlToBytes(created.publicKeyCredential.attestationObject));
    expect(attestation[0]).toBe(0xa3);
    expect(attestation.includes(Buffer.from('none'))).toBe(true);
  });

  it('returns an assertion whose signature verifies with the stored public key', () => {
    const created = registerWith();
    const store = appendPasskeyCredential(createEmptyPasskeyStore(), created.credential);
    const challenge = bytesToBase64Url(nodeCrypto.randomBytes(32));
    const asserted = getPasskeyAssertion({
      origin: 'https://www.npmjs.com',
      hostname: 'www.npmjs.com',
      options: {
        challenge,
        rpId: 'npmjs.com',
        allowCredentials: [{ type: 'public-key', id: created.credential.id }],
        userVerification: 'preferred',
      },
      credentials: store.credentials,
      crypto: webCrypto,
      now: 1_700_000_001_000,
    });

    expect(asserted.updated.signCount).toBe(1);
    expect(asserted.publicKeyCredential.userHandle).toBe(created.credential.userHandle);

    const clientDataJson = Buffer.from(base64UrlToBytes(asserted.publicKeyCredential.clientDataJSON));
    expect(JSON.parse(clientDataJson.toString('utf8'))).toEqual({
      type: 'webauthn.get',
      challenge,
      origin: 'https://www.npmjs.com',
      crossOrigin: false,
    });

    const authData = base64UrlToBytes(asserted.publicKeyCredential.authenticatorData);
    expect(authData).toHaveLength(37);
    expect(authData[32]).toBe(0x05);
    expect(hex(authData.subarray(33, 37))).toBe('00000001');

    const publicKey = nodeCrypto.createPublicKey({
      key: Buffer.from(base64UrlToBytes(created.credential.publicKey)),
      format: 'der',
      type: 'spki',
    });
    const clientDataHash = nodeCrypto.createHash('sha256').update(clientDataJson).digest();
    const signed = Buffer.concat([Buffer.from(authData), clientDataHash]);
    const signature = Buffer.from(base64UrlToBytes(asserted.publicKeyCredential.signature));
    expect(nodeCrypto.verify('sha256', signed, publicKey, signature)).toBe(true);
  });

  it('falls back to the newest stored credential when allowCredentials is empty', () => {
    const first = registerWith();
    const second = registerWith([first.credential]);
    const newer = { ...second.credential, createdAt: 1_700_000_002_000 };
    const asserted = getPasskeyAssertion({
      origin: 'https://www.npmjs.com',
      hostname: 'www.npmjs.com',
      options: { challenge: bytesToBase64Url(nodeCrypto.randomBytes(32)), rpId: 'npmjs.com' },
      credentials: [first.credential, newer],
      crypto: webCrypto,
      now: 1_700_000_002_000,
    });
    expect(asserted.updated.id).toBe(newer.id);
  });

  it('does not block an excluded credential that belongs to another rpId', () => {
    const created = registerWith();
    const other = createPasskey({
      origin: 'https://other.example',
      hostname: 'other.example',
      options: {
        challenge: bytesToBase64Url(nodeCrypto.randomBytes(32)),
        rp: { id: 'other.example', name: 'other' },
        user: { id: bytesToBase64Url(Buffer.from('user-2')) },
      },
      credentials: [],
      crypto: webCrypto,
      now: 1_700_000_003_000,
    });
    const second = createPasskey({
      origin: 'https://www.npmjs.com',
      hostname: 'www.npmjs.com',
      options: {
        challenge: bytesToBase64Url(nodeCrypto.randomBytes(32)),
        rp: { id: 'npmjs.com', name: 'npm' },
        user: { id: bytesToBase64Url(Buffer.from('user-1')) },
        excludeCredentials: [{ type: 'public-key', id: other.credential.id }],
      },
      credentials: [created.credential],
      crypto: webCrypto,
      now: 1_700_000_003_001,
    });
    expect(second.credential.rpId).toBe('npmjs.com');
  });

  it('raises DOM-style error names for invalid state, wrong origin and missing credentials', () => {
    const created = registerWith();
    expect(
      errorName(() =>
        createPasskey({
          origin: 'https://www.npmjs.com',
          hostname: 'www.npmjs.com',
          options: {
            challenge: bytesToBase64Url(nodeCrypto.randomBytes(32)),
            rp: { id: 'npmjs.com' },
            user: { id: bytesToBase64Url(Buffer.from('user-1')) },
            excludeCredentials: [{ type: 'public-key', id: created.credential.id }],
          },
          credentials: [created.credential],
          crypto: webCrypto,
          now: 1,
        }),
      ),
    ).toBe('InvalidStateError');
    expect(
      errorName(() =>
        createPasskey({
          origin: 'https://evil.example',
          hostname: 'evil.example',
          options: {
            challenge: bytesToBase64Url(nodeCrypto.randomBytes(32)),
            rp: { id: 'npmjs.com' },
            user: { id: bytesToBase64Url(Buffer.from('user-1')) },
          },
          credentials: [],
          crypto: webCrypto,
          now: 1,
        }),
      ),
    ).toBe('SecurityError');
    expect(
      errorName(() =>
        getPasskeyAssertion({
          origin: 'https://www.npmjs.com',
          hostname: 'www.npmjs.com',
          options: {
            challenge: bytesToBase64Url(nodeCrypto.randomBytes(32)),
            rpId: 'npmjs.com',
            allowCredentials: [{ type: 'public-key', id: bytesToBase64Url(Buffer.from('missing')) }],
          },
          credentials: [created.credential],
          crypto: webCrypto,
          now: 1,
        }),
      ),
    ).toBe('NotAllowedError');
  });
});

describe('webauthn credential store', () => {
  it('round-trips through JSON and tolerates corrupt input', () => {
    const created = registerWith();
    const store = replacePasskeyCredential(
      appendPasskeyCredential(createEmptyPasskeyStore(), created.credential),
      { ...created.credential, signCount: 3 },
    );
    expect(store.credentials[0]?.signCount).toBe(3);
    expect(parsePasskeyStore(serializePasskeyStore(store))).toEqual(store);
    expect(parsePasskeyStore(null)).toEqual(createEmptyPasskeyStore());
    expect(parsePasskeyStore('not json')).toEqual(createEmptyPasskeyStore());
    expect(parsePasskeyStore('{"schemaVersion":99,"credentials":[]}')).toEqual(createEmptyPasskeyStore());
    expect(
      parsePasskeyStore('{"schemaVersion":1,"credentials":[{"id":"","rpId":"","privateKey":""}]}'),
    ).toEqual(createEmptyPasskeyStore());
  });
});
