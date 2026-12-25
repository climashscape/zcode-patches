/**
 * Pure bookmark tree model and Netscape bookmarks HTML interchange.
 * No Node APIs live here so payloads and standalone processes share one implementation.
 */

export const BOOKMARK_SCHEMA_VERSION = 1;
export const BOOKMARK_ROOT_ID = 'root';

export interface BookmarkItem {
  kind: 'bookmark';
  id: string;
  title: string;
  url: string;
  addedAt: number;
  updatedAt: number;
}

export interface BookmarkFolder {
  kind: 'folder';
  id: string;
  title: string;
  addedAt: number;
  updatedAt: number;
  children: BookmarkNode[];
}

export type BookmarkNode = BookmarkItem | BookmarkFolder;
export type BookmarkTree = BookmarkFolder;

export type BookmarkErrorCode =
  | 'invalid-json'
  | 'invalid-node'
  | 'invalid-input'
  | 'duplicate-id'
  | 'not-found'
  | 'invalid-parent'
  | 'invalid-move'
  | 'invalid-index'
  | 'root-protected';

export class BookmarkError extends Error {
  readonly code: BookmarkErrorCode;

  constructor(code: BookmarkErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BookmarkError';
    this.code = code;
  }
}

export interface FlatBookmark extends BookmarkItem {
  parentId: string;
  folderPath: string[];
}

export interface BookmarkMutationOptions {
  now?: number;
}

export interface BookmarkAddOptions extends BookmarkMutationOptions {
  id?: string;
}

export interface AddBookmarkInput {
  title: string;
  url: string;
}

export interface AddFolderInput {
  title: string;
}

export interface AddBookmarkResult {
  tree: BookmarkFolder;
  node: BookmarkItem;
}

export interface AddFolderResult {
  tree: BookmarkFolder;
  node: BookmarkFolder;
}

export interface RemoveBookmarkResult {
  tree: BookmarkFolder;
  removed: BookmarkNode;
}

export interface BookmarkUpdate {
  title?: string;
  url?: string;
}

export interface BookmarkSortOptions {
  by?: 'title' | 'url' | 'addedAt' | 'updatedAt';
  descending?: boolean;
  foldersFirst?: boolean;
}

export interface ParseBookmarksOptions {
  now?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hash32(value: string, seed: number): string {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function stableBookmarkId(kind: 'bookmark' | 'folder', seed: string): string {
  const prefix = kind === 'folder' ? 'f' : 'b';
  return `${prefix}-${hash32(seed, 0x9e3779b9)}${hash32(seed, 0x85ebca6b)}`;
}

function uniqueId(base: string, used: ReadonlySet<string>): string {
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function ensureTimestamp(value: unknown, field: string, code: BookmarkErrorCode = 'invalid-input'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new BookmarkError(code, `${field} must be a finite non-negative timestamp`);
  }
  return value;
}

function ensureId(value: unknown, code: BookmarkErrorCode = 'invalid-input'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BookmarkError(code, 'bookmark node id must be a non-empty string');
  }
  return value;
}

function ensureTitle(value: unknown, code: BookmarkErrorCode = 'invalid-input'): string {
  if (typeof value !== 'string') {
    throw new BookmarkError(code, 'bookmark title must be a string');
  }
  return value.trim();
}

function ensureUrl(value: unknown, code: BookmarkErrorCode = 'invalid-input'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BookmarkError(code, 'bookmark url must be a non-empty string');
  }
  return value.trim();
}

function collectNodeIds(folder: BookmarkFolder, ids: Set<string> = new Set()): Set<string> {
  if (ids.has(folder.id)) {
    throw new BookmarkError('duplicate-id', `duplicate bookmark id: ${folder.id}`);
  }
  ids.add(folder.id);
  for (const child of folder.children) {
    if (child.kind === 'folder') {
      collectNodeIds(child, ids);
    } else {
      if (ids.has(child.id)) {
        throw new BookmarkError('duplicate-id', `duplicate bookmark id: ${child.id}`);
      }
      ids.add(child.id);
    }
  }
  return ids;
}

