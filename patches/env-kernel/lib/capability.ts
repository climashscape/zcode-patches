import {
  assertSafeAbsolutePath,
  assertSafePathSegment,
  isPathWithin,
  isValidVersion,
  normalizeSafeRelativePath,
  resolvePackagePath,
  type EnvPaths,
} from './paths.js';
import {
  ensureDirectory,
  readBytes,
  readJsonFile,
  readText,
  removePath,
  removeQuietly,
  writeJsonAtomic,
  type EnvFs,
} from './store.js';
import {
  ENV_SCHEMA_VERSION,
  EnvError,
  isJsonValue,
  isPlainObject,
  toEnvError,
  type CapabilityActiveState,
  type CapabilityAction,
  type CapabilityFailure,
  type CapabilityListingResult,
  type CapabilityManifest,
  type CapabilityPageEntry,
  type CapabilityRecord,
  type CapabilityRemovalResult,
  type CapabilityResult,
  type CapabilityRunAt,
  type CapabilityUi,
  type CapabilityWorld,
  type ManifestValidationResult,
} from './types.js';

const TOP_LEVEL_FIELDS = new Set([
  'id',
  'version',
  'name',
  'description',
  'app',
  'page',
  'background',
  'actions',
  'ui',
  'permissions',
]);
const PAGE_FIELDS = new Set(['matches', 'runAt', 'world', 'js', 'css']);
const ACTION_FIELDS = new Set(['id', 'label', 'description', 'js']);
const UI_ARRAY_FIELDS = new Set(['toolbarButtons', 'sidePanels', 'menus', 'newTabWidgets']);
const UI_FIELDS = new Set([...UI_ARRAY_FIELDS, 'settings']);
const RUN_AT_VALUES: ReadonlySet<string> = new Set<CapabilityRunAt>([
  'document-start',
  'document-end',
  'document-idle',
]);
const WORLD_VALUES: ReadonlySet<string> = new Set<CapabilityWorld>(['isolated', 'main']);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateStringArray(
  value: unknown,
  path: string,
  options: { allowEmpty: boolean },
  issues: string[],
): string[] {
  if (!Array.isArray(value)) {
    issues.push(`${path}: must be an array of strings`);
    return [];
  }
  if (!options.allowEmpty && value.length === 0) {
    issues.push(`${path}: must not be empty`);
    return [];
  }
  const result: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const item: unknown = value[index];
    if (!isNonEmptyString(item) || item.length > 2048) {
      issues.push(`${path}[${index}]: must be a non-empty string`);
      continue;
    }
    result.push(item);
  }
  return result;
}

