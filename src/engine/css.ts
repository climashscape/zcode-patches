import { fail } from './errors.js';
import { MARKER_PREFIX } from './edit.js';

const NESTED_AT_RULES = new Set(['media', 'supports', 'container', 'layer', 'scope', 'document']);

/**
 * Prefix every selector with `guard`. A patch ships one stylesheet but its
 * on/off state lives in a `data-*` attribute on <html>, so the attribute
 * selector is what makes a CSS unit togglable at runtime.
 *
 * A selector that starts with `html` describes the guarded element itself;
 * joining it with a descendant combinator would require a second <html>, which
 * can never match. Those selectors are joined without the space instead.
 */
export function guardSelectors(css: string, guard: string): string {
  const out: string[] = [];
  for (const node of topLevelNodes(css)) {
    if (node.atRule) {
      const inner = guardSelectors(node.body, guard);
      out.push(`${node.prelude}{${inner}}`);
      continue;
    }
    const { leading, selectors } = splitSelectors(node.prelude);
    if (selectors.length === 0) {
      out.push(`${node.prelude}{${node.body}}`);
      continue;
    }
    out.push(
      `${leading}${selectors.map((selector) => scopeSelector(selector, guard)).join(',')}{${node.body}}`,
    );
  }
  return out.join('\n');
}

function scopeSelector(selector: string, guard: string): string {
  return /^html(?=[.:#[])/.test(selector) ? `${guard}${selector.slice(4)}` : `${guard} ${selector}`;
}

/** Wrap a unit's stylesheet in begin/end markers so verification can tell units apart. */
export function markedCss(unit: string, css: string): string {
  return `\n/*${MARKER_PREFIX}${unit}:begin*/\n${css.trim()}\n/*${MARKER_PREFIX}${unit}:end*/\n`;
}

interface CssNode {
  prelude: string;
  body: string;
  /** Rule name when this node is an at-rule with a block, e.g. "media". */
  atRule?: string;
}

function topLevelNodes(css: string): CssNode[] {
  const nodes: CssNode[] = [];
  let start = 0;
  let depth = 0;
  let index = 0;
  const close = () => {
    const prelude = css.slice(start, openBrace);
    const body = css.slice(openBrace + 1, index);
    const name = atRuleName(prelude);
    nodes.push({ prelude, body, atRule: name && NESTED_AT_RULES.has(name) ? name : undefined });
    start = index + 1;
    depth = 0;
  };
  let openBrace = 0;
  while (index < css.length) {
    const char = css[index]!;
    if (char === '/' && css[index + 1] === '*') {
      index = css.indexOf('*/', index + 2);
      if (index < 0) return fail('css-unbalanced', 'stylesheet has an unterminated comment');
      index += 2;
      continue;
    }
    if (char === '"' || char === "'") {
      index = skipString(css, index);
      continue;
    }
    if (char === '{') {
      if (depth === 0) openBrace = index;
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) close();
      if (depth < 0) return fail('css-unbalanced', 'stylesheet has an unmatched closing brace');
    }
    index += 1;
  }
  if (depth !== 0) return fail('css-unbalanced', 'stylesheet has an unclosed block');
  return nodes;
}

function skipString(css: string, index: number): number {
  const quote = css[index]!;
  let cursor = index + 1;
  while (cursor < css.length && css[cursor] !== quote) {
    cursor += css[cursor] === '\\' ? 2 : 1;
  }
  return cursor + 1;
}

function atRuleName(prelude: string): string | undefined {
  const match = prelude.match(/@\s*([\w-]+)/);
  return match ? match[1]!.toLowerCase() || undefined : undefined;
}

function splitSelectors(prelude: string): { leading: string; selectors: string[] } {
  const trimmed = prelude.trimStart();
  const offset = prelude.length - trimmed.length;
  const comment = trimmed.startsWith('/*') ? trimmed.indexOf('*/') + 2 : 0;
  const leading = comment ? prelude.slice(0, offset + comment) : '';
  const selectors = prelude.slice(offset + comment);
  return {
    leading,
    selectors: splitTopLevelCommas(selectors)
      .map((part) => part.trim())
      .filter(Boolean),
  };
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === '"' || char === "'") {
      index = skipString(text, index) - 1;
    } else if (char === '(' || char === '[') {
      depth += 1;
    } else if (char === ')' || char === ']') {
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}
