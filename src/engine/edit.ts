import { fail } from './errors.js';
import type { Located } from './locate.js';

export const MARKER_PREFIX = 'zcode-patches:';

interface Edit {
  unit: string;
  start: number;
  end: number;
  replacement: string;
  label: string;
}

/**
 * Accumulates edits for one file against its pristine text. Anchors are always
 * resolved in the pristine text, so units cannot shift each other's anchors,
 * and overlapping edits from different units are reported instead of applied.
 */
export class FileEdits {
  private readonly edits: Edit[] = [];
  private readonly appended: Array<{ unit: string; code: string }> = [];
  private readonly prepended: Array<{ unit: string; code: string }> = [];

  constructor(readonly original: string) {}

  replace(located: Located, replacement: string, unit: string, label = 'replacement'): void {
    this.edits.push({ unit, start: located.start, end: located.end, replacement, label });
  }

  /** Insert text right after a located anchor, leaving the anchor itself untouched. */
  insertAfter(located: Located, text: string, unit: string, label = 'insert after'): void {
    this.edits.push({ unit, start: located.end, end: located.end, replacement: text, label });
  }

  /** Insert text right before a located anchor, leaving the anchor itself untouched. */
  insertBefore(located: Located, text: string, unit: string, label = 'insert before'): void {
    this.edits.push({ unit, start: located.start, end: located.start, replacement: text, label });
  }

  append(code: string, unit: string): void {
    this.appended.push({ unit, code });
  }

  /** Insert code at the top of the script, after a shebang and any directive prologue. */
  prepend(code: string, unit: string): void {
    this.prepended.push({ unit, code });
  }

  /** Every unit that touched this file, in first-touch order. */
  units(): string[] {
    const seen = new Set<string>();
    for (const edit of this.edits) seen.add(edit.unit);
    for (const item of this.appended) seen.add(item.unit);
    for (const item of this.prepended) seen.add(item.unit);
    return [...seen];
  }

  apply(): string {
    const edits = [...this.edits];
    if (this.prepended.length > 0) {
      const at = topInsertionOffset(this.original);
      for (const item of this.prepended) {
        edits.push({ unit: item.unit, start: at, end: at, replacement: item.code, label: 'prepend' });
      }
    }
    const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1]!;
      const current = sorted[index]!;
      const crosses = previous.unit !== current.unit;
      if (current.start < previous.end && crosses) {
        return fail(
          'edit-overlap',
          `patches ${previous.unit} and ${current.unit} both rewrite the same code (${previous.label} / ${current.label})`,
          { units: [previous.unit, current.unit] },
        );
      }
      if (current.start < previous.end && !crosses && current.replacement !== '') {
        return fail(
          'edit-overlap',
          `patch ${current.unit} rewrites overlapping regions (${previous.label} / ${current.label})`,
          { units: [current.unit] },
        );
      }
    }
    let out = '';
    let cursor = 0;
    for (const edit of sorted) {
      out += this.original.slice(cursor, edit.start) + edit.replacement;
      cursor = edit.end;
    }
    out += this.original.slice(cursor);
    for (const item of this.appended) out += item.code;
    return out;
  }
}

/**
 * Where prepended code may land without breaking the script's header: after a
 * shebang line and after a `"use strict"` directive, so strict mode still
 * applies to the host module. Everywhere else that is simply offset zero.
 */
function topInsertionOffset(text: string): number {
  let offset = 0;
  if (text.startsWith('#!')) {
    const newline = text.indexOf('\n');
    offset = newline < 0 ? text.length : newline + 1;
  }
  const head = text.slice(offset);
  const directive = head.match(
    /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*(?:"use strict"|'use strict')\s*;?/,
  );
  return offset + (directive ? directive[0].length : 0);
}

/** Assert that a replacement string mentions no identifier the host file never declares. */
export function assertIdentifierSources(
  replacement: string,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  const known = new Set(allowed);
  const declared = new Set<string>();
  for (const match of replacement.matchAll(/\b(?:let|const|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) {
    declared.add(match[1]!);
  }
  for (const match of replacement.matchAll(/\(([^()]*)\)\s*=>/g)) {
    for (const name of match[1]!.split(',')) {
      const trimmed = name.trim().replace(/^(\.\.\.|[A-Za-z_$][\w$]*\s*[:=])/, '');
      if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) declared.add(trimmed);
    }
  }
  const missing = new Set<string>();
  for (const match of replacement.matchAll(/(?<![.\w$"'`])([A-Za-z_$][\w$]*)/g)) {
    const name = match[1]!;
    if (isKeyword(name) || declared.has(name) || known.has(name)) continue;
    missing.add(name);
  }
  if (missing.size > 0) {
    fail(
      'unknown-identifier',
      `${label} uses identifiers that are neither declared in the snippet nor resolved from the host file: ${[...missing].sort().join(', ')}`,
    );
  }
}

function isKeyword(name: string): boolean {
  return KEYWORDS.has(name);
}

const KEYWORDS = new Set([
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'let',
  'new',
  'null',
  'of',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);
