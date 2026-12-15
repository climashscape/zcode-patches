import { fail } from '../../src/engine/errors.js';
import { type Located, locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { jsString } from '../../src/engine/symbols.js';
import { MAIN, type PatchContext, type PatchUnit, type SettingDef } from '../../src/engine/unit.js';

import { buildIcon } from './icon.js';

const ID = 'icon-fill';
const STRENGTH = `${ID}.strength`;
const TRAY = `${ID}.tray`;

/**
 * Every packaged icon path in the main bundle. `icon_windows.png` is left out:
 * this patch runs on Linux and has no Windows glyph to derive a cache file
 * from. The five remaining calls are the about dialog, the tray resolver, the
 * CUA drag icon, and the two module-level window/desktop-entry constants.
 */
const PACKAGED_ICON = /(?<join>[\w$]+)\(process\.resourcesPath,"(?<name>icon(?!_windows)[^"]*\.png)"\)/;

/** The tray resolver: the only function returning a platform ternary whose first branch is the Linux icon. */
const TRAY_HEAD =
  /function (?<fn>[\w$]+)\((?<platform>[\w$]+)=process\.platform\)\{return \k<platform>==="linux"\?/;

const SETTINGS: SettingDef[] = [
  {
    key: STRENGTH,
    kind: 'number',
    label: { zh: '满格强度', en: 'Fill strength' },
    description: {
      zh: '字形铺满画布的程度，1 为完全满格；更低的值保留更多原有透明边距。构建时读取，改动后需重新构建。',
      en: 'How far the glyph is scaled toward the canvas edge; 1 fills it completely and lower values keep more of the original margin. Read at build time, so a change needs a rebuild.',
    },
    default: 1,
    min: 0.5,
    max: 1,
  },
  {
    key: TRAY,
    kind: 'toggle',
    label: { zh: '托盘图标满格化', en: 'Fill tray icon' },
    description: {
      zh: '是否让 Linux 托盘图标也使用满格图；关闭后托盘继续使用官方 icon.png。',
      en: 'Whether the Linux tray icon also uses the full-frame image; when off, the tray keeps the official icon.png.',
    },
    default: true,
  },
];

/**
 * The Linux panel scales the whole bitmap into its tray slot, so the
 * transparent margin in the official icon makes it look smaller than its
 * neighbours. The patch derives a full-frame variant at build time, writes it
 * to the tool's cache on startup, and points every packaged icon lookup at it.
 * A missing cache file (or no generated icon at all, as in fixture builds)
 * leaves the official path untouched.
 */
export const iconFill: PatchUnit = {
  id: ID,
  title: { zh: '应用图标满格化', en: 'Full-frame application icon' },
  description: {
    zh: '托盘、窗口、关于页与桌面集成所用的应用图标裁掉透明边距，让字形铺满画布。生成图放在工具缓存目录，不改动 /opt 下的官方资源。',
    en: 'Trims the transparent margin from the application icon used by the tray, windows, the about dialog and desktop integration so the glyph fills the canvas. The generated image lives in the tool cache; files under /opt are left alone.',
  },
  targets: [MAIN],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: SETTINGS,
  apply(ctx: PatchContext): void {
    const main = resolveTargets(ctx.archive)[MAIN];
    if (!main) return fail('target-missing', `${ID} needs the main bundle`);
    const text = ctx.text(main);
    const calls = locate(text, PACKAGED_ICON, 'packaged icon path', 'one-or-more');
    if (calls.length !== 5) {
      return fail('anchor-count', `anchor packaged icon path matched ${calls.length} times, expected 5`, {
        label: 'packaged icon path',
        count: calls.length,
        expected: 5,
      });
    }
    const tray = locate(text, TRAY_HEAD, 'tray icon resolver', 1)[0]!;
    const trayCall = inWindow(calls, tray, text);
    if (!trayCall) {
      return fail('anchor-mismatch', `${ID}: the tray resolver has no packaged icon path`, {
        tray: tray.groups.fn,
      });
    }
    const strength = readStrength(ctx.inputs.buildSettings[STRENGTH]);
    const icon = buildIcon(ctx.inputs.resourcesDir, strength);
    const requireName = icon ? ctx.symbols(main).importedLocals('createRequire')[0] : undefined;
    if (icon && !requireName) {
      return fail('symbol-missing', `${ID}: the main bundle does not import createRequire`);
    }
    for (const call of calls) {
      const original = call.text;
      const replacement = icon
        ? cachedPath(original, requireName!, icon.file, call === trayCall)
        : gatedOriginal(original, call === trayCall);
      ctx.replace(main, call, replacement, call === trayCall ? 'tray icon path' : 'icon path');
    }
    if (icon) {
      ctx.appendPayload(main, 'cache', {
        host: { require: `${requireName}(import.meta.url)` },
        data: { file: icon.file, png: icon.base64 },
      });
    }
  },
};

/** The first icon path that lies between the tray function head and the next function. */
function inWindow(calls: Located[], tray: Located, text: string): Located | undefined {
  const next = text.indexOf('function ', tray.end);
  const end = next < 0 ? text.length : next;
  return calls.find((call) => call.start >= tray.end && call.end <= end);
}

function readStrength(raw: unknown): number {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : 1;
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0.5, value));
}

/** The unit's switch and (at the tray call) its tray setting, both defaulting to on. */
function switchExpression(tray: boolean): string {
  const unit = `globalThis.__zcodePatches?.flags?.[${jsString(ID)}]!==false`;
  if (!tray) return unit;
  return `${unit}&&globalThis.__zcodePatches?.values?.[${jsString(TRAY)}]!==false`;
}

/**
 * A self-contained expression: the main bundle is ESM, so the cache path is
 * built through the same `createRequire` import the bundle already has. The
 * module-level constants are evaluated before the tail payload runs, so on the
 * first launch after a rebuild the file may be absent and the official path is
 * used; the next launch picks the generated icon up.
 */
function cachedPath(original: string, requireName: string, file: string, tray: boolean): string {
  return (
    `(${switchExpression(tray)}?(function(){try{` +
    `const R=${requireName}(import.meta.url),p=R("node:path"),o=R("node:os"),s=R("node:fs");` +
    `const d=process.env.ZCODE_PATCHES_HOME?.trim()||p.join(process.env.XDG_CACHE_HOME?.trim()||p.join(o.homedir(),".cache"),"zcode-patches");` +
    `const f=p.join(d,"icon-fill",${jsString(file)});return s.existsSync(f)?f:${original}` +
    `}catch(error){return ${original}}})():${original})`
  );
}

/** No generated icon (fixture build): same switch, official path unchanged. */
function gatedOriginal(original: string, tray: boolean): string {
  return `(${switchExpression(tray)}?${original}:${original})`;
}
