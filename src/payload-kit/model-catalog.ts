export interface ModelCatalogModel {
  modelId: string;
  reasoningLevels: string[];
}

export interface ModelCatalogProvider {
  providerId: string;
  providerName?: string;
  models: ModelCatalogModel[];
}

export interface ModelCatalog {
  providers: ModelCatalogProvider[];
}

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const output: string[] = [];
  for (const item of value) {
    const text = stringValue(item);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    output.push(text);
  }
  return output;
}

interface ProviderRule {
  providerName?: string;
  enabled?: boolean;
  modelOrder: string[];
  personalModelIds: string[];
}

interface ModelRule {
  enabled?: boolean;
  reasoningLevels: string[];
}

function providerRules(config: RecordValue): Map<string, ProviderRule> {
  const map = new Map<string, ProviderRule>();
  const raw = isRecord(config.providerConfigRules) ? config.providerConfigRules.providerRules : undefined;
  if (!Array.isArray(raw)) return map;
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const providerId = stringValue(item.providerId);
    if (!providerId) continue;
    const settings = isRecord(item.config) ? item.config : {};
    map.set(providerId, {
      ...(stringValue(item.providerName) ? { providerName: stringValue(item.providerName) } : {}),
      ...(typeof item.enabled === 'boolean' ? { enabled: item.enabled } : {}),
      modelOrder: stringList(settings.modelOrder),
      personalModelIds: stringList(settings.personalModelIds),
    });
  }
  return map;
}

function modelRules(config: RecordValue): Map<string, Map<string, ModelRule>> {
  const map = new Map<string, Map<string, ModelRule>>();
  const container = isRecord(config.modelConfigRules) ? config.modelConfigRules : {};
  const lists = [container.providerModelRules, container.manualProviderModelRules];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isRecord(item)) continue;
      const providerId = stringValue(item.providerId);
      const modelId = stringValue(item.modelId);
      if (!providerId || !modelId) continue;
      const settings = isRecord(item.config) ? item.config : {};
      const optionSpecs = isRecord(settings.optionSpecs) ? settings.optionSpecs : {};
      const reasoning = isRecord(optionSpecs.reasoningLevel) ? optionSpecs.reasoningLevel : {};
      const levels = stringList(reasoning.values);
      let provider = map.get(providerId);
      if (!provider) {
        provider = new Map();
        map.set(providerId, provider);
      }
      const previous = provider.get(modelId);
      provider.set(modelId, {
        ...(typeof settings.enabled === 'boolean'
          ? { enabled: settings.enabled }
          : previous?.enabled !== undefined
            ? { enabled: previous.enabled }
            : {}),
        reasoningLevels: levels.length > 0 ? levels : (previous?.reasoningLevels ?? []),
      });
    }
  }
  return map;
}

/**
 * Derive the selectable provider/model list from ZCode's provider_config.json.
 * Only enabled providers from providerRules appear. A model appears only when
 * its model rule is not disabled (or the provider's personalModelIds lists it
 * without a rule); entries that merely sit in modelOrder stay hidden.
 */
export function buildModelCatalog(raw: unknown): ModelCatalog {
  const root = isRecord(raw) ? (isRecord(raw.config) ? raw.config : raw) : {};
  const providerOrder = stringList(root.providerOrder);
  const providersByRule = providerRules(root);
  const rulesByProvider = modelRules(root);
  const order = [...providerOrder];
  for (const providerId of providersByRule.keys()) {
    if (!order.includes(providerId)) order.push(providerId);
  }

  const providers: ModelCatalogProvider[] = [];
  for (const providerId of order) {
    const rule = providersByRule.get(providerId);
    if (!rule || rule.enabled === false) continue;
    const modelRulesForProvider = rulesByProvider.get(providerId) ?? new Map<string, ModelRule>();
    const personal = new Set(rule.personalModelIds);
    const modelIds: string[] = [];
    const addModel = (modelId: string): void => {
      if (!modelId || modelIds.includes(modelId)) return;
      const modelRule = modelRulesForProvider.get(modelId);
      if (modelRule ? modelRule.enabled === false : !personal.has(modelId)) return;
      modelIds.push(modelId);
    };
    for (const modelId of rule.modelOrder) addModel(modelId);
    for (const modelId of rule.personalModelIds) addModel(modelId);
    for (const modelId of modelRulesForProvider.keys()) addModel(modelId);
    if (modelIds.length === 0) continue;
    providers.push({
      providerId,
      ...(rule.providerName ? { providerName: rule.providerName } : {}),
      models: modelIds.map((modelId) => ({
        modelId,
        reasoningLevels: modelRulesForProvider.get(modelId)?.reasoningLevels ?? [],
      })),
    });
  }
  return { providers };
}