function cloneNode(node: BookmarkNode): BookmarkNode {
  if (node.kind === 'folder') {
    return {
      kind: 'folder',
      id: node.id,
      title: node.title,
      addedAt: node.addedAt,
      updatedAt: node.updatedAt,
      children: node.children.map(cloneNode),
    };
  }
  return {
    kind: 'bookmark',
    id: node.id,
    title: node.title,
    url: node.url,
    addedAt: node.addedAt,
    updatedAt: node.updatedAt,
  };
}

function cloneFolder(folder: BookmarkFolder): BookmarkFolder {
  const copy = cloneNode(folder);
  if (copy.kind !== 'folder') throw new BookmarkError('invalid-node', 'expected a bookmark folder');
  return copy;
}

export function createBookmarkRoot(
  options: { id?: string; title?: string; now?: number } = {},
): BookmarkFolder {
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  const id = ensureId(options.id ?? BOOKMARK_ROOT_ID);
  const title = options.title === undefined ? 'Bookmarks' : ensureTitle(options.title);
  return { kind: 'folder', id, title, addedAt: now, updatedAt: now, children: [] };
}

export function findBookmarkNode(tree: BookmarkFolder, id: string): BookmarkNode | null {
  if (tree.id === id) return tree;
  for (const child of tree.children) {
    if (child.id === id) return child;
    if (child.kind === 'folder') {
      const found = findBookmarkNode(child, id);
      if (found) return found;
    }
  }
  return null;
}

function insertNodeAt(
  folder: BookmarkFolder,
  parentId: string,
  node: BookmarkNode,
  index: number,
  now: number,
): BookmarkFolder | null {
  if (folder.id === parentId) {
    const children = [...folder.children];
    children.splice(index, 0, node);
    return { ...folder, children, updatedAt: now };
  }
  let changed = false;
  const children = folder.children.map((child) => {
    if (changed || child.kind !== 'folder') return child;
    const next = insertNodeAt(child, parentId, node, index, now);
    if (!next) return child;
    changed = true;
    return next;
  });
  return changed ? { ...folder, children, updatedAt: now } : null;
}

export function addBookmark(
  tree: BookmarkFolder,
  parentId: string,
  input: AddBookmarkInput,
  options: BookmarkAddOptions = {},
): AddBookmarkResult {
  const parent = findBookmarkNode(tree, parentId);
  if (!parent) throw new BookmarkError('not-found', `bookmark folder not found: ${parentId}`);
  if (parent.kind !== 'folder') {
    throw new BookmarkError('invalid-parent', `bookmark parent is not a folder: ${parentId}`);
  }
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  const title = ensureTitle(input.title);
  const url = ensureUrl(input.url);
  const used = collectNodeIds(tree);
  let id: string;
  if (options.id !== undefined) {
    id = ensureId(options.id);
    if (used.has(id)) throw new BookmarkError('duplicate-id', `duplicate bookmark id: ${id}`);
  } else {
    id = uniqueId(stableBookmarkId('bookmark', `${parentId}|${title}|${url}|${now}`), used);
  }
  const node: BookmarkItem = { kind: 'bookmark', id, title, url, addedAt: now, updatedAt: now };
  const next = insertNodeAt(tree, parentId, node, parent.children.length, now);
  if (!next) throw new BookmarkError('not-found', `bookmark folder not found: ${parentId}`);
  return { tree: next, node };
}

export function addFolder(
  tree: BookmarkFolder,
  parentId: string,
  input: AddFolderInput,
  options: BookmarkAddOptions = {},
): AddFolderResult {
  const parent = findBookmarkNode(tree, parentId);
  if (!parent) throw new BookmarkError('not-found', `bookmark folder not found: ${parentId}`);
  if (parent.kind !== 'folder') {
    throw new BookmarkError('invalid-parent', `bookmark parent is not a folder: ${parentId}`);
  }
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  const title = ensureTitle(input.title);
  const used = collectNodeIds(tree);
  let id: string;
  if (options.id !== undefined) {
    id = ensureId(options.id);
    if (used.has(id)) throw new BookmarkError('duplicate-id', `duplicate bookmark id: ${id}`);
  } else {
    id = uniqueId(stableBookmarkId('folder', `${parentId}|${title}|${now}`), used);
  }
  const node: BookmarkFolder = { kind: 'folder', id, title, addedAt: now, updatedAt: now, children: [] };
  const next = insertNodeAt(tree, parentId, node, parent.children.length, now);
  if (!next) throw new BookmarkError('not-found', `bookmark folder not found: ${parentId}`);
  return { tree: next, node };
}

