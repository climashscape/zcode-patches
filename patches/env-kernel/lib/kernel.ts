import { createAuditLog } from './audit.js';
import { createCapabilityManager } from './capability.js';
import {
  assertSafeAbsolutePath,
  assertSafePathSegment,
  assertValidVersion,
  envPaths,
  instanceKey,
  posixJoin,
  shortInstanceId,
  type EnvPaths,
  type JoinPath,
} from './paths.js';
import { ENV_METHODS, type EnvRequest, type EnvResponse } from './protocol.js';
import {
  createDefaultEnvFs,
  createDocumentStore,
  ensureDirectory,
  readAppsRegistry,
  readBindingsRegistry,
  readInstancesRegistry,
  writeAppsRegistry,
  writeBindingsRegistry,
  writeInstancesRegistry,
  type EnvFs,
} from './store.js';
import {
  DEFAULT_APP_ID,
  DEFAULT_INSTANCE_ID,
  ENV_EVENTS,
  ENV_SCHEMA_VERSION,
  EnvError,
  isJsonValue,
  isPlainObject,
  toEnvError,
  type AppDescribeView,
  type AppInstance,
  type AppRecord,
  type AuditEntryInput,
  type CapabilityFailure,
  type EnvErrorCode,
  type EnvErrorPayload,
  type EnvEvent,
  type JsonValue,
  type SessionBinding,
} from './types.js';

export type PathOption = JoinPath | { join: JoinPath };

export interface EnvKernelOptions {
  /** Environment root (`<dataDir>/env`). */
  root: string;
  fs?: EnvFs;
  now?: () => Date;
  pathJoin?: JoinPath;
  path?: PathOption;
}

export type EnvInvokeResult = { ok: true; result: unknown } | { ok: false; error: EnvErrorPayload };

export interface EnvKernel {
  readonly root: string;
  readonly paths: EnvPaths;
  invoke(method: string, params?: unknown): EnvInvokeResult;
  handle(request: EnvRequest): EnvResponse;
  subscribe(listener: (event: EnvEvent) => void): () => void;
  eventSeq(): number;
  ensureInstance(appId: string, instanceId: string, name?: string): AppInstance;
  describeApp(appId: string, instanceId?: string): AppDescribeView;
}

function resolveJoinOption(options: EnvKernelOptions): JoinPath {
  if (options.pathJoin) return options.pathJoin;
  if (typeof options.path === 'function') return options.path;
  if (options.path && typeof options.path.join === 'function') return options.path.join;
  return posixJoin;
}

function readObject(params: unknown): Record<string, unknown> {
  if (params === undefined) return {};
  if (!isPlainObject(params)) throw new EnvError('invalid-params', 'params must be an object');
  return params;
}

function requireString(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new EnvError('invalid-params', `${key} must be a non-empty string`);
  }
  return value;
}

function optionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new EnvError('invalid-params', `${key} must be a non-empty string`);
  }
  return value;
}

function requireIdParam(obj: Record<string, unknown>, key: string): string {
  return assertSafePathSegment(requireString(obj, key), key);
}

function requireBindingId(obj: Record<string, unknown>, key: string): string {
  const value = requireString(obj, key).trim();
  if (value.length > 256 || value.includes('\0')) {
    throw new EnvError('invalid-params', `${key} is too long or contains NUL`);
  }
  return value;
}

function optionalBindingId(obj: Record<string, unknown>, key: string): string | undefined {
  const value = optionalString(obj, key);
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 256 || trimmed.includes('\0')) {
    throw new EnvError('invalid-params', `${key} is too long or contains NUL`);
  }
  return trimmed;
}

function optionalSessionId(obj: Record<string, unknown>): string | undefined {
  return optionalBindingId(obj, 'sessionId');
}

function readInstanceParams(obj: Record<string, unknown>): { appId: string; instanceId: string } {
  const appId = requireIdParam(obj, 'appId');
  const raw = requireString(obj, 'instanceId');
  return { appId, instanceId: shortInstanceId(appId, raw) };
}

function optionalNonNegativeInteger(obj: Record<string, unknown>, key: string): number | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new EnvError('invalid-params', `${key} must be a non-negative integer`);
  }
  return value;
}