export function validateCapabilityManifest(raw: unknown): ManifestValidationResult {
  if (!isPlainObject(raw)) return { ok: false, issues: ['manifest: must be a JSON object'] };
  const issues: string[] = [];

  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_FIELDS.has(key)) issues.push(`manifest: unknown field "${key}"`);
  }

  let id = '';
  if (typeof raw.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(raw.id)) {
    issues.push('id: must be a non-empty path-safe identifier');
  } else {
    id = raw.id;
  }

  let version = '';
  if (!isValidVersion(raw.version)) {
    issues.push('version: must be a semantic version');
  } else {
    version = raw.version;
  }

  let app = '';
  if (typeof raw.app !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(raw.app)) {
    issues.push('app: must be a non-empty path-safe identifier');
  } else {
    app = raw.app;
  }

  let name: string | undefined;
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string') issues.push('name: must be a string');
    else name = raw.name;
  }

  let description: string | undefined;
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string') issues.push('description: must be a string');
    else description = raw.description;
  }

  let page: CapabilityPageEntry[] | undefined;
  if (raw.page !== undefined) {
    if (!Array.isArray(raw.page) || raw.page.length === 0) {
      issues.push('page: must be a non-empty array');
    } else {
      page = [];
      for (let index = 0; index < raw.page.length; index += 1) {
        const entry: unknown = raw.page[index];
        const prefix = `page[${index}]`;
        if (!isPlainObject(entry)) {
          issues.push(`${prefix}: must be an object`);
          continue;
        }
        for (const key of Object.keys(entry)) {
          if (!PAGE_FIELDS.has(key)) issues.push(`${prefix}: unknown field "${key}"`);
        }
        const normalized: CapabilityPageEntry = {
          matches: validateStringArray(entry.matches, `${prefix}.matches`, { allowEmpty: false }, issues),
        };
        if (entry.runAt !== undefined) {
          if (typeof entry.runAt !== 'string' || !RUN_AT_VALUES.has(entry.runAt)) {
            issues.push(`${prefix}.runAt: must be document-start, document-end or document-idle`);
          } else {
            normalized.runAt = entry.runAt as CapabilityRunAt;
          }
        }
        if (entry.world !== undefined) {
          if (typeof entry.world !== 'string' || !WORLD_VALUES.has(entry.world)) {
            issues.push(`${prefix}.world: must be isolated or main`);
          } else {
            normalized.world = entry.world as CapabilityWorld;
          }
        }
        if (entry.js !== undefined) {
          const normalizedJs = normalizeSafeRelativePath(entry.js);
          if (normalizedJs === null) issues.push(`${prefix}.js: must be a safe relative package path`);
          else normalized.js = normalizedJs;
        }
        if (entry.css !== undefined) {
          const normalizedCss = normalizeSafeRelativePath(entry.css);
          if (normalizedCss === null) issues.push(`${prefix}.css: must be a safe relative package path`);
          else normalized.css = normalizedCss;
        }
        page.push(normalized);
      }
    }
  }

  let background: string | undefined;
  if (raw.background !== undefined) {
    const normalizedBackground = normalizeSafeRelativePath(raw.background);
    if (normalizedBackground === null) {
      issues.push('background: must be a safe relative package path');
    } else {
      background = normalizedBackground;
    }
  }

  let actions: CapabilityAction[] | undefined;
  if (raw.actions !== undefined) {
    if (!Array.isArray(raw.actions) || raw.actions.length === 0) {
      issues.push('actions: must be a non-empty array');
    } else {
      actions = [];
      const seenActions = new Set<string>();
      for (let index = 0; index < raw.actions.length; index += 1) {
        const entry: unknown = raw.actions[index];
        const prefix = `actions[${index}]`;
        if (!isPlainObject(entry)) {
          issues.push(`${prefix}: must be an object`);
          continue;
        }
        for (const key of Object.keys(entry)) {
          if (!ACTION_FIELDS.has(key)) issues.push(`${prefix}: unknown field "${key}"`);
        }
        const actionId = entry.id;
        let validId = false;
        if (typeof actionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(actionId)) {
          issues.push(`${prefix}.id: must be a non-empty path-safe identifier`);
        } else if (seenActions.has(actionId)) {
          issues.push(`${prefix}.id: duplicate action id "${actionId}"`);
        } else {
          seenActions.add(actionId);
          validId = true;
        }
        const label = entry.label;
        if (!isNonEmptyString(label) || label.length > 120) {
          issues.push(`${prefix}.label: must be a non-empty string of at most 120 characters`);
        }
        let description: string | undefined;
        if (entry.description !== undefined) {
          if (typeof entry.description !== 'string' || entry.description.length > 2048) {
            issues.push(`${prefix}.description: must be a string of at most 2048 characters`);
          } else {
            description = entry.description;
          }
        }
        const normalizedJs = normalizeSafeRelativePath(entry.js);
        if (normalizedJs === null) {
          issues.push(`${prefix}.js: must be a safe relative package path`);
        }
        if (validId && typeof actionId === 'string' && isNonEmptyString(label) && normalizedJs !== null) {
          const normalized: CapabilityAction = { id: actionId, label, js: normalizedJs };
          if (description !== undefined) normalized.description = description;
          actions.push(normalized);
        }
      }
    }
  }

  let ui: CapabilityUi | undefined;
  if (raw.ui !== undefined) {
    if (!isPlainObject(raw.ui)) {
      issues.push('ui: must be an object');
    } else {
      const normalizedUi: CapabilityUi = {};
      for (const key of Object.keys(raw.ui)) {
        if (!UI_FIELDS.has(key)) issues.push(`ui: unknown field "${key}"`);
      }
      for (const field of UI_ARRAY_FIELDS) {
        const value = raw.ui[field];
        if (value === undefined) continue;
        const list = validateStringArray(value, `ui.${field}`, { allowEmpty: true }, issues);
        if (field === 'toolbarButtons') normalizedUi.toolbarButtons = list;
        else if (field === 'sidePanels') normalizedUi.sidePanels = list;
        else if (field === 'menus') normalizedUi.menus = list;
        else normalizedUi.newTabWidgets = list;
      }
      if (raw.ui.settings !== undefined) {
        if (!isJsonValue(raw.ui.settings)) issues.push('ui.settings: must be a JSON value');
        else normalizedUi.settings = raw.ui.settings;
      }
      ui = normalizedUi;
    }
  }

  let permissions: string[] | undefined;
  if (raw.permissions !== undefined) {
    permissions = validateStringArray(raw.permissions, 'permissions', { allowEmpty: true }, issues);
  }

  if (issues.length > 0) return { ok: false, issues };

  const manifest: CapabilityManifest = { id, version, app };
  if (name !== undefined) manifest.name = name;
  if (description !== undefined) manifest.description = description;
  if (page !== undefined) manifest.page = page;
  if (background !== undefined) manifest.background = background;
  if (actions !== undefined) manifest.actions = actions;
  if (ui !== undefined) manifest.ui = ui;
  if (permissions !== undefined) manifest.permissions = permissions;
  return { ok: true, manifest };
}