function updateNodeInFolder(
  folder: BookmarkFolder,
  id: string,
  patch: BookmarkUpdate,
  now: number,
): { folder: BookmarkFolder; changed: boolean } {
  if (folder.id === id) {
    if (patch.title === undefined) return { folder, changed: false };
    const title = ensureTitle(patch.title);
    if (title === folder.title) return { folder, changed: false };
    return { folder: { ...folder, title, updatedAt: now }, changed: true };
  }
  let changed = false;
  const children = folder.children.map((child) => {
    if (changed) return child;
    if (child.id === id) {
      if (child.kind === 'bookmark') {
        const nextTitle = patch.title === undefined ? child.title : ensureTitle(patch.title);
        const nextUrl = patch.url === undefined ? child.url : ensureUrl(patch.url);
        if (nextTitle === child.title && nextUrl === child.url) return child;
        changed = true;
        return { ...child, title: nextTitle, url: nextUrl, updatedAt: now };
      }
      const nested = updateNodeInFolder(child, id, patch, now);
      if (!nested.changed) return child;
      changed = true;
      return nested.folder;
    }
    if (child.kind === 'folder') {
      const nested = updateNodeInFolder(child, id, patch, now);
      if (!nested.changed) return child;
      changed = true;
      return nested.folder;
    }
    return child;
  });
  return changed
    ? { folder: { ...folder, children, updatedAt: now }, changed: true }
    : { folder, changed: false };
}

export function updateBookmarkNode(
  tree: BookmarkFolder,
  id: string,
  patch: BookmarkUpdate,
  options: BookmarkMutationOptions = {},
): BookmarkFolder {
  const target = findBookmarkNode(tree, id);
  if (!target) throw new BookmarkError('not-found', `bookmark node not found: ${id}`);
  if (target.kind === 'folder' && patch.url !== undefined) {
    throw new BookmarkError('invalid-input', 'folder nodes do not have a url');
  }
  if (patch.title !== undefined && typeof patch.title !== 'string') {
    throw new BookmarkError('invalid-input', 'bookmark title must be a string');
  }
  if (patch.url !== undefined) ensureUrl(patch.url);
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  return updateNodeInFolder(tree, id, patch, now).folder;
}

function removeNodeFromFolder(folder: BookmarkFolder, id: string, now: number): BookmarkFolder | null {
  const index = folder.children.findIndex((child) => child.id === id);
  if (index >= 0) {
    return {
      ...folder,
      children: folder.children.filter((_, childIndex) => childIndex !== index),
      updatedAt: now,
    };
  }
  let changed = false;
  const children = folder.children.map((child) => {
    if (changed || child.kind !== 'folder') return child;
    const next = removeNodeFromFolder(child, id, now);
    if (!next) return child;
    changed = true;
    return next;
  });
  return changed ? { ...folder, children, updatedAt: now } : null;
}

export function removeBookmarkNode(
  tree: BookmarkFolder,
  id: string,
  options: BookmarkMutationOptions = {},
): RemoveBookmarkResult {
  if (id === tree.id) throw new BookmarkError('root-protected', 'the bookmark root cannot be removed');
  const target = findBookmarkNode(tree, id);
  if (!target) throw new BookmarkError('not-found', `bookmark node not found: ${id}`);
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  const next = removeNodeFromFolder(tree, id, now);
  if (!next) throw new BookmarkError('not-found', `bookmark node not found: ${id}`);
  return { tree: next, removed: cloneNode(target) };
}