function optionalLimit(obj: Record<string, unknown>): number | undefined {
  const value = obj.limit;
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new EnvError('invalid-params', 'limit must be an integer');
  }
  return value;
}

function toJsonPayload(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function failureResult(code: EnvErrorCode, message: string, details?: unknown): EnvInvokeResult {
  const error: EnvErrorPayload = { code, message };
  if (details !== undefined) error.details = details;
  return { ok: false, error };
}

function capabilityFailure(failure: CapabilityFailure): EnvInvokeResult {
  return failureResult(
    failure.code,
    failure.message,
    failure.issues ? { issues: failure.issues } : undefined,
  );
}

export function createEnvKernel(options: EnvKernelOptions): EnvKernel {
  const join = resolveJoinOption(options);
  const paths = envPaths(options.root, join);
  const fs = options.fs ?? createDefaultEnvFs();
  const now = options.now ?? (() => new Date());
  const docs = createDocumentStore({ fs, paths, now });
  const capabilities = createCapabilityManager({ fs, paths, now });
  const auditLog = createAuditLog({ fs, paths, now });

  const listeners = new Set<(event: EnvEvent) => void>();
  let seq = 0;

  const timestamp = (): string => now().toISOString();

  const emit = (event: string, payload: JsonValue): void => {
    seq += 1;
    const envelope: EnvEvent = { event, seq, payload };
    for (const listener of [...listeners]) {
      try {
        listener(envelope);
      } catch {
        // One broken subscriber must not stop the other subscribers or the write.
      }
    }
  };

  const recordAudit = (entry: AuditEntryInput): void => {
    auditLog.append(entry);
  };

  const ensureAppRecord = (appId: string, name?: string): AppRecord => {
    assertSafePathSegment(appId, 'appId');
    const registry = readAppsRegistry(fs, paths);
    const existing = registry.apps.find((app) => app.appId === appId);
    if (existing) return existing;
    const createdAt = timestamp();
    const record: AppRecord = { appId, createdAt, updatedAt: createdAt };
    if (name !== undefined) record.name = name;
    else if (appId === DEFAULT_APP_ID) record.name = 'Browser';
    writeAppsRegistry(fs, paths, {
      schemaVersion: ENV_SCHEMA_VERSION,
      apps: [...registry.apps, record],
    });
    return record;
  };

  const ensureInstanceInternal = (appId: string, rawInstanceId: string, name?: string): AppInstance => {
    const instanceId = shortInstanceId(appId, rawInstanceId);
    ensureAppRecord(appId);
    const registry = readInstancesRegistry(fs, paths);
    const existing = registry.instances.find(
      (instance) => instance.appId === appId && instance.instanceId === instanceId,
    );
    if (existing) {
      ensureDirectory(fs, paths.stateDir(appId, instanceId));
      return existing;
    }
    const createdAt = timestamp();
    const instance: AppInstance = {
      id: instanceKey(appId, instanceId),
      appId,
      instanceId,
      createdAt,
      updatedAt: createdAt,
    };
    if (name !== undefined) instance.name = name;
    else if (appId === DEFAULT_APP_ID && instanceId === DEFAULT_INSTANCE_ID) instance.name = 'Personal';
    ensureDirectory(fs, paths.stateDir(appId, instanceId));
    writeInstancesRegistry(fs, paths, {
      schemaVersion: ENV_SCHEMA_VERSION,
      instances: [...registry.instances, instance],
    });
    return instance;
  };

  const ensureInstance = (appId: string, instanceId: string, name?: string): AppInstance => {
    assertSafePathSegment(appId, 'appId');
    return ensureInstanceInternal(appId, instanceId, name);
  };

  const describeApp = (appIdInput: string, instanceIdInput?: string): AppDescribeView => {
    const appId = assertSafePathSegment(appIdInput, 'appId');
    const app = ensureAppRecord(appId);
    let instance: AppInstance | null = null;
    if (instanceIdInput !== undefined) {
      const instanceId = shortInstanceId(appId, instanceIdInput);
      const registry = readInstancesRegistry(fs, paths);
      instance =
        registry.instances.find(
          (candidate) => candidate.appId === appId && candidate.instanceId === instanceId,
        ) ?? null;
      if (!instance) {
        if (appId === DEFAULT_APP_ID && instanceId === DEFAULT_INSTANCE_ID) {
          instance = ensureInstanceInternal(appId, instanceId);
        } else {
          throw new EnvError('not-found', `instance ${appId}:${instanceId} does not exist`);
        }
      }
    } else if (appId === DEFAULT_APP_ID) {
      instance = ensureInstanceInternal(appId, DEFAULT_INSTANCE_ID);
    } else {
      const registry = readInstancesRegistry(fs, paths);
      instance = registry.instances.find((candidate) => candidate.appId === appId) ?? null;
    }
    const instances = readInstancesRegistry(fs, paths).instances.filter(
      (candidate) => candidate.appId === appId,
    );
    const capabilityList = capabilities.listCapabilities(appId);
    if (!capabilityList.ok) throw new EnvError(capabilityList.code, capabilityList.message);
    return { app, instance, instances, capabilities: capabilityList.capabilities };
  };

  const invoke = (method: string, params?: unknown): EnvInvokeResult => {
    try {
      switch (method) {
        case ENV_METHODS.PING: {
          readObject(params);
          return { ok: true, result: { pong: true, ts: timestamp() } };
        }
        case ENV_METHODS.APP_LIST: {
          const obj = readObject(params);
          const appId = obj.appId === undefined ? undefined : requireIdParam(obj, 'appId');
          const registry = readInstancesRegistry(fs, paths);
          const apps = registry.instances.filter(
            (instance) => appId === undefined || instance.appId === appId,
          );
          return { ok: true, result: { apps } };
        }
        case ENV_METHODS.APP_DESCRIBE: {
          const obj = readObject(params);
          const appId = requireIdParam(obj, 'appId');
          const instanceId = optionalString(obj, 'instanceId');
          return { ok: true, result: describeApp(appId, instanceId) };
        }
        case ENV_METHODS.DOC_LIST: {
          const obj = readObject(params);
          const { appId, instanceId } = readInstanceParams(obj);
          const result = docs.list(appId, instanceId);
          if (!result.ok) return failureResult(result.code, result.message);
          return { ok: true, result: { documents: result.documents } };
        }
        case ENV_METHODS.DOC_READ: {
          const obj = readObject(params);
          const { appId, instanceId } = readInstanceParams(obj);
          const docId = requireIdParam(obj, 'docId');
          const result = docs.read(appId, instanceId, docId);
          if (!result.ok) return failureResult(result.code, result.message);
          return { ok: true, result: { doc: result.doc } };
        }
        case ENV_METHODS.DOC_WRITE: {
          const obj = readObject(params);
          const { appId, instanceId } = readInstanceParams(obj);
          const docId = requireIdParam(obj, 'docId');
          const baseRevision = optionalNonNegativeInteger(obj, 'baseRevision');
          const sessionId = optionalSessionId(obj);
          if (!('data' in obj) || !isJsonValue(obj.data)) {
            throw new EnvError('invalid-params', 'data must be a JSON value');
          }
          const result = docs.write({
            appId,
            instanceId,
            docId,
            data: obj.data,
            ...(baseRevision === undefined ? {} : { baseRevision }),
          });
          const target = `${appId}:${instanceId}/${docId}`;
          if (!result.ok) {
            recordAudit({
              sessionId,
              appId,
              action: 'doc.write',
              target,
              outcome: 'error',
            });
            const details = result.code === 'conflict' ? { current: result.current } : undefined;
            return failureResult(result.code, result.message, details);
          }
          recordAudit({ sessionId, appId, action: 'doc.write', target, outcome: 'ok' });
          emit(
            ENV_EVENTS.DOC_CHANGED,
            toJsonPayload({
              appId,
              instanceId,
              docId,
              revision: result.doc.revision,
              previousRevision: result.doc.revision - 1,
              doc: result.doc,
            }),
          );
          return { ok: true, result: { doc: result.doc } };
        }
        case ENV_METHODS.CAPABILITY_LIST: {
          const obj = readObject(params);
          const appId = requireIdParam(obj, 'appId');
          const result = capabilities.listCapabilities(appId);
          if (!result.ok) return capabilityFailure(result);
          return { ok: true, result: { capabilities: result.capabilities } };
        }
        case ENV_METHODS.CAPABILITY_INSTALL: {
          const obj = readObject(params);
          const appId = requireIdParam(obj, 'appId');
          const sourceDir = requireString(obj, 'sourceDir');
          assertSafeAbsolutePath(sourceDir, 'sourceDir');
          const manifest = obj.manifest;
          const sessionId = optionalSessionId(obj);
          const result = capabilities.installCapability(appId, sourceDir, manifest);
          if (!result.ok) {
            recordAudit({
              sessionId,
              appId,
              action: 'capability.install',
              target: sourceDir,
              outcome: 'error',
            });
            return capabilityFailure(result);
          }
          const capability = result.capability;
          recordAudit({
            sessionId,
            appId,
            capabilityId: capability.id,
            action: 'capability.install',
            target: `${capability.id}@${capability.version}`,
            outcome: 'ok',
          });
          emit(
            ENV_EVENTS.CAPABILITY_CHANGED,
            toJsonPayload({
              action: 'install',
              appId,
              capabilityId: capability.id,
              capability,
            }),
          );
          return { ok: true, result: { capability } };
        }
        case ENV_METHODS.CAPABILITY_ENABLE:
        case ENV_METHODS.CAPABILITY_DISABLE: {
          const enabled = method === ENV_METHODS.CAPABILITY_ENABLE;
          const obj = readObject(params);
          const appId = requireIdParam(obj, 'appId');
          const capabilityId = requireIdParam(obj, 'capabilityId');
          const sessionId = optionalSessionId(obj);
          const action = enabled ? 'capability.enable' : 'capability.disable';
          const result = capabilities.setCapabilityEnabled(appId, capabilityId, enabled);
          if (!result.ok) {
            recordAudit({
              sessionId,
              appId,
              capabilityId,
              action,
              target: capabilityId,
              outcome: 'error',
            });
            return capabilityFailure(result);
          }
          recordAudit({ sessionId, appId, capabilityId, action, target: capabilityId, outcome: 'ok' });
          emit(
            ENV_EVENTS.CAPABILITY_CHANGED,
            toJsonPayload({
              action: enabled ? 'enable' : 'disable',
              appId,
              capabilityId,
              capability: result.capability,
            }),
          );
          return { ok: true, result: { capability: result.capability } };
        }
        case ENV_METHODS.CAPABILITY_ROLLBACK: {
          const obj = readObject(params);
          const appId = requireIdParam(obj, 'appId');
          const capabilityId = requireIdParam(obj, 'capabilityId');
          const targetRaw = optionalString(obj, 'targetVersion');
          const targetVersion =
            targetRaw === undefined ? undefined : assertValidVersion(targetRaw, 'targetVersion');
          const sessionId = optionalSessionId(obj);
          const result = capabilities.rollbackCapability(appId, capabilityId, targetVersion);
          if (!result.ok) {
            recordAudit({
              sessionId,
              appId,
              capabilityId,
              action: 'capability.rollback',
              target: targetVersion ?? capabilityId,
              outcome: 'error',
            });
            return capabilityFailure(result);
          }
          recordAudit({
            sessionId,
            appId,
            capabilityId,
            action: 'capability.rollback',
            target: `${capabilityId}@${result.capability.version}`,
            outcome: 'ok',
          });
          emit(
            ENV_EVENTS.CAPABILITY_CHANGED,
            toJsonPayload({
              action: 'rollback',
              appId,
              capabilityId,
              capability: result.capability,
            }),
          );
          return { ok: true, result: { capability: result.capability } };
        }
        case ENV_METHODS.CAPABILITY_REMOVE: {
          const obj = readObject(params);
          const appId = requireIdParam(obj, 'appId');
          const capabilityId = requireIdParam(obj, 'capabilityId');
          const sessionId = optionalSessionId(obj);
          const result = capabilities.removeCapability(appId, capabilityId);
          if (!result.ok) {
            recordAudit({
              sessionId,
              appId,
              capabilityId,
              action: 'capability.remove',
              target: capabilityId,
              outcome: 'error',
            });
            return capabilityFailure(result);
          }
          recordAudit({
            sessionId,
            appId,
            capabilityId,
            action: 'capability.remove',
            target: capabilityId,
            outcome: 'ok',
          });
          emit(
            ENV_EVENTS.CAPABILITY_CHANGED,
            toJsonPayload({ action: 'remove', appId, capabilityId, capability: null }),
          );
          return {
            ok: true,
            result: { removed: true, appId, capabilityId },
          };
        }
        case ENV_METHODS.BINDING_BIND: {
          const obj = readObject(params);
          const sessionId = requireBindingId(obj, 'sessionId');
          const instanceId = requireBindingId(obj, 'instanceId');
          const registry = readBindingsRegistry(fs, paths);
          const existing = registry.bindings.find((binding) => binding.sessionId === sessionId);
          if (existing && existing.instanceId === instanceId) {
            return { ok: true, result: { binding: existing, created: false } };
          }
          const binding: SessionBinding = { sessionId, instanceId, boundAt: timestamp() };
          const bindings = registry.bindings.filter((entry) => entry.sessionId !== sessionId);
          bindings.push(binding);
          writeBindingsRegistry(fs, paths, { schemaVersion: ENV_SCHEMA_VERSION, bindings });
          recordAudit({
            sessionId,
            action: 'binding.bind',
            target: instanceId,
            outcome: 'ok',
          });
          emit(ENV_EVENTS.BINDING_CHANGED, toJsonPayload({ action: 'bind', sessionId, instanceId, binding }));
          return { ok: true, result: { binding, created: existing === undefined } };
        }
        case ENV_METHODS.BINDING_UNBIND: {
          const obj = readObject(params);
          const sessionId = requireBindingId(obj, 'sessionId');
          const instanceId = optionalBindingId(obj, 'instanceId');
          const registry = readBindingsRegistry(fs, paths);
          const matched = registry.bindings.filter(
            (binding) =>
              binding.sessionId === sessionId &&
              (instanceId === undefined || binding.instanceId === instanceId),
          );
          if (matched.length === 0) return { ok: true, result: { unbound: false, removed: 0 } };
          const bindings = registry.bindings.filter(
            (binding) =>
              !(
                binding.sessionId === sessionId &&
                (instanceId === undefined || binding.instanceId === instanceId)
              ),
          );
          writeBindingsRegistry(fs, paths, { schemaVersion: ENV_SCHEMA_VERSION, bindings });
          recordAudit({
            sessionId,
            action: 'binding.unbind',
            target: instanceId ?? sessionId,
            outcome: 'ok',
          });
          emit(
            ENV_EVENTS.BINDING_CHANGED,
            toJsonPayload({
              action: 'unbind',
              sessionId,
              instanceId: instanceId ?? null,
              removed: matched.length,
            }),
          );
          return { ok: true, result: { unbound: true, removed: matched.length } };
        }
        case ENV_METHODS.BINDING_LIST: {
          const obj = readObject(params);
          const sessionId = optionalBindingId(obj, 'sessionId');
          const instanceId = optionalBindingId(obj, 'instanceId');
          const registry = readBindingsRegistry(fs, paths);
          const bindings = registry.bindings.filter(
            (binding) =>
              (sessionId === undefined || binding.sessionId === sessionId) &&
              (instanceId === undefined || binding.instanceId === instanceId),
          );
          return { ok: true, result: { bindings } };
        }
        case ENV_METHODS.AUDIT_LIST: {
          const obj = readObject(params);
          const date = optionalString(obj, 'date');
          const limit = optionalLimit(obj);
          const result = auditLog.list({
            ...(date === undefined ? {} : { date }),
            ...(limit === undefined ? {} : { limit }),
          });
          if (!result.ok) return failureResult(result.code, result.message);
          return { ok: true, result: { entries: result.entries } };
        }
        case ENV_METHODS.EVENT_SUBSCRIBE: {
          readObject(params);
          return { ok: true, result: { subscribed: true } };
        }
        default:
          return failureResult('method-not-found', `unknown method: ${method}`);
      }
    } catch (error) {
      const failure = toEnvError(error);
      return failureResult(failure.code, failure.message, failure.details);
    }
  };

  const handle = (request: EnvRequest): EnvResponse => {
    const outcome = invoke(request.method, request.params);
    if (outcome.ok) return { id: request.id, ok: true, result: outcome.result };
    return { id: request.id, ok: false, error: outcome.error };
  };

  return {
    root: paths.root,
    paths,
    invoke,
    handle,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    eventSeq() {
      return seq;
    },
    ensureInstance,
    describeApp,
  };
}
