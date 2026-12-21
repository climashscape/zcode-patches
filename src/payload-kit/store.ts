import {
  emptySecrets,
  emptySettings,
  parseSecrets,
  parseSettings,
  SETTINGS_SCHEMA_VERSION,
  type ParsedSecrets,
  type ParsedSettings,
  type SecretsFile,
  type SettingsFile,
  type UnitCatalogEntry,
} from './settings.js';
import { SchemaTooNewError, schemaVersionOf } from './schema.js';

/** The slice of the file system the store needs; injected so payloads stay testable. */
export interface StoreFs {
  existsSync(path: string): boolean;
  readFileSync(path: string): string;
  writeFileSync(path: string, text: string, options: { mode: number }): void;
  mkdirSync(path: string, options: { recursive: boolean; mode: number }): void;
  renameSync(from: string, to: string): void;
}

export interface LoadedStore {
  settings: SettingsFile;
  secrets: SecretsFile;
  /** Anything that was wrong with the files; defaults were used instead. */
  problems: string[];
  /** A file uses a newer schemaVersion than this build knows; writes must fail closed. */
  blocked: boolean;
  schemas: { settings: number; secrets: number };
  /** In-memory schema upgrades applied while reading, for diagnostics. */
  migrations: string[];
}

export interface SettingsPatch {
  units?: Record<string, unknown>;
  values?: Record<string, unknown>;
}

/** Every directory and file this tool owns under the user's home. */
export interface ToolPaths {
  /** `<dataDir>/zcode-patches` */
  patchesDir: string;
  settingsFile: string;
  secretsFile: string;
  stateFile: string;
  /** Build artifacts and logs. */
  cacheDir: string;
  logDir: string;
}

export function toolPaths(home: {
  dataDir: string;
  cacheHome: string;
  env: Record<string, string | undefined>;
  join: (...parts: string[]) => string;
}): ToolPaths {
  const overrideRaw = home.env.ZCODE_PATCHES_HOME?.trim();
  const override =
    overrideRaw && overrideRaw.startsWith('/') && !overrideRaw.split('/').includes('..')
      ? overrideRaw
      : undefined;
  const cacheDir = override || home.join(home.cacheHome, 'zcode-patches');
  const patchesDir = home.join(home.dataDir, 'zcode-patches');
  return {
    patchesDir,
    settingsFile: home.join(patchesDir, 'settings.json'),
    secretsFile: home.join(patchesDir, 'secrets.json'),
    stateFile: home.join(patchesDir, 'installed.json'),
    cacheDir,
    logDir: home.join(cacheDir, 'logs'),
  };
}

export function loadStore(fs: StoreFs, paths: Pick<ToolPaths, 'settingsFile' | 'secretsFile'>): LoadedStore {
  const settings = readOr(fs, paths.settingsFile, 'settings.json', emptySettings(), parseSettings);
  const secrets = readOr(fs, paths.secretsFile, 'secrets.json', emptySecrets(), parseSecrets);
  return {
    settings: settings.file,
    secrets: secrets.file,
    problems: [...settings.problems, ...secrets.problems],
    blocked: settings.blocked || secrets.blocked,
    schemas: { settings: settings.schemaVersion, secrets: secrets.schemaVersion },
    migrations: [...settings.migrations, ...secrets.migrations],
  };
}

