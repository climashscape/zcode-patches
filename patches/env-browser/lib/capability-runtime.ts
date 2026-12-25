/**
 * Pure capability matching and injection-source generation. Match patterns follow
 * common WebExtension semantics: `*` scheme is http/https, `*.example.com` covers
 * the domain and its subdomains, and `<all_urls>` covers http(s), ws(s), ftp and file.
 */

export const ALL_URLS_PATTERN = '<all_urls>';

export type MatchPatternScheme = '*' | 'http' | 'https' | 'ws' | 'wss' | 'ftp' | 'file';

export interface ParsedMatchPattern {
  source: string;
  allUrls: boolean;
  scheme: MatchPatternScheme | 'all';
  host: string;
  path: string;
}

export type CapabilityRunAt = 'document_start' | 'document_idle' | 'document_end';

export type CapabilityRunAtInput =
  CapabilityRunAt | 'document-start' | 'document-idle' | 'document-end' | 'start' | 'idle' | 'end';

export type CapabilityWorld = 'isolated' | 'main';
export type CapabilityWorldInput = CapabilityWorld | 'ISOLATED' | 'MAIN' | 'Isolated' | 'Main';
export type MatchPatternList = string | readonly string[];

export interface CapabilityEntry {
  id: string;
  matches: MatchPatternList;
  excludeMatches?: MatchPatternList;
  js?: string | readonly string[];
  css?: string | readonly string[];
  runAt?: CapabilityRunAtInput;
  world?: CapabilityWorldInput;
  allFrames?: boolean;
  enabled?: boolean;
}

export interface CapabilityManifest {
  id?: string;
  name?: string;
  version?: string;
  entries: readonly CapabilityEntry[];
}

export type CapabilityErrorCode =
  | 'invalid-pattern'
  | 'invalid-id'
  | 'invalid-run-at'
  | 'invalid-world'
  | 'invalid-url'
  | 'invalid-source'
  | 'unsafe-inline-content';

export class CapabilityError extends Error {
  readonly code: CapabilityErrorCode;

  constructor(code: CapabilityErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CapabilityError';
    this.code = code;
  }
}

export interface PageInjection {
  capabilityId: string;
  entryId: string;
  manifestId: string | null;
  marker: string;
  world: CapabilityWorld;
  mainWorld: boolean;
  runAt: CapabilityRunAt;
  javascript: string;
  css: string;
}

export interface CdpInjectionBundle {
  sourceCode: string;
  cssText?: string;
}

export interface CdpInjectionScript {
  source: string;
  worldName?: string;
}

export type CdpRunMode = 'addScriptToEvaluateOnNewDocument' | 'executeJavaScript';

const EXPLICIT_SCHEMES = new Set(['http', 'https', 'ws', 'wss', 'ftp', 'file']);
const ALL_URL_SCHEMES = new Set(['http', 'https', 'ws', 'wss', 'ftp', 'file']);
const PATH_REGEX_CACHE = new Map<string, RegExp>();
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function isPatternHostValid(host: string): boolean {
  return /^[\p{L}\p{N}._-]+$/u.test(host) && host.split('.').every((label) => label.length > 0);
}

function normalizeHost(host: string): string {
  if (host.startsWith('[') && host.endsWith(']')) {
    try {
      return new URL(`http://${host}/`).hostname.toLowerCase();
    } catch (error) {
      throw new CapabilityError('invalid-pattern', `invalid IPv6 host: ${host}`, { cause: error });
    }
  }
  if (!isPatternHostValid(host)) {
    throw new CapabilityError('invalid-pattern', `invalid match pattern host: ${host}`);
  }
  try {
    const normalized = new URL(`http://${host}/`).hostname.toLowerCase();
    if (!normalized) throw new Error('empty host');
    return normalized;
  } catch (error) {
    throw new CapabilityError('invalid-pattern', `invalid match pattern host: ${host}`, { cause: error });
  }
}

