import { PAYLOADS } from '#payloads';

import type { AsarReader } from './asar/archive.js';
import { guardSelectors, markedCss } from './css.js';
import { FileEdits, MARKER_PREFIX } from './edit.js';
import { fail } from './errors.js';
import { expressionKind } from './js-analysis.js';
import type { Located } from './locate.js';
import { jsString, Symbols } from './symbols.js';
import type { BuildInputs, PatchContext, PatchUnit, PayloadArgs } from './unit.js';
import { CLI, CLI_ENTRY } from './unit.js';

const OFF_ATTRIBUTE = 'data-zp-off';
const ON_ATTRIBUTE = 'data-zp-on';
const GLOBAL = 'globalThis.__zcodePatches';

export const markerOf = (unit: string): string => `${MARKER_PREFIX}${unit}`;
export const countMarker = (text: string, unit: string): number => countOccurrences(text, markerOf(unit));

function countOccurrences(text: string, needle: string): number {
  let total = 0;
  let at = text.indexOf(needle);
  while (at >= 0) {
    total += 1;
    at = text.indexOf(needle, at + needle.length);
  }
  return total;
}

/** Per-build bookkeeping shared by every unit: pristine texts, resolved symbols and pending edits. */
export class BuildSession {
  private readonly texts = new Map<string, string>();
  private readonly symbolTables = new Map<string, Symbols>();
  private readonly fileEdits = new Map<string, FileEdits>();

  constructor(
    readonly archive: AsarReader,
    readonly inputs: BuildInputs,
    readonly selected: readonly PatchUnit[],
    readonly payloadOf: (unit: string, name: string) => string = (unit, name) => PAYLOADS.get(unit, name),
  ) {}

  text(entry: string): string {
    let text = this.texts.get(entry);
    if (text === undefined) {
      if (entry === CLI_ENTRY) {
        if (this.inputs.cliText === undefined) {
          return fail('target-missing', `${entry} needs the CLI bundle, which this build did not supply`);
        }
        text = this.inputs.cliText;
      } else {
        text = this.archive.read(entry).toString('utf8');
      }
      this.texts.set(entry, text);
    }
    return text;
  }

  symbols(entry: string): Symbols {
    let table = this.symbolTables.get(entry);
    if (!table) {
      table = new Symbols(this.text(entry));
      this.symbolTables.set(entry, table);
    }
    return table;
  }

  edits(entry: string): FileEdits {
    let edits = this.fileEdits.get(entry);
    if (!edits) {
      edits = new FileEdits(this.text(entry));
      this.fileEdits.set(entry, edits);
    }
    return edits;
  }

  findEntry(path: RegExp, contains?: string): string {
    const candidates = this.archive
      .find((entry) => path.test(entry))
      .filter((entry) => {
        if (contains === undefined) return true;
        return this.text(entry).includes(contains);
      });
    if (
      this.inputs.cliText !== undefined &&
      path.test(CLI_ENTRY) &&
      (contains === undefined || this.inputs.cliText.includes(contains))
    ) {
      candidates.push(CLI_ENTRY);
    }
    if (candidates.length !== 1) {
      return fail(
        'entry-count',
        `expected exactly one archive entry matching ${path}${contains ? ` containing ${JSON.stringify(contains)}` : ''}, found ${candidates.length}`,
        candidates,
      );
    }
    return candidates[0]!;
  }

  /** Every entry some unit wants to change. */
  touchedEntries(): string[] {
    return [...this.fileEdits].filter(([, edits]) => edits.units().length > 0).map(([entry]) => entry);
  }

  editsFor(entry: string): FileEdits | undefined {
    return this.fileEdits.get(entry);
  }

  context(unit: PatchUnit): PatchContext {
    return new UnitContext(this, unit);
  }
}

class UnitContext implements PatchContext {
  constructor(
    private readonly session: BuildSession,
    readonly unit: PatchUnit,
  ) {}

  get archive(): AsarReader {
    return this.session.archive;
  }

  get inputs(): BuildInputs {
    return this.session.inputs;
  }

  get selected(): readonly PatchUnit[] {
    return this.session.selected;
  }

  text(entry: string): string {
    return this.session.text(entry);
  }

  symbols(entry: string): Symbols {
    return this.session.symbols(entry);
  }

  edits(entry: string): FileEdits {
    return this.session.edits(entry);
  }

  findEntry(path: RegExp, contains?: string): string {
    return this.session.findEntry(path, contains);
  }

  replace(entry: string, located: Located, replacement: string, label?: string): void {
    this.assertAllowed(entry);
    this.edits(entry).replace(located, this.marked(replacement), this.unit.id, label);
  }

  insertAfter(entry: string, located: Located, code: string, label?: string): void {
    this.assertAllowed(entry);
    this.edits(entry).insertAfter(located, this.marked(code), this.unit.id, label);
  }

  insertBefore(entry: string, located: Located, code: string, label?: string): void {
    this.assertAllowed(entry);
    this.edits(entry).insertBefore(located, this.marked(code), this.unit.id, label);
  }

  appendCode(entry: string, code: string): void {
    this.assertAllowed(entry);
    this.edits(entry).append(`\n${this.marked(code.trim())}\n`, this.unit.id);
  }

