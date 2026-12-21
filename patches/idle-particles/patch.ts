import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

/** Exactly one match: none is a missing anchor, several means the bundle's shape changed. */
function exactlyOne(text: string, pattern: RegExp, label: string): Located {
  const found = locate(text, pattern, label, 'one-or-more');
  if (found.length !== 1) {
    return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected 1`, {
      label,
      count: found.length,
      expected: 1,
    });
  }
  return found[0]!;
}

/**
 * Head of the composer particle canvas component: memo + a canvas ref + an
 * effect that takes a 2d context and asks for reduced motion. It is the only
 * component in the bundle with this head, so it pins the loop below to it.
 */
const PARTICLE_COMPONENT_HEAD =
  /var \w+=\(0,\w+\.memo\)\(function\(\{className:\w+,settled:\w+=!1\}\)\{let \w+=\(0,\w+\.useRef\)\(null\);return\(0,\w+\.useEffect\)\(\(\)=>\{let \w+=\w+\.current,\w+=\w+\?\.getContext\(`2d`,\{alpha:!0\}\);if\(!\w+\|\|!\w+\)return;let \w+=globalThis\.matchMedia\?\.\(`\(prefers-reduced-motion: reduce\)`\)\.matches/;

/** The frame gate of the loop: schedule the next frame, then skip frames that come too early. */
const PARTICLE_FRAME_GATE =
  /if\((?<frame>\w+)=window\.requestAnimationFrame\((?<render>\w+)\),(?<now>\w+)-(?<last>\w+)<(?<interval>\w+)\)return;/;

/** How far past the component head its frame loop may sit. */
const COMPONENT_REACH = 4096;

/**
 * The composer particle canvas stops drawing while the window is not visible
 * (minimized to the tray, on another workspace). Nothing else about the
 * animation changes, and it resumes on the first visible frame.
 */
export const idleParticles: PatchUnit = {
  id: 'idle-particles',
  title: { zh: '窗口隐藏时暂停粒子', en: 'Pause particles while hidden' },
  description: {
    zh: '输入区的粒子动画在窗口不可见（最小化到托盘、被切到后台）时不再绘制，回到可见后立即继续。可见时的动画与官方完全一致。',
    en: 'The particle animation of the composer stops drawing while the window is not visible (minimized to the tray, switched away) and continues on the first visible frame. While visible the animation is exactly the official one.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  apply(ctx: PatchContext): void {
    const renderer = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!renderer) return fail('target-missing', 'idle-particles needs the renderer bundle');
    const text = ctx.text(renderer);
    const head = exactlyOne(text, PARTICLE_COMPONENT_HEAD, 'particle canvas component head');
    const gate = exactlyOne(text, PARTICLE_FRAME_GATE, 'particle canvas frame gate');
    if (gate.start < head.end || gate.start > head.end + COMPONENT_REACH) {
      return fail(
        'anchor-missing',
        `the particle frame gate sits ${gate.start - head.end} bytes after its component head; expected 0..${COMPONENT_REACH}`,
      );
    }
    const { frame, render, now, last, interval } = gate.groups;
    ctx.replace(
      renderer,
      gate,
      `if(${frame}=window.requestAnimationFrame(${render}),(${ctx.flag()})&&document.visibilityState!==\`visible\`)return;if(${now}-${last}<${interval})return;`,
      'particle canvas frame gate',
    );
  },
};
