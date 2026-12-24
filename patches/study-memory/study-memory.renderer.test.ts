// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installRuntime } from '../../src/payload-kit/flags.js';
import type { UnitCatalogEntry } from '../../src/payload-kit/settings.js';
import type { PublicStudyEntry } from './lib/ledger.js';
import install from './payload/renderer.js';

const CATALOG: UnitCatalogEntry[] = [
  {
    id: 'study-memory',
    title: { zh: '', en: '' },
    description: { zh: '', en: '' },
    defaultEnabled: false,
    experimental: true,
    settings: [],
  },
];

const ENTRY: PublicStudyEntry = {
  id: 'entry-1',
  source: '/books/algorithms.md',
  question: '为什么这里要这样排序？',
  answer: '因为要保证稳定性。',
  status: 'open',
  created: '2026-12-23T10:00:00.000Z',
  quote: 'stable sort',
  heading: '第一章 > 排序',
  lines: [12, 12],
};

afterEach(() => {
  document.body.innerHTML = '';
  globalThis.__zcodePatches = undefined;
  delete (window as unknown as { zcodeStudy?: unknown }).zcodeStudy;
});

describe('study memory renderer payload', () => {
  it('fills the preview slot with old Q&A and clears it when disabled', async () => {
    installRuntime('test', CATALOG, { flags: { 'study-memory': true }, values: {} });
    const recall = vi.fn(() => Promise.resolve([ENTRY]));
    (window as unknown as { zcodeStudy: { recall: typeof recall } }).zcodeStudy = { recall };
    document.body.innerHTML = `
      <div data-markdown-preview="true" data-zp-study-path="/books/algorithms.md" data-zp-study-workspace="/ws">
        <div data-zp-study-memory="true" data-zp-study-for="/books/algorithms.md"></div>
      </div>`;
    const slot = document.querySelector<HTMLElement>('[data-zp-study-memory]')!;

    install(undefined);
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(recall).toHaveBeenCalledWith('/books/algorithms.md', '/ws');
    expect(slot.getAttribute('data-zp-study-state')).toBe('ready');
    expect(slot.textContent).toContain('研读记忆');
    expect(slot.textContent).toContain('1 条旧问答 · 1 条未解决');
    expect(slot.textContent).toContain('问：为什么这里要这样排序？');
    expect(slot.textContent).toContain('答：因为要保证稳定性。');
    expect(slot.textContent).toContain('章节：第一章 > 排序');
    expect(slot.querySelector('.zp-study-status.is-open')).not.toBeNull();

    globalThis.__zcodePatches!.apply({ flags: { 'study-memory': false }, values: {} });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(slot.textContent).toBe('');
    expect(slot.getAttribute('data-zp-study-state')).toBeNull();
  });
});
