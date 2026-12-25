import { parentDir, isSafePathSegment, assertSafeAbsolutePath, type EnvPaths } from './paths.js';
import {
  ENV_SCHEMA_VERSION,
  EnvError,
  isJsonValue,
  isPlainObject,
  toEnvError,
  type AppInstance,
  type AppRecord,
  type AppsRegistry,
  type BindingsRegistry,
  type DocumentListResult,
  type DocumentReadResult,
  type DocumentRecord,
  type DocumentSummary,
  type DocumentWriteInput,
  type DocumentWriteResult,
  type InstancesRegistry,
  type SessionBinding,
} from './types.js';

export interface EnvFsStats {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

/**
 * The file system slice used by the kernel. Main-process callers inject node:fs;
 * payload callers can inject a virtual adapter without dragging in node:fs.
 */
export interface EnvFs {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding?: 'utf8'): string | Uint8Array;
  writeFileSync(path: string, data: string | Uint8Array, options?: { mode?: number; flag?: string }): void;
  appendFileSync?(path: string, data: string, options?: { mode?: number }): void;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): void;
  renameSync(from: string, to: string): void;
  readdirSync(path: string): string[];
  rmSync?(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  lstatSync?(path: string): EnvFsStats;
  statSync?(path: string): EnvFsStats;
  realpathSync?(path: string): string;
  chmodSync?(path: string, mode: number): void;
  unlinkSync?(path: string): void;
}

function unavailableFsMethod(): never {
  throw new EnvError('fs-unsupported', 'filesystem adapter is not available; inject an EnvFs');
}

function unavailableEnvFs(): EnvFs {
  return {
    existsSync: unavailableFsMethod,
    readFileSync: unavailableFsMethod,
    writeFileSync: unavailableFsMethod,
    mkdirSync: unavailableFsMethod,
    renameSync: unavailableFsMethod,
    readdirSync: unavailableFsMethod,
  };
}

/** In Node, pick up node:fs without a static import so payload bundles stay portable. */
export function createDefaultEnvFs(): EnvFs {
  const proc = (
    globalThis as {
      process?: { getBuiltinModule?: (id: string) => unknown };
    }
  ).process;
  const builtin = proc?.getBuiltinModule?.('node:fs');
  if (builtin && typeof builtin === 'object') return builtin as EnvFs;
  return unavailableEnvFs();
}

let tempCounter = 0;

function tempSuffix(): string {
  tempCounter += 1;
  return `${Date.now().toString(36)}-${tempCounter.toString(36)}`;
}

export function readText(fs: EnvFs, path: string): string {
  try {
    const data = fs.readFileSync(path);
    if (typeof data === 'string') return data;
    return new TextDecoder().decode(data);
  } catch (error) {
    throw wrapIo('read', path, error);
  }
}

export function readBytes(fs: EnvFs, path: string): Uint8Array {
  try {
    const data = fs.readFileSync(path);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return data;
  } catch (error) {
    throw wrapIo('read', path, error);
  }
}

export function ensureDirectory(fs: EnvFs, path: string, mode = 0o700): void {
  assertSafeAbsolutePath(path, 'directory');
  try {
    fs.mkdirSync(path, { recursive: true, mode });
  } catch (error) {
    throw wrapIo('mkdir', path, error);
  }
}

export function writeFileAtomic(fs: EnvFs, path: string, data: string | Uint8Array, mode = 0o600): void {
  assertSafeAbsolutePath(path, 'file');
  ensureDirectory(fs, parentDir(path));
  const temp = `${path}.${tempSuffix()}.tmp`;
  try {
    fs.writeFileSync(temp, data, { mode });
    fs.renameSync(temp, path);
  } catch (error) {
    removeQuietly(fs, temp);
    throw wrapIo('write', path, error);
  }
}

export function writeJsonAtomic(fs: EnvFs, path: string, value: unknown): void {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value, null, 2);
  } catch (error) {
    throw new EnvError('invalid-json', `cannot serialize JSON for ${path}: ${toEnvError(error).message}`);
  }
  if (serialized === undefined) {
    throw new EnvError('invalid-json', `cannot serialize JSON for ${path}: value is not JSON`);
  }
  writeFileAtomic(fs, path, `${serialized}\n`);
}

export function readJsonFile<T = unknown>(fs: EnvFs, path: string): T | undefined {
  assertSafeAbsolutePath(path, 'file');
  let exists: boolean;
  try {
    exists = fs.existsSync(path);
  } catch (error) {
    throw wrapIo('stat', path, error);
  }
  if (!exists) return undefined;
  const text = readText(fs, path);
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new EnvError('corrupt', `${path}: invalid JSON (${toEnvError(error).message})`);
  }
}