export function moveBookmarkNode(
  tree: BookmarkFolder,
  id: string,
  newParentId: string,
  index?: number,
  options: BookmarkMutationOptions = {},
): BookmarkFolder {
  if (id === tree.id) throw new BookmarkError('root-protected', 'the bookmark root cannot be moved');
  if (index !== undefined && (!Number.isInteger(index) || index < 0)) {
    throw new BookmarkError('invalid-index', 'move index must be a non-negative integer');
  }
  const node = findBookmarkNode(tree, id);
  if (!node) throw new BookmarkError('not-found', `bookmark node not found: ${id}`);
  const destination = findBookmarkNode(tree, newParentId);
  if (!destination || destination.kind !== 'folder') {
    throw new BookmarkError('invalid-parent', `bookmark parent is not a folder: ${newParentId}`);
  }
  if (node.kind === 'folder' && (node.id === newParentId || findBookmarkNode(node, newParentId))) {
    throw new BookmarkError('invalid-move', 'cannot move a folder into itself or one of its descendants');
  }
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  const withoutNode = removeNodeFromFolder(tree, id, now);
  if (!withoutNode) throw new BookmarkError('not-found', `bookmark node not found: ${id}`);
  const nextDestination = findBookmarkNode(withoutNode, newParentId);
  if (!nextDestination || nextDestination.kind !== 'folder') {
    throw new BookmarkError('invalid-parent', `bookmark parent is not a folder: ${newParentId}`);
  }
  const insertIndex = index ?? nextDestination.children.length;
  if (insertIndex > nextDestination.children.length) {
    throw new BookmarkError('invalid-index', 'move index is outside the destination folder');
  }
  const moved: BookmarkNode =
    node.kind === 'folder' ? { ...cloneFolder(node), updatedAt: now } : { ...node, updatedAt: now };
  const next = insertNodeAt(withoutNode, newParentId, moved, insertIndex, now);
  if (!next) throw new BookmarkError('not-found', `bookmark folder not found: ${newParentId}`);
  return next;
}

export function flattenBookmarks(tree: BookmarkFolder): FlatBookmark[] {
  const result: FlatBookmark[] = [];
  const walk = (folder: BookmarkFolder, path: readonly string[]): void => {
    for (const child of folder.children) {
      if (child.kind === 'folder') {
        walk(child, [...path, child.title]);
      } else {
        result.push({ ...child, parentId: folder.id, folderPath: [...path] });
      }
    }
  };
  walk(tree, []);
  return result;
}

export function searchBookmarks(tree: BookmarkFolder, query: string, limit?: number): FlatBookmark[] {
  const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!wanted) return [];
  const matches = flattenBookmarks(tree).filter((entry) => {
    const haystack = `${entry.title}\n${entry.url}\n${entry.folderPath.join(' / ')}`.toLowerCase();
    return haystack.includes(wanted);
  });
  if (limit === undefined) return matches;
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  return matches.slice(0, max);
}

