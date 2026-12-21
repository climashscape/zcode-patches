import * as nodeCrypto from 'node:crypto';
import * as nodePath from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolveAutoCredentials } from './lib/credentials.js';

const HOME = '/home/testuser';
const CREDENTIAL_PATH = `${HOME}/.zcode/v2/credentials.json`;

function encryptEnvelope(plain: string, key: Buffer): string {
  const iv = nodeCrypto.randomBytes(12);
  const cipher = nodeCrypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, data].map((part) => part.toString('base64url')).join('.');
}

function sha256Hex(value: string | Buffer): string {
  return nodeCrypto.createHash('sha256').update(value).digest('hex');
}

function fakeFs(files: Record<string, string>) {
  return {
    readFileSync(path: string): string {
      if (Object.prototype.hasOwnProperty.call(files, path)) return files[path]!;
      const error = new Error(`ENOENT: ${path}`) as Error & { code?: string };
      error.code = 'ENOENT';
      throw error;
    },
  };
}

function fakeHost(files: Record<string, string>, keyring?: unknown) {
  return {
    require<T>(id: string): T {
      switch (id) {
        case 'node:fs':
          return fakeFs(files) as T;
        case 'node:path':
          return nodePath as T;
        case 'node:os':
          return {
            homedir: () => HOME,
            platform: () => 'linux',
            userInfo: () => ({ username: 'testuser' }),
          } as T;
        case 'node:crypto':
          return nodeCrypto as unknown as T;
        case '@napi-rs/keyring':
          return keyring as T;
        default:
          throw new Error(`unexpected module ${id}`);
      }
    },
  };
}

function vibeConfig(key: string): string {
  return JSON.stringify({ apiKey: key });
}

