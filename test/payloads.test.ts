/* The build evaluates each compiled payload once to prove it is a function;
   that is exactly what this test checks. A V8 script compiles the expression
   the same way the app does, without touching the module scope. */

import { Script } from 'node:vm';
import { expect, it } from 'vitest';

import { loadPayloads } from './helpers/payloads.js';

it('payloads compile to a single function expression each', async () => {
  const registry = await loadPayloads();
  expect(registry.keys().length).toBeGreaterThan(0);
  for (const key of registry.keys()) {
    const separator = key.indexOf('/');
    const code = registry.get(key.slice(0, separator), key.slice(separator + 1));
    expect(code.trim().startsWith('('), key).toBe(true);
    // The build wraps the esbuild namespace so the expression evaluates to the
    // payload function itself; a namespace object here once made every payload
    // a silent no-op in the installed app.
    const value = new Script(`(${code})`).runInNewContext({}) as unknown;
    expect(typeof value, key).toBe('function');
  }
});