export function removeQuietly(fs: EnvFs, path: string): void {
  try {
    if (fs.rmSync) fs.rmSync(path, { recursive: true, force: true });
    else if (fs.unlinkSync) fs.unlinkSync(path);
  } catch {
    // Best-effort cleanup; the original failure is what the caller needs to see.
  }
}

export function removePath(fs: EnvFs, path: string): void {
  assertSafeAbsolutePath(path, 'path');
  if (!fs.rmSync) {
    throw new EnvError('fs-unsupported', 'filesystem adapter does not expose rmSync');
  }
  try {
    fs.rmSync(path, { recursive: true, force: true });
  } catch (error) {
    throw wrapIo('remove', path, error);
  }
}

function wrapIo(action: string, path: string, error: unknown): EnvError {
  if (error instanceof EnvError) return error;
  return new EnvError('io-error', `${action} ${path}: ${toEnvError(error).message}`);
}

function registryEnvelope(raw: unknown, path: string, field: string): Record<string, unknown>[] {
  if (!isPlainObject(raw)) throw new EnvError('corrupt', `${path}: expected a JSON object`);
  if (typeof raw.schemaVersion !== 'number') {
    throw new EnvError('corrupt', `${path}: missing schemaVersion`);
  }
  if (raw.schemaVersion > ENV_SCHEMA_VERSION) {
    throw new EnvError(
      'unsupported-schema',
      `${path}: schemaVersion ${raw.schemaVersion} is newer than ${ENV_SCHEMA_VERSION}`,
    );
  }
  if (raw.schemaVersion !== ENV_SCHEMA_VERSION) {
    throw new EnvError('corrupt', `${path}: unsupported schemaVersion ${raw.schemaVersion}`);
  }
  const entries = raw[field];
  if (!Array.isArray(entries)) throw new EnvError('corrupt', `${path}: ${field} must be an array`);
  if (!entries.every(isPlainObject)) {
    throw new EnvError('corrupt', `${path}: ${field} entries must be objects`);
  }
  return entries;
}

function requireEntryString(entry: Record<string, unknown>, key: string, path: string): string {
  const value = entry[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new EnvError('corrupt', `${path}: ${key} must be a non-empty string`);
  }
  return value;
}

