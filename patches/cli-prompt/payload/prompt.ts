/**
 * CLI-side prompt switch. The CLI bundle is a Node script outside app.asar, so
 * it cannot see the renderer runtime object; the unit switch is read from the
 * same settings file the desktop runtime uses, before the prompt constants of
 * the bundle are evaluated.
 */

interface FsLike {
  readFileSync(path: string, encoding: string): string;
}

interface CliPromptHost {
  fs?: FsLike;
}

declare global {
  var __zcodePatchesCliPromptOn: boolean | undefined;
}

let cliHost: CliPromptHost | undefined;

const UNIT_ID = 'cli-prompt';

function env(): Record<string, string | undefined> {
  return typeof process !== 'undefined' ? process.env : {};
}

/** Collapse duplicate slashes and resolve `.`/`..` without relying on node:path in the payload. */
function normalizePath(value: string): string {
  const raw = value.trim().replace(/\\/g, '/');
  if (!raw) return '';
  const absolute = raw.startsWith('/');
  const parts: string[] = [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
      continue;
    }
    parts.push(part);
  }
  const joined = `${absolute ? '/' : ''}${parts.join('/')}`;
  return joined || (absolute ? '/' : '');
}

function dataDir(): string {
  const envVars = env();
  const override = envVars.ZCODE_DATA_DIR?.trim();
  if (override && override.startsWith('/') && !override.split('/').includes('..')) {
    return normalizePath(override);
  }
  const home = envVars.HOME?.trim() || '';
  return home ? normalizePath(`${home}/.zcode`) : '';
}

function enabled(): boolean {
  try {
    const fs = cliHost?.fs;
    const dir = dataDir();
    if (!fs || !dir) return false;
    const parsed: unknown = JSON.parse(fs.readFileSync(`${dir}/zcode-patches/settings.json`, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return false;
    const units = (parsed as Record<string, unknown>).units;
    if (typeof units !== 'object' || units === null) return false;
    return (units as Record<string, unknown>)[UNIT_ID] === true;
  } catch {
    return false;
  }
}

export default function install(host: CliPromptHost, _data: undefined): void {
  cliHost = host;
  globalThis.__zcodePatchesCliPromptOn = enabled();
}
