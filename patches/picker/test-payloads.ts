import { join } from 'node:path';

import { compileExpression } from '../../scripts/compile-payloads.mjs';
import type { PayloadRegistry } from '../../src/payload-registry.js';

/** The only payloads a picker build can reach: the unit itself and its runtime dependency. */
const PAYLOADS: Record<string, string[]> = {
  runtime: ['main', 'host', 'preload', 'renderer'],
  picker: ['runtime'],
};

/**
 * Compile just these payloads. `test/helpers/payloads.ts` compiles every unit in
 * `patches/`, so an unrelated unit that is mid-edit breaks every test run; the
 * picker tests only need the runtime dependency and their own payload.
 */
export async function loadPickerPayloads(): Promise<PayloadRegistry> {
  const root = process.cwd();
  const table = new Map<string, string>();
  for (const [unit, names] of Object.entries(PAYLOADS)) {
    for (const name of names) {
      const file = join(root, 'patches', unit, 'payload', `${name}.ts`);
      table.set(`${unit}/${name}`, await compileExpression(file, root));
    }
  }
  return {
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
