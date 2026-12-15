import { fail } from '../../src/engine/errors.js';
import { resolveTargets } from '../../src/engine/session.js';
import {
  HOST,
  MAIN,
  PRELOAD,
  RENDERER_JS,
  type PatchContext,
  type PatchUnit,
  type UnitCatalogEntry,
} from '../../src/engine/unit.js';
import { TOOL_VERSION } from '../../src/version.js';

/** What every process and the settings page need to know about the units in this build. */
export function catalogOf(units: readonly PatchUnit[]): UnitCatalogEntry[] {
  return units.map((unit) => ({
    id: unit.id,
    title: unit.title,
    description: unit.description,
    defaultEnabled: unit.defaultEnabled,
    experimental: unit.experimental === true,
    settings: unit.settings ?? [],
  }));
}

/**
 * The runtime unit gives every other unit its on/off switch and carries the
 * settings bridge between the renderer and the main process. It has to come
 * first in the queue so its tail appends are installed ahead of the rest.
 */
export const runtime: PatchUnit = {
  id: 'runtime',
  title: { zh: '补丁运行时', en: 'Patch runtime' },
  description: {
    zh: '提供各补丁的运行期开关，以及设置页与主进程之间的设置通道。关闭后其余补丁回到各自的默认状态。',
    en: 'Provides the runtime switch of every patch and the settings channel between the settings page and the main process. When off, the other patches fall back to their defaults.',
  },
  targets: [MAIN, HOST, PRELOAD, RENDERER_JS],
  defaultEnabled: true,
  compat: ['4.2.0', '4.2.1'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const host = targets[HOST];
    const preload = targets[PRELOAD];
    const renderer = targets[RENDERER_JS];
    const missing = [main, host, preload, renderer].filter((entry) => entry === undefined);
    if (!main || !host || !preload || !renderer) {
      return fail(
        'target-missing',
        `runtime needs the main, host, preload and renderer bundles (${missing.length} missing)`,
      );
    }
    const data = { version: TOOL_VERSION, catalog: catalogOf(ctx.selected) };
    const createRequire = ctx.symbols(main).importedLocals('createRequire')[0];
    if (!createRequire) return fail('symbol-missing', 'the main bundle does not import createRequire');
    ctx.appendPayload(main, 'main', { host: { require: `${createRequire}(import.meta.url)` }, data });
    ctx.appendPayload(host, 'host', { data });
    if (/\b(?:const|let|var|function)\s+require\b/.test(ctx.text(preload))) {
      return fail('symbol-ambiguous', 'the preload bundle shadows require; the bridge cannot load electron');
    }
    ctx.appendPayload(preload, 'preload', { host: { electron: 'require("electron")' } });
    ctx.appendPayload(renderer, 'renderer', { data: {} });
  },
};
