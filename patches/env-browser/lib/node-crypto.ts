/**
 * Node adapter for VaultCrypto. The caller supplies the loaded node:crypto module;
 * this file only imports its types and performs no runtime Node module loading.
 */

import type * as NodeCrypto from 'node:crypto';

import type { VaultCipher, VaultCrypto, VaultDecipher } from './password-vault.js';

export type NodeCryptoModule = Pick<
  typeof NodeCrypto,
  'randomBytes' | 'scryptSync' | 'createCipheriv' | 'createDecipheriv'
>;

function copyBytes(value: Uint8Array): Uint8Array {
  return new Uint8Array(value);
}

export function createNodeVaultCrypto(nodeCryptoModule: NodeCryptoModule): VaultCrypto {
  return {
    randomBytes(length: number): Uint8Array {
      return copyBytes(nodeCryptoModule.randomBytes(length));
    },
    scrypt(
      password: Uint8Array,
      salt: Uint8Array,
      params: { name: 'scrypt'; N: number; r: number; p: number },
    ): Uint8Array {
      const maxmem = Math.max(32 * 1024 * 1024, 256 * params.N * params.r + 1024 * 1024);
      return copyBytes(
        nodeCryptoModule.scryptSync(password, salt, 32, {
          N: params.N,
          r: params.r,
          p: params.p,
          maxmem,
        }),
      );
    },
    createCipheriv(algorithm: 'aes-256-gcm', key: Uint8Array, iv: Uint8Array): VaultCipher {
      const cipher = nodeCryptoModule.createCipheriv(algorithm, key, iv);
      return {
        update(data: Uint8Array): Uint8Array {
          return copyBytes(cipher.update(data));
        },
        final(): Uint8Array {
          return copyBytes(cipher.final());
        },
        getAuthTag(): Uint8Array {
          return copyBytes(cipher.getAuthTag());
        },
        setAAD(data: Uint8Array): void {
          cipher.setAAD(data);
        },
      };
    },
    createDecipheriv(algorithm: 'aes-256-gcm', key: Uint8Array, iv: Uint8Array): VaultDecipher {
      const decipher = nodeCryptoModule.createDecipheriv(algorithm, key, iv);
      return {
        update(data: Uint8Array): Uint8Array {
          return copyBytes(decipher.update(data));
        },
        final(): Uint8Array {
          return copyBytes(decipher.final());
        },
        setAuthTag(tag: Uint8Array): void {
          decipher.setAuthTag(tag);
        },
        setAAD(data: Uint8Array): void {
          decipher.setAAD(data);
        },
      };
    },
  };
}
