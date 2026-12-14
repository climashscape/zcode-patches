import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

import { fail } from '../errors.js';
import { type AsarFileEntry, type AsarHeader, decodeHeader, flatten, NotAnAsarError } from './format.js';

const READ_CHUNK = 4 * 1024 * 1024;
const BLOCK = 4 * 1024 * 1024;

/** One packed file inside the archive, with its absolute position in the archive file. */
export interface AsarMember {
  path: string;
  size: number;
  /** Absolute offset in the archive file, or -1 for unpacked members. */
  start: number;
  unpacked: boolean;
  entry: AsarFileEntry;
}

/**
 * Read-only view of an asar file. Members are read on demand through a file
 * descriptor so a large archive never has to be held in memory.
 */
export class AsarReader {
  private constructor(
    private readonly fd: number,
    readonly path: string,
    readonly header: AsarHeader,
    readonly members: AsarMember[],
    readonly contentBase: number,
    readonly fileSize: number,
  ) {}

  static open(path: string): AsarReader {
    const fd = openSync(path, 'r');
    try {
      const fileSize = fstatSync(fd).size;
      const prefix = Buffer.allocUnsafe(16);
      readFull(fd, prefix, 0, 0, prefix.length);
      const head = Buffer.allocUnsafe(16 + prefix.readUInt32LE(12));
      readFull(fd, head, 0, 0, head.length);
      const { header, contentBase } = decodeHeader(head);
      const members = flatten(header.files).map<AsarMember>((member) => ({
        ...member,
        start: member.start < 0 ? -1 : contentBase + member.start,
      }));
      return new AsarReader(fd, path, header, members, contentBase, fileSize);
    } catch (error) {
      closeSync(fd);
      if (error instanceof NotAnAsarError) {
        return fail('not-asar', `${path} is not a readable asar archive: ${error.message}`);
      }
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return fail('not-found', `no such file: ${path}`);
      }
      throw error;
    }
  }

  close(): void {
    closeSync(this.fd);
  }

  find(predicate: (path: string) => boolean): string[] {
    return this.members.filter((member) => predicate(member.path)).map((member) => member.path);
  }

  member(path: string): AsarMember | undefined {
    return this.members.find((member) => member.path === path);
  }

  read(path: string): Buffer {
    const member = this.requirePacked(path);
    const buffer = Buffer.allocUnsafe(member.size);
    readFull(this.fd, buffer, 0, member.start, member.size);
    return buffer;
  }

  /** Read at most `limit` leading bytes; handy for package.json and content probes. */
  readLimit(path: string, limit: number): Buffer {
    const member = this.requirePacked(path);
    const size = Math.min(member.size, limit);
    const buffer = Buffer.allocUnsafe(size);
    readFull(this.fd, buffer, 0, member.start, size);
    return buffer;
  }

  private requirePacked(path: string): AsarMember {
    const member = this.member(path);
    if (!member) return fail('missing-entry', `${path} is not in ${this.path}`);
    if (member.start < 0)
      return fail('unpacked-entry', `${path} is unpacked; its bytes live beside the archive`);
    return member;
  }

  /** Structural check: the header parses and every packed member ends inside the file. */
  intact(): { ok: true } | { ok: false; reason: string } {
    const packed = this.members.filter((member) => member.start >= 0).sort((a, b) => a.start - b.start);
    let cursor = this.contentBase;
    for (const member of packed) {
      if (member.start < cursor) {
        return {
          ok: false,
          reason: `${member.path} at ${member.start} overlaps or precedes the end of the previous member (${cursor})`,
        };
      }
      if (member.start + member.size > this.fileSize) {
        return {
          ok: false,
          reason: `${member.path} claims ${member.size} bytes at ${member.start} but the file ends at ${this.fileSize}`,
        };
      }
      cursor = member.start + member.size;
    }
    return { ok: true };
  }

  /**
   * Stream one member through `visit` in pieces of at most `buffer.length` bytes.
   * The buffer is reused, so a visitor must consume or copy each piece before returning.
   */
  forEachChunk(member: AsarMember, buffer: Buffer, visit: (chunk: Buffer) => void): void {
    if (member.start < 0)
      return fail('unpacked-entry', `${member.path} is unpacked and has no bytes in the archive`);
    const chunk = buffer.subarray(0, Math.min(buffer.length, Math.max(member.size, 1)));
    let done = 0;
    while (done < member.size) {
      const count = readSync(
        this.fd,
        chunk,
        0,
        Math.min(chunk.length, member.size - done),
        member.start + done,
      );
      if (count === 0) throw new NotAnAsarError(`${member.path} is shorter than the header declares`);
      visit(chunk.subarray(0, count));
      done += count;
    }
  }

  /**
   * One pass over every packed member: its sha256 and, when `deep` is set,
   * whether its declared integrity still matches. The result lets verification
   * diff two archives without holding either in memory.
   */
  digestMembers(deep: boolean): { hashes: Map<string, string>; integrityFailures: string[] } {
    const hashes = new Map<string, string>();
    const integrityFailures: string[] = [];
    const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK, maxMemberSize(this.members)));
    for (const member of this.members) {
      if (member.start < 0) continue;
      const hash = createHash('sha256');
      this.forEachChunk(member, chunk, (piece) => hash.update(piece));
      hashes.set(member.path, hash.digest('hex'));
      if (deep && member.entry.integrity && !this.integrityMatches(member, chunk)) {
        integrityFailures.push(member.path);
      }
    }
    return { hashes, integrityFailures };
  }

  /** Recompute every declared integrity hash; a mismatch means the archive was rewritten or truncated. */
  verifyIntegrity(): string[] {
    const bad: string[] = [];
    const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK, maxMemberSize(this.members)));
    for (const member of this.members) {
      if (member.start >= 0 && member.entry.integrity && !this.integrityMatches(member, chunk)) {
        bad.push(member.path);
      }
    }
    return bad;
  }

  integrityMatches(member: AsarMember, chunk: Buffer): boolean {
    const declared = member.entry.integrity;
    if (!declared) return false;
    const hash = createHash('sha256');
    let block = createHash('sha256');
    let inBlock = 0;
    const blocks: string[] = [];
    this.forEachChunk(member, chunk, (piece) => {
      hash.update(piece);
      let at = 0;
      while (at < piece.length) {
        const take = Math.min(piece.length - at, BLOCK - inBlock);
        block.update(piece.subarray(at, at + take));
        at += take;
        inBlock += take;
        if (inBlock === BLOCK) {
          blocks.push(block.digest('hex'));
          block = createHash('sha256');
          inBlock = 0;
        }
      }
    });
    if (inBlock > 0 || blocks.length === 0) blocks.push(block.digest('hex'));
    return (
      hash.digest('hex') === declared.hash &&
      blocks.length === declared.blocks.length &&
      blocks.every((value, index) => value === declared.blocks[index])
    );
  }
}

function maxMemberSize(members: AsarMember[]): number {
  let largest = 1;
  for (const member of members) {
    if (member.start >= 0 && member.size > largest) largest = member.size;
  }
  return largest;
}

function readFull(fd: number, buffer: Buffer, offset: number, position: number, length: number): void {
  let done = 0;
  while (done < length) {
    const count = readSync(fd, buffer, offset + done, length - done, position + done);
    if (count === 0) throw new NotAnAsarError('file is shorter than its header declares');
    done += count;
  }
}
