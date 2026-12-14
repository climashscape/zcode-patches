import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RuntimeApi } from '../../src/payload-kit/flags.js';
import { buildFixture, clientFixture, RENDERER_JS, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { idleParticles } from './patch.js';

const MARKER = 'zcode-patches:idle-particles';
const PATCHED_GATE =
  'if(a=window.requestAnimationFrame(g),(globalThis.__zcodePatches?.flags?.["idle-particles"]!==false)&&document.visibilityState!==`visible`)return;if(now-c<B2t)return;';

const HEAD = [
  'var Y2t=(0,Q.memo)(function({className:e,settled:t=!1}){',
  'let n=(0,Q.useRef)(null);',
  'return(0,Q.useEffect)(()=>{let r=n.current,o=r?.getContext(`2d`,{alpha:!0});if(!r||!o)return;',
  'let i=globalThis.matchMedia?.(`(prefers-reduced-motion: reduce)`).matches,a=0,c=0,',
  // The bundle is minified, so the head the anchor expects is one unbroken stretch of text.
].join('');

const GATE =
  'g=now=>{if(a=window.requestAnimationFrame(g),now-c<B2t)return;c=now;o.clearRect(0,0,1,1);draws.push(now)};';

const AROUND = ['const B2t=1e3/30;', 'const draws=[];', 'export{Q,Y2t,draws};'];

const PRELUDE =
  'var Q={memo:f=>f,useRef:()=>({current:document.querySelector("canvas")}),useEffect:f=>{Q.effect=f}};';

/**
 * The particle canvas component with the same head and frame gate as the bundle,
 * minus the pixels: every frame that passes the gate records its timestamp.
 * `gap` is padding inserted between the head and the gate; `withGate` drops the gate.
 */
function component(options: { gap?: string; withGate?: boolean } = {}): string {
  // The bundle is minified, so the head the anchor expects is one unbroken stretch of text.
  const lines = [...AROUND.slice(0, 2), PRELUDE, HEAD, options.gap ?? ''];
  if (options.withGate !== false) lines.push(GATE);
  lines.push('a=window.requestAnimationFrame(g)}),null});', AROUND[2]!, '');
  return lines.join('\n');
}

interface Mounted {
  draws: number[];
  frame(now: number): void;
  setVisible(visible: boolean): void;
}

let mounts = 0;

/** Mount the component on a fake page whose visibility the test controls. */
async function mount(text: string, visible: boolean): Promise<Mounted> {
  let pending: ((now: number) => void) | undefined;
  const document = {
    visibilityState: visible ? 'visible' : 'hidden',
    querySelector: () => ({ getContext: () => ({ clearRect: () => undefined }) }),
  };
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', {
    requestAnimationFrame: (callback: (now: number) => void) => void (pending = callback),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  // Same text would be the same module URL and hand back the previous test's state.
  const source = `${text}\n// mount ${mounts++}\n`;
  const module = (await import(
    `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`
  )) as {
    Q: { effect: () => void };
    // The memo wrapper hands back the component itself; rendering it registers the effect.
    Y2t: (props: { className: string }) => void;
    draws: number[];
  };
  module.Y2t({ className: 'particles' });
  module.Q.effect();
  return {
    draws: module.draws,
    // 100ms per call clears the 33ms frame interval, so every call is a drawn frame.
    frame: (now) => pending!(now),
    setVisible: (next) => void (document.visibilityState = next ? 'visible' : 'hidden'),
  };
}

function setFlags(flags: Record<string, boolean>): void {
  globalThis.__zcodePatches = {
    version: 'test',
    catalog: [],
    flags,
    values: {},
    apply: () => undefined,
    subscribe: () => () => undefined,
  } satisfies RuntimeApi;
}

function fixture(renderer: string): ReturnType<typeof clientFixture> {
  return withFile(clientFixture(), RENDERER_JS, renderer);
}

describe('idle-particles build', () => {
  it('rewrites the frame gate once, inside the particle component', async () => {
    const build = await buildFixture(
      [runtime, idleParticles],
      { only: ['idle-particles'] },
      fixture(component()),
    );
    const text = build.files.get(RENDERER_JS)!;
    expect(text.split(MARKER).length - 1).toBe(1);
    expect(text).toContain(`${PATCHED_GATE}/*${MARKER}*/`);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'idle-particles']);
    expect(build.manifest.units[1]!.markers).toEqual({ [RENDERER_JS]: 1 });
  });

  it('stops on a duplicated or absent component and on a missing renderer bundle', async () => {
    const copy = component()
      .replace(/Y2t/g, 'Z2t')
      .replace(/export\{.*\};/, '');
    await expect(
      buildFixture([runtime, idleParticles], {}, fixture(`${component()}${copy}`)),
    ).rejects.toMatchObject({ code: 'anchor-count' });
    await expect(
      buildFixture([runtime, idleParticles], {}, fixture('const untouched=1;\n')),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    const files = clientFixture().filter((file) => file.path !== RENDERER_JS);
    await expect(buildFixture([runtime, idleParticles], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });

  it('stops when the frame gate is missing or does not sit right behind the component head', async () => {
    const loose = `/*${'x'.repeat(5000)}*/`;
    await expect(
      buildFixture([runtime, idleParticles], {}, fixture(component({ withGate: false }))),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    await expect(
      buildFixture([runtime, idleParticles], {}, fixture(component({ gap: loose }))),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    const stray =
      'var e={width:1},c=-B2t,a=0,g=now=>{if(a=window.requestAnimationFrame(g),now-c<B2t)return;c=now};';
    await expect(
      buildFixture([runtime, idleParticles], {}, fixture(`${stray}\n${component({ withGate: false })}`)),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
  });
});

describe('idle-particles behavior', () => {
  afterEach(() => {
    globalThis.__zcodePatches = undefined;
    vi.unstubAllGlobals();
  });

  it('draws while visible and skips drawing while the window is hidden', async () => {
    const build = await buildFixture(
      [runtime, idleParticles],
      { only: ['idle-particles'] },
      fixture(component()),
    );
    const page = await mount(build.files.get(RENDERER_JS)!, true);
    page.frame(100);
    page.frame(200);
    expect(page.draws).toEqual([100, 200]);
    page.setVisible(false);
    page.frame(300);
    page.frame(400);
    expect(page.draws).toEqual([100, 200]);
    page.setVisible(true);
    page.frame(500);
    expect(page.draws).toEqual([100, 200, 500]);
  });

  it('keeps the official loop, hidden or not, once the unit is switched off', async () => {
    const build = await buildFixture(
      [runtime, idleParticles],
      { only: ['idle-particles'] },
      fixture(component()),
    );
    setFlags({ 'idle-particles': false });
    const page = await mount(build.files.get(RENDERER_JS)!, false);
    page.frame(100);
    page.frame(200);
    expect(page.draws).toEqual([100, 200]);
    // The gate reads the switch on every frame, so switching back on needs no reload.
    setFlags({ 'idle-particles': true });
    page.frame(300);
    expect(page.draws).toEqual([100, 200]);
  });

  it('pauses while hidden when no runtime object exists in the page', async () => {
    const build = await buildFixture(
      [runtime, idleParticles],
      { only: ['idle-particles'] },
      fixture(component()),
    );
    const page = await mount(build.files.get(RENDERER_JS)!, false);
    page.frame(100);
    expect(page.draws).toEqual([]);
  });
});
