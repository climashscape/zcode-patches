// Compiles every patch payload to a self-contained JS expression.
//
// A payload is a TypeScript module with a default export of the shape
// `(host, data) => { … }`. Bundling it with esbuild inlines everything it
// imports from the payload kit, so the output only references its two
// parameters, language builtins and the runtime globals it is allowed to use.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { build } from 'esbuild';

/** @returns {Promise<Map<string, string>>} key `<unit>/<name>` → `(host, data) => {…}` expression */
export async function compilePayloads(repoRoot) {
  const payloads = new Map();
  let units;
  try {
    units = await readdir(join(repoRoot, 'patches'), { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return payloads;
    throw error;
  }
  for (const unit of units.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!unit.isDirectory()) continue;
    const dir = join(repoRoot, 'patches', unit.name, 'payload');
    let entries;
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of entries.filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts')).sort()) {
      const key = `${unit.name}/${name.slice(0, -'.ts'.length)}`;
      // Helper modules under payload/ have no default export and no entry of
      // their own; they are inlined into whichever payload imports them.
      const code = await compileExpression(join(dir, name), repoRoot);
      if (code !== undefined) payloads.set(key, code);
    }
  }
  return payloads;
}

export async function compileExpression(entryFile, repoRoot) {
  const GLOBAL = '__zcodePatchesPayload';
  const result = await build({
    entryPoints: [entryFile],
    absWorkingDir: repoRoot,
    bundle: true,
    write: false,
    format: 'iife',
    globalName: GLOBAL,
    platform: 'neutral',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    // Node built-ins reach the host process through a dynamic import, which
    // stays in the output; anything else a payload imports gets inlined.
    external: ['node:*'],
    logLevel: 'silent',
  });
  const text = result.outputFiles[0].text.trim();
  const match = new RegExp(`^(?:"use strict";)?var ${GLOBAL}\\s*=\\s*([\\s\\S]*?);?\\s*$`).exec(text);
  if (!match) {
    throw new Error(`${entryFile}: unexpected payload output shape: ${text.slice(0, 120)}`);
  }
  // esbuild wraps an entry with exports in a namespace object; a payload is
  // always the default export. `.default ?? value` also accepts an esbuild
  // version that emits the function itself.
  const code = `((value) => value.default ?? value)(${match[1]})`;
  let value;
  try {
    value = new Function(`return (${code})`)();
  } catch (error) {
    throw new Error(`${entryFile}: the compiled payload does not evaluate: ${error.message}`);
  }
  // A module with no default export is a helper that will be inlined elsewhere.
  if (typeof value === 'object' && value !== null && !('default' in value)) return undefined;
  if (typeof value !== 'function') {
    throw new Error(`${entryFile}: the compiled payload is a ${typeof value}, not a function`);
  }
  return code;
}
