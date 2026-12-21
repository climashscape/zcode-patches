import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { name?: unknown; version?: unknown };
if (pkg.name !== 'zcode-patches' || typeof pkg.version !== 'string' || !pkg.version) {
  throw new Error('package.json is missing the zcode-patches version');
}

/** package.json is the only source of the tool version; dist is injected by scripts/build.mjs. */
export const TOOL_VERSION = pkg.version;