export function sortBookmarks(tree: BookmarkFolder, options: BookmarkSortOptions = {}): BookmarkFolder {
  const by = options.by ?? 'title';
  const descending = options.descending ?? false;
  const foldersFirst = options.foldersFirst ?? true;
  const compareText = (left: string, right: string): number => {
    const a = left.toLowerCase();
    const b = right.toLowerCase();
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  };
  const compareNodes = (left: BookmarkNode, right: BookmarkNode): number => {
    if (foldersFirst && left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1;
    let compared: number;
    if (by === 'addedAt' || by === 'updatedAt') {
      compared = left[by] - right[by];
    } else {
      const leftValue = by === 'title' ? left.title : left.kind === 'bookmark' ? left.url : '';
      const rightValue = by === 'title' ? right.title : right.kind === 'bookmark' ? right.url : '';
      compared = compareText(leftValue, rightValue);
    }
    return descending ? -compared : compared;
  };
  const sortFolder = (folder: BookmarkFolder): BookmarkFolder => {
    const children = folder.children
      .map((child) => (child.kind === 'folder' ? sortFolder(child) : { ...child }))
      .sort(compareNodes);
    return { ...folder, children };
  };
  return sortFolder(tree);
}

function validateNode(value: unknown, ids: Set<string>, code: BookmarkErrorCode): BookmarkNode {
  if (!isRecord(value)) throw new BookmarkError(code, 'bookmark node must be an object');
  if (value.kind !== 'folder' && value.kind !== 'bookmark') {
    throw new BookmarkError(code, 'bookmark node kind must be folder or bookmark');
  }
  const id = ensureId(value.id, code);
  if (ids.has(id)) throw new BookmarkError(code, `duplicate bookmark id: ${id}`);
  ids.add(id);
  const title = ensureTitle(value.title, code);
  const addedAt = ensureTimestamp(value.addedAt, 'addedAt', code);
  const updatedAt = ensureTimestamp(value.updatedAt, 'updatedAt', code);
  if (value.kind === 'bookmark') {
    const url = ensureUrl(value.url, code);
    return { kind: 'bookmark', id, title, url, addedAt, updatedAt };
  }
  if (!Array.isArray(value.children)) {
    throw new BookmarkError(code, 'bookmark folder children must be an array');
  }
  const children = value.children.map((child) => validateNode(child, ids, code));
  return { kind: 'folder', id, title, addedAt, updatedAt, children };
}

export function validateBookmarkTree(
  tree: BookmarkFolder,
  code: BookmarkErrorCode = 'invalid-node',
): BookmarkFolder {
  const validated = validateNode(tree, new Set(), code);
  if (validated.kind !== 'folder') throw new BookmarkError(code, 'bookmark root must be a folder');
  return validated;
}

export function serializeBookmarks(tree: BookmarkFolder): string {
  const root = validateBookmarkTree(tree, 'invalid-node');
  return JSON.stringify({ schemaVersion: BOOKMARK_SCHEMA_VERSION, root });
}

export function parseBookmarks(json: string): BookmarkFolder {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new BookmarkError('invalid-json', 'bookmark JSON is malformed', { cause: error });
  }
  if (!isRecord(parsed)) throw new BookmarkError('invalid-json', 'bookmark JSON must be an object');
  if (parsed.schemaVersion !== BOOKMARK_SCHEMA_VERSION) {
    throw new BookmarkError('invalid-json', 'unsupported bookmark schema version');
  }
  if (!isRecord(parsed.root))
    throw new BookmarkError('invalid-json', 'bookmark JSON is missing a root folder');
  const root = validateNode(parsed.root, new Set(), 'invalid-json');
  if (root.kind !== 'folder') throw new BookmarkError('invalid-json', 'bookmark root must be a folder');
  return root;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  bull: '\u2022',
  copy: '\u00a9',
  gt: '>',
  hellip: '\u2026',
  laquo: '\u00ab',
  ldquo: '\u201c',
  lsquo: '\u2018',
  lt: '<',
  mdash: '\u2014',
  middot: '\u00b7',
  nbsp: '\u00a0',
  ndash: '\u2013',
  quot: '"',
  raquo: '\u00bb',
  rdquo: '\u201d',
  reg: '\u00ae',
  rsquo: '\u2019',
  trade: '\u2122',
};

export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match: string, body: string): string => {
    if (body.startsWith('#')) {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '\ufffd';
      if (code >= 0xd800 && code <= 0xdfff) return '\ufffd';
      return String.fromCodePoint(code);
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? match;
  });
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseNetscapeTimestamp(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return fallback;
  const millis = value > 1e11 ? value : value * 1000;
  return Math.trunc(millis);
}

function toNetscapeSeconds(timestamp: number): string {
  return Math.floor(Math.max(0, timestamp) / 1000).toString();
}

interface ParsedTag {
  closing: boolean;
  name: string;
  attrs: Record<string, string>;
}

