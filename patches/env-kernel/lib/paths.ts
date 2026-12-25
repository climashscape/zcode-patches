import { EnvError } from './types.js';

export type JoinPath = (...parts: string[]) => string;

/** Pure POSIX path join; used when the host does not inject node:path. */
export function posixJoin(...parts: string[]): string {
  const joined = parts.filter((part) => part.length > 0).join('/');
  const absolute = joined.startsWith('/');
  const stack: string[] = [];
  for (const segment of joined.split('/')) {
    if (segment.length === 0 || segment === '.') continue;
    if (segment === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(segment);
  }
  if (absolute) return `/${stack.join('/')}`;
  return stack.length > 0 ? stack.join('/') : '.';
}

export function parentDir(path: string): string {
  const trimmed = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  const index = trimmed.lastIndexOf('/');
  if (index < 0) return '.';
  if (index === 0) return '/';
  return trimmed.slice(0, index);
}

/** Accept only an absolute path without NUL bytes or `..` segments. */
export function isSafeAbsolutePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (!value.startsWith('/') || value.includes('\0')) return false;
  return !value.split('/').includes('..');
}

export function assertSafeAbsolutePath(value: unknown, label = 'path'): string {
  if (!isSafeAbsolutePath(value)) {
    throw new EnvError('invalid-path', `${label}: expected an absolute path without ".." segments`);
  }
  return value;
}

export function safeDirectory(value: string | undefined, fallback: string, join: JoinPath): string {
  const raw = value?.trim();
  if (!raw || !isSafeAbsolutePath(raw)) return fallback;
  return join(raw);
}

/**
 * Accept only a relative package path. Leading `./` and interior `.` segments
 * are normalized away; absolute paths, backslashes and `..` are refused.
 */
export function normalizeSafeRelativePath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) return null;
  if (value.startsWith('/') || value.includes('\0') || value.includes('\\')) return null;
  if (/^[A-Za-z]:/.test(value)) return null;
  const rawSegments = value.split('/');
  if (rawSegments.some((segment) => segment.length === 0 || segment === '..')) return null;
  const segments = rawSegments.filter((segment) => segment !== '.');
  if (segments.length === 0) return null;
  return segments.join('/');
}

export function isSafeRelativePath(value: unknown): value is string {
  return normalizeSafeRelativePath(value) !== null;
}

export function assertSafeRelativePath(value: unknown, label = 'path'): string {
  const normalized = normalizeSafeRelativePath(value);
  if (normalized === null) {
    throw new EnvError('unsafe-path', `${label}: expected a relative package path without ".."`);
  }
  return normalized;
}

export function isPathWithin(parent: string, child: string): boolean {
  if (!isSafeAbsolutePath(parent) || !isSafeAbsolutePath(child)) return false;
  const base = parent.length > 1 && parent.endsWith('/') ? parent.slice(0, -1) : parent;
  if (base === '/') return child.startsWith('/');
  return child === base || child.startsWith(`${base}/`);
}

/** Resolve a manifest asset path inside a package root, refusing lexical escapes. */
export function resolvePackagePath(
  packageRoot: string,
  relativePath: string,
  join: JoinPath = posixJoin,
): string {
  assertSafeAbsolutePath(packageRoot, 'packageRoot');
  const normalized = assertSafeRelativePath(relativePath);
  const target = join(packageRoot, normalized);
  if (!isPathWithin(packageRoot, target)) {
    throw new EnvError('unsafe-path', `path escapes package root: ${relativePath}`);
  }
  return target;
}

export function isSafePathSegment(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}

export function assertSafePathSegment(value: unknown, label = 'id'): string {
  if (!isSafePathSegment(value)) {
    throw new EnvError('invalid-id', `${label}: expected [A-Za-z0-9][A-Za-z0-9._-]*`);
  }
  return value;
}

export function isValidVersion(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) return false;
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(
    value,
  );
}

export function assertValidVersion(value: unknown, label = 'version'): string {
  if (!isValidVersion(value)) {
    throw new EnvError('invalid-id', `${label}: expected a semantic version`);
  }
  return value;
}

export function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function instanceKey(appId: string, instanceId: string): string {
  return `${assertSafePathSegment(appId, 'appId')}:${assertSafePathSegment(instanceId, 'instanceId')}`;
}

export function shortInstanceId(appId: string, instanceId: string): string {
  assertSafePathSegment(appId, 'appId');
  const trimmed = instanceId.trim();
  const prefix = `${appId}:`;
  const raw = trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
  return assertSafePathSegment(raw, 'instanceId');
}

