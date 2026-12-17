import type { AsarReader } from './asar/archive.js';
import type { FileEdits } from './edit.js';
import type { Located } from './locate.js';
import type { LocalizedText, SettingDef } from '../payload-kit/settings.js';
import type { Symbols } from './symbols.js';

/** Fixed injection points; every patch names the ones it touches. */
export type TargetId = 'main' | 'host' | 'preload' | 'rendererJs' | 'rendererCss' | 'cli';

export const MAIN: TargetId = 'main';
export const HOST: TargetId = 'host';
export const PRELOAD: TargetId = 'preload';
export const RENDERER_JS: TargetId = 'rendererJs';
export const RENDERER_CSS: TargetId = 'rendererCss';
/** The Node CLI bundle shipped beside the archive (`resources/glm/zcode.cjs`). */
export const CLI: TargetId = 'cli';
/** Manifest/entry path for the CLI bundle, relative to the resources directory. */
export const CLI_ENTRY = 'glm/zcode.cjs';

export type {
  LocalizedText,
  SettingDef,
  SettingKind,
  SettingOption,
  UnitCatalogEntry,
} from '../payload-kit/settings.js';

export interface PatchUnit {
  /** kebab-case; doubles as the marker suffix and the runtime flag name. */
  id: string;
  title: LocalizedText;
  description: LocalizedText;
  targets: TargetId[];
  /** On by default for patches that match what the previous tool shipped; new ideas start off. */
  defaultEnabled: boolean;
  experimental?: boolean;
  /** Units that must be built for this one to work; selection pulls them in automatically. */
  requires?: string[];
  /** Exact `version` fields of the client `package.json` inside the asar this unit was verified against. */
  compat: string[];
  /** Extra entries (beyond `targets`) this unit may rewrite, e.g. a vendor chunk. */
  optionalEntries?: RegExp[];
  settings?: SettingDef[];
  apply(ctx: PatchContext): void;
}

/** Everything a build knows about the machine and the client it patches for. */
export interface BuildInputs {
  /** `version` from the client's package.json inside the asar. */
  clientVersion: string;
  /** Resolved settings snapshot used for values that are baked in at build time. */
  buildSettings: Record<string, unknown>;
  /** Skill call counts for the picker's frequency ranking; read from the local session index. */
  skillUsage: Record<string, number>;
  /** Directory holding app.asar, for client resources that live outside the archive; absent in fixture builds. */
  resourcesDir?: string;
  /** Pristine text of the CLI bundle when the build includes CLI units; absent otherwise. */
  cliText?: string;
}

export interface PayloadArgs {
  /** Names the payload's `host` object exposes, mapped to JS expressions valid in the target file. */
  host?: Record<string, string>;
  /** Build-time data, embedded as a JSON literal. */
  data?: unknown;
}

/** What a patch may do. Every method records an intent; nothing is written until the build applies it. */
export interface PatchContext {
  readonly unit: PatchUnit;
  readonly archive: AsarReader;
  readonly inputs: BuildInputs;
  /** Every unit in this build, in queue order. */
  readonly selected: readonly PatchUnit[];
  /** Pristine text of an entry. */
  text(entry: string): string;
  symbols(entry: string): Symbols;
  /** Replace a located region; the unit's marker is appended automatically. */
  replace(entry: string, located: Located, replacement: string, label?: string): void;
  insertAfter(entry: string, located: Located, code: string, label?: string): void;
  insertBefore(entry: string, located: Located, code: string, label?: string): void;
  appendCode(entry: string, code: string): void;
  /** Append this unit's compiled payload `name`, wrapped so a throw cannot take the host module down. */
  appendPayload(entry: string, name: string, args?: PayloadArgs): void;
  /** Run this unit's compiled payload `name` at the top of the file, after shebang and directives. */
  prependPayload(entry: string, name: string, args?: PayloadArgs): void;
  /** Append CSS to the renderer stylesheet, guarded by this unit's runtime switch. */
  appendCss(css: string): void;
  /** The compiled payload expression, e.g. to inline it in a replacement. */
  payload(name: string): string;
  /** A JS expression for this unit's runtime switch that works with or without the runtime unit. */
  flag(): string;
  /** Find the single archive entry matching `path` (and containing `contains` when given). */
  findEntry(path: RegExp, contains?: string): string;
  edits(entry: string): FileEdits;
}