function parseTagContent(content: string): ParsedTag | null {
  let index = 0;
  const length = content.length;
  const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/.test(char);
  const skipWhitespace = (): void => {
    while (index < length && isSpace(content[index])) index += 1;
  };
  skipWhitespace();
  let closing = false;
  if (content[index] === '/') {
    closing = true;
    index += 1;
    skipWhitespace();
  }
  if (content[index] === '!' || content[index] === '?') return null;
  const nameStart = index;
  while (index < length && /[A-Za-z0-9:-]/.test(content[index] ?? '')) index += 1;
  if (index === nameStart) return null;
  const name = content.slice(nameStart, index).toLowerCase();
  const attrs: Record<string, string> = {};
  while (index < length) {
    skipWhitespace();
    if (index >= length) break;
    const char = content[index];
    if (char === '/' || char === '>') break;
    const attrStart = index;
    while (index < length && !/[\s=/>]/.test(content[index] ?? '')) index += 1;
    if (index === attrStart) {
      index += 1;
      continue;
    }
    const attrName = content.slice(attrStart, index).toLowerCase();
    skipWhitespace();
    let value = '';
    if (content[index] === '=') {
      index += 1;
      skipWhitespace();
      const quote = content[index];
      if (quote === '"' || quote === "'") {
        index += 1;
        const valueStart = index;
        while (index < length && content[index] !== quote) index += 1;
        value = content.slice(valueStart, index);
        if (index < length) index += 1;
      } else {
        const valueStart = index;
        while (index < length && !/[\s>]/.test(content[index] ?? '')) index += 1;
        value = content.slice(valueStart, index);
      }
    }
    attrs[attrName] = value;
  }
  return { closing, name, attrs };
}

function findTagEnd(source: string, start: number): number {
  let quote: string | null = null;
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return index;
    }
  }
  return source.indexOf('>', start + 1);
}

function isStructuralTag(name: string): boolean {
  return (
    name === 'a' ||
    name === 'h1' ||
    name === 'h3' ||
    name === 'dl' ||
    name === 'dt' ||
    name === 'dd' ||
    name === 'p' ||
    name === 'head' ||
    name === 'body' ||
    name === 'html'
  );
}

interface Capture {
  kind: 'bookmark' | 'folder' | 'rootTitle';
  attrs: Record<string, string>;
  parts: string[];
}

