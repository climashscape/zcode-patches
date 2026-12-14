import { fail } from './errors.js';

/** A region of the original file text that an anchor matched. Indices are in the pristine text. */
export interface Located {
  start: number;
  end: number;
  text: string;
  groups: Record<string, string>;
}

/**
 * Find an anchor in the original text. Minified bundles rename identifiers on
 * every release, so anchors match code shape and capture the real names; a
 * count other than `expected` means the shape changed and the build must stop.
 * Anchors are written without the global flag; every match is collected here.
 */
export function locate(
  text: string,
  pattern: RegExp,
  label: string,
  expected: number | 'one-or-more' = 1,
): Located[] {
  if (pattern.global || pattern.sticky) {
    return fail('anchor-pattern', `anchor pattern for ${label} must not use the global or sticky flag`);
  }
  // A fresh global copy yields every match without touching the caller's pattern.
  const scanner = new RegExp(pattern.source, `${pattern.flags}g`);
  const found: Located[] = [];
  for (const match of scanner[Symbol.matchAll](text)) {
    const start = match.index ?? 0;
    const groups: Record<string, string> = {};
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      if (value !== undefined) groups[name] = value;
    }
    found.push({ start, end: start + match[0].length, text: match[0], groups });
  }
  if (found.length === 0) return fail('anchor-missing', `anchor ${label} matched 0 times`, { label });
  if (expected !== 'one-or-more' && found.length !== expected) {
    return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected ${expected}`, {
      label,
      count: found.length,
      expected,
    });
  }
  return found;
}

export function locateOne(text: string, pattern: RegExp, label: string): Located {
  return locate(text, pattern, label, 1)[0]!;
}

/**
 * Restrict a search to one function body or other bounded stretch of text.
 * Returned positions are relative to the whole text, not the window.
 */
export function within(text: string, from: number, to: number): { text: string; offset: number } {
  return { text: text.slice(from, to), offset: from };
}

export function locateOneIn(
  window: { text: string; offset: number },
  pattern: RegExp,
  label: string,
): Located {
  const found = locateOne(window.text, pattern, label);
  return { ...found, start: found.start + window.offset, end: found.end + window.offset };
}

/** Slice from `from` up to (not including) the first `bound` after it. */
export function region(text: string, from: number, bound: string, label: string): Located {
  const end = text.indexOf(bound, from);
  if (end < 0) return fail('anchor-missing', `${label}: closing bound ${JSON.stringify(bound)} not found`);
  return { start: from, end, text: text.slice(from, end), groups: {} };
}

/** Byte length of the UTF-8 encoding, for size fields that count bytes rather than characters. */
export function utf8Length(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}
