import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { computeCompatMatrix, defaultClosure } from '../src/engine/compat.js';
import type { PatchUnit } from '../src/engine/unit.js';
import { TOOL_VERSION } from '../src/version.js';
import { QUEUE } from '../patches/queue.js';

function unit(id: string, extra: Partial<PatchUnit> = {}): PatchUnit {
  return {
    id,
    title: { zh: id, en: id },
    description: { zh: id, en: id },
    targets: ['main'],
    defaultEnabled: true,
    compat: ['4.2.0'],
    apply: () => undefined,
    ...extra,
  };
}

describe('compatibility matrix', () => {
  it('computes client rows from default closure and optional units', () => {
    const queue = [
      unit('runtime', { requires: ['helper'], compat: ['4.2.0', '4.2.1'] }),
      unit('helper', { defaultEnabled: false, compat: ['4.2.0', '4.2.1'] }),
      unit('new-core', { compat: ['4.2.1'] }),
      unit('experimental', { defaultEnabled: false, compat: ['4.2.1'] }),
    ];
    expect(defaultClosure(queue).map((item) => item.id)).toEqual(['runtime', 'helper', 'new-core']);
    const matrix = computeCompatMatrix(queue, '0.2.0');
    expect(matrix.schemaVersion).toBe(1);
    expect(matrix.supportedClients).toEqual(['4.2.1']);
    expect(matrix.clients['4.2.0']).toEqual({
      supported: false,
      defaultUnits: ['runtime', 'helper'],
      missingDefaultUnits: ['new-core'],
      optionalUnits: [],
    });
    expect(matrix.clients['4.2.1']).toEqual({
      supported: true,
      defaultUnits: ['runtime', 'helper', 'new-core'],
      missingDefaultUnits: [],
      optionalUnits: ['experimental'],
    });
  });

  it('matches the compatibility declared in both READMEs', () => {
    const matrix = computeCompatMatrix(QUEUE, TOOL_VERSION);
    expect(matrix.toolVersion).toBe(TOOL_VERSION);
    expect(matrix.supportedClients.length).toBeGreaterThan(0);
    for (const client of matrix.supportedClients) {
      expect(matrix.clients[client]?.supported).toBe(true);
      expect(matrix.clients[client]?.missingDefaultUnits).toEqual([]);
    }
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const readmeCn = readFileSync(new URL('../README_CN.md', import.meta.url), 'utf8');
    const en = /Default-enabled units support ZCode `([^`]+)`/.exec(readme)?.[1];
    const zh = /默认启用单元支持 ZCode `([^`]+)`/.exec(readmeCn)?.[1];
    expect(en?.split(/,\s*/)).toEqual(matrix.supportedClients);
    expect(zh?.split(/,\s*/)).toEqual(matrix.supportedClients);
  });
});
