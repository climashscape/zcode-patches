import { createHash } from 'node:crypto';

/** Electron verifies asar entries in 4 MiB blocks; an empty entry still has one block. */
export const INTEGRITY_BLOCK_SIZE = 4 * 1024 * 1024;

export interface Integrity {
  algorithm: 'SHA256';
  hash: string;
  blockSize: number;
  blocks: string[];
}

export function computeIntegrity(content: Buffer): Integrity {
  const blocks: string[] = [];
  for (let at = 0; at < content.length || blocks.length === 0; at += INTEGRITY_BLOCK_SIZE) {
    blocks.push(sha256(content.subarray(at, at + INTEGRITY_BLOCK_SIZE)));
  }
  return { algorithm: 'SHA256', hash: sha256(content), blockSize: INTEGRITY_BLOCK_SIZE, blocks };
}

export function integrityMatches(declared: unknown, content: Buffer): boolean {
  if (!isIntegrity(declared)) return false;
  const actual = computeIntegrity(content);
  return (
    declared.hash === actual.hash &&
    declared.blockSize === actual.blockSize &&
    declared.blocks.length === actual.blocks.length &&
    declared.blocks.every((block, index) => block === actual.blocks[index])
  );
}

export function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

function isIntegrity(value: unknown): value is Integrity {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.algorithm === 'SHA256' &&
    typeof candidate.hash === 'string' &&
    typeof candidate.blockSize === 'number' &&
    Array.isArray(candidate.blocks) &&
    candidate.blocks.every((block) => typeof block === 'string')
  );
}
