import type { PayloadRegistry } from '../../src/payload-registry.js';

/**
 * Stand-in for the publish-time payload table. Tests load the compiled
 * expressions into this object before running a build.
 */
export const PAYLOADS: PayloadRegistry & { loaded?: PayloadRegistry } = {
  loaded: undefined,
  get(unit: string, name: string): string {
    if (!PAYLOADS.loaded) throw new Error('payloads are not loaded; call loadPayloads() first');
    return PAYLOADS.loaded.get(unit, name);
  },
  keys(): string[] {
    return PAYLOADS.loaded?.keys() ?? [];
  },
};