function optionalEntryString(entry: Record<string, unknown>, key: string, path: string): string | undefined {
  const value = entry[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new EnvError('corrupt', `${path}: ${key} must be a string`);
  return value;
}

function parseAppRecord(entry: Record<string, unknown>, path: string): AppRecord {
  const appId = requireEntryString(entry, 'appId', path);
  if (!isSafePathSegment(appId)) throw new EnvError('corrupt', `${path}: invalid appId`);
  const record: AppRecord = {
    appId,
    createdAt: requireEntryString(entry, 'createdAt', path),
    updatedAt: requireEntryString(entry, 'updatedAt', path),
  };
  const name = optionalEntryString(entry, 'name', path);
  const description = optionalEntryString(entry, 'description', path);
  if (name !== undefined) record.name = name;
  if (description !== undefined) record.description = description;
  return record;
}

function parseInstanceRecord(entry: Record<string, unknown>, path: string): AppInstance {
  const appId = requireEntryString(entry, 'appId', path);
  const instanceId = requireEntryString(entry, 'instanceId', path);
  if (!isSafePathSegment(appId) || !isSafePathSegment(instanceId)) {
    throw new EnvError('corrupt', `${path}: invalid instance id`);
  }
  const id = requireEntryString(entry, 'id', path);
  if (id !== `${appId}:${instanceId}`) {
    throw new EnvError('corrupt', `${path}: instance id does not match appId/instanceId`);
  }
  const record: AppInstance = {
    id,
    appId,
    instanceId,
    createdAt: requireEntryString(entry, 'createdAt', path),
    updatedAt: requireEntryString(entry, 'updatedAt', path),
  };
  const name = optionalEntryString(entry, 'name', path);
  if (name !== undefined) record.name = name;
  return record;
}

function parseBindingRecord(entry: Record<string, unknown>, path: string): SessionBinding {
  const sessionId = requireEntryString(entry, 'sessionId', path);
  const instanceId = requireEntryString(entry, 'instanceId', path);
  const boundAt = requireEntryString(entry, 'boundAt', path);
  return { sessionId, instanceId, boundAt };
}

export function readAppsRegistry(fs: EnvFs, paths: EnvPaths): AppsRegistry {
  const raw = readJsonFile<unknown>(fs, paths.appsRegistryFile);
  if (raw === undefined) return { schemaVersion: ENV_SCHEMA_VERSION, apps: [] };
  const entries = registryEnvelope(raw, paths.appsRegistryFile, 'apps');
  return {
    schemaVersion: ENV_SCHEMA_VERSION,
    apps: entries.map((entry) => parseAppRecord(entry, paths.appsRegistryFile)),
  };
}

export function writeAppsRegistry(fs: EnvFs, paths: EnvPaths, registry: AppsRegistry): void {
  writeJsonAtomic(fs, paths.appsRegistryFile, {
    schemaVersion: ENV_SCHEMA_VERSION,
    apps: registry.apps,
  });
}

export function readInstancesRegistry(fs: EnvFs, paths: EnvPaths): InstancesRegistry {
  const raw = readJsonFile<unknown>(fs, paths.instancesRegistryFile);
  if (raw === undefined) return { schemaVersion: ENV_SCHEMA_VERSION, instances: [] };
  const entries = registryEnvelope(raw, paths.instancesRegistryFile, 'instances');
  return {
    schemaVersion: ENV_SCHEMA_VERSION,
    instances: entries.map((entry) => parseInstanceRecord(entry, paths.instancesRegistryFile)),
  };
}

export function writeInstancesRegistry(fs: EnvFs, paths: EnvPaths, registry: InstancesRegistry): void {
  writeJsonAtomic(fs, paths.instancesRegistryFile, {
    schemaVersion: ENV_SCHEMA_VERSION,
    instances: registry.instances,
  });
}

export function readBindingsRegistry(fs: EnvFs, paths: EnvPaths): BindingsRegistry {
  const raw = readJsonFile<unknown>(fs, paths.bindingsRegistryFile);
  if (raw === undefined) return { schemaVersion: ENV_SCHEMA_VERSION, bindings: [] };
  const entries = registryEnvelope(raw, paths.bindingsRegistryFile, 'bindings');
  return {
    schemaVersion: ENV_SCHEMA_VERSION,
    bindings: entries.map((entry) => parseBindingRecord(entry, paths.bindingsRegistryFile)),
  };
}

export function writeBindingsRegistry(fs: EnvFs, paths: EnvPaths, registry: BindingsRegistry): void {
  writeJsonAtomic(fs, paths.bindingsRegistryFile, {
    schemaVersion: ENV_SCHEMA_VERSION,
    bindings: registry.bindings,
  });
}

function parseDocumentRecord(
  raw: unknown,
  path: string,
  expected: { appId: string; instanceId: string; docId: string },
): DocumentRecord {
  if (!isPlainObject(raw)) throw new EnvError('corrupt', `${path}: expected a document object`);
  if (typeof raw.schemaVersion !== 'number') {
    throw new EnvError('corrupt', `${path}: missing schemaVersion`);
  }
  if (raw.schemaVersion > ENV_SCHEMA_VERSION) {
    throw new EnvError(
      'unsupported-schema',
      `${path}: schemaVersion ${raw.schemaVersion} is newer than ${ENV_SCHEMA_VERSION}`,
    );
  }
  if (raw.schemaVersion !== ENV_SCHEMA_VERSION) {
    throw new EnvError('corrupt', `${path}: unsupported schemaVersion ${raw.schemaVersion}`);
  }
  if (
    raw.appId !== expected.appId ||
    raw.instanceId !== expected.instanceId ||
    raw.docId !== expected.docId
  ) {
    throw new EnvError('corrupt', `${path}: document identity does not match its path`);
  }
  if (typeof raw.revision !== 'number' || !Number.isInteger(raw.revision) || raw.revision < 1) {
    throw new EnvError('corrupt', `${path}: revision must be a positive integer`);
  }
  if (!isJsonValue(raw.data)) throw new EnvError('corrupt', `${path}: data is not JSON`);
  if (typeof raw.createdAt !== 'string' || typeof raw.updatedAt !== 'string') {
    throw new EnvError('corrupt', `${path}: timestamps must be strings`);
  }
  return {
    schemaVersion: ENV_SCHEMA_VERSION,
    appId: expected.appId,
    instanceId: expected.instanceId,
    docId: expected.docId,
    revision: raw.revision,
    data: raw.data,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export interface CreateDocumentStoreOptions {
  fs: EnvFs;
  paths: EnvPaths;
  now?: () => Date;
}

export interface DocumentStore {
  list(appId: string, instanceId: string): DocumentListResult;
  read(appId: string, instanceId: string, docId: string): DocumentReadResult;
  write(input: DocumentWriteInput): DocumentWriteResult;
}

function nonConflictCode(code: EnvError['code']): Exclude<EnvError['code'], 'conflict'> {
  return code === 'conflict' ? 'internal-error' : code;
}

function validateDocumentIds(paths: EnvPaths, appId: string, instanceId: string, docId?: string): void {
  paths.stateDir(appId, instanceId);
  if (docId !== undefined) paths.docFile(appId, instanceId, docId);
}

export function createDocumentStore(options: CreateDocumentStoreOptions): DocumentStore {
  const { fs, paths } = options;
  const now = options.now ?? (() => new Date());

  const readInternal = (
    appId: string,
    instanceId: string,
    docId: string,
  ): { ok: true; doc: DocumentRecord | null } | { ok: false; code: EnvError['code']; message: string } => {
    validateDocumentIds(paths, appId, instanceId, docId);
    const file = paths.docFile(appId, instanceId, docId);
    const raw = readJsonFile<unknown>(fs, file);
    if (raw === undefined) return { ok: true, doc: null };
    const doc = parseDocumentRecord(raw, file, { appId, instanceId, docId });
    return { ok: true, doc };
  };

  return {
    list(appId, instanceId) {
      try {
        validateDocumentIds(paths, appId, instanceId);
        const dir = paths.stateDir(appId, instanceId);
        if (!fs.existsSync(dir)) return { ok: true, documents: [] };
        let entries: string[];
        try {
          entries = fs.readdirSync(dir);
        } catch (error) {
          throw new EnvError('io-error', `read ${dir}: ${toEnvError(error).message}`);
        }
        const documents: DocumentSummary[] = [];
        for (const entry of entries) {
          if (!entry.endsWith('.json') || entry.startsWith('.')) continue;
          const docId = entry.slice(0, -'.json'.length);
          if (!isSafePathSegment(docId)) continue;
          const file = paths.docFile(appId, instanceId, docId);
          const raw = readJsonFile<unknown>(fs, file);
          if (raw === undefined) continue;
          const doc = parseDocumentRecord(raw, file, { appId, instanceId, docId });
          documents.push({ docId: doc.docId, revision: doc.revision, updatedAt: doc.updatedAt });
        }
        documents.sort((left, right) => left.docId.localeCompare(right.docId));
        return { ok: true, documents };
      } catch (error) {
        const failure = toEnvError(error);
        return { ok: false, code: failure.code, message: failure.message };
      }
    },

    read(appId, instanceId, docId) {
      try {
        return readInternal(appId, instanceId, docId);
      } catch (error) {
        const failure = toEnvError(error);
        return { ok: false, code: failure.code, message: failure.message };
      }
    },

    write(input) {
      try {
        validateDocumentIds(paths, input.appId, input.instanceId, input.docId);
        if (
          input.baseRevision !== undefined &&
          (typeof input.baseRevision !== 'number' ||
            !Number.isInteger(input.baseRevision) ||
            input.baseRevision < 0)
        ) {
          return {
            ok: false,
            code: 'invalid-params',
            message: 'baseRevision must be a non-negative integer',
          };
        }
        if (!isJsonValue(input.data)) {
          return { ok: false, code: 'invalid-params', message: 'data must be a JSON value' };
        }
        const current = readInternal(input.appId, input.instanceId, input.docId);
        if (!current.ok) {
          return { ok: false, code: nonConflictCode(current.code), message: current.message };
        }
        const base = input.baseRevision;
        if (current.doc === null) {
          if (base !== undefined && base !== 0) {
            return {
              ok: false,
              code: 'conflict',
              current: null,
              message: `document does not exist; baseRevision must be 0 or omitted`,
            };
          }
        } else if (base === undefined || base !== current.doc.revision) {
          return {
            ok: false,
            code: 'conflict',
            current: current.doc,
            message: `revision conflict: base ${base ?? 'omitted'}, current ${current.doc.revision}`,
          };
        }
        const updatedAt = now().toISOString();
        const doc: DocumentRecord = {
          schemaVersion: ENV_SCHEMA_VERSION,
          appId: input.appId,
          instanceId: input.instanceId,
          docId: input.docId,
          revision: current.doc === null ? 1 : current.doc.revision + 1,
          data: input.data,
          createdAt: current.doc?.createdAt ?? updatedAt,
          updatedAt,
        };
        writeJsonAtomic(fs, paths.docFile(input.appId, input.instanceId, input.docId), doc);
        return { ok: true, doc };
      } catch (error) {
        const failure = toEnvError(error);
        return { ok: false, code: nonConflictCode(failure.code), message: failure.message };
      }
    },
  };
}
