import type { RuntimeState, UnitCatalogEntry } from './settings.js';

export type { RuntimeState };

export const OFF_ATTRIBUTE = 'data-zp-off';
export const ON_ATTRIBUTE = 'data-zp-on';
/** Fired on `window` with the new state whenever a switch or a setting value changes. */
export const CHANGE_EVENT = 'zp:change';

/**
 * `globalThis.__zcodePatches`: what every process knows about the units built
 * into this client. Present in the main process, the host process and the
 * renderer; absent when the runtime unit is not built in.
 */
export interface RuntimeApi extends RuntimeState {
  version: string;
  catalog: UnitCatalogEntry[];
  /** Replace switches and values, refresh the CSS attributes, notify listeners. */
  apply(state: RuntimeState): void;
  /** Call `listener` whenever switches or values change; returns the unsubscribe function. */
  subscribe(listener: (state: RuntimeState) => void): () => void;
  /** Read a secret by setting key. Only the main process provides this; elsewhere it is undefined. */
  secret?(key: string): string | undefined;
}

declare global {
  var __zcodePatches: RuntimeApi | undefined;
}

/**
 * Read a unit's switch. When no runtime is installed the default applies, so a
 * unit built on its own still behaves as declared.
 */
export function flag(id: string, fallback: boolean): boolean {
  const runtime = globalThis.__zcodePatches;
  if (!runtime || !Object.hasOwn(runtime.flags, id)) return fallback;
  return runtime.flags[id] === true;
}

/**
 * Read a setting value by its key. Values are already coerced against the
 * catalog when the runtime is present; `fallback` only applies when it is not,
 * so pass the setting's declared default.
 */
export function value(key: string, fallback: string): string;
export function value(key: string, fallback: number): number;
export function value(key: string, fallback: boolean): boolean;
export function value(key: string, fallback: string | number | boolean): string | number | boolean {
  const current = globalThis.__zcodePatches?.values;
  return current && Object.hasOwn(current, key) ? (current[key] as string | number | boolean) : fallback;
}

export function installRuntime(
  version: string,
  catalog: UnitCatalogEntry[],
  state: RuntimeState,
): RuntimeApi {
  const listeners = new Set<(state: RuntimeState) => void>();
  const runtime: RuntimeApi = {
    version,
    catalog,
    flags: {},
    values: {},
    apply(next) {
      runtime.flags = next.flags;
      runtime.values = next.values;
      reflectFlags(next.flags, catalog);
      for (const listener of listeners) listener(next);
      // Units that cannot be expressed in CSS (injected DOM, timers) listen for this.
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent(CHANGE_EVENT, { detail: { flags: next.flags, values: next.values } }),
        );
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  runtime.apply(state);
  globalThis.__zcodePatches = runtime;
  return runtime;
}

/** Which CSS units are off (for on-by-default units) and on (for off-by-default ones). */
export function reflectFlags(flags: Record<string, boolean>, catalog: readonly UnitCatalogEntry[]): void {
  const root = typeof document === 'undefined' ? undefined : document.documentElement;
  if (!root) return;
  const off: string[] = [];
  const on: string[] = [];
  for (const unit of catalog) {
    const enabled = flags[unit.id] ?? unit.defaultEnabled;
    if (!enabled && unit.defaultEnabled) off.push(unit.id);
    if (enabled && !unit.defaultEnabled) on.push(unit.id);
  }
  root.setAttribute(OFF_ATTRIBUTE, off.join(' '));
  root.setAttribute(ON_ATTRIBUTE, on.join(' '));
}