function normalizePatternHost(hostRaw: string): string {
  const host = hostRaw.toLowerCase();
  if (host === '*') return '*';
  if (host.startsWith('*.')) {
    const suffix = host.slice(2);
    if (!suffix || suffix.includes('*')) {
      throw new CapabilityError('invalid-pattern', `invalid wildcard host: ${hostRaw}`);
    }
    return `*.${normalizeHost(suffix)}`;
  }
  if (host.includes('*')) {
    throw new CapabilityError('invalid-pattern', `wildcard is only allowed at the host start: ${hostRaw}`);
  }
  return normalizeHost(host);
}

export function parseMatchPattern(pattern: string): ParsedMatchPattern {
  if (typeof pattern !== 'string') {
    throw new CapabilityError('invalid-pattern', 'match pattern must be a string');
  }
  const source = pattern.trim();
  if (!source) throw new CapabilityError('invalid-pattern', 'match pattern must be non-empty');
  if (source.toLowerCase() === ALL_URLS_PATTERN) {
    return { source, allUrls: true, scheme: 'all', host: '*', path: '/*' };
  }
  if (/\s/.test(source)) {
    throw new CapabilityError('invalid-pattern', `match pattern must not contain whitespace: ${source}`);
  }
  const match = /^([^:/]+):\/\/(.*)$/.exec(source);
  if (!match) {
    throw new CapabilityError('invalid-pattern', `match pattern must have scheme://host/path: ${source}`);
  }
  const schemeRaw = match[1]!.toLowerCase();
  if (schemeRaw !== '*' && !EXPLICIT_SCHEMES.has(schemeRaw)) {
    throw new CapabilityError('invalid-pattern', `unsupported match pattern scheme: ${schemeRaw}`);
  }
  const rest = match[2]!;
  const slashIndex = rest.indexOf('/');
  if (slashIndex < 0) {
    throw new CapabilityError('invalid-pattern', `match pattern must include a path: ${source}`);
  }
  const hostRaw = rest.slice(0, slashIndex);
  const path = rest.slice(slashIndex);
  if (!path.startsWith('/')) {
    throw new CapabilityError('invalid-pattern', `match pattern path must start with /: ${source}`);
  }
  let host: string;
  if (schemeRaw === 'file') {
    if (hostRaw === '') host = '';
    else if (hostRaw === '*') host = '*';
    else throw new CapabilityError('invalid-pattern', 'file match pattern host must be empty or *');
  } else {
    if (!hostRaw) throw new CapabilityError('invalid-pattern', 'match pattern host must be non-empty');
    host = normalizePatternHost(hostRaw);
  }
  const scheme = schemeRaw === '*' ? '*' : (schemeRaw as MatchPatternScheme);
  return { source, allUrls: false, scheme, host, path };
}

function pathPatternRegex(path: string): RegExp {
  const cached = PATH_REGEX_CACHE.get(path);
  if (cached) return cached;
  const source = path
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  const regex = new RegExp(`^${source}$`);
  PATH_REGEX_CACHE.set(path, regex);
  return regex;
}

export function matchParsedPattern(pattern: ParsedMatchPattern, url: string): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const scheme = parsed.protocol.slice(0, -1).toLowerCase();
  if (pattern.allUrls) {
    if (!ALL_URL_SCHEMES.has(scheme)) return false;
  } else if (pattern.scheme === '*') {
    if (scheme !== 'http' && scheme !== 'https') return false;
  } else if (scheme !== pattern.scheme) {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!pattern.allUrls && pattern.host !== '*') {
    if (pattern.host.startsWith('*.')) {
      const suffix = pattern.host.slice(2);
      if (hostname !== suffix && !hostname.endsWith(`.${suffix}`)) return false;
    } else if (hostname !== pattern.host) {
      return false;
    }
  }
  const target = `${parsed.pathname}${parsed.search}`;
  return pathPatternRegex(pattern.path).test(target);
}

export function matchUrl(pattern: string | ParsedMatchPattern, url: string): boolean {
  const parsed = typeof pattern === 'string' ? parseMatchPattern(pattern) : pattern;
  return matchParsedPattern(parsed, url);
}