  private payloadCode(name: string, args: PayloadArgs): string {
    const payload = this.session.payloadOf(this.unit.id, name);
    const kind = expressionKind(payload);
    // Compiled payloads are a function expression or a call that returns one; a bare name would be a host global.
    if (kind !== 'ArrowFunctionExpression' && kind !== 'FunctionExpression' && kind !== 'CallExpression') {
      return fail('payload-shape', `${this.unit.id}/${name} is of kind ${kind}, not a function expression`, {
        head: payload.slice(0, 60),
      });
    }
    const host = args.host ?? {};
    const keys = Object.keys(host);
    const hostLiteral =
      keys.length === 0 ? 'void 0' : `{${keys.map((key) => `${key}:${host[key]}`).join(',')}}`;
    const dataLiteral = JSON.stringify(args.data ?? {}) ?? '{}';
    const call = `(${hostLiteral},${dataLiteral})`;
    return (
      `;try{/*${markerOf(this.unit.id)}:begin*/(${payload})${call}` +
      `/*${markerOf(this.unit.id)}:end*/}catch(error){}\n`
    );
  }

  appendPayload(entry: string, name: string, args: PayloadArgs = {}): void {
    this.assertAllowed(entry);
    this.edits(entry).append(this.payloadCode(name, args), this.unit.id);
  }

  prependPayload(entry: string, name: string, args: PayloadArgs = {}): void {
    this.assertAllowed(entry);
    this.edits(entry).prepend(this.payloadCode(name, args), this.unit.id);
  }

  appendCss(css: string): void {
    const entry = this.resolveFixed('rendererCss');
    const id = this.unit.id;
    const guard = this.unit.defaultEnabled
      ? `html:not([${OFF_ATTRIBUTE}~="${id}"])`
      : `html[${ON_ATTRIBUTE}~="${id}"]`;
    this.edits(entry).append(markedCss(id, guardSelectors(css, guard)), id);
  }

  payload(name: string): string {
    return this.session.payloadOf(this.unit.id, name);
  }

  flag(): string {
    const id = this.unit.id;
    const read = `${GLOBAL}?.flags?.[${jsString(id)}]`;
    return this.unit.defaultEnabled ? `${read}!==false` : `${read}===true`;
  }

  private marked(code: string): string {
    return code.includes(markerOf(this.unit.id)) ? code : `${code}/*${markerOf(this.unit.id)}*/`;
  }

  private assertAllowed(entry: string): void {
    const declared = this.unit.targets.some((target) => rolePattern(target).test(entry));
    const optional = this.unit.optionalEntries?.some((pattern) => pattern.test(entry)) ?? false;
    if (!declared && !optional) {
      return fail(
        'undeclared-target',
        `${this.unit.id} writes ${entry} without declaring it as a target or optional entry`,
      );
    }
  }

  private resolveFixed(target: 'rendererCss'): string {
    return this.session.findEntry(rolePattern(target));
  }
}

function rolePattern(target: string): RegExp {
  switch (target) {
    case 'main':
      return MAIN_ENTRY;
    case 'host':
      return HOST_ENTRY;
    case 'preload':
      return PRELOAD_ENTRIES;
    case 'rendererJs':
      return RENDERER_JS_ENTRY;
    case 'rendererCss':
      return RENDERER_CSS_ENTRY;
    case 'cli':
      return CLI_ENTRY_PATTERN;
    default:
      return fail('unknown-target', `unknown target ${target}`);
  }
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches the single CLI bundle entry path. */
export const CLI_ENTRY_PATTERN = new RegExp(`^(?:/?${escapeRegExp(CLI_ENTRY)})$`);

export const MAIN_ENTRY = /^\/out\/main\/index\.js$/;
export const HOST_ENTRY = /^\/out\/host\/index\.js$/;
export const PRELOAD_ENTRIES = /^\/out\/preload\/index\.(cjs|js)$/;
export const RENDERER_JS_ENTRY = /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/;
export const RENDERER_CSS_ENTRY = /^\/out\/renderer\/assets\/styles-[\w-]+\.css$/;

/** Map each fixed target to its single archive entry; absent targets are simply left out. */
export function resolveTargets(archive: AsarReader, cliAvailable = false): Partial<Record<string, string>> {
  const resolved: Partial<Record<string, string>> = {};
  for (const [target, pattern] of [
    ['main', MAIN_ENTRY],
    ['host', HOST_ENTRY],
    ['preload', PRELOAD_ENTRIES],
    ['rendererJs', RENDERER_JS_ENTRY],
    ['rendererCss', RENDERER_CSS_ENTRY],
  ] as const) {
    const hits = archive.find((entry) => pattern.test(entry));
    if (hits.length > 1)
      return fail('entry-count', `target ${target} matches ${hits.length} entries: ${hits.join(', ')}`);
    if (hits.length === 1) resolved[target] = hits[0];
  }
  if (cliAvailable) resolved[CLI] = CLI_ENTRY;
  return resolved;
}

/** `main`, `host` and the renderer are ESM; the preload and CLI bundles are CommonJS scripts. */
export function moduleKind(entry: string): 'module' | 'script' | 'css' {
  if (entry.endsWith('.css')) return 'css';
  if (entry === CLI_ENTRY || PRELOAD_ENTRIES.test(entry)) return 'script';
  return 'module';
}