export interface EnvPaths {
  /** Environment root: `<dataDir>/env`. */
  root: string;
  join: JoinPath;
  appsDir: string;
  auditDir: string;
  kernelDir: string;
  appsRegistryFile: string;
  instancesRegistryFile: string;
  bindingsRegistryFile: string;
  tokenFile: string;
  appDir(appId: string): string;
  instancesDir(appId: string): string;
  instanceDir(appId: string, instanceId: string): string;
  stateDir(appId: string, instanceId: string): string;
  docFile(appId: string, instanceId: string, docId: string): string;
  capabilitiesDir(appId: string): string;
  capabilityDir(appId: string, capabilityId: string): string;
  capabilityVersionsDir(appId: string, capabilityId: string): string;
  capabilityVersionDir(appId: string, capabilityId: string, version: string): string;
  capabilityActiveFile(appId: string, capabilityId: string): string;
  capabilityManifestFile(appId: string, capabilityId: string, version: string): string;
  auditFile(date: string): string;
}

export function envPaths(root: string, join: JoinPath = posixJoin): EnvPaths {
  assertSafeAbsolutePath(root, 'environment root');
  const normalizedRoot = join(root);
  assertSafeAbsolutePath(normalizedRoot, 'environment root');
  const appsDir = join(normalizedRoot, 'apps');
  const auditDir = join(normalizedRoot, 'audit');
  const kernelDir = join(normalizedRoot, 'kernel');

  const appDir = (appId: string): string => join(appsDir, assertSafePathSegment(appId, 'appId'));
  const instancesDir = (appId: string): string => join(appDir(appId), 'instances');
  const instanceDir = (appId: string, instanceId: string): string =>
    join(instancesDir(appId), assertSafePathSegment(instanceId, 'instanceId'));
  const capabilitiesDir = (appId: string): string => join(appDir(appId), 'capabilities');
  const capabilityDir = (appId: string, capabilityId: string): string =>
    join(capabilitiesDir(appId), assertSafePathSegment(capabilityId, 'capabilityId'));
  const capabilityVersionsDir = (appId: string, capabilityId: string): string =>
    join(capabilityDir(appId, capabilityId), 'versions');
  const capabilityVersionDir = (appId: string, capabilityId: string, version: string): string =>
    join(capabilityVersionsDir(appId, capabilityId), assertValidVersion(version));

  return {
    root: normalizedRoot,
    join,
    appsDir,
    auditDir,
    kernelDir,
    appsRegistryFile: join(kernelDir, 'apps.json'),
    instancesRegistryFile: join(kernelDir, 'instances.json'),
    bindingsRegistryFile: join(kernelDir, 'bindings.json'),
    tokenFile: join(kernelDir, 'token'),
    appDir,
    instancesDir,
    instanceDir,
    stateDir: (appId, instanceId) => join(instanceDir(appId, instanceId), 'state'),
    docFile: (appId, instanceId, docId) =>
      join(join(instanceDir(appId, instanceId), 'state'), `${assertSafePathSegment(docId, 'docId')}.json`),
    capabilitiesDir,
    capabilityDir,
    capabilityVersionsDir,
    capabilityVersionDir,
    capabilityActiveFile: (appId, capabilityId) => join(capabilityDir(appId, capabilityId), 'active.json'),
    capabilityManifestFile: (appId, capabilityId, version) =>
      join(capabilityVersionDir(appId, capabilityId, version), 'manifest.json'),
    auditFile: (date) => {
      if (!isValidDate(date)) throw new EnvError('invalid-path', `invalid audit date: ${String(date)}`);
      return join(auditDir, `${date}.jsonl`);
    },
  };
}

export interface ResolveDataDirOptions {
  home: string;
  dataDir?: string;
  env?: Record<string, string | undefined>;
  join?: JoinPath;
}

/** Resolve `$ZCODE_DATA_DIR` when valid, else `<home>/.zcode`. */
export function resolveDataDir(options: ResolveDataDirOptions): string {
  const join = options.join ?? posixJoin;
  const fallback = join(options.home, '.zcode');
  const raw = (options.dataDir ?? options.env?.ZCODE_DATA_DIR)?.trim();
  if (raw && isSafeAbsolutePath(raw)) return join(raw);
  return fallback;
}

export function resolveEnvPaths(options: ResolveDataDirOptions): EnvPaths {
  const join = options.join ?? posixJoin;
  const dataDir = resolveDataDir({ ...options, join });
  return envPaths(join(dataDir, 'env'), join);
}
