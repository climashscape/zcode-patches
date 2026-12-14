import { createHash } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';

import { fail } from '../errors.js';
import type { AsarMember, AsarReader } from './archive.js';
import { type AsarEntry, type AsarFileEntry, encodeHeader } from './format.js';
import { computeIntegrity } from './integrity.js';

const COPY_CHUNK = 4 * 1024 * 1024;

/** What one member should become; members without an override are copied byte for byte. */
export interface MemberOverride {
  content: Buffer;
}

export interface RebuildResult {
  bytesWritten: number;
  changed: string[];
}

/**
 * Rebuild the archive with some members replaced. Members keep their original
 * order and every new offset is known before anything is written, so the
 * header lands first and the content streams after it through a small buffer.
 */
export function rebuildArchive(
  source: AsarReader,
  overrides: Map<string, MemberOverride>,
  destination: string,
): RebuildResult {
  const relocations = new Map<string, AsarFileEntry>();
  const ordered: Array<{ member: AsarMember | undefined; path: string; size: number }> = [];
  for (const member of source.members) {
    if (member.start < 0) continue;
    const override = overrides.get(member.path);
    ordered.push({ member, path: member.path, size: override?.content.length ?? member.size });
  }
  for (const [path, override] of overrides) {
    if (source.member(path)) continue;
    ordered.push({ member: undefined, path, size: override.content.length });
  }

  let offset = 0;
  for (const item of ordered) {
    const start = offset;
    offset += item.size;
    const original = item.member?.entry;
    const content = overrides.get(item.path)?.content;
    // Every member after the first size change moves, so all offsets are rewritten.
    relocations.set(item.path, {
      ...original,
      size: item.size,
      offset: String(start),
      // Only members that already carried integrity get a recomputed one: an
      // entry the app shipped without it must stay without it. New entries get it.
      integrity:
        content && (!original || original.integrity) ? computeIntegrity(content) : original?.integrity,
    });
  }

  const tree = cloneTree(source.header.files);
  for (const [path, entry] of relocations) {
    const node = directoryFor(tree, path);
    const existing = node[nameOf(path)];
    if (existing && 'files' in existing) {
      return fail('not-a-file', `cannot patch ${path}: it is a directory`);
    }
    node[nameOf(path)] = entry;
  }

  const { head } = encodeHeader({ files: tree });
  mkdirSync(dirname(destination), { recursive: true });
  const fd = openSync(destination, 'w');
  try {
    const buffer = Buffer.allocUnsafe(Math.min(COPY_CHUNK, Math.max(1, ...ordered.map((item) => item.size))));
    writeAll(fd, head);
    for (const item of ordered) {
      const override = overrides.get(item.path);
      if (override) {
        writeAll(fd, override.content);
      } else {
        copyMember(source, item.member!, fd, buffer);
      }
    }
    fsyncSync(fd);
    const bytesWritten = fstatSync(fd).size;
    if (bytesWritten !== head.length + offset) {
      return fail('short-write', `wrote ${bytesWritten} bytes but planned ${head.length + offset}`);
    }
    return { bytesWritten, changed: [...overrides.keys()] };
  } finally {
    closeSync(fd);
  }
}

/**
 * Replace `destination` with `source` without ever leaving a half-written file:
 * the copy is verified and flushed under a sibling name, then renamed into place.
 * Returns the sha256 of what is now on disk.
 */
export function replaceAtomically(source: string, destination: string): string {
  const expected = sha256FileStreaming(source);
  const temp = `${destination}.zcode-patches-${process.pid}.new`;
  try {
    copyFileSync(source, temp);
    if (sha256FileStreaming(temp) !== expected) {
      return fail('write-mismatch', `copy of ${source} does not match its source hash`);
    }
    const fd = openSync(temp, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, destination);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // Nothing to clean up.
    }
    throw error;
  }
  const onDisk = sha256FileStreaming(destination);
  if (onDisk !== expected) {
    return fail('write-mismatch', `${destination} does not match the expected sha256 after rename`);
  }
  return onDisk;
}

export function sha256FileStreaming(path: string): string {
  const fd = openSync(path, 'r');
  try {
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(COPY_CHUNK);
    const size = statSync(path).size;
    let done = 0;
    while (done < size) {
      const count = readSync(fd, buffer, 0, Math.min(buffer.length, size - done), done);
      if (count === 0) break;
      hash.update(buffer.subarray(0, count));
      done += count;
    }
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

function cloneTree(tree: Record<string, AsarEntry>): Record<string, AsarEntry> {
  return JSON.parse(JSON.stringify(tree)) as Record<string, AsarEntry>;
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function directoryFor(tree: Record<string, AsarEntry>, path: string): Record<string, AsarEntry> {
  let node = tree;
  for (const part of path.split('/').filter(Boolean).slice(0, -1)) {
    const next = node[part];
    if (!next) {
      const created: AsarEntry = { files: {} };
      node[part] = created;
      node = created.files;
    } else if ('files' in next) {
      node = next.files;
    } else {
      return fail('not-a-directory', `cannot patch ${path}: ${part} is a file`);
    }
  }
  return node;
}

function copyMember(source: AsarReader, member: AsarMember, out: number, buffer: Buffer): void {
  source.forEachChunk(member, buffer, (chunk) => writeAll(out, chunk));
}

function writeAll(fd: number, content: Buffer): void {
  let done = 0;
  while (done < content.length) {
    done += writeSync(fd, content, done, content.length - done);
  }
}