describe('auto credentials', () => {
  it('reads a plain token, the device id fallback and the VibeCafe key', async () => {
    const files = {
      [CREDENTIAL_PATH]: JSON.stringify({ zcodejwttoken: 'plain-jwt' }),
      [`${HOME}/.zcode/v2/onboarding-record.json`]: JSON.stringify({ deviceMid: 'mid-onboarding' }),
      [`${HOME}/.vibe-usage/config.json`]: vibeConfig(['vibe', 'key'].join('-')),
    };
    const creds = await resolveAutoCredentials(fakeHost(files), {});
    expect(creds).toEqual({
      startPlan: { token: 'plain-jwt', deviceMid: 'mid-onboarding' },
      local: { apiKey: ['vibe', 'key'].join('-') },
    });
  });

  it('prefers telemetry-state deviceMid when both local state files exist', async () => {
    const files = {
      [`${HOME}/.zcode/v2/telemetry-state.json`]: JSON.stringify({ deviceMid: 'mid-telemetry' }),
      [`${HOME}/.zcode/v2/onboarding-record.json`]: JSON.stringify({ deviceMid: 'mid-onboarding' }),
    };
    const creds = await resolveAutoCredentials(fakeHost(files), {});
    expect(creds.startPlan.deviceMid).toBe('mid-telemetry');
  });

  it('decrypts enc:v2 env credentials from the environment secret', async () => {
    const secret = 'managed-secret-'.padEnd(40, 'x');
    const key = Buffer.from(sha256Hex(secret), 'hex');
    const raw = `enc:v2:env:${sha256Hex(key).slice(0, 24)}:${encryptEnvelope('env-jwt', key)}`;
    const files = { [CREDENTIAL_PATH]: JSON.stringify({ zcodejwttoken: raw }) };
    const creds = await resolveAutoCredentials(fakeHost(files), { ZCODE_CREDENTIAL_SECRET: secret });
    expect(creds.startPlan.token).toBe('env-jwt');
  });

  it('decrypts enc:v2 env credentials from the sibling secret file', async () => {
    const secret = 'file-secret-'.padEnd(40, 'y');
    const key = Buffer.from(sha256Hex(secret), 'hex');
    const raw = `enc:v2:env:${sha256Hex(key).slice(0, 24)}:${encryptEnvelope('file-jwt', key)}`;
    const files = {
      [CREDENTIAL_PATH]: JSON.stringify({ zcodejwttoken: raw }),
      [`${HOME}/.zcode/v2/credential-secret`]: secret,
    };
    const creds = await resolveAutoCredentials(fakeHost(files), {});
    expect(creds.startPlan.token).toBe('file-jwt');
  });

  it('decrypts enc:v2 os credentials through the system keyring', async () => {
    const key = nodeCrypto.randomBytes(32);
    const calls: Array<{ service: string; username: string; options?: unknown }> = [];
    const password = key.toString('base64url');
    class AsyncEntry {
      constructor(service: string, username: string, options?: unknown) {
        calls.push({ service, username, options });
      }
      getPassword(): Promise<string | null> {
        return Promise.resolve(password);
      }
    }
    const raw = `enc:v2:os:${sha256Hex(key).slice(0, 24)}:${encryptEnvelope('os-jwt', key)}`;
    const files = { [CREDENTIAL_PATH]: JSON.stringify({ zcodejwttoken: raw }) };
    const creds = await resolveAutoCredentials(fakeHost(files, { AsyncEntry }), {});
    expect(creds.startPlan.token).toBe('os-jwt');
    expect(calls[0]?.service).toBe('ZCode Credential Encryption');
    expect(calls[0]?.username).toBe(sha256Hex(nodePath.resolve(CREDENTIAL_PATH)));
    expect(calls[0]?.options).toEqual({ linux: { store: 'secret-service' } });
  });

  it('decrypts legacy enc:v1 credentials with the machine fallback', async () => {
    const fallback = `zcode-credential-fallback:linux:${HOME}:testuser`;
    const key = Buffer.from(sha256Hex(fallback), 'hex');
    const raw = `enc:v1:${encryptEnvelope('v1-jwt', key)}`;
    const files = { [CREDENTIAL_PATH]: JSON.stringify({ zcodejwttoken: raw }) };
    const creds = await resolveAutoCredentials(fakeHost(files), {});
    expect(creds.startPlan.token).toBe('v1-jwt');
  });

  it('returns empty values when files are missing or a credential cannot be decrypted', async () => {
    expect(await resolveAutoCredentials(fakeHost({}), {})).toEqual({
      startPlan: { token: '', deviceMid: '' },
      local: { apiKey: '' },
    });

    const raw = `enc:v2:os:${'0'.repeat(24)}:bad.envelope.here`;
    class LockedEntry {
      getPassword(): Promise<string | null> {
        return Promise.resolve(null);
      }
    }
    const locked = await resolveAutoCredentials(
      fakeHost({ [CREDENTIAL_PATH]: JSON.stringify({ zcodejwttoken: raw }) }, { AsyncEntry: LockedEntry }),
      {},
    );
    expect(locked.startPlan.token).toBe('');

    const broken = await resolveAutoCredentials(fakeHost({ [CREDENTIAL_PATH]: '{not json' }), {});
    expect(broken.startPlan.token).toBe('');
  });

  it('honours ZCODE_DATA_DIR and ZCODE_VIBE_CONFIG overrides', async () => {
    const files = {
      '/tmp/zd/v2/credentials.json': JSON.stringify({ zcodejwttoken: 'override-jwt' }),
      '/tmp/zd/v2/telemetry-state.json': JSON.stringify({ deviceMid: 'override-mid' }),
      '/tmp/vibe.json': vibeConfig(['override', 'key'].join('-')),
    };
    const creds = await resolveAutoCredentials(fakeHost(files), {
      ZCODE_DATA_DIR: '/tmp/zd',
      ZCODE_VIBE_CONFIG: '/tmp/vibe.json',
    });
    expect(creds).toEqual({
      startPlan: { token: 'override-jwt', deviceMid: 'override-mid' },
      local: { apiKey: ['override', 'key'].join('-') },
    });
  });
});
