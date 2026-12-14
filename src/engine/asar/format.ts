import { randomBytes } from 'node:crypto';

export class NotAnAsarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotAnAsarError';
  }
}

export interface AsarIntegrityMeta {
  algorithm: 'SHA256';
  hash: string;
  blockSize: number;
  blocks: string[];
}

export interface AsarFileEntry {
  size: number;
  offset?: string;
  unpacked?: boolean;
  executable?: boolean;
  link?: string;
  integrity?: AsarIntegrityMeta;
}

export interface AsarDirectoryEntry {
  files: Record<string, AsarEntry>;
}

export type AsarEntry = AsarFileEntry | AsarDirectoryEntry;

export interface AsarHeader {
  files: Record<string, AsarEntry>;
}

/** One packed file inside the archive, with its absolute position in the archive file. */
export interface AsarMember {
  path: string;
  size: number;
  start: number;
  unpacked: boolean;
  entry: AsarFileEntry;
}

/**
 * Pickle framing used by Electron:
 *   [u32 4][u32 S][u32 S-4][u32 L][JSON, L bytes][zero padding]
 * S is the size of the inner pickle (header string + its own length field) and is
 * padded so that the content area starts 4-byte aligned. All entry offsets are
 * relative to that content area.
 */
export function encodeHeader(header: AsarHeader): { head: Buffer; contentBase: number } {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const length = json.length;
  const inner = 8 + Math.ceil(length / 4) * 4;
  const head = Buffer.alloc(8 + inner);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(inner, 4);
  head.writeUInt32LE(inner - 4, 8);
  head.writeUInt32LE(length, 12);
  json.copy(head, 16);
  return { head, contentBase: head.length };
}

export function decodeHeader(prefix: Buffer): { header: AsarHeader; contentBase: number } {
  if (prefix.length < 16) throw new NotAnAsarError('file is shorter than an asar header');
  const sizeField = prefix.readUInt32LE(0);
  const inner = prefix.readUInt32LE(4);
  const innerPayload = prefix.readUInt32LE(8);
  const length = prefix.readUInt32LE(12);
  if (sizeField !== 4) throw new NotAnAsarError(`header pickle size field is ${sizeField}, expected 4`);
  if (inner < 8 || inner !== 8 + Math.ceil(length / 4) * 4) {
    throw new NotAnAsarError(`header size fields are inconsistent (S=${inner}, L=${length})`);
  }
  if (innerPayload !== inner - 4) throw new NotAnAsarError('header payload size field is inconsistent');
  if (prefix.length < 16 + length) throw new NotAnAsarError('header is truncated');
  let parsed: unknown;
  try {
    parsed = JSON.parse(prefix.subarray(16, 16 + length).toString('utf8'));
  } catch (error) {
    throw new NotAnAsarError(`header is not valid JSON: ${(error as Error).message}`);
  }
  if (!isHeader(parsed)) throw new NotAnAsarError('header has no files tree');
  return { header: parsed, contentBase: 8 + inner };
}

export function flatten(tree: Record<string, AsarEntry>, prefix = ''): AsarMember[] {
  const members: AsarMember[] = [];
  for (const [name, entry] of Object.entries(tree)) {
    const path = `${prefix}/${name}`;
    if ('files' in entry) {
      members.push(...flatten(entry.files, path));
      continue;
    }
    members.push({
      path,
      size: entry.size,
      start: entry.offset === undefined ? -1 : Number(entry.offset),
      unpacked: entry.unpacked === true || entry.offset === undefined,
      entry,
    });
  }
  return members;
}

/** Random name for a sibling temp file; the caller renames it into place. */
export function tempSibling(path: string): string {
  return `${path}.zcode-patches-${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
}

function isHeader(value: unknown): value is AsarHeader {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { files?: unknown }).files === 'object' &&
    (value as { files?: unknown }).files !== null
  );
}
