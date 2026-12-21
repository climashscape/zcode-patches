import { parse, parseExpressionAt, type Options } from 'acorn';
// Raw scope analysis over an ESTree AST; the package predates ESM and ships no types.
import { analyze as analyzeScopes } from 'eslint-scope';

import { fail } from './errors.js';

export type ModuleKind = 'module' | 'script';

// `ranges` is required by the scope analyser: it reads node ranges to validate resolutions.
const PARSE_OPTIONS: Options = {
  ecmaVersion: 'latest',
  sourceType: 'module',
  allowHashBang: true,
  ranges: true,
};

/** The AST node type of the leading expression in `code`, or `'Invalid'` when it does not parse. */
export function expressionKind(code: string): string {
  try {
    const node = parseExpressionAt(code, 0, { ...PARSE_OPTIONS, sourceType: 'script' }) as { type: string };
    return node.type;
  } catch {
    return 'Invalid';
  }
}

/** Throw a PatchError naming the position when the text cannot be parsed as JavaScript. */
export function assertParses(code: string, kind: ModuleKind, label: string): void {
  try {
    parse(code, { ...PARSE_OPTIONS, sourceType: kind });
  } catch (error) {
    const { message, loc } = error as SyntaxError & { loc?: { line: number; column: number } };
    return fail(
      'syntax',
      `${label} does not parse after patching: ${message}${loc ? ` (line ${loc.line}, column ${loc.column})` : ''}`,
    );
  }
}

/**
 * Count the unresolved global references per name. Official bundles reference
 * plenty of runtime globals, so the number itself means nothing; callers diff
 * two of these maps to find names a patch introduced that the host never had.
 */
export function unresolvedGlobals(code: string, kind: ModuleKind): Map<string, number> {
  let ast;
  try {
    ast = parse(code, { ...PARSE_OPTIONS, sourceType: kind });
  } catch {
    return new Map();
  }
  // `ignoreEval` keeps scope resolution static; bundles contain eval for source maps.
  const manager = analyzeScopes(ast, { ecmaVersion: 2024, sourceType: kind, ignoreEval: true });
  const counts = new Map<string, number>();
  for (const reference of manager.globalScope?.through ?? []) {
    const name = reference.identifier.name;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/**
 * Names that appear unresolved in `after` but never unresolved in `before`.
 * `allowed` lists runtime globals a patch may legitimately use even when the
 * original text happened not to reference them.
 */
export function introducedGlobals(
  before: Map<string, number>,
  after: Map<string, number>,
  allowed: ReadonlySet<string> = new Set(),
): string[] {
  return [...after.keys()].filter((name) => !before.has(name) && !allowed.has(name)).sort();
}

/** Runtime globals injected code may reference; anything else must already exist in the host file. */
export const RUNTIME_GLOBALS: ReadonlySet<string> = new Set([
  'AbortController',
  'Array',
  'ArrayBuffer',
  'BigInt',
  'BigInt64Array',
  'BigUint64Array',
  'Blob',
  'Boolean',
  'Buffer',
  'ClipboardItem',
  'CustomEvent',
  'DOMParser',
  'DataView',
  'Date',
  'Error',
  'Event',
  'FileReader',
  'Float32Array',
  'Float64Array',
  'FormData',
  'Function',
  'Headers',
  'HTMLElement',
  'Image',
  'Infinity',
  'Int16Array',
  'Int32Array',
  'Int8Array',
  'JSON',
  'KeyboardEvent',
  'Map',
  'Math',
  'MutationObserver',
  'NaN',
  'Node',
  'Notification',
  'Number',
  'Object',
  'PerformanceObserver',
  'Promise',
  'Proxy',
  'Range',
  'Reflect',
  'RegExp',
  'Request',
  'ResizeObserver',
  'Response',
  'Set',
  'String',
  'Symbol',
  'URL',
  'URLSearchParams',
  'WeakMap',
  'WeakRef',
  'WeakSet',
  'WebSocket',
  'isFinite',
  'isNaN',
  'atob',
  'btoa',
  'cancelAnimationFrame',
  'clearInterval',
  'clearTimeout',
  'console',
  'crypto',
  'decodeURI',
  'decodeURIComponent',
  'document',
  'encodeURI',
  'encodeURIComponent',
  'fetch',
  'globalThis',
  'Intl',
  'localStorage',
  'navigator',
  'parseFloat',
  'parseInt',
  'performance',
  'process',
  'queueMicrotask',
  'requestAnimationFrame',
  'require',
  'sessionStorage',
  'setInterval',
  'setTimeout',
  'structuredClone',
  'TextDecoder',
  'TextEncoder',
  'Uint16Array',
  'Uint32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'window',
]);
