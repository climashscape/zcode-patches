/**
 * Compiled patch payloads. Each entry is a JS expression of the form
 * `(host, data) => { … }` produced by `scripts/build.mjs` from the TypeScript
 * sources under `patches/<id>/payload/`. The key is `<unit id>/<payload name>`.
 */
export interface PayloadRegistry {
  get(unit: string, name: string): string;
  keys(): string[];
}

export const PAYLOADS: PayloadRegistry;
