/**
 * CLI-side rules for worktree sessions. The bundle is a Node script outside
 * app.asar, so it cannot read the renderer runtime object; the unit switch is
 * read from the same settings file the desktop runtime uses.
 */

interface CliInstructions {
  workingDirectory?: string;
  projectRoot?: string;
  [key: string]: unknown;
}

interface CliHost {
  fs?: FsLike;
}

interface FsLike {
  readFileSync(path: string, encoding: string): string;
  statSync(path: string): { isFile(): boolean };
}

let cliHost: CliHost | undefined;

interface CliRuntimeApi {
  userInstructions(
    workingDirectory: string,
    additionalDirectories: string[] | undefined,
    base: CliInstructions,
  ): CliInstructions;
  worktreeReminder(workingDirectory: string, additionalDirectories: string[] | undefined): string;
}

declare global {
  var __zcodePatchesCli: CliRuntimeApi | undefined;
}

function loadFs(): FsLike | null {
  return cliHost?.fs ?? null;
}

const UNIT_ID = 'worktree-context';
const REMINDER =
  ' - Worktree session: modify files only in the current worktree copy under the Primary working directory; do not edit the source repository through the home workspace path.';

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

function readSettings(): Record<string, unknown> | null {
  try {
    const fs = loadFs();
    if (!fs) return null;
    const envVars = env();
    const override = envVars.ZCODE_DATA_DIR?.trim();
    const home = envVars.HOME?.trim() || '';
    const dataDir =
      override && override.startsWith('/') && !override.split('/').includes('..')
        ? normalizePath(override)
        : home
          ? normalizePath(`${home}/.zcode`)
          : '';
    if (!dataDir) return null;
    const parsed: unknown = JSON.parse(fs.readFileSync(`${dataDir}/zcode-patches/settings.json`, 'utf8'));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function enabled(): boolean {
  const settings = readSettings();
  const units = settings?.units;
  if (typeof units !== 'object' || units === null) return false;
  return (units as Record<string, unknown>)[UNIT_ID] === true;
}

function dataBaseDir(): string {
  const envVars = env();
  return envVars.ZCODE_DATA_BASE_DIR?.trim() || envVars.HOME?.trim() || envVars.USERPROFILE?.trim() || '';
}

function managedWorktreeRoot(): string {
  const base = dataBaseDir();
  return base ? normalizePath(`${base}/.zcode/worktrees`) : '';
}

/** A managed worktree lives under `<dataBase>/.zcode/worktrees/<4hex>/<name>` with a `.git` file. */
function isManagedWorktree(value: string | undefined): boolean {
  if (!value) return false;
  const root = managedWorktreeRoot();
  const target = normalizePath(value);
  if (!root || !target || target === root || !target.startsWith(`${root}/`)) return false;
  const parts = target.slice(root.length + 1).split('/');
  if (parts.length < 2 || !/^[0-9a-f]{4}$/.test(parts[0] ?? '') || !parts[1]) return false;
  try {
    const fs = loadFs();
    if (!fs) return false;
    const stat = fs.statSync(`${root}/${parts[0]}/${parts[1]}/.git`);
    return stat.isFile();
  } catch {
    return false;
  }
}

function fileExists(path: string): boolean {
  try {
    const fs = loadFs();
    if (!fs) return false;
    return fs.statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The home workspace root is the non-worktree additional directory carrying its own AGENTS.md. */
function homeWorkspaceRoot(additionalDirectories: string[] | undefined): string | null {
  const unique = [
    ...new Set(
      (additionalDirectories ?? [])
        .filter((dir): dir is string => typeof dir === 'string' && dir.trim().length > 0)
        .map((dir) => normalizePath(dir))
        .filter((dir) => Boolean(dir) && !isManagedWorktree(dir)),
    ),
  ];
  for (const dir of unique) {
    if (fileExists(`${dir}/AGENTS.md`)) return dir;
  }
  return unique[0] ?? null;
}

function worktreeApi(): CliRuntimeApi {
  const userInstructions = (
    workingDirectory: string,
    additionalDirectories: string[] | undefined,
    base: CliInstructions,
  ): CliInstructions => {
    if (!enabled() || !isManagedWorktree(workingDirectory)) {
      return { ...base, workingDirectory: base.workingDirectory ?? workingDirectory };
    }
    const home = homeWorkspaceRoot(additionalDirectories) ?? managedWorktreeRoot();
    return { ...base, workingDirectory: home, projectRoot: home };
  };

  const worktreeReminder = (
    workingDirectory: string,
    _additionalDirectories: string[] | undefined,
  ): string => {
    if (!enabled() || !isManagedWorktree(workingDirectory)) return '';
    return REMINDER;
  };

  return { userInstructions, worktreeReminder };
}

export default function install(host: CliHost, _data: undefined): void {
  cliHost = host;
  globalThis.__zcodePatchesCli = worktreeApi();
}
