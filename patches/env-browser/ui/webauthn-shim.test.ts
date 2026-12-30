// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import guestPreloadPayload from '../payload/guestPreload.js';
import { ENV_BROWSER_IPC } from '../payload/protocol.js';

interface Invocation {
  channel: string;
  payload: unknown;
}

function b64url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function installGuestPreload(options: { passkey: boolean; invocations: Invocation[] }): void {
  guestPreloadPayload({
    electron: {
      contextBridge: {
        exposeInMainWorld(key: string, api: unknown) {
          (window as unknown as Record<string, unknown>)[key] = api;
        },
        executeInMainWorld(details: { func: (...args: unknown[]) => unknown; args?: unknown[] }) {
          details.func(...(details.args ?? []));
        },
      },
      ipcRenderer: {
        invoke(channel: string, ...args: unknown[]) {
          options.invocations.push({ channel, payload: args[0] });
          const record = args[0] as { op?: string; options?: { challenge?: string } } | undefined;
          if (record?.op === 'create') {
            return Promise.resolve({
              ok: true,
              credential: {
                id: 'cred-1',
                rawId: 'cred-1',
                type: 'public-key',
                authenticatorAttachment: 'platform',
                clientDataJSON: b64url(
                  JSON.stringify({
                    type: 'webauthn.create',
                    challenge: record.options?.challenge ?? '',
                    origin: 'https://www.npmjs.com',
                    crossOrigin: false,
                  }),
                ),
                attestationObject: b64url('attestation-object'),
                authenticatorData: b64url('authenticator-data'),
                publicKeyAlgorithm: -7,
                publicKey: b64url('public-key-der'),
                transports: ['internal'],
              },
            });
          }
          if (record?.op === 'get') {
            return Promise.resolve({
              ok: true,
              credential: {
                id: 'cred-1',
                rawId: 'cred-1',
                type: 'public-key',
                authenticatorAttachment: 'platform',
                clientDataJSON: b64url(
                  JSON.stringify({
                    type: 'webauthn.get',
                    challenge: record.options?.challenge ?? '',
                    origin: 'https://www.npmjs.com',
                    crossOrigin: false,
                  }),
                ),
                authenticatorData: b64url('assert-auth-data'),
                signature: b64url('signature-der'),
                userHandle: b64url('user-1'),
              },
            });
          }
          return Promise.resolve({ ok: false, error: { name: 'NotAllowedError', message: 'nope' } });
        },
        sendSync() {
          return { scripts: [], mainScripts: [], siteTheme: null, passkey: options.passkey };
        },
        on() {
          return {};
        },
      },
    },
  });
}

