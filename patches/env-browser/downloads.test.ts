import { describe, expect, it } from 'vitest';

import {
  DOWNLOADS_SCHEMA_VERSION,
  DownloadError,
  addDownloadRecord,
  clearDownloadHistory,
  countSearchDownloads,
  createDownloadRecord,
  filenameFromDownloadUrl,
  isHandoffEligibleDownloadUrl,
  parseDownloads,
  sanitizeDownloadFilename,
  searchDownloads,
  serializeDownloads,
  uniqueDownloadPath,
  updateDownloadRecord,
  validateDownloadRecords,
  type DownloadRecord,
} from './lib/index.js';

describe('downloads model', () => {
  it('sanitizes file names and avoids collisions with an incrementing suffix', () => {
    expect(sanitizeDownloadFilename('../evil/a:b?.zip')).toBe('a b .zip');
    expect(sanitizeDownloadFilename('')).toBe('download');
    expect(sanitizeDownloadFilename('...hidden')).toBe('hidden');
    const taken = new Set(['/tmp/a.zip', '/tmp/a (1).zip']);
    const path = uniqueDownloadPath(
      '/tmp',
      'a.zip',
      (candidate) => taken.has(candidate),
      (...parts) => parts.join('/'),
    );
    expect(path).toBe('/tmp/a (2).zip');
    expect(
      uniqueDownloadPath(
        '/tmp',
        'fresh.bin',
        () => false,
        (...parts) => parts.join('/'),
      ),
    ).toBe('/tmp/fresh.bin');
    expect(filenameFromDownloadUrl('https://example.com/files/report%20final.pdf?x=1')).toBe(
      'report final.pdf',
    );
  });

  it('creates, updates and validates records with lifecycle statuses', () => {
    const now = 1_700_000_000_000;
    const created = createDownloadRecord(
      {
        url: 'https://example.com/file.zip',
        filename: 'file.zip',
        mime: 'application/zip',
        totalBytes: 100,
        savePath: '/tmp/file.zip',
      },
      { id: 'd1', now },
    );
    expect(created).toMatchObject({
      id: 'd1',
      filename: 'file.zip',
      status: 'downloading',
      source: 'browser',
      receivedBytes: 0,
      finishedAt: null,
    });
    const paused = updateDownloadRecord([created], 'd1', { status: 'paused', receivedBytes: 40 }, now + 1);
    expect(paused[0]).toMatchObject({ status: 'paused', receivedBytes: 40, finishedAt: null });
    const completed = updateDownloadRecord(
      paused,
      'd1',
      { status: 'completed', receivedBytes: 100, totalBytes: 100 },
      now + 2,
    );
    expect(completed[0]).toMatchObject({ status: 'completed', receivedBytes: 100, finishedAt: now + 2 });
    const handed = createDownloadRecord(
      {
        url: 'https://example.com/file.iso',
        filename: 'file.iso',
        status: 'handed-off',
        source: 'handoff',
        capabilityId: 'motrix-download',
        handoffId: 'task-1',
      },
      { id: 'd2', now },
    );
    expect(handed).toMatchObject({
      status: 'handed-off',
      source: 'handoff',
      capabilityId: 'motrix-download',
      handoffId: 'task-1',
      finishedAt: now,
    });
    expect(validateDownloadRecords([created, handed])).toHaveLength(2);
  });

  it('searches, counts and clears only finished history', () => {
    const records: DownloadRecord[] = [
      createDownloadRecord(
        { url: 'https://a.example/one.zip', filename: 'one.zip', status: 'completed' },
        { id: 'd1', now: 100 },
      ),
      createDownloadRecord(
        { url: 'https://b.example/two.zip', filename: 'two.zip', status: 'downloading' },
        { id: 'd2', now: 200 },
      ),
      createDownloadRecord(
        {
          url: 'https://c.example/three.iso',
          filename: 'three.iso',
          status: 'handed-off',
          source: 'handoff',
          capabilityId: 'motrix-download',
        },
        { id: 'd3', now: 300 },
      ),
    ];
    expect(searchDownloads(records, 'two').map((item) => item.id)).toEqual(['d2']);
    expect(searchDownloads(records, 'motrix').map((item) => item.id)).toEqual(['d3']);
    expect(countSearchDownloads(records, 'zip')).toBe(2);
    expect(searchDownloads(records, '', 1, 0).map((item) => item.id)).toEqual(['d3']);
    const cleared = clearDownloadHistory(records);
    expect(cleared.map((item) => item.id)).toEqual(['d2']);
    expect(clearDownloadHistory(records, { includeActive: true })).toEqual([]);
  });

  it('round-trips persisted downloads and rejects unsupported shapes', () => {
    const { records } = addDownloadRecord(
      [],
      { url: 'https://example.com/a', filename: 'a.bin', totalBytes: 10 },
      { id: 'd1', now: 10 },
    );
    const text = serializeDownloads(records);
    expect(parseDownloads(text)).toEqual(records);
    expect(() => parseDownloads('{')).toThrow(DownloadError);
    expect(() => parseDownloads(JSON.stringify({ schemaVersion: 2, downloads: [] }))).toThrow(/schema/);
    expect(() =>
      parseDownloads(JSON.stringify({ schemaVersion: DOWNLOADS_SCHEMA_VERSION, downloads: [{ id: 'x' }] })),
    ).toThrow(DownloadError);
  });

  it('limits handoff eligibility to http(s) URLs', () => {
    expect(isHandoffEligibleDownloadUrl('https://example.com/a.zip')).toBe(true);
    expect(isHandoffEligibleDownloadUrl('http://example.com/a')).toBe(true);
    expect(isHandoffEligibleDownloadUrl('blob:https://example.com/123')).toBe(false);
    expect(isHandoffEligibleDownloadUrl('data:text/plain,hi')).toBe(false);
    expect(isHandoffEligibleDownloadUrl('file:///tmp/a')).toBe(false);
    expect(isHandoffEligibleDownloadUrl('https://example.com/a b')).toBe(false);
  });
});
