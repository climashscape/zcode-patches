import { existsSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import { delimiter, dirname, join, resolve, sep } from 'node:path';

import { AsarReader } from './engine/asar/archive.js';
import { assertPristine } from './engine/build.js';
import { PatchError } from './engine/errors.js';
import { fail } from './output.js';

/** Where the app keeps `app.asar` and the other resource files. */
export interface Client {
  resourcesDir: string;
  /** The archive the app loads. */
  liveArchive: string;
  /** Pristine copy kept next to it once this tool has installed once, else undefined. */
  backupArchive?: string;
  /** The Node CLI bundle beside the archive, when this client ships one. */
  liveCli?: string;
  /** Pristine copy of the CLI bundle kept on first CLI install. */
  backupCli?: string;
  /** Directory holding the CLI bundle (`resources/glm`). */
  cliDir?: string;
}

const RESOURCE_CANDIDATES = [
  '/opt/ZCode/resources',
  '/usr/lib/zcode/resources',
  '/usr/lib64/zcode/resources',
  '/usr/share/zcode/resources',
  '/usr/local/share/zcode/resources',
];

/** Accept an absolute directory without `..`; anything else is ignored. */
function envDir(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw || !raw.startsWith('/') || raw.split('/').includes('..')) return undefined;
  return raw;
}

function resourceCandidates(): string[] {
  const dataDirs = (process.env.XDG_DATA_DIRS ?? '/usr/local/share:/usr/share')
    .split(delimiter)
    .map((dir) => envDir(dir))
    .filter((dir): dir is string => dir !== undefined);
  const fromPath = (dataDirs.length > 0 ? dataDirs : ['/usr/local/share', '/usr/share']).flatMap((dir) => [
    join(dir, 'zcode', 'resources'),
    join(dir, 'ZCode', 'resources'),
  ]);
  const resources = envDir(process.env.ZCODE_RESOURCES);
  const home = envDir(process.env.ZCODE_HOME);
  return [
    ...(resources ? [resources] : []),
    ...(home ? [join(home, 'resources')] : []),
    ...RESOURCE_CANDIDATES,
    ...fromPath,
  ].map((dir) => resolve(dir));
}

/** Find the installed client; an explicit directory wins over detection. */
export function findClient(explicit?: string): Client {
  if (explicit) return clientAt(resolve(explicit));
  for (const dir of resourceCandidates()) {
    if (existsSync(join(dir, 'app.asar'))) return clientAt(dir);
  }
  return fail(
    'client-not-found',
    'no ZCode installation found; pass --resources <dir> pointing at the directory that holds app.asar',
  );
}

function clientAt(resourcesDir: string): Client {
  const liveArchive = join(resourcesDir, 'app.asar');
  if (!existsSync(liveArchive)) {
    return fail('client-not-found', `${resourcesDir} has no app.asar`);
  }
  const backupArchive = join(resourcesDir, 'app.asar.orig');
  const cliDir = join(resourcesDir, 'glm');
  const liveCli = join(cliDir, 'zcode.cjs');
  const backupCli = join(cliDir, 'zcode.cjs.orig');
  return {
    resourcesDir,
    liveArchive,
    ...(existsSync(backupArchive) ? { backupArchive } : {}),
    ...(existsSync(liveCli) ? { liveCli, cliDir } : {}),
    ...(existsSync(liveCli) && existsSync(backupCli) ? { backupCli } : {}),
  };
}

/**
 * The pristine archive to build from: the one given, else the backup copy,
 * else the live archive if nothing has patched it yet.
 */
export function officialArchive(client: Client, explicit?: string): string {
  if (explicit) {
    const path = resolve(explicit);
    if (!existsSync(path)) return fail('not-found', `no such file: ${path}`);
    return assertOfficial(path);
  }
  if (client.backupArchive) {
    const reason = notOfficial(client.backupArchive);
    if (reason === undefined) return client.backupArchive;
    throw reason;
  }
  return assertOfficial(client.liveArchive);
}

function assertOfficial(path: string): string {
  const reason = notOfficial(path);
  if (reason) throw reason;
  return path;
}

/** Why `path` cannot be built from, or undefined when it is a clean official archive. */
function notOfficial(path: string): PatchError | undefined {
  const archive = AsarReader.open(path);
  try {
    const shape = archive.intact();
    if (!shape.ok)
      return new PatchError('corrupt-archive', `${path} is truncated or damaged: ${shape.reason}`);
    assertPristine(archive);
    return undefined;
  } catch (error) {
    if (error instanceof PatchError) return error;
    throw error;
  } finally {
    archive.close();
  }
}

/** Process ids of the app's own binaries running from this installation. */
export function clientPids(resourcesDir: string): number[] {
  const installRoot = dirname(resourcesDir) + sep;
  const pids: number[] = [];
  for (const name of existsSync('/proc') ? readdirSync('/proc') : []) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      if (readlinkSync(`/proc/${name}/exe`).startsWith(installRoot)) pids.push(Number(name));
    } catch {
      // Not readable: a process of another user, or already gone.
    }
  }
  return pids.sort((a, b) => a - b);
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