function patternList(value: MatchPatternList | undefined): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    const result: string[] = [];
    for (const item of value) {
      if (typeof item === 'string') result.push(item);
    }
    return result;
  }
  return [];
}

export function selectPageEntries(manifest: CapabilityManifest, url: string): CapabilityEntry[] {
  if (!manifest || !Array.isArray(manifest.entries)) return [];
  const selected: CapabilityEntry[] = [];
  for (const entry of manifest.entries) {
    if (!entry || entry.enabled === false) continue;
    const matches = patternList(entry.matches);
    if (matches.length === 0) continue;
    if (!matches.some((pattern) => matchUrl(pattern, url))) continue;
    const excludes = patternList(entry.excludeMatches);
    if (excludes.some((pattern) => matchUrl(pattern, url))) continue;
    selected.push(entry);
  }
  return selected;
}

export function normalizeRunAt(value: CapabilityRunAtInput | undefined): CapabilityRunAt {
  const raw = value ?? 'document_idle';
  if (typeof raw !== 'string') {
    throw new CapabilityError('invalid-run-at', 'capability runAt must be a string');
  }
  const normalized = raw.trim().toLowerCase().replace(/_/g, '-');
  if (normalized === 'document-start' || normalized === 'start') return 'document_start';
  if (normalized === 'document-idle' || normalized === 'idle') return 'document_idle';
  if (normalized === 'document-end' || normalized === 'end') return 'document_end';
  throw new CapabilityError('invalid-run-at', `unknown capability runAt: ${raw}`);
}

export function normalizeWorld(value: CapabilityWorldInput | undefined): CapabilityWorld {
  const raw = value ?? 'isolated';
  if (typeof raw !== 'string') {
    throw new CapabilityError('invalid-world', 'capability world must be a string');
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'isolated') return 'isolated';
  if (normalized === 'main') return 'main';
  throw new CapabilityError('invalid-world', `unknown capability world: ${raw}`);
}

export function cdpRunMode(runAt?: CapabilityRunAtInput): CdpRunMode {
  return normalizeRunAt(runAt) === 'document_start'
    ? 'addScriptToEvaluateOnNewDocument'
    : 'executeJavaScript';
}

export function validateCapabilityId(value: unknown, label = 'capability'): string {
  if (typeof value !== 'string') {
    throw new CapabilityError('invalid-id', `${label} id must be a string`);
  }
  const id = value.trim();
  if (!SAFE_ID.test(id)) {
    throw new CapabilityError('invalid-id', `${label} id contains unsupported characters: ${id}`);
  }
  return id;
}

