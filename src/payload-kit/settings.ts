export interface LocalizedText {
  zh: string;
  en: string;
}

export type SettingKind = 'toggle' | 'text' | 'secret' | 'number' | 'select' | 'textarea' | 'path';

export type SettingOptionsFrom = 'model-provider' | 'model' | 'reasoning-level';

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
  /** When set, a select is filled from the model catalog instead of static `options`. */
  optionsFrom?: SettingOptionsFrom;
  /** Setting keys whose values determine this setting's dynamic options and reset dependents. */
  dependsOn?: string[];
  /** Label of the empty choice on a dynamic select. */
  emptyLabel?: LocalizedText;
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

import { migrateSchema, SchemaTooNewError, type SchemaMigration } from './schema.js';

export const SETTINGS_SCHEMA_VERSION = 1 as const;
export const SECRETS_SCHEMA_VERSION = 1 as const;

/** `<dataDir>/zcode-patches/settings.json`: unit switches and plain values. */
export interface SettingsFile {
  schemaVersion: typeof SETTINGS_SCHEMA_VERSION;
  units: Record<string, boolean>;
  values: Record<string, JsonValue>;
}

/** `<dataDir>/zcode-patches/secrets.json`, mode 0600: tokens and cookies. */
export interface SecretsFile {
  schemaVersion: typeof SECRETS_SCHEMA_VERSION;
  secrets: Record<string, string>;
}

/** Future settings migrations keyed by the schema version they read; schema N maps to N + 1. */
export const SETTINGS_MIGRATIONS: Record<number, SchemaMigration> = {};
export const SECRETS_MIGRATIONS: Record<number, SchemaMigration> = {};

export function emptySettings(): SettingsFile {
  return { schemaVersion: SETTINGS_SCHEMA_VERSION, units: {}, values: {} };
}

export function emptySecrets(): SecretsFile {
  return { schemaVersion: SECRETS_SCHEMA_VERSION, secrets: {} };
}

export interface ParsedSettings {
  file: SettingsFile;
  problems: string[];
  schemaVersion: number;
  migratedFrom?: number;
}

export interface ParsedSecrets {
  file: SecretsFile;
  problems: string[];
  schemaVersion: number;
  migratedFrom?: number;
}

/** Never throws for damaged JSON; a newer schema throws SchemaTooNewError so writes fail closed. */
export function parseSettings(text: string): ParsedSettings {
  const problems: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      file: emptySettings(),
      problems: [`settings.json is not valid JSON: ${(error as Error).message}`],
      schemaVersion: SETTINGS_SCHEMA_VERSION,
    };
  }
  let migrated: { value: Record<string, unknown>; from: number };
  try {
    migrated = migrateSchema<Record<string, unknown>>(
      parsed,
      'settings.json',
      SETTINGS_SCHEMA_VERSION,
      SETTINGS_MIGRATIONS,
    );
  } catch (error) {
    if (error instanceof SchemaTooNewError) throw error;
    return {
      file: emptySettings(),
      problems: [`settings.json: ${(error as Error).message}`],
      schemaVersion: SETTINGS_SCHEMA_VERSION,
    };
  }
  const file = emptySettings();
  for (const [id, enabled] of Object.entries(isRecord(migrated.value.units) ? migrated.value.units : {})) {
    if (typeof enabled === 'boolean') file.units[id] = enabled;
    else problems.push(`units.${id} is not a boolean; ignored`);
  }
  for (const [key, value] of Object.entries(isRecord(migrated.value.values) ? migrated.value.values : {})) {
    file.values[key] = value as JsonValue;
  }
  return {
    file,
    problems,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    ...(migrated.from < SETTINGS_SCHEMA_VERSION ? { migratedFrom: migrated.from } : {}),
  };
}

/** Never throws for damaged JSON; a newer schema throws SchemaTooNewError so writes fail closed. */
export function parseSecrets(text: string): ParsedSecrets {
  const problems: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      file: emptySecrets(),
      problems: [`secrets.json is not valid JSON: ${(error as Error).message}`],
      schemaVersion: SECRETS_SCHEMA_VERSION,
    };
  }
  let migrated: { value: Record<string, unknown>; from: number };
  try {
    migrated = migrateSchema<Record<string, unknown>>(
      parsed,
      'secrets.json',
      SECRETS_SCHEMA_VERSION,
      SECRETS_MIGRATIONS,
    );
  } catch (error) {
    if (error instanceof SchemaTooNewError) throw error;
    return {
      file: emptySecrets(),
      problems: [`secrets.json: ${(error as Error).message}`],
      schemaVersion: SECRETS_SCHEMA_VERSION,
    };
  }
  const file = emptySecrets();
  for (const [key, value] of Object.entries(isRecord(migrated.value.secrets) ? migrated.value.secrets : {})) {
    if (typeof value === 'string' && value) file.secrets[key] = value;
    else problems.push(`secrets.${key} is not a non-empty string; ignored`);
  }
  return {
    file,
    problems,
    schemaVersion: SECRETS_SCHEMA_VERSION,
    ...(migrated.from < SECRETS_SCHEMA_VERSION ? { migratedFrom: migrated.from } : {}),
  };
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
      if (setting.optionsFrom) {
        return value !== undefined ? value : typeof setting.default === 'string' ? setting.default : '';
      }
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
