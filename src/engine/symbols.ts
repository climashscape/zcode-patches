import { fail } from './errors.js';

interface ImportBinding {
  exported: string;
  local: string;
}

/**
 * Resolves the names an injected snippet is allowed to reference. Minified
 * bundles rename locals on every release, so nothing may be hard-coded: each
 * name is looked up in the host text and a lookup that is empty or ambiguous
 * aborts the build.
 */
export class Symbols {
  private readonly cache = new Map<string, string>();
  private imports: Map<string, ImportBinding[]> | undefined;

  constructor(readonly text: string) {}

  /**
   * The module alias the file uses as `<alias>.<member>`, e.g. the React namespace
   * behind `useState`. Aborts when two aliases share the usage noticeably, which
   * would mean the bundle carries more than one copy and the choice is not ours to make.
   */
  moduleAlias(member: string, label = member): string {
    return this.cached(`member:${member}`, () => {
      const counts = new Map<string, number>();
      for (const match of this.text.matchAll(/([\w$]+)\.([A-Za-z_$][\w$]*)/g)) {
        if (match[2] !== member) continue;
        const alias = match[1]!;
        counts.set(alias, (counts.get(alias) ?? 0) + 1);
      }
      const ranked = [...counts].sort((a, b) => b[1] - a[1]);
      const top = ranked[0];
      if (!top)
        return fail(
          'symbol-missing',
          `cannot resolve the module alias behind .${label}: no such usage in the host file`,
        );
      const second = ranked[1];
      if (second && second[1] * 4 > top[1]) {
        return fail(
          'symbol-ambiguous',
          `the module alias behind .${label} is ambiguous (${top[0]} and ${second[0]})`,
        );
      }
      return top[0];
    });
  }

  /**
   * The local name bound to `exported` in an `import {…} from "<specifier>"` statement.
   * The electron members the main bundle uses are re-exported through its own chunks,
   * so callers name the specifier the bundle imports them from.
   */
  imported(specifier: string, exported: string, label = `${exported} from ${specifier}`): string {
    return this.cached(`import:${specifier}:${exported}`, () => {
      const binding = this.importIndex()
        .get(specifier)
        ?.find((item) => item.exported === exported);
      if (!binding) return fail('symbol-missing', `cannot resolve ${label}: no such import in the host file`);
      return binding.local;
    });
  }

  /**
   * The value of a named capture group that must be identical in every match of `pattern`.
   * Used for names that are bound by destructuring or assignment rather than import.
   */
  capture(pattern: RegExp, group: string, label: string): string {
    return this.cached(`capture:${group}:${pattern.source}`, () => {
      const values = new Set<string>();
      for (const match of this.text.matchAll(pattern)) {
        const value = match.groups?.[group];
        if (value !== undefined) values.add(value);
      }
      if (values.size !== 1) {
        return fail(
          'symbol-ambiguous',
          `${label}: capture ${group} resolved to ${values.size} distinct names (${[...values].join(', ')})`,
        );
      }
      return values.values().next().value as string;
    });
  }

  /** Every distinct local name bound to `exported`, across all import statements. */
  importedLocals(exported: string): string[] {
    const locals = new Set<string>();
    for (const bindings of this.importIndex().values()) {
      for (const binding of bindings) {
        if (binding.exported === exported) locals.add(binding.local);
      }
    }
    return [...locals];
  }

  /** True when `name` occurs as a whole identifier somewhere in the file. */
  hasWord(name: string): boolean {
    let at = this.text.indexOf(name);
    while (at >= 0) {
      const before = this.text[at - 1];
      const after = this.text[at + name.length];
      if (!isIdentifierChar(before) && !isIdentifierChar(after)) return true;
      at = this.text.indexOf(name, at + 1);
    }
    return false;
  }

  private cached(key: string, resolve: () => string): string {
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const value = resolve();
    this.cache.set(key, value);
    return value;
  }

  private importIndex(): Map<string, ImportBinding[]> {
    if (this.imports) return this.imports;
    const index = new Map<string, ImportBinding[]>();
    for (const match of this.text.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      const list = index.get(match[2]!) ?? [];
      for (const part of match[1]!.split(',')) {
        const [exported = '', local = exported] = part
          .trim()
          .split(/\s+as\s+/)
          .map((piece) => piece.trim());
        if (exported && local) list.push({ exported, local });
      }
      index.set(match[2]!, list);
    }
    this.imports = index;
    return index;
  }
}

function isIdentifierChar(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9_$]/.test(char);
}

/** JS string literal that stays ASCII whatever it contains. */
export function jsString(value: string): string {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}