function jsonForJavaScript(value: unknown): string {
  const json = JSON.stringify(value);
  if (typeof json !== 'string') {
    throw new CapabilityError('invalid-source', 'capability metadata is not serializable');
  }
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

interface RuntimeConfig {
  capabilityId: string;
  entryId: string;
  manifestId: string | null;
  marker: string;
  world: CapabilityWorld;
  runAt: CapabilityRunAt;
  url: string | null;
  /** Host-issued grant kept in the injected closure; pages never see it. */
  token: string | null;
}

function buildCapabilityBridgeLines(config: RuntimeConfig): string[] {
  return [
    `  var __config = Object.freeze(${jsonForJavaScript(config)});`,
    "  var __scope = typeof window !== 'undefined' ? window : globalThis;",
    '  var __request = function (channel, payload) {',
    "    var host = (typeof globalThis !== 'undefined' ? globalThis.__envBrowserHost : undefined) || (__scope ? __scope.__envBrowserHost : undefined);",
    "    if (!host || typeof host.request !== 'function') {",
    "      var error = new Error('env-browser host bridge unavailable');",
    "      error.code = 'ENV_BRIDGE_UNAVAILABLE';",
    '      return Promise.reject(error);',
    '    }',
    '    var __unwrap = function (result) {',
    "      if (result && typeof result === 'object' && typeof result.ok === 'boolean') {",
    '        if (result.ok) {',
    "          return Object.prototype.hasOwnProperty.call(result, 'value') ? result.value : result;",
    '        }',
    "        var failure = new Error(result.error && result.error.message ? result.error.message : 'capability request failed');",
    "        failure.code = result.error && result.error.code ? result.error.code : 'CAPABILITY_ERROR';",
    '        throw failure;',
    '      }',
    '      return result;',
    '    };',
    '    try {',
    '      return Promise.resolve(host.request({',
    '        token: __config.token,',
    '        capabilityId: __config.capabilityId,',
    '        manifestId: __config.manifestId,',
    '        entryId: __config.entryId,',
    '        channel: channel,',
    '        payload: payload',
    '      })).then(__unwrap);',
    '    } catch (error) {',
    '      return Promise.reject(error);',
    '    }',
    '  };',
    '  var __settle = function (promise, callback) {',
    "    if (typeof callback !== 'function') return promise;",
    '    promise.then(function (value) { callback(null, value); }, function (error) { callback(error); });',
    '    return undefined;',
    '  };',
    '  var __options = function (options, callback) {',
    "    if (typeof options === 'function') return { options: null, callback: options };",
    '    return { options: options == null ? null : options, callback: callback };',
    '  };',
    '  var __payload = function (value) {',
    "    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};",
    '  };',
    '  var cap = Object.freeze({',
    '    id: __config.capabilityId,',
    '    entryId: __config.entryId,',
    '    manifestId: __config.manifestId,',
    '    marker: __config.marker,',
    '    world: __config.world,',
    '    runAt: __config.runAt,',
    '    url: __config.url,',
    '    storage: Object.freeze({',
    '      get: function (key, callback) {',
    "        return __settle(__request('storage.get', { key: key }), callback);",
    '      },',
    '      set: function (key, value, callback) {',
    "        return __settle(__request('storage.set', { key: key, value: value }), callback);",
    '      },',
    '      remove: function (key, callback) {',
    "        return __settle(__request('storage.remove', { key: key }), callback);",
    '      },',
    '      keys: function (callback) {',
    "        return __settle(__request('storage.keys', {}), callback);",
    '      },',
    '      clear: function (callback) {',
    "        return __settle(__request('storage.clear', {}), callback);",
    '      }',
    '    }),',
    '    page: Object.freeze({',
    '      fetch: function (url, callback) {',
    "        return __settle(__request('page.fetch', { url: url }), callback);",
    '      },',
    '      capture: function (options, callback) {',
    '        var args = __options(options, callback);',
    "        return __settle(__request('page.capture', __payload(args.options)), args.callback);",
    '      }',
    '    }),',
    '    downloads: Object.freeze({',
    '      save: function (options, callback) {',
    '        var args = __options(options, callback);',
    "        return __settle(__request('downloads.save', __payload(args.options)), args.callback);",
    '      }',
    '    }),',
    '    notify: function (message, options, callback) {',
    '      var args = __options(options, callback);',
    "      return __settle(__request('notify', { message: message, options: args.options }), args.callback);",
    '    },',
    '    sendMessage: function (message, options, callback) {',
    '      var args = __options(options, callback);',
    "      return __settle(__request('sendMessage', { message: message, options: args.options }), args.callback);",
    '    }',
    '  });',
  ];
}

function buildCapabilityScript(config: RuntimeConfig, sourceCode: string): string {
  return [
    `/* env-browser capability=${config.marker} world=${config.world} runAt=${config.runAt} */`,
    '(function () {',
    "  'use strict';",
    ...buildCapabilityBridgeLines(config),
    '  (function (cap) {',
    sourceCode,
    '  })(cap);',
    '})();',
    '',
  ].join('\n');
}

/** Build the injectable script for a capability action (runs in the active page with `cap`). */
export function buildCapabilityActionScript(
  manifest: { id?: string },
  action: { id: string },
  sourceCode: string,
  token: string | null = null,
): string {
  if (typeof sourceCode !== 'string') {
    throw new CapabilityError('invalid-source', 'capability action source must be a string');
  }
  if (!manifest || typeof manifest !== 'object') {
    throw new CapabilityError('invalid-source', 'capability manifest must be an object');
  }
  if (!action || typeof action !== 'object') {
    throw new CapabilityError('invalid-source', 'capability action must be an object');
  }
  const manifestId = manifest.id === undefined ? null : validateCapabilityId(manifest.id, 'manifest');
  const actionId = validateCapabilityId(action.id, 'action');
  const entryId = `action:${actionId}`;
  const marker = manifestId
    ? `env-browser:${manifestId}:action:${actionId}`
    : `env-browser:action:${actionId}`;
  const config: RuntimeConfig = {
    capabilityId: entryId,
    entryId,
    manifestId,
    marker,
    world: 'main',
    runAt: 'document_idle',
    url: null,
    token,
  };
  return [
    `/* env-browser capability=${marker} action=${actionId} */`,
    '(function () {',
    "  'use strict';",
    ...buildCapabilityBridgeLines(config),
    '  return (async function (cap) {',
    sourceCode,
    '  })(cap);',
    '})();',
    '',
  ].join('\n');
}

function buildStyleScript(config: RuntimeConfig, cssText: string): string {
  return [
    `/* env-browser style capability=${config.marker} world=${config.world} runAt=${config.runAt} */`,
    '(function () {',
    "  'use strict';",
    `  var __config = Object.freeze(${jsonForJavaScript(config)});`,
    `  var __css = ${jsonForJavaScript(cssText)};`,
    '  var install = function () {',
    "    if (typeof document === 'undefined' || !document) return false;",
    '    var parent = document.head || document.documentElement;',
    "    if (!parent || typeof document.createElement !== 'function' || typeof parent.appendChild !== 'function') return false;",
    "    var style = document.createElement('style');",
    "    if (typeof style.setAttribute === 'function') style.setAttribute('data-env-browser-capability', __config.marker);",
    '    style.textContent = __css;',
    '    parent.appendChild(style);',
    '    return true;',
    '  };',
    "  if (!install() && typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {",
    "    document.addEventListener('DOMContentLoaded', function () { install(); }, { once: true });",
    '  }',
    '})();',
    '',
  ].join('\n');
}

/**
 * Wrap capability source with capability/world markers and a closure-only
 * `cap` bridge. The generated bridge delegates to
 * `globalThis.__envBrowserHost.request(...)` with a host-issued per-injection
 * token; without a host it rejects with `ENV_BRIDGE_UNAVAILABLE`.
 */
export function buildPageInjection(
  manifest: CapabilityManifest,
  entry: CapabilityEntry,
  sourceCode: string,
  cssText = '',
  options: { token?: string | null } = {},
): PageInjection {
  if (typeof sourceCode !== 'string') {
    throw new CapabilityError('invalid-source', 'capability sourceCode must be a string');
  }
  if (typeof cssText !== 'string') {
    throw new CapabilityError('invalid-source', 'capability cssText must be a string');
  }
  if (!manifest || typeof manifest !== 'object') {
    throw new CapabilityError('invalid-source', 'capability manifest must be an object');
  }
  if (!entry || typeof entry !== 'object') {
    throw new CapabilityError('invalid-source', 'capability entry must be an object');
  }
  const manifestId = manifest.id === undefined ? null : validateCapabilityId(manifest.id, 'manifest');
  const entryId = validateCapabilityId(entry.id, 'capability');
  const world = normalizeWorld(entry.world);
  const runAt = normalizeRunAt(entry.runAt);
  const marker = manifestId ? `env-browser:${manifestId}:${entryId}` : `env-browser:${entryId}`;
  const config: RuntimeConfig = {
    capabilityId: entryId,
    entryId,
    manifestId,
    marker,
    world,
    runAt,
    url: null,
    token: typeof options.token === 'string' && options.token ? options.token : null,
  };
  return {
    capabilityId: entryId,
    entryId,
    manifestId,
    marker,
    world,
    mainWorld: world === 'main',
    runAt,
    javascript: buildCapabilityScript(config, sourceCode),
    css: cssText,
  };
}

function normalizeCdpBundle(bundle: string | CdpInjectionBundle): { sourceCode: string; cssText: string } {
  if (typeof bundle === 'string') return { sourceCode: bundle, cssText: '' };
  if (!bundle || typeof bundle !== 'object' || typeof bundle.sourceCode !== 'string') {
    throw new CapabilityError('invalid-source', 'CDP injection bundle requires sourceCode');
  }
  if (bundle.cssText !== undefined && typeof bundle.cssText !== 'string') {
    throw new CapabilityError('invalid-source', 'CDP injection cssText must be a string');
  }
  return { sourceCode: bundle.sourceCode, cssText: bundle.cssText ?? '' };
}

function normalizeTargetUrl(url: string): string {
  if (typeof url !== 'string' || !url.trim()) {
    throw new CapabilityError('invalid-url', 'target URL must be a non-empty string');
  }
  const trimmed = url.trim();
  try {
    new URL(trimmed);
  } catch (error) {
    throw new CapabilityError('invalid-url', `invalid target URL: ${trimmed}`, { cause: error });
  }
  return trimmed;
}

/**
 * Build entries for `Page.addScriptToEvaluateOnNewDocument`.
 * document_start entries can be registered directly before navigation.
 * document_idle/document_end entries are returned in the same shape but the
 * page-load host should execute their `source` via executeJavaScript /
 * Runtime.evaluate at idle/end time instead of registering them on new documents.
 */
export function buildCdpInjection(
  entry: CapabilityEntry,
  url: string,
  bundle: string | CdpInjectionBundle,
): CdpInjectionScript[] {
  if (!entry || typeof entry !== 'object') {
    throw new CapabilityError('invalid-source', 'capability entry must be an object');
  }
  const entryId = validateCapabilityId(entry.id, 'capability');
  const world = normalizeWorld(entry.world);
  const runAt = normalizeRunAt(entry.runAt);
  const targetUrl = normalizeTargetUrl(url);
  const marker = `env-browser:${entryId}`;
  const config: RuntimeConfig = {
    capabilityId: entryId,
    entryId,
    manifestId: null,
    marker,
    world,
    runAt,
    url: targetUrl,
    token: null,
  };
  const normalized = normalizeCdpBundle(bundle);
  const worldName = world === 'isolated' ? `env-browser:${entryId}` : undefined;
  const scripts: CdpInjectionScript[] = [];
  const append = (source: string): void => {
    if (worldName === undefined) scripts.push({ source });
    else scripts.push({ source, worldName });
  };
  if (normalized.cssText) append(buildStyleScript(config, normalized.cssText));
  append(buildCapabilityScript(config, normalized.sourceCode));
  return scripts;
}

export function assertSafeInlineCode(code: string, tag: 'script' | 'style' = 'script'): void {
  if (typeof code !== 'string') {
    throw new CapabilityError('invalid-source', 'inline code must be a string');
  }
  if (code.toLowerCase().includes(`</${tag}`)) {
    throw new CapabilityError(
      'unsafe-inline-content',
      `inline ${tag} content contains an unescaped closing </${tag}> sequence`,
    );
  }
  if (tag === 'script' && code.includes('<!--')) {
    throw new CapabilityError(
      'unsafe-inline-content',
      'inline script content contains an unescaped HTML comment opener',
    );
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildInlineInjectionHtml(injection: PageInjection): string {
  if (!injection || typeof injection.javascript !== 'string') {
    throw new CapabilityError('invalid-source', 'page injection is missing javascript');
  }
  const marker = escapeAttribute(injection.marker || injection.capabilityId);
  const world = escapeAttribute(injection.world);
  const parts: string[] = [];
  if (injection.css.trim()) {
    assertSafeInlineCode(injection.css, 'style');
    parts.push(
      `<style data-env-browser-capability="${marker}" data-env-browser-world="${world}">${injection.css}</style>`,
    );
  }
  assertSafeInlineCode(injection.javascript, 'script');
  parts.push(
    `<script data-env-browser-capability="${marker}" data-env-browser-world="${world}">${injection.javascript}</script>`,
  );
  return parts.join('\n');
}