/** Write JSON through a sibling temp file so a crash never leaves a half-written settings file. */
export function writeJsonAtomic(fs: StoreFs, path: string, value: unknown): void {
  assertOwnPath(path);
  const nextVersion = schemaVersionOf(value);
  if (fs.existsSync(path)) {
    const oldText = fs.readFileSync(path);
    let oldVersion: number | undefined;
    try {
      oldVersion = schemaVersionOf(JSON.parse(oldText));
    } catch {
      oldVersion = undefined;
    }
    if (oldVersion !== undefined) {
      if (oldVersion > nextVersion) {
        throw new Error(`${path}: refusing to overwrite schemaVersion ${oldVersion} with ${nextVersion}`);
      }
      if (oldVersion < nextVersion) {
        const backup = `${path}.v${oldVersion}.bak`;
        assertOwnPath(backup);
        fs.writeFileSync(backup, oldText, { mode: 0o600 });
      }
    }
  }
  const temp = `${path}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, path);
}

/**
 * Every file this store touches is built from the tool's own data directory
 * plus a constant name. Refuse anything that is not an absolute path that
 * stays below its starting point, so a corrupted setting cannot redirect a
 * write outside the directory this tool owns.
 */
function assertOwnPath(path: string): void {
  if (!path.startsWith('/') || path.split('/').includes('..')) {
    throw new Error(`refusing a path outside the tool's own directory: ${path}`);
  }
}

/**
 * Merge a patch coming from the settings page. Unknown unit ids and setting
 * keys are refused: the page only ever offers what the built-in catalog lists.
 */
export function applySettingsPatch(
  current: SettingsFile,
  patch: SettingsPatch,
  catalog: readonly UnitCatalogEntry[],
): { settings: SettingsFile; problems: string[] } {
  const problems: string[] = [];
  const settings: SettingsFile = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    units: { ...current.units },
    values: { ...current.values },
  };
  const knownUnits = new Set(catalog.map((unit) => unit.id));
  const knownKeys = new Map(
    catalog.flatMap((unit) => unit.settings.map((setting) => [setting.key, setting] as const)),
  );
  for (const [id, enabled] of Object.entries(patch.units ?? {})) {
    if (!knownUnits.has(id)) problems.push(`unknown unit ${id}`);
    else if (typeof enabled !== 'boolean') problems.push(`unit ${id} needs a boolean`);
    else settings.units[id] = enabled;
  }
  for (const [key, value] of Object.entries(patch.values ?? {})) {
    const setting = knownKeys.get(key);
    if (!setting) problems.push(`unknown setting ${key}`);
    else if (setting.kind === 'secret') problems.push(`setting ${key} is a secret; use set-secret`);
    else settings.values[key] = value as SettingsFile['values'][string];
  }
  return { settings, problems };
}

/** Refuse anything that is not shaped like a patch, before it touches the file. */
export function isSettingsPatch(value: unknown): value is SettingsPatch {
  if (!isPlainObject(value)) return false;
  const units = value.units;
  const values = value.values;
  return (units === undefined || isPlainObject(units)) && (values === undefined || isPlainObject(values));
}

function readOr<T>(
  fs: StoreFs,
  path: string,
  label: string,
  fallback: T,
  parse: (text: string) => ParsedSettings | ParsedSecrets,
): {
  file: T;
  problems: string[];
  blocked: boolean;
  schemaVersion: number;
  migrations: string[];
} {
  try {
    assertOwnPath(path);
  } catch (error) {
    return {
      file: fallback,
      problems: [(error as Error).message],
      blocked: false,
      schemaVersion: 1,
      migrations: [],
    };
  }
  if (!fs.existsSync(path)) {
    return { file: fallback, problems: [], blocked: false, schemaVersion: 1, migrations: [] };
  }
  try {
    const parsed = parse(fs.readFileSync(path));
    return {
      file: parsed.file as T,
      problems: parsed.problems,
      blocked: false,
      schemaVersion: parsed.schemaVersion,
      migrations:
        parsed.migratedFrom === undefined
          ? []
          : [`${label}: schemaVersion ${parsed.migratedFrom} -> ${parsed.schemaVersion} (in memory)`],
    };
  } catch (error) {
    if (error instanceof SchemaTooNewError) {
      return {
        file: fallback,
        problems: [error.message],
        blocked: true,
        schemaVersion: error.found,
        migrations: [],
      };
    }
    return {
      file: fallback,
      problems: [`${path}: ${(error as Error).message}`],
      blocked: false,
      schemaVersion: 1,
      migrations: [],
    };
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
