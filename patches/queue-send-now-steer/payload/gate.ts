/**
 * CLI-side switch for queue-send-now-steer. The CLI bundle lives outside
 * app.asar and cannot see the runtime object; it reads the same settings file
 * the desktop runtime writes. The switch is checked on every click/steer, so
 * toggling the unit in the settings page takes effect without a restart.
 */

interface FsLike {
  readFileSync(path: string, encoding: string): string;
}

interface GateHost {
  fs?: FsLike;
}

interface QueueSendNowSteerGate {
  enabled(): boolean;
}

declare global {
  var __zcodePatchesQueueSendNowSteer: QueueSendNowSteerGate | undefined;
}

let gateHost: GateHost | undefined;

const UNIT_ID = 'queue-send-now-steer';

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
    const fs = gateHost?.fs;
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

export default function install(host: GateHost, _data: undefined): void {
  gateHost = host;
  globalThis.__zcodePatchesQueueSendNowSteer = { enabled };
}
