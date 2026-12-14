export interface LocalizedText {
  zh: string;
  en: string;
}

export type SettingKind = 'toggle' | 'text' | 'secret' | 'number' | 'select' | 'textarea' | 'path';

export interface SettingOption {
  value: string;
  label: LocalizedText;
}

/** One user-facing knob. Secrets never reach the renderer; it only learns whether one is set. */
export interface SettingDef {
  key: string;
  kind: SettingKind;
  label: LocalizedText;
  description?: LocalizedText;
  placeholder?: string;
  default?: string | number | boolean;
  options?: SettingOption[];
  min?: number;
  max?: number;
}

/** What every process and the settings page need to know about the units that were built in. */
export interface UnitCatalogEntry {
  id: string;
  title: LocalizedText;
  description: LocalizedText;
  defaultEnabled: boolean;
  experimental: boolean;
  settings: SettingDef[];
}

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** `<dataDir>/zcode-patches/settings.json`: unit switches and plain values. */
export interface SettingsFile {
  version: 1;
  units: Record<string, boolean>;
  values: Record<string, JsonValue>;
}

/** `<dataDir>/zcode-patches/secrets.json`, mode 0600: tokens and cookies. */
export interface SecretsFile {
  version: 1;
  secrets: Record<string, string>;
}

export function emptySettings(): SettingsFile {
  return { version: 1, units: {}, values: {} };
}

export function emptySecrets(): SecretsFile {
  return { version: 1, secrets: {} };
}

/** Never throws: a damaged file degrades to defaults and reports what was wrong. */
export function parseSettings(text: string): { file: SettingsFile; problems: string[] } {
  const problems: string[] = [];
  const file = emptySettings();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { file, problems: [`settings.json is not valid JSON: ${(error as Error).message}`] };
  }
  if (!isRecord(parsed)) return { file, problems: ['settings.json is not an object'] };
  for (const [id, enabled] of Object.entries(isRecord(parsed.units) ? parsed.units : {})) {
    if (typeof enabled === 'boolean') file.units[id] = enabled;
    else problems.push(`units.${id} is not a boolean; ignored`);
  }
  for (const [key, value] of Object.entries(isRecord(parsed.values) ? parsed.values : {})) {
    file.values[key] = value as JsonValue;
  }
  return { file, problems };
}

export function parseSecrets(text: string): { file: SecretsFile; problems: string[] } {
  const problems: string[] = [];
  const file = emptySecrets();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { file, problems: [`secrets.json is not valid JSON: ${(error as Error).message}`] };
  }
  if (!isRecord(parsed)) return { file, problems: ['secrets.json is not an object'] };
  for (const [key, value] of Object.entries(isRecord(parsed.secrets) ? parsed.secrets : {})) {
    if (typeof value === 'string' && value) file.secrets[key] = value;
    else problems.push(`secrets.${key} is not a non-empty string; ignored`);
  }
  return { file, problems };
}

/** Runtime switch per unit: the stored value, else the unit's default. */
export function computeFlags(
  units: Record<string, boolean>,
  catalog: readonly UnitCatalogEntry[],
): Record<string, boolean> {
  const flags: Record<string, boolean> = {};
  for (const unit of catalog) flags[unit.id] = units[unit.id] ?? unit.defaultEnabled;
  return flags;
}

/** Switches and setting values every process runs with. */
export interface RuntimeState {
  flags: Record<string, boolean>;
  values: Record<string, JsonValue>;
}

/**
 * Resolve the stored files against the catalog: each unit switch and each plain
 * setting falls back to its declared default and is coerced to its declared
 * type, so payloads never see a missing, stale or mistyped value. Secrets are
 * left out on purpose.
 */
export function computeState(
  units: Record<string, boolean>,
  stored: Record<string, JsonValue>,
  catalog: readonly UnitCatalogEntry[],
): RuntimeState {
  const state: RuntimeState = { flags: computeFlags(units, catalog), values: {} };
  for (const unit of catalog) {
    for (const setting of unit.settings) {
      if (setting.kind === 'secret') continue;
      const resolved = coerceValue(setting, stored[setting.key]);
      state.values[setting.key] = resolved === undefined ? null : resolved;
    }
  }
  return state;
}

/** Every setting definition in the catalog, keyed by setting key. */
export function settingIndex(catalog: readonly UnitCatalogEntry[]): Map<string, SettingDef> {
  const index = new Map<string, SettingDef>();
  for (const unit of catalog) {
    for (const setting of unit.settings) index.set(setting.key, setting);
  }
  return index;
}

export function isSecret(setting: SettingDef): boolean {
  return setting.kind === 'secret';
}

/** Coerce a stored value to the declared type, falling back to the default when it does not fit. */
export function coerceValue(setting: SettingDef, raw: unknown): string | number | boolean | undefined {
  switch (setting.kind) {
    case 'toggle':
      return typeof raw === 'boolean' ? raw : typeof setting.default === 'boolean' ? setting.default : false;
    case 'number': {
      const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value)) return typeof setting.default === 'number' ? setting.default : undefined;
      if (setting.min !== undefined && value < setting.min) return setting.min;
      if (setting.max !== undefined && value > setting.max) return setting.max;
      return value;
    }
    case 'select': {
      const value = typeof raw === 'string' ? raw : undefined;
      return setting.options?.some((option) => option.value === value)
        ? value
        : typeof setting.default === 'string'
          ? setting.default
          : setting.options?.[0]?.value;
    }
    default:
      return typeof raw === 'string' ? raw : typeof setting.default === 'string' ? setting.default : '';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
