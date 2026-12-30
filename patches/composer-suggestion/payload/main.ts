import { CHANNELS, isAppWindow, type SuggestionRequestInput } from '../../../src/payload-kit/bridge.js';
import { flag, value } from '../../../src/payload-kit/flags.js';
import { fileLog, type LogFs } from '../../../src/payload-kit/log.js';
import { resolveToolPaths } from '../../../src/payload-kit/paths.js';

import { DEFAULTS, KEYS, LIMITS, COMPOSER_SUGGESTION_ID } from '../options.js';
import { fingerprint } from '../lib/context.js';
import { MAX_CONTEXT_CHARS, MAX_CONTEXT_MESSAGES } from '../lib/protocol.js';
import { validateSuggestion } from '../lib/output.js';
import {
  buildProviderRequest,
  extractSuggestionText,
  ProviderError,
  resolveProvider,
  type ResolvedProvider,
} from '../lib/provider.js';

interface WebContentsLike {
  id?: number;
  getURL(): string;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

interface IpcEvent {
  sender?: WebContentsLike;
}

interface ElectronLike {
  ipcMain: {
    handle(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => unknown): void;
  };
  net?: { fetch(url: string, init?: RequestInit): Promise<Response> };
  app?: { getAppPath?(): string };
  webContents?: { getAllWebContents?(): WebContentsLike[] };
}

export interface MainHost {
  require<T>(id: string): T;
}

interface MainFs extends LogFs {
  existsSync(path: string): boolean;
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): string | undefined;
  readFileSync(path: string): string;
}

interface PathModule {
  join(...parts: string[]): string;
  dirname(part: string): string;
}

interface ActiveRequest {
  requestId: string;
  sessionId: string;
  contextHash: string;
  sender: WebContentsLike;
  controller: AbortController;
  startedAt: number;
  cancelled: boolean;
  timedOut: boolean;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isAppEvent(event: IpcEvent): boolean {
  try {
    const sender = event.sender;
    return Boolean(sender && !sender.isDestroyed() && isAppWindow(sender.getURL()));
  } catch {
    return false;
  }
}

function requireAppEvent(event: IpcEvent): WebContentsLike {
  if (!isAppEvent(event) || !event.sender) throw new Error('zp: request from a non-app window');
  return event.sender;
}

function senderKey(sender: WebContentsLike): number {
  return typeof sender.id === 'number' ? sender.id : 0;
}

function stringInput(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function validString(value: unknown, max: number, allowEmpty = false): value is string {
  return typeof value === 'string' && value.length <= max && (allowEmpty || value.length > 0);
}

function isSuggestionRequest(raw: unknown): raw is SuggestionRequestInput {
  const input = record(raw);
  if (!input) return false;
  if (!validString(input.requestId, 160)) return false;
  if (!validString(input.sessionId, 300, true)) return false;
  if (!validString(input.contextHash, 160)) return false;
  if (!validString(input.lastMessageId, 300, true)) return false;
  if (!validString(input.fallbackPlaceholder, 400, true)) return false;
  if (!validString(input.providerId, 200, true)) return false;
  if (!validString(input.modelId, 200, true)) return false;
  const context = record(input.context);
  if (!context) return false;
  if (!validString(context.title, 300, true)) return false;
  if (!validString(context.mode, 80, true)) return false;
  if (!validString(context.workspaceName, 160, true)) return false;
  if (!validString(context.locale, 40, true)) return false;
  if (context.overview !== undefined) {
    const overview = record(context.overview);
    if (!overview) return false;
    if (
      overview.totalRows !== undefined &&
      (typeof overview.totalRows !== 'number' ||
        !Number.isFinite(overview.totalRows) ||
        overview.totalRows < 0)
    ) {
      return false;
    }
    if (
      (overview.firstUserText !== undefined && !validString(overview.firstUserText, 400, true)) ||
      (overview.goal !== undefined && !validString(overview.goal, 400, true)) ||
      (overview.plan !== undefined && !validString(overview.plan, 600, true)) ||
      (overview.lastAssistantState !== undefined && !validString(overview.lastAssistantState, 64, true))
    ) {
      return false;
    }
  }
  if (!Array.isArray(context.messages)) return false;
  if (context.messages.length > MAX_CONTEXT_MESSAGES) return false;
  let total = 0;
  for (const item of context.messages) {
    const message = record(item);
    if (!message) return false;
    if (message.role !== 'user' && message.role !== 'assistant') return false;
    if (!validString(message.text, MAX_CONTEXT_CHARS, true)) return false;
    total += message.text.length;
  }
  return total <= MAX_CONTEXT_CHARS;
}

function numberSetting(key: string, fallback: number, min: number, max: number): number {
  const raw = value(key, fallback);
  const numeric = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function enabled(): boolean {
  return flag(COMPOSER_SUGGESTION_ID, true) && value(KEYS.enabled, DEFAULTS.enabled) !== false;
}

function readJsonFile(fs: MainFs, file: string): unknown {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file));
  } catch {
    throw new ProviderError('provider-config-invalid');
  }
}