export function parseNetscapeBookmarks(html: string, options: ParseBookmarksOptions = {}): BookmarkFolder {
  if (typeof html !== 'string') throw new BookmarkError('invalid-input', 'bookmarks HTML must be a string');
  const now = ensureTimestamp(options.now ?? Date.now(), 'now');
  const root: BookmarkFolder = {
    kind: 'folder',
    id: BOOKMARK_ROOT_ID,
    title: 'Bookmarks',
    addedAt: now,
    updatedAt: now,
    children: [],
  };
  const usedIds = new Set<string>([root.id]);
  const frames: BookmarkFolder[] = [root];
  let pendingFolder: BookmarkFolder | null = null;
  let capture: Capture | null = null;
  let rootTitleSet = false;
  let ordinal = 0;
  const currentFolder = (): BookmarkFolder => frames[frames.length - 1]!;
  const allocateId = (kind: 'bookmark' | 'folder', seed: string): string => {
    const id = uniqueId(stableBookmarkId(kind, seed), usedIds);
    usedIds.add(id);
    return id;
  };
  const finalizeCapture = (): void => {
    const active = capture;
    if (!active) return;
    capture = null;
    const text = decodeHtmlEntities(active.parts.join('')).trim();
    if (active.kind === 'rootTitle') {
      if (!rootTitleSet && text) {
        root.title = text;
        rootTitleSet = true;
      }
      return;
    }
    const folder = currentFolder();
    const addedAt = parseNetscapeTimestamp(active.attrs.add_date, now);
    const updatedAt = parseNetscapeTimestamp(active.attrs.last_modified, addedAt);
    ordinal += 1;
    if (active.kind === 'folder') {
      const id = allocateId('folder', `${ordinal}|${text}|${addedAt}|${updatedAt}`);
      const childFolder: BookmarkFolder = {
        kind: 'folder',
        id,
        title: text,
        addedAt,
        updatedAt,
        children: [],
      };
      folder.children.push(childFolder);
      pendingFolder = childFolder;
      return;
    }
    const href = decodeHtmlEntities(active.attrs.href ?? '').trim();
    if (!href) return;
    const id = allocateId('bookmark', `${ordinal}|${href}|${text}|${addedAt}|${updatedAt}`);
    folder.children.push({
      kind: 'bookmark',
      id,
      title: text,
      url: href,
      addedAt,
      updatedAt,
    });
  };

  const source = html.replace(/\r\n?/g, '\n');
  let position = 0;
  while (position < source.length) {
    const open = source.indexOf('<', position);
    if (open === -1) {
      if (capture) capture.parts.push(source.slice(position));
      break;
    }
    if (open > position && capture) capture.parts.push(source.slice(position, open));
    if (source.startsWith('<!--', open)) {
      const commentEnd = source.indexOf('-->', open + 4);
      position = commentEnd === -1 ? source.length : commentEnd + 3;
      continue;
    }
    const next = source[open + 1];
    if (next === '!' || next === '?') {
      const declarationEnd = findTagEnd(source, open);
      if (declarationEnd === -1) break;
      position = declarationEnd + 1;
      continue;
    }
    const nameStart = next === '/' ? source[open + 2] : next;
    if (!nameStart || !/[A-Za-z]/.test(nameStart)) {
      if (capture) capture.parts.push('<');
      position = open + 1;
      continue;
    }
    const tagEnd = findTagEnd(source, open);
    if (tagEnd === -1) {
      if (capture) capture.parts.push(source.slice(open));
      break;
    }
    const rawTag = source.slice(open + 1, tagEnd);
    position = tagEnd + 1;
    const tag = parseTagContent(rawTag);
    if (!tag) continue;
    if (tag.closing) {
      const activeKind = capture?.kind;
      const matchesCapture =
        (activeKind === 'bookmark' && tag.name === 'a') ||
        (activeKind === 'folder' && tag.name === 'h3') ||
        (activeKind === 'rootTitle' && tag.name === 'h1');
      if (capture && (matchesCapture || isStructuralTag(tag.name))) finalizeCapture();
      if (tag.name === 'dl') {
        if (frames.length > 1) frames.pop();
        pendingFolder = null;
      }
      continue;
    }
    if (capture && isStructuralTag(tag.name)) finalizeCapture();
    if (tag.name === 'dl') {
      const target = pendingFolder ?? currentFolder();
      frames.push(target);
      pendingFolder = null;
      continue;
    }
    if (tag.name === 'a') {
      pendingFolder = null;
      capture = { kind: 'bookmark', attrs: tag.attrs, parts: [] };
      continue;
    }
    if (tag.name === 'h3') {
      pendingFolder = null;
      capture = { kind: 'folder', attrs: tag.attrs, parts: [] };
      continue;
    }
    if (tag.name === 'h1' && !rootTitleSet) {
      capture = { kind: 'rootTitle', attrs: tag.attrs, parts: [] };
    }
  }
  finalizeCapture();
  return root;
}

export function serializeNetscapeBookmarks(tree: BookmarkFolder): string {
  const root = validateBookmarkTree(tree, 'invalid-node');
  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    `<TITLE>${escapeHtml(root.title)}</TITLE>`,
    `<H1>${escapeHtml(root.title)}</H1>`,
    '<DL><p>',
  ];
  const renderChildren = (folder: BookmarkFolder, depth: number): void => {
    const indent = '    '.repeat(depth);
    for (const child of folder.children) {
      if (child.kind === 'bookmark') {
        lines.push(
          `${indent}<DT><A HREF="${escapeHtml(child.url)}" ADD_DATE="${toNetscapeSeconds(child.addedAt)}" LAST_MODIFIED="${toNetscapeSeconds(child.updatedAt)}">${escapeHtml(child.title)}</A>`,
        );
      } else {
        lines.push(
          `${indent}<DT><H3 ADD_DATE="${toNetscapeSeconds(child.addedAt)}" LAST_MODIFIED="${toNetscapeSeconds(child.updatedAt)}">${escapeHtml(child.title)}</H3>`,
        );
        lines.push(`${indent}<DL><p>`);
        renderChildren(child, depth + 1);
        lines.push(`${indent}</DL><p>`);
      }
    }
  };
  renderChildren(root, 1);
  lines.push('</DL><p>');
  return `${lines.join('\n')}\n`;
}
