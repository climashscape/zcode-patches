import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PayloadRegistry } from '../../src/payload-registry.js';
import { compilePayloads } from '../../scripts/compile-payloads.mjs';
import { PAYLOADS } from './payloads-registry.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Compiles payloads with esbuild once and installs them in the test registry,
 * so tests exercise exactly the expression strings the published package ships.
 */
export async function loadPayloads(): Promise<PayloadRegistry> {
  if (!PAYLOADS.loaded) {
    const table = await compilePayloads(root);
    PAYLOADS.loaded = {
      get(unit: string, name: string): string {
        const code = table.get(`${unit}/${name}`);
        if (code === undefined) throw new Error(`no compiled payload for ${unit}/${name}`);
        return code;
      },
      keys(): string[] {
        return [...table.keys()];
      },
    };
  }
  return PAYLOADS.loaded;
}