function safeAbsolute(valueText: string | undefined): string | undefined {
  const trimmed = valueText?.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.split('/').includes('..')) return undefined;
  return trimmed;
}

function builtinConfigPath(path: PathModule, electron: ElectronLike): string {
  const env = typeof process === 'undefined' ? undefined : process.env;
  const fromEnv = safeAbsolute(env?.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE);
  if (fromEnv) return fromEnv;
  const resources =
    typeof process !== 'undefined' &&
    typeof (process as unknown as { resourcesPath?: string }).resourcesPath === 'string'
      ? (process as unknown as { resourcesPath: string }).resourcesPath
      : '';
  if (resources) return path.join(resources, 'config', 'provider', 'zcode-builtin.json');
  try {
    const appPath = electron.app?.getAppPath?.();
    if (appPath) return path.join(path.dirname(appPath), 'config', 'provider', 'zcode-builtin.json');
  } catch {
    // Fall through to an empty path; resolveProvider will report the missing config.
  }
  return '';
}

export default (host: MainHost, _data: unknown): void => {
  const fs = host.require<MainFs>('node:fs');
  const path = host.require<PathModule>('node:path');
  const os = host.require<{ homedir(): string }>('node:os');
  const electron = host.require<ElectronLike>('electron');
  const paths = resolveToolPaths((id) => host.require(id));
  const log = fileLog(`${paths.logDir}/composer-suggestion.log`, fs);
  const active = new Map<number, ActiveRequest>();
  const dataDir = paths.patchesDir.replace(/[/\\]zcode-patches\/?$/, '');
  const personalCandidates = [path.join(dataDir, 'v2', 'provider_config.json')];
  const envDataBase = safeAbsolute(process.env.ZCODE_DATA_BASE_DIR);
  if (envDataBase) {
    personalCandidates.push(path.join(envDataBase, '.zcode', 'v2', 'provider_config.json'));
  }
  try {
    const home = os.homedir();
    if (home) personalCandidates.push(path.join(home, '.zcode', 'v2', 'provider_config.json'));
  } catch {
    // No home directory: the data-dir candidate still applies.
  }
  const builtinFile = builtinConfigPath(path, electron);

  function readPersonalProviderConfig(): unknown {
    for (const file of personalCandidates) {
      if (!fs.existsSync(file)) continue;
      try {
        return JSON.parse(fs.readFileSync(file));
      } catch {
        throw new ProviderError('provider-config-invalid');
      }
    }
    return null;
  }

  function logMeta(request: SuggestionRequestInput, status: string, reason: string, latencyMs: number): void {
    const session = fingerprint(request.sessionId).slice(0, 8);
    const hash = request.contextHash.slice(0, 12);
    log(
      `suggestion id=${request.requestId.slice(0, 16)} session=${session} hash=${hash} ` +
        `status=${status}${reason ? ` reason=${reason}` : ''} latency=${latencyMs}ms`,
    );
  }

  function abortActive(key: number, reason: string): void {
    const current = active.get(key);
    if (!current) return;
    current.cancelled = true;
    active.delete(key);
    try {
      current.controller.abort();
    } catch {
      // Abort is best effort.
    }
    log(
      `suggestion cancel id=${current.requestId.slice(0, 16)} session=${fingerprint(current.sessionId).slice(0, 8)} reason=${reason}`,
    );
  }

  function sendResult(
    request: SuggestionRequestInput,
    activeRequest: ActiveRequest,
    result: {
      status: 'ok' | 'none' | 'rejected' | 'timeout' | 'error';
      suggestion?: string;
      reason?: string;
    },
  ): void {
    const latencyMs = Math.max(0, Date.now() - activeRequest.startedAt);
    logMeta(request, result.status, result.reason ?? '', latencyMs);
    try {
      const sender = activeRequest.sender;
      if (sender.isDestroyed() || !isAppWindow(sender.getURL())) return;
      sender.send(CHANNELS.suggestionResult, {
        requestId: request.requestId,
        sessionId: request.sessionId,
        contextHash: request.contextHash,
        status: result.status,
        ...(result.suggestion ? { suggestion: result.suggestion } : {}),
        ...(result.reason ? { reason: result.reason } : {}),
        latencyMs,
      });
    } catch {
      // The window can disappear while the request is in flight.
    }
  }

  async function run(request: SuggestionRequestInput, current: ActiveRequest): Promise<void> {
    const maxChars = numberSetting(
      KEYS.maxChars,
      DEFAULTS.maxChars,
      LIMITS.maxChars.min,
      LIMITS.maxChars.max,
    );
    const timeoutMs = numberSetting(
      KEYS.timeoutMs,
      DEFAULTS.timeoutMs,
      LIMITS.timeoutMs.min,
      LIMITS.timeoutMs.max,
    );
    const rawPrompt = value(KEYS.habitPrompt, DEFAULTS.habitPrompt);
    const habitPrompt = typeof rawPrompt === 'string' && rawPrompt.trim() ? rawPrompt : DEFAULTS.habitPrompt;

    const timer = setTimeout(() => {
      current.timedOut = true;
      try {
        current.controller.abort();
      } catch {
        // Abort is best effort.
      }
    }, timeoutMs);
    try {
      (timer as unknown as { unref?: () => void }).unref?.();
    } catch {
      // Browser timers have no unref.
    }

    try {
      if (!electron.net?.fetch) throw new ProviderError('network-unavailable');
      let provider: ResolvedProvider;
      try {
        const personal = readPersonalProviderConfig();
        const builtin = builtinFile ? readJsonFile(fs, builtinFile) : null;
        provider = resolveProvider(personal, builtin, request.providerId, request.modelId);
      } catch (error) {
        const reason = error instanceof ProviderError ? error.code : 'provider-config-invalid';
        if (!current.cancelled) sendResult(request, current, { status: 'error', reason });
        return;
      }
      const built = buildProviderRequest(provider, habitPrompt, request.context, maxChars, request.sessionId);
      const response = await electron.net.fetch(built.url, {
        method: 'POST',
        headers: built.headers,
        body: built.body,
        signal: current.controller.signal,
      });
      const bodyText = await response.text();
      if (current.cancelled) return;
      if (!response.ok) {
        sendResult(request, current, { status: 'error', reason: `http-${response.status}` });
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(bodyText);
      } catch {
        sendResult(request, current, { status: 'error', reason: 'response-invalid' });
        return;
      }
      const extracted = extractSuggestionText(payload);
      const validation = validateSuggestion(extracted, {
        maxChars,
        fallbackPlaceholder: request.fallbackPlaceholder,
      });
      if (!validation.ok) {
        sendResult(request, current, { status: 'rejected', reason: validation.reason });
        return;
      }
      sendResult(request, current, { status: 'ok', suggestion: validation.value });
    } catch (error) {
      if (current.cancelled) return;
      if (current.timedOut) {
        sendResult(request, current, { status: 'timeout', reason: 'timeout' });
        return;
      }
      const reason =
        error instanceof ProviderError
          ? error.code
          : error instanceof Error && error.name === 'AbortError'
            ? 'timeout'
            : 'request-failed';
      sendResult(request, current, {
        status: reason === 'timeout' ? 'timeout' : 'error',
        reason,
      });
    } finally {
      clearTimeout(timer);
      if (active.get(senderKey(current.sender)) === current) active.delete(senderKey(current.sender));
    }
  }

  electron.ipcMain.handle(CHANNELS.suggestionRequest, (event, raw: unknown) => {
    const sender = requireAppEvent(event);
    if (!isSuggestionRequest(raw)) return { accepted: false, reason: 'malformed' };
    if (!enabled()) return { accepted: false, reason: 'disabled' };
    const request: SuggestionRequestInput = raw;
    const key = senderKey(sender);
    abortActive(key, 'superseded');
    const current: ActiveRequest = {
      requestId: request.requestId,
      sessionId: request.sessionId,
      contextHash: request.contextHash,
      sender,
      controller: new AbortController(),
      startedAt: Date.now(),
      cancelled: false,
      timedOut: false,
    };
    active.set(key, current);
    void run(request, current);
    return { accepted: true, requestId: request.requestId };
  });

  electron.ipcMain.handle(CHANNELS.suggestionCancel, (event, raw: unknown) => {
    const sender = requireAppEvent(event);
    const requestId = stringInput(raw);
    if (!requestId) return false;
    const key = senderKey(sender);
    const current = active.get(key);
    if (!current || current.requestId !== requestId) return false;
    abortActive(key, 'cancelled');
    return true;
  });

  const runtime = globalThis.__zcodePatches;
  runtime?.subscribe?.(() => {
    if (enabled()) return;
    for (const key of [...active.keys()]) abortActive(key, 'disabled');
  });
};