export const validateManifest = validateCapabilityManifest;

function compareVersions(left: string, right: string): number {
  const split = (value: string): { main: number[]; pre: string } => {
    const [withoutBuild] = value.split('+');
    const [mainPart, prePart = ''] = (withoutBuild ?? value).split('-');
    const main = (mainPart ?? '').split('.').map((part) => Number(part));
    return { main, pre: prePart };
  };
  const a = split(left);
  const b = split(right);
  for (let index = 0; index < 3; index += 1) {
    const diff = (a.main[index] ?? 0) - (b.main[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (a.pre === b.pre) return left.localeCompare(right);
  if (a.pre === '') return 1;
  if (b.pre === '') return -1;
  return a.pre.localeCompare(b.pre);
}

function readActiveState(
  fs: EnvFs,
  paths: EnvPaths,
  appId: string,
  capabilityId: string,
): CapabilityActiveState | undefined {
  const file = paths.capabilityActiveFile(appId, capabilityId);
  const raw = readJsonFile<unknown>(fs, file);
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) throw new EnvError('corrupt', `${file}: expected an object`);
  if (typeof raw.schemaVersion !== 'number') {
    throw new EnvError('corrupt', `${file}: missing schemaVersion`);
  }
  if (raw.schemaVersion > ENV_SCHEMA_VERSION) {
    throw new EnvError(
      'unsupported-schema',
      `${file}: schemaVersion ${raw.schemaVersion} is newer than ${ENV_SCHEMA_VERSION}`,
    );
  }
  if (raw.schemaVersion !== ENV_SCHEMA_VERSION) {
    throw new EnvError('corrupt', `${file}: unsupported schemaVersion ${raw.schemaVersion}`);
  }
  if (!isValidVersion(raw.version)) throw new EnvError('corrupt', `${file}: invalid version`);
  if (typeof raw.enabled !== 'boolean') throw new EnvError('corrupt', `${file}: enabled must be boolean`);
  const previousRaw = raw.previous ?? [];
  if (
    !Array.isArray(previousRaw) ||
    !previousRaw.every((value) => typeof value === 'string' && isValidVersion(value))
  ) {
    throw new EnvError('corrupt', `${file}: previous must be an array of versions`);
  }
  return {
    schemaVersion: ENV_SCHEMA_VERSION,
    version: raw.version,
    enabled: raw.enabled,
    previous: [...previousRaw],
  };
}

function writeActiveState(
  fs: EnvFs,
  paths: EnvPaths,
  appId: string,
  capabilityId: string,
  state: CapabilityActiveState,
): void {
  writeJsonAtomic(fs, paths.capabilityActiveFile(appId, capabilityId), {
    schemaVersion: ENV_SCHEMA_VERSION,
    version: state.version,
    enabled: state.enabled,
    previous: state.previous,
  });
}

function listInstalledVersions(fs: EnvFs, paths: EnvPaths, appId: string, capabilityId: string): string[] {
  const dir = paths.capabilityVersionsDir(appId, capabilityId);
  if (!fs.existsSync(dir)) return [];
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch (error) {
    throw new EnvError('io-error', `read ${dir}: ${toEnvError(error).message}`);
  }
  return entries.filter((name) => !name.startsWith('.') && isValidVersion(name)).sort(compareVersions);
}

function readManifestFile(
  fs: EnvFs,
  paths: EnvPaths,
  appId: string,
  capabilityId: string,
  version: string,
): CapabilityManifest {
  const file = paths.capabilityManifestFile(appId, capabilityId, version);
  const raw = readJsonFile<unknown>(fs, file);
  if (raw === undefined) throw new EnvError('corrupt', `${file}: manifest is missing`);
  const validation = validateCapabilityManifest(raw);
  if (!validation.ok) {
    throw new EnvError('corrupt', `${file}: ${validation.issues.join('; ')}`);
  }
  if (
    validation.manifest.id !== capabilityId ||
    validation.manifest.version !== version ||
    validation.manifest.app !== appId
  ) {
    throw new EnvError('corrupt', `${file}: manifest identity does not match its directory`);
  }
  return validation.manifest;
}

function buildRecord(
  fs: EnvFs,
  paths: EnvPaths,
  appId: string,
  capabilityId: string,
  active: CapabilityActiveState,
): CapabilityRecord {
  const versions = listInstalledVersions(fs, paths, appId, capabilityId);
  if (!versions.includes(active.version)) {
    throw new EnvError('corrupt', `active version ${active.version} is not installed`);
  }
  const manifest = readManifestFile(fs, paths, appId, capabilityId, active.version);
  return {
    id: capabilityId,
    appId,
    version: active.version,
    enabled: active.enabled,
    previous: [...active.previous],
    versions,
    manifest,
  };
}

function requireLstat(fs: EnvFs): NonNullable<EnvFs['lstatSync']> {
  if (!fs.lstatSync) {
    throw new EnvError('fs-unsupported', 'filesystem adapter does not expose lstatSync');
  }
  return fs.lstatSync.bind(fs);
}

function assertSafeEntryName(name: string): void {
  if (
    name.length === 0 ||
    name === '.' ||
    name === '..' ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('\0')
  ) {
    throw new EnvError('unsafe-path', `unsafe package entry name: ${JSON.stringify(name)}`);
  }
}

function inspectSourceRoot(fs: EnvFs, sourceDir: string): void {
  assertSafeAbsolutePath(sourceDir, 'sourceDir');
  const lstat = requireLstat(fs);
  let stat;
  try {
    stat = lstat(sourceDir);
  } catch (error) {
    throw new EnvError('not-found', `source directory is unavailable: ${toEnvError(error).message}`);
  }
  if (stat.isSymbolicLink()) throw new EnvError('unsafe-symlink', 'source directory is a symlink');
  if (!stat.isDirectory()) throw new EnvError('invalid-path', 'sourceDir must be a directory');
}

function validateManifestAssets(
  fs: EnvFs,
  paths: EnvPaths,
  sourceDir: string,
  manifest: CapabilityManifest,
): string[] {
  const refs: Array<{ label: string; path: string }> = [];
  for (let index = 0; index < (manifest.page ?? []).length; index += 1) {
    const entry = manifest.page?.[index];
    if (!entry) continue;
    if (entry.js !== undefined) refs.push({ label: `page[${index}].js`, path: entry.js });
    if (entry.css !== undefined) refs.push({ label: `page[${index}].css`, path: entry.css });
  }
  if (manifest.background !== undefined) {
    refs.push({ label: 'background', path: manifest.background });
  }
  for (let index = 0; index < (manifest.actions ?? []).length; index += 1) {
    const action = manifest.actions?.[index];
    if (action) refs.push({ label: `actions[${index}].js`, path: action.js });
  }
  const lstat = requireLstat(fs);
  const issues: string[] = [];
  for (const ref of refs) {
    let target: string;
    try {
      target = resolvePackagePath(sourceDir, ref.path, paths.join);
    } catch (error) {
      issues.push(`${ref.label}: ${toEnvError(error).message}`);
      continue;
    }
    try {
      const stat = lstat(target);
      if (stat.isSymbolicLink()) issues.push(`${ref.label}: symlinks are not allowed`);
      else if (!stat.isFile()) issues.push(`${ref.label}: asset must be a regular file`);
    } catch {
      issues.push(`${ref.label}: asset is missing from the package`);
    }
  }
  return issues;
}

function copyTree(fs: EnvFs, paths: EnvPaths, sourceDir: string, destDir: string, relativeDir: string): void {
  const lstat = requireLstat(fs);
  let entries: string[];
  try {
    entries = fs.readdirSync(sourceDir);
  } catch (error) {
    throw new EnvError('io-error', `read ${sourceDir}: ${toEnvError(error).message}`);
  }
  for (const name of entries) {
    assertSafeEntryName(name);
    const source = paths.join(sourceDir, name);
    const destination = paths.join(destDir, name);
    if (!isPathWithin(destDir, destination)) {
      throw new EnvError('unsafe-path', `package path escapes destination: ${relativeDir}${name}`);
    }
    let stat;
    try {
      stat = lstat(source);
    } catch (error) {
      throw new EnvError('io-error', `stat ${source}: ${toEnvError(error).message}`);
    }
    if (stat.isSymbolicLink()) {
      throw new EnvError('unsafe-symlink', `symlink inside capability package: ${relativeDir}${name}`);
    }
    if (stat.isDirectory()) {
      ensureDirectory(fs, destination);
      copyTree(fs, paths, source, destination, `${relativeDir}${name}/`);
    } else if (stat.isFile()) {
      const bytes = readBytes(fs, source);
      try {
        fs.writeFileSync(destination, bytes, { mode: 0o600 });
      } catch (error) {
        throw new EnvError('io-error', `write ${destination}: ${toEnvError(error).message}`);
      }
    } else {
      throw new EnvError('unsafe-path', `unsupported package entry: ${relativeDir}${name}`);
    }
  }
}

function failureFromError(error: unknown): CapabilityFailure {
  const failure = toEnvError(error);
  return { ok: false, code: failure.code, message: failure.message };
}

function validateCapabilityParams(appId: string, capabilityId: string, paths: EnvPaths): void {
  paths.capabilityDir(appId, capabilityId);
}

export interface CreateCapabilityManagerOptions {
  fs: EnvFs;
  paths: EnvPaths;
  now?: () => Date;
}

export interface CapabilityManager {
  listCapabilities(appId: string): CapabilityListingResult;
  readCapability(appId: string, capabilityId: string): CapabilityResult;
  installCapability(appId: string, sourceDir: string, manifest?: unknown): CapabilityResult;
  setCapabilityEnabled(appId: string, capabilityId: string, enabled: boolean): CapabilityResult;
  rollbackCapability(appId: string, capabilityId: string, targetVersion?: string): CapabilityResult;
  removeCapability(appId: string, capabilityId: string): CapabilityRemovalResult;
}

export function createCapabilityManager(options: CreateCapabilityManagerOptions): CapabilityManager {
  const { fs, paths } = options;

  const readCapability = (appId: string, capabilityId: string): CapabilityResult => {
    try {
      validateCapabilityParams(appId, capabilityId, paths);
      const active = readActiveState(fs, paths, appId, capabilityId);
      if (!active) {
        return {
          ok: false,
          code: 'not-found',
          message: `capability ${capabilityId} is not installed for ${appId}`,
        };
      }
      return { ok: true, capability: buildRecord(fs, paths, appId, capabilityId, active) };
    } catch (error) {
      return failureFromError(error);
    }
  };

  return {
    readCapability,

    listCapabilities(appId) {
      try {
        const capabilitiesDir = paths.capabilitiesDir(appId);
        if (!fs.existsSync(capabilitiesDir)) return { ok: true, capabilities: [] };
        let entries: string[];
        try {
          entries = fs.readdirSync(capabilitiesDir);
        } catch (error) {
          throw new EnvError('io-error', `read ${capabilitiesDir}: ${toEnvError(error).message}`);
        }
        const capabilities: CapabilityRecord[] = [];
        for (const capabilityId of entries) {
          if (capabilityId.startsWith('.') || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(capabilityId)) {
            continue;
          }
          const active = readActiveState(fs, paths, appId, capabilityId);
          if (!active) continue;
          capabilities.push(buildRecord(fs, paths, appId, capabilityId, active));
        }
        capabilities.sort((left, right) => left.id.localeCompare(right.id));
        return { ok: true, capabilities };
      } catch (error) {
        return failureFromError(error);
      }
    },

    installCapability(appId, sourceDir, manifest) {
      try {
        assertSafePathSegment(appId, 'appId');
        assertSafeAbsolutePath(sourceDir, 'sourceDir');
        inspectSourceRoot(fs, sourceDir);

        let rawManifest = manifest;
        if (rawManifest === undefined) {
          const manifestPath = paths.join(sourceDir, 'manifest.json');
          if (!fs.existsSync(manifestPath)) {
            return {
              ok: false,
              code: 'invalid-manifest',
              message: 'invalid capability manifest',
              issues: ['manifest.json: file not found in package'],
            };
          }
          try {
            rawManifest = JSON.parse(readText(fs, manifestPath)) as unknown;
          } catch (error) {
            return {
              ok: false,
              code: 'invalid-manifest',
              message: 'invalid capability manifest',
              issues: [`manifest.json: ${toEnvError(error).message}`],
            };
          }
        } else if (typeof rawManifest === 'string') {
          try {
            rawManifest = JSON.parse(rawManifest) as unknown;
          } catch (error) {
            return {
              ok: false,
              code: 'invalid-manifest',
              message: 'invalid capability manifest',
              issues: [`manifest: ${toEnvError(error).message}`],
            };
          }
        }

        const validation = validateCapabilityManifest(rawManifest);
        if (!validation.ok) {
          return {
            ok: false,
            code: 'invalid-manifest',
            message: `invalid capability manifest: ${validation.issues.join('; ')}`,
            issues: validation.issues,
          };
        }
        const normalized = validation.manifest;
        if (normalized.app !== appId) {
          const issue = `app: manifest declares "${normalized.app}", expected "${appId}"`;
          return {
            ok: false,
            code: 'invalid-manifest',
            message: `invalid capability manifest: ${issue}`,
            issues: [issue],
          };
        }

        const assetIssues = validateManifestAssets(fs, paths, sourceDir, normalized);
        if (assetIssues.length > 0) {
          return {
            ok: false,
            code: 'invalid-manifest',
            message: `invalid capability manifest: ${assetIssues.join('; ')}`,
            issues: assetIssues,
          };
        }

        const capabilityId = normalized.id;
        const version = normalized.version;
        const current = readActiveState(fs, paths, appId, capabilityId);
        const targetDir = paths.capabilityVersionDir(appId, capabilityId, version);
        if (fs.existsSync(targetDir)) {
          return {
            ok: false,
            code: 'version-exists',
            message: `capability ${capabilityId} version ${version} is already installed`,
          };
        }

        const versionsDir = paths.capabilityVersionsDir(appId, capabilityId);
        ensureDirectory(fs, versionsDir);
        const staging = paths.join(versionsDir, `.staging-${Date.now().toString(36)}`);
        try {
          ensureDirectory(fs, staging);
          copyTree(fs, paths, sourceDir, staging, '');
          writeJsonAtomic(fs, paths.join(staging, 'manifest.json'), normalized);
          fs.renameSync(staging, targetDir);
        } catch (error) {
          removeQuietly(fs, staging);
          throw error;
        }

        const previous = current
          ? [
              ...current.previous.filter((value) => value !== version),
              ...(current.version === version ? [] : [current.version]),
            ]
          : [];
        const active: CapabilityActiveState = {
          schemaVersion: ENV_SCHEMA_VERSION,
          version,
          enabled: current?.enabled ?? true,
          previous: [...new Set(previous)],
        };
        try {
          writeActiveState(fs, paths, appId, capabilityId, active);
        } catch (error) {
          removeQuietly(fs, targetDir);
          throw error;
        }
        return { ok: true, capability: buildRecord(fs, paths, appId, capabilityId, active) };
      } catch (error) {
        return failureFromError(error);
      }
    },

    setCapabilityEnabled(appId, capabilityId, enabled) {
      try {
        validateCapabilityParams(appId, capabilityId, paths);
        const active = readActiveState(fs, paths, appId, capabilityId);
        if (!active) {
          return {
            ok: false,
            code: 'not-found',
            message: `capability ${capabilityId} is not installed for ${appId}`,
          };
        }
        const next: CapabilityActiveState = { ...active, enabled };
        writeActiveState(fs, paths, appId, capabilityId, next);
        return { ok: true, capability: buildRecord(fs, paths, appId, capabilityId, next) };
      } catch (error) {
        return failureFromError(error);
      }
    },

    rollbackCapability(appId, capabilityId, targetVersion) {
      try {
        validateCapabilityParams(appId, capabilityId, paths);
        const active = readActiveState(fs, paths, appId, capabilityId);
        if (!active) {
          return {
            ok: false,
            code: 'not-found',
            message: `capability ${capabilityId} is not installed for ${appId}`,
          };
        }
        const versions = listInstalledVersions(fs, paths, appId, capabilityId);
        let target: string;
        let previous: string[];
        if (targetVersion === undefined) {
          const candidate = active.previous[active.previous.length - 1];
          if (!candidate) {
            return { ok: false, code: 'no-previous-version', message: 'no previous version to roll back to' };
          }
          target = candidate;
          previous = active.previous.slice(0, -1);
        } else {
          if (!isValidVersion(targetVersion)) {
            return { ok: false, code: 'invalid-id', message: 'targetVersion: expected a semantic version' };
          }
          if (targetVersion === active.version) {
            return { ok: true, capability: buildRecord(fs, paths, appId, capabilityId, active) };
          }
          target = targetVersion;
          if (!versions.includes(target)) {
            return {
              ok: false,
              code: 'version-not-found',
              message: `version ${targetVersion} is not installed for ${capabilityId}`,
            };
          }
          previous = [
            ...active.previous.filter((value) => value !== target && value !== active.version),
            active.version,
          ];
        }
        if (!versions.includes(target)) {
          return {
            ok: false,
            code: 'version-not-found',
            message: `version ${target} is not installed for ${capabilityId}`,
          };
        }
        const next: CapabilityActiveState = {
          schemaVersion: ENV_SCHEMA_VERSION,
          version: target,
          enabled: active.enabled,
          previous: [...new Set(previous)],
        };
        writeActiveState(fs, paths, appId, capabilityId, next);
        return { ok: true, capability: buildRecord(fs, paths, appId, capabilityId, next) };
      } catch (error) {
        return failureFromError(error);
      }
    },

    removeCapability(appId, capabilityId) {
      try {
        validateCapabilityParams(appId, capabilityId, paths);
        const dir = paths.capabilityDir(appId, capabilityId);
        if (!fs.existsSync(dir)) {
          return {
            ok: false,
            code: 'not-found',
            message: `capability ${capabilityId} is not installed for ${appId}`,
          };
        }
        removePath(fs, dir);
        return { ok: true, removed: true, appId, capabilityId };
      } catch (error) {
        return failureFromError(error);
      }
    },
  };
}
