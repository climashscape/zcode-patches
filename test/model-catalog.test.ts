import { describe, expect, it } from 'vitest';

import { buildModelCatalog } from '../src/payload-kit/model-catalog.js';

describe('buildModelCatalog', () => {
  it('collects enabled providers, ordered models and reasoning levels', () => {
    const catalog = buildModelCatalog({
      config: {
        providerOrder: ['p1', 'p2'],
        providerConfigRules: {
          providerRules: [
            {
              providerId: 'p1',
              providerName: 'Provider One',
              enabled: true,
              config: { modelOrder: ['m1', 'm2', 'm4', 'm5'], personalModelIds: ['m2', 'm3'] },
            },
            { providerId: 'p2', providerName: 'Provider Two', enabled: false, config: {} },
          ],
        },
        modelConfigRules: {
          providerModelRules: [
            {
              providerId: 'p1',
              modelId: 'm1',
              config: {
                enabled: true,
                optionSpecs: { reasoningLevel: { values: ['low', 'high'] } },
              },
            },
            { providerId: 'p1', modelId: 'm4', config: { enabled: false } },
            {
              providerId: 'account:plan',
              modelId: 'glm',
              config: { enabled: true, optionSpecs: { reasoningLevel: { values: ['max'] } } },
            },
          ],
          manualProviderModelRules: [
            { providerId: 'p1', modelId: 'm2', config: { enabled: true } },
            { providerId: 'p2', modelId: 'hidden', config: { enabled: true } },
          ],
        },
      },
    });
    expect(catalog).toEqual({
      providers: [
        {
          providerId: 'p1',
          providerName: 'Provider One',
          models: [
            { modelId: 'm1', reasoningLevels: ['low', 'high'] },
            { modelId: 'm2', reasoningLevels: [] },
            { modelId: 'm3', reasoningLevels: [] },
          ],
        },
      ],
    });
  });

  it('returns an empty catalog for malformed input', () => {
    expect(buildModelCatalog(null)).toEqual({ providers: [] });
    expect(buildModelCatalog({ config: { providerOrder: 'bad' } })).toEqual({ providers: [] });
  });
});
