import { type AsarEntry, type AsarFileEntry, type AsarHeader, encodeHeader } from './format.js';
import { computeIntegrity } from './integrity.js';

export interface FixtureFile {
  path: string;
  content: Buffer | string;
  /** Leave the integrity hash off, as the app does for some entries. */
  withoutIntegrity?: boolean;
}

/**
 * Assemble a small asar archive in memory. Tests use it to stand in for the
 * real 400 MB client archive; nothing here reads or writes the file system.
 */
export function buildFixtureArchive(files: FixtureFile[]): Buffer {
  const body: Buffer[] = [];
  const header: AsarHeader = { files: {} };
  let offset = 0;
  for (const file of files) {
    const content = typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : file.content;
    const entry: AsarFileEntry = {
      size: content.length,
      offset: String(offset),
    };
    if (!file.withoutIntegrity) entry.integrity = computeIntegrity(content);
    attach(header.files, file.path, entry);
    body.push(content);
    offset += content.length;
  }
  const { head } = encodeHeader(header);
  return Buffer.concat([head, ...body]);
}

function attach(tree: Record<string, AsarEntry>, path: string, entry: AsarFileEntry): void {
  const parts = path.split('/').filter(Boolean);
  const name = parts.pop()!;
  let node = tree;
  for (const part of parts) {
    const next = node[part];
    if (next && 'files' in next) {
      node = next.files;
      continue;
    }
    const created: AsarEntry = { files: {} };
    node[part] = created;
    node = created.files;
  }
  node[name] = entry;
}