describe('guest WebAuthn shim', () => {
  let invocations: Invocation[];
  let nativeCreate: ReturnType<typeof vi.fn>;
  let nativeGet: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).__zcodePasskeyInstalled;
    delete (window as unknown as Record<string, unknown>).__zcodePasskey;
    invocations = [];
    nativeCreate = vi.fn(() => Promise.resolve('native-create'));
    nativeGet = vi.fn(() => Promise.resolve('native-get'));
    Object.defineProperty(navigator, 'credentials', {
      value: { create: nativeCreate, get: nativeGet },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__zcodePasskeyInstalled;
    delete (window as unknown as Record<string, unknown>).__zcodePasskey;
  });

  it('routes navigator.credentials.create through the bridge and returns WebAuthn-shaped buffers', async () => {
    installGuestPreload({ passkey: true, invocations });

    const challenge = new Uint8Array([1, 2, 3, 4]);
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { id: 'npmjs.com', name: 'npm' },
        user: { id: new TextEncoder().encode('user-1'), name: 'climashscape', displayName: 'climashscape' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        excludeCredentials: [],
        authenticatorSelection: { residentKey: 'preferred' },
      },
    } as never)) as unknown as {
      id: string;
      rawId: ArrayBuffer;
      type: string;
      authenticatorAttachment: string;
      response: {
        clientDataJSON: ArrayBuffer;
        attestationObject: ArrayBuffer;
        getTransports(): string[];
        getPublicKeyAlgorithm(): number;
        getPublicKey(): ArrayBuffer | null;
        getAuthenticatorData(): ArrayBuffer | null;
      };
      getClientExtensionResults(): Record<string, unknown>;
      toJSON(): { rawId: string; response: { clientDataJSON: string } };
    };

    expect(invocations).toHaveLength(1);
    expect(invocations[0]!.channel).toBe(ENV_BROWSER_IPC.passkey);
    expect(invocations[0]!.payload).toMatchObject({
      op: 'create',
      options: {
        challenge: 'AQIDBA',
        rp: { id: 'npmjs.com', name: 'npm' },
        user: { id: 'dXNlci0x', name: 'climashscape', displayName: 'climashscape' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      },
    });
    expect(nativeCreate).not.toHaveBeenCalled();

    expect(credential.id).toBe('cred-1');
    expect(credential.type).toBe('public-key');
    expect(credential.authenticatorAttachment).toBe('platform');
    expect(credential.rawId).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(credential.rawId).length).toBeGreaterThan(0);
    expect(credential.response.clientDataJSON).toBeInstanceOf(ArrayBuffer);
    const clientData = JSON.parse(new TextDecoder().decode(credential.response.clientDataJSON)) as Record<
      string,
      unknown
    >;
    expect(clientData).toMatchObject({ type: 'webauthn.create', challenge: 'AQIDBA' });
    expect(credential.response.getTransports()).toEqual(['internal']);
    expect(credential.response.getPublicKeyAlgorithm()).toBe(-7);
    expect(credential.response.getPublicKey()).toBeInstanceOf(ArrayBuffer);
    expect(credential.getClientExtensionResults()).toEqual({});
    expect(credential.toJSON().response.clientDataJSON).toBe(
      Buffer.from(new Uint8Array(credential.response.clientDataJSON)).toString('base64url'),
    );
  });

  it('routes navigator.credentials.get through the bridge', async () => {
    installGuestPreload({ passkey: true, invocations });

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: new Uint8Array([9, 8, 7]),
        rpId: 'npmjs.com',
        allowCredentials: [{ type: 'public-key', id: new Uint8Array([5, 6]) }],
        userVerification: 'preferred',
      },
    } as never)) as unknown as {
      id: string;
      response: {
        authenticatorData: ArrayBuffer;
        clientDataJSON: ArrayBuffer;
        signature: ArrayBuffer;
        userHandle: ArrayBuffer | null;
      };
      toJSON(): { response: { userHandle: string | null; signature: string } };
    };

    expect(invocations[0]!.payload).toMatchObject({
      op: 'get',
      options: {
        rpId: 'npmjs.com',
        allowCredentials: [{ type: 'public-key', id: 'BQY' }],
      },
    });
    const payload = invocations[0]!.payload as { options: { challenge: string } };
    expect(payload.options.challenge).toBe(Buffer.from(new Uint8Array([9, 8, 7])).toString('base64url'));
    expect(assertion.id).toBe('cred-1');
    expect(assertion.response.authenticatorData).toBeInstanceOf(ArrayBuffer);
    expect(assertion.response.signature).toBeInstanceOf(ArrayBuffer);
    expect(assertion.response.userHandle).toBeInstanceOf(ArrayBuffer);
    expect(assertion.toJSON().response.signature).toBe(
      Buffer.from(new Uint8Array(assertion.response.signature)).toString('base64url'),
    );
  });

  it('leaves navigator.credentials untouched when the bootstrap disables passkeys', async () => {
    installGuestPreload({ passkey: false, invocations });

    const result = await navigator.credentials.create({
      publicKey: { challenge: new Uint8Array(1) },
    } as never);
    expect(result).toBe('native-create');
    expect(nativeCreate).toHaveBeenCalledTimes(1);
    expect((window as unknown as Record<string, unknown>).__zcodePasskeyInstalled).toBeUndefined();
  });

  it('passes non-publicKey calls to the original implementation', async () => {
    installGuestPreload({ passkey: true, invocations });
    const result = await navigator.credentials.get({ password: true } as never);
    expect(result).toBe('native-get');
    expect(invocations).toHaveLength(0);
  });
});
