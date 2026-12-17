import { value } from '../../../src/payload-kit/flags.js';

import { MARKUP_KEY, MEDIA_KEY, WIKI_KEY } from '../keys.js';
import type { Host } from './types.js';

const VIDEO = /\.(?:mp4|mov|webm|m4v)$/i;
const AUDIO = /\.(?:mp3|wav|m4a|ogg|opus|flac|weba)$/i;
const IMAGE = /\.(?:apng|avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i;
const WIKI_PREFIX = 'https://zcode-wikilink.invalid/';
const LOCAL_LINK_PREFIX = 'https://zcode-local-link.invalid/?p=';
const SCHEME = /^[a-zA-Z][a-zA-Z\d+.-]*:/;

export interface ExpandOptions {
  media: boolean;
  wiki: boolean;
  markup: boolean;
}

/** Only strings (and primitives) become text; an object must never turn into "[object Object]". */
export function textOf(input: unknown): string {
  if (typeof input === 'string') return input;
  if (typeof input === 'number' || typeof input === 'boolean') return String(input);
  return '';
}

/** The switch matrix read from the runtime; every feature is on unless explicitly turned off. */
export function options(): ExpandOptions {
  return {
    media: value(MEDIA_KEY, true) !== false,
    wiki: value(WIKI_KEY, true) !== false,
    markup: value(MARKUP_KEY, true) !== false,
  };
}

/** `video`, `audio`, or `null` for everything else, judging by the extension before `?`/`#`. */
export function kindOf(source: unknown): 'video' | 'audio' | null {
  const path = textOf(source).split(/[?#]/, 1)[0]!.toLowerCase();
  return VIDEO.test(path) ? 'video' : AUDIO.test(path) ? 'audio' : null;
}

export function isLocal(input: unknown): boolean {
  const path = textOf(input).trim();
  return (
    Boolean(path) &&
    (path.charAt(0) === '/' ||
      path.slice(0, 2) === './' ||
      path.slice(0, 3) === '../' ||
      (!SCHEME.test(path) && path.slice(0, 2) !== '//'))
  );
}

export function joinPath(base: unknown, relative: unknown): string {
  const parts = textOf(base).replace(/\\/g, '/').split('/');
  parts.pop();
  for (const part of textOf(relative).replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length > 1) parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}

/** Decode percent runs individually so one broken escape does not lose the rest. */
export function decodePath(source: unknown): string {
  return textOf(source).replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** Collapse `.`/`..` and repeated separators without touching the rest of the path. */
export function normalizePath(input: unknown): string {
  const raw = textOf(input).replace(/\\/g, '/');
  const absolute = raw.charAt(0) === '/';
  const parts: string[] = [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
      continue;
    }
    parts.push(part);
  }
  const body = parts.join('/');
  return absolute ? `/${body}`.replace(/\/+$/, '') || '/' : body || '.';
}

/** True when `target` stays inside `root` after lexical normalisation. */
export function within(root: unknown, target: unknown): boolean {
  const base = normalizePath(root);
  if (base.charAt(0) !== '/') return true;
  const full = normalizePath(target);
  return full === base || full.startsWith(`${base.replace(/\/+$/, '')}/`);
}

/** Keep only candidates under an absolute workspace root; relative roots stay untouched. */
function rooted(paths: string[], root: string): string[] {
  return normalizePath(root).charAt(0) === '/' ? paths.filter((path) => within(root, path)) : paths;
}

/** An absolute path, a URL or a path relative to the workspace root. */
export function absPath(path: unknown, workspacePath: unknown): string {
  const target = textOf(path);
  if (!target) return target;
  if (target.charAt(0) === '/' || SCHEME.test(target)) return target;
  const root = textOf(workspacePath).replace(/\\/g, '/');
  if (!root) return target;
  return `${root.replace(/\/+$/, '')}/${target.replace(/^\.\/+/, '')}`;
}

/**
 * Where a local media path may live: the note's directory, each ancestor, then
 * the workspace root. Obsidian wiki paths are vault-relative and the workspace
 * may reach the vault through a symlink, so existence is decided by `stat`.
 */
export function candidates(source: unknown, workspacePath: unknown, basePath: unknown): string[] {
  let local = textOf(source).trim();
  if (!isLocal(local)) return [];
  local = local.split('#')[0]!.split('?')[0]!;
  local = decodePath(local);
  let path = local.replace(/\\/g, '/');
  const out: string[] = [];
  const add = (value: string | undefined): void => {
    if (!value) return;
    const normalized = normalizePath(value);
    if (!out.includes(normalized)) out.push(normalized);
  };
  let dir = textOf(basePath).replace(/\\/g, '/');
  dir = dir.lastIndexOf('/') >= 0 ? dir.slice(0, dir.lastIndexOf('/')) : '';
  path = path.replace(/^\.\/+/, '');
  let seen = 0;
  const root = textOf(workspacePath).replace(/\/+$/, '');
  if (path.charAt(0) === '/') {
    add(path);
    const relative = path.replace(/^\/+/, '');
    while (dir && dir !== '/' && seen < 12) {
      add(`${dir}/${relative}`);
      const up = dir.slice(0, dir.lastIndexOf('/'));
      if (up === dir) break;
      dir = up;
      seen += 1;
    }
    if (root) add(`${root}/${relative}`);
    return rooted(out, root);
  }
  while (dir && dir !== '/' && seen < 12) {
    add(`${dir}/${path}`);
    const up = dir.slice(0, dir.lastIndexOf('/'));
    if (up === dir) break;
    dir = up;
    seen += 1;
  }
  if (root) add(`${root}/${path}`);
  return rooted(out, root);
}

/** Resolve a relative local link against the note's directory, keeping the app's own resolver. */
export function resolveLink(
  host: Host,
  workspacePath: unknown,
  href: unknown,
  homePath: unknown,
  basePath: unknown,
): unknown {
  let target = textOf(href);
  const localHref = parseLocalLink(target);
  if (localHref !== null) {
    const decoded = decodePath(localHref);
    return host.resolveLink(workspacePath, basePath && decoded ? joinPath(basePath, decoded) : decoded, {
      homePath,
    });
  }
  if (!SCHEME.test(target) && target.slice(0, 2) !== '//') target = decodePath(target);
  if (
    basePath &&
    target &&
    target.charAt(0) !== '#' &&
    !SCHEME.test(target) &&
    target.slice(0, 2) !== '//' &&
    (target.slice(0, 2) === './' ||
      target.slice(0, 3) === '../' ||
      (target.indexOf('/') > 0 && !/^[^/\s]+\.[a-zA-Z]{2,}(?::\d+)?(?:[/?#]|$)/.test(target)))
  ) {
    return host.resolveLink(workspacePath, joinPath(basePath, target), { homePath });
  }
  return host.resolveLink(workspacePath, target, { homePath });
}

/** Decode the sentinel href that carries a note-relative local link past the URL sanitizer. */
export function parseLocalLink(href: unknown): string | null {
  const text = textOf(href);
  if (text.indexOf(LOCAL_LINK_PREFIX) !== 0) return null;
  try {
    return decodeURIComponent(text.slice(LOCAL_LINK_PREFIX.length));
  } catch {
    return null;
  }
}

/** True when a markdown link target is a bare or dot-relative path rather than a URL or absolute path. */
function isRelativeLink(raw: string): boolean {
  const value = raw.trim();
  return (
    Boolean(value) &&
    value.charAt(0) !== '#' &&
    value.charAt(0) !== '/' &&
    value.slice(0, 2) !== '//' &&
    !SCHEME.test(value)
  );
}

/** Rewrite relative markdown link destinations to an https sentinel the sanitizer leaves intact. */
function rewriteRelativeLinks(line: string): string {
  let out = '';
  let index = 0;
  while (index < line.length) {
    const ch = line.charAt(index);
    if (ch === '[' && (index === 0 || line.charAt(index - 1) !== '!')) {
      let depth = 0;
      let close = -1;
      for (let cursor = index; cursor < line.length; cursor += 1) {
        const current = line.charAt(cursor);
        if (current === '\\') {
          cursor += 1;
          continue;
        }
        if (current === '[') depth += 1;
        else if (current === ']') {
          depth -= 1;
          if (depth === 0) {
            close = cursor;
            break;
          }
        }
      }
      if (close >= 0 && line.charAt(close + 1) === '(') {
        let parens = 0;
        let end = -1;
        for (let cursor = close + 1; cursor < line.length; cursor += 1) {
          const current = line.charAt(cursor);
          if (current === '\\') {
            cursor += 1;
            continue;
          }
          if (current === '(') parens += 1;
          else if (current === ')') {
            parens -= 1;
            if (parens === 0) {
              end = cursor;
              break;
            }
          }
        }
        if (end > close + 2) {
          const inner = line.slice(close + 2, end).trimStart();
          let dest = '';
          let rest = '';
          if (inner.charAt(0) === '<') {
            const gt = inner.indexOf('>');
            if (gt > 0) {
              dest = inner.slice(1, gt);
              rest = inner.slice(gt + 1);
            }
          } else {
            const space = inner.search(/\s/);
            dest = space < 0 ? inner : inner.slice(0, space);
            rest = space < 0 ? '' : inner.slice(space);
          }
          if (dest && isRelativeLink(dest)) {
            out += `${line.slice(index, close + 1)}(${LOCAL_LINK_PREFIX}${encodeURIComponent(
              decodePath(dest),
            )}${rest})`;
          } else {
            out += line.slice(index, end + 1);
          }
          index = end + 1;
          continue;
        }
      }
    }
    out += ch;
    index += 1;
  }
  return out;
}

/** True when React children contain an image element (used to keep linked badges visual). */
export function hasImageChildren(children: unknown): boolean {
  if (Array.isArray(children)) return children.some(hasImageChildren);
  if (!children || typeof children !== 'object') return false;
  const props = (children as { props?: Record<string, unknown> }).props;
  if (!props) return false;
  const node = props.node as { tagName?: unknown } | undefined;
  if (node && node.tagName === 'img') return true;
  if (typeof props.src === 'string' && typeof props.alt === 'string') return true;
  return hasImageChildren(props.children);
}

/** `![[media]]`, `<video|audio>` and raw `<img>` become markdown images; other wiki links become sentinel links. */
export function expandEmbeds(source: string, options: ExpandOptions): string {
  let text = source;
  if (options.media) {
    text = text.replace(/!\[\[([^\]\n]+)\]\]/g, (match, body: string) => {
      const head = body.split('|')[0]!.trim();
      const path = head.split('#')[0]!.trim();
      if (!path) return match;
      const extension = /\.([a-zA-Z0-9]+)$/.exec(path)?.[1];
      if (!extension) return match;
      const ext = extension.toLowerCase();
      if (!VIDEO.test(`.${ext}`) && !AUDIO.test(`.${ext}`) && !IMAGE.test(`.${ext}`)) return match;
      let alt = (body.split('|')[1] ?? '').trim();
      if (!alt || /^\d+$/.test(alt)) alt = path.split('/').pop() || path;
      alt = alt.replace(/[[\]]/g, '').replace(/\|/g, ' ');
      const target = path.replace(/[<>]/g, '');
      return `![${alt}](<${target}>)`;
    });
    text = text.replace(
      /<(video|audio)\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi,
      (match, kind: string, double: string | undefined, single: string | undefined) => {
        const src = double || single;
        return src ? `![${kind}](${src.charAt(0) === '<' ? src : `<${src}>`})` : match;
      },
    );
    text = text.replace(/<img\b[^>]*>/gi, (tag) => {
      const srcMatch = tag.match(/(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/i);
      const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
      if (!src) return tag;
      const altMatch = tag.match(/(?:^|\s)alt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/i);
      const alt = (altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? '').replace(/[[\]\r\n|]/g, ' ').trim();
      const target = src.replace(/[<>\r\n]/g, '').trim();
      if (!target) return tag;
      return `![${alt}](<${target}>)`;
    });
  }
  if (options.wiki) {
    text = text.replace(/!\[\[([^\]\n]+)\]\]/g, (match, body: string) => wikiMarkdown(body) ?? match);
    text = text.replace(/(?<!!)\[\[([^\]\n]+)\]\]/g, (match, body: string) => wikiMarkdown(body) ?? match);
  }
  if (options.media) text = text.replace(/<\/(?:video|audio)\s*>/gi, '');
  if (options.markup) text = text.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
  return rewriteRelativeLinks(text);
}

/** Expand one line while leaving inline code spans untouched. */
export function expandLine(line: string, options: ExpandOptions): string {
  const text = line;
  let out = '';
  let at = 0;
  for (;;) {
    const open = text.indexOf('`', at);
    const plain = open < 0 ? text.length : open;
    out += expandEmbeds(text.slice(at, plain), options);
    if (open < 0) break;
    let end = open;
    while (text.charAt(end) === '`') end += 1;
    const ticks = text.slice(open, end);
    const close = text.indexOf(ticks, end);
    if (close < 0) {
      out += text.slice(open);
      break;
    }
    out += text.slice(open, close + ticks.length);
    at = close + ticks.length;
  }
  return out;
}

/** Strip what only makes sense in a note preview: frontmatter and `%%` comments. */
export function previewText(source: string): string {
  let text = source.replace(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/, (match, body: string) =>
    /^[\w-]+\s*:/m.test(body) ? '' : match,
  );
  text = text.replace(/%%[\s\S]*?%%/g, '');
  return text;
}

export function stripBlockRef(line: string): string {
  return line.replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/, '');
}

/** `> [!note] title` becomes a bold lead-in inside the quote. */
export function callout(line: string): string {
  return line.replace(
    /^(\s*>\s*)\[!([A-Za-z]+)\][+-]?\s*(.*)$/,
    (_match, prefix: string, kind: string, title: string) => {
      const label = kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase();
      return `${prefix}**${label}${title ? ` \u2014 ${title}` : ''}**\n>`;
    },
  );
}

/** `[[target#heading|alias]]` as a sentinel markdown link; non-note targets stay literal. */
export function wikiMarkdown(body: string): string | null {
  const text = body;
  const pipe = text.indexOf('|');
  const left = pipe >= 0 ? text.slice(0, pipe) : text;
  const alias = pipe >= 0 ? text.slice(pipe + 1).trim() : '';
  const hash = left.indexOf('#');
  const target = hash >= 0 ? left.slice(0, hash).trim() : left.trim();
  const heading = hash >= 0 ? left.slice(hash + 1).trim() : '';
  if (!target || /\.base$/i.test(target)) return null;
  const label = (alias || target.split('/').pop() || target).replace(/[[\]]/g, '');
  let query = `?t=${encodeURIComponent(target)}`;
  if (heading) query += `&h=${encodeURIComponent(heading)}`;
  if (alias) query += `&a=${encodeURIComponent(alias)}`;
  return `[${label}](${WIKI_PREFIX}${query})`;
}

/** Parse the sentinel href back into the fields the link component needs. */
export function parseWikiTarget(href: unknown): { target: string; alias: string; heading: string } | null {
  const text = textOf(href);
  if (text.indexOf(WIKI_PREFIX) !== 0) return null;
  let query = text.slice(WIKI_PREFIX.length);
  if (query.charAt(0) === '?') query = query.slice(1);
  const fields: Record<string, string> = {};
  for (const part of query.split('&')) {
    const at = part.indexOf('=');
    if (at > 0) {
      try {
        fields[decodeURIComponent(part.slice(0, at))] = decodeURIComponent(part.slice(at + 1));
      } catch {
        // A malformed escape drops that field; the target still works without it.
      }
    }
  }
  const target = fields.t || '';
  if (!target) return null;
  return { target, alias: fields.a || target, heading: fields.h || '' };
}

/** Every path a wiki target may resolve to, including the implicit `.md` variants. */
export function wikiCandidates(
  target: string,
  basePath: string | undefined,
  workspacePath: string | undefined,
): string[] {
  const raw = target.split('#')[0]!.trim();
  if (!raw) return [];
  const names = [raw];
  if (!/\.[A-Za-z0-9]+$/.test(raw)) names.push(`${raw}.md`);
  if (/\.md$/i.test(raw)) names.push(raw.replace(/\.md$/i, ''));
  const out: string[] = [];
  const add = (value: string | undefined): void => {
    if (!value) return;
    const normalized = normalizePath(value);
    if (!out.includes(normalized)) out.push(normalized);
  };
  const dirs: string[] = [];
  if (basePath) {
    let dir = basePath.replace(/\\/g, '/');
    const cut = dir.lastIndexOf('/');
    dir = cut >= 0 ? dir.slice(0, cut) : '';
    let seen = 0;
    while (dir && dir !== '/' && seen < 12) {
      dirs.push(dir);
      const up = dir.slice(0, dir.lastIndexOf('/'));
      if (up === dir) break;
      dir = up;
      seen += 1;
    }
  }
  const root = workspacePath ? workspacePath.replace(/\/+$/, '') : undefined;
  if (root) dirs.push(root);
  for (const name of names) {
    if (name.charAt(0) === '/') add(name);
    else for (const dir of dirs) add(`${dir}/${name}`);
    if (root && name.charAt(0) !== '/') add(`${root}/${name}`);
  }
  return rooted(out, root ?? '');
}

/** The full expansion used before the markdown pipeline parses a message or a note. */
export function expandWith(source: string, preview: boolean, options: ExpandOptions): string {
  let text = source;
  if (preview && options.markup) text = previewText(text);
  if (
    text.indexOf('[[') < 0 &&
    text.indexOf('](') < 0 &&
    !/<(?:video|audio|img)\b/i.test(text) &&
    text.indexOf('==') < 0 &&
    text.indexOf('> [!') < 0 &&
    text.indexOf('^') < 0
  ) {
    return text;
  }
  const lines: string[] = [];
  let fence: { char: string; length: number } | null = null;
  for (const line of text.split('\n')) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open) {
      const ticks = open[1]!;
      const char = ticks.charAt(0);
      if (fence) {
        if (char === fence.char && ticks.length >= fence.length && !open[2]!.trim()) fence = null;
      } else if (char === '~' || !open[2]!.includes('`')) {
        fence = { char, length: ticks.length };
      }
      lines.push(line);
      continue;
    }
    if (fence) {
      lines.push(line);
      continue;
    }
    let expanded = expandLine(line, options);
    if (options.markup) expanded = callout(expanded);
    if (preview && options.markup) expanded = stripBlockRef(expanded);
    lines.push(expanded);
  }
  return lines.join('\n');
}

/** The payload's entry point: read the feature switches, then expand. */
export function expand(source: string, preview: boolean): string {
  return expandWith(source, preview, options());
}
