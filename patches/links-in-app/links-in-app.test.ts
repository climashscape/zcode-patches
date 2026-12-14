import { afterEach, describe, expect, it } from 'vitest';

import type { RuntimeApi } from '../../src/payload-kit/flags.js';
import { buildFixture, clientFixture, RENDERER_JS, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { linksInApp } from './patch.js';

const MARKER = 'zcode-patches:links-in-app';

/** The link target helper as the bundle ships it, plus the bundler's name tag. */
const FIXTURE = [
  'const tag=(fn,name)=>fn;',
  'const WYt=()=>false;',
  'function GYt(e){return e.forceExternal?`external-browser`:e.forceInApp||WYt(e.href)?`app-browser`:`external-browser`}',
  'tag(GYt,"resolveMessageLinkOpenTarget");',
  'export{GYt as resolveMessageLinkOpenTarget};',
  '',
].join('\n');

type Resolve = (input: { href: string; forceExternal?: boolean; forceInApp?: boolean }) => string;

async function load(text: string): Promise<Resolve> {
  const module = (await import(
    `data:text/javascript;base64,${Buffer.from(text, 'utf8').toString('base64')}`
  )) as {
    resolveMessageLinkOpenTarget: Resolve;
  };
  return module.resolveMessageLinkOpenTarget;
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

describe('links-in-app build', () => {
  it('rewrites the link target once and leaves the rest of the bundle alone', async () => {
    const build = await buildFixture([runtime, linksInApp], { only: ['links-in-app'] }, fixture());
    const text = build.files.get(RENDERER_JS)!;
    expect(count(text, MARKER)).toBe(1);
    expect(text).toContain('function GYt(e){return e.forceExternal?`external-browser`:');
    expect(text).toContain(
      '(globalThis.__zcodePatches?.flags?.["links-in-app"]!==false&&/^https?:/i.test(e.href))?`app-browser`:e.forceInApp||WYt(e.href)?`app-browser`:`external-browser`}',
    );
    // Only the renderer carries this unit; the other entries belong to the runtime it requires.
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'links-in-app']);
    expect(build.manifest.units[1]!.markers).toEqual({ [RENDERER_JS]: 1 });
  });

  it('stops when the anchor matches more than once, not at all, or the bundle is missing', async () => {
    const copy = FIXTURE.replace(/GYt/g, 'HYt')
      .replace(/WYt/g, 'VYt')
      .replace(/export\{.*\};/, '');
    await expect(buildFixture([runtime, linksInApp], {}, fixture(`${FIXTURE}${copy}`))).rejects.toMatchObject(
      { code: 'anchor-count' },
    );
    await expect(
      buildFixture([runtime, linksInApp], {}, fixture('const untouched=1;\n')),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    const files = clientFixture().filter((file) => file.path !== RENDERER_JS);
    await expect(buildFixture([runtime, linksInApp], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });
});

describe('links-in-app behavior', () => {
  afterEach(() => {
    globalThis.__zcodePatches = undefined;
  });

  it('opens public links in the app while explicit choices still win', async () => {
    const build = await buildFixture([runtime, linksInApp], { only: ['links-in-app'] }, fixture());
    const resolve = await load(build.files.get(RENDERER_JS)!);
    expect(resolve({ href: 'https://example.com/doc' })).toBe('app-browser');
    expect(resolve({ href: 'http://example.com/doc' })).toBe('app-browser');
    expect(resolve({ href: 'mailto:someone@example.com' })).toBe('external-browser');
    expect(resolve({ href: 'tel:+123456' })).toBe('external-browser');
    expect(resolve({ href: 'myapp://open' })).toBe('external-browser');
    expect(resolve({ href: 'https://example.com/doc', forceExternal: true })).toBe('external-browser');
    expect(resolve({ href: 'https://example.com/doc', forceInApp: true })).toBe('app-browser');
    expect(resolve({ href: 'mailto:someone@example.com', forceInApp: true })).toBe('app-browser');
  });

  it('returns to the official heuristic once the unit is switched off', async () => {
    const build = await buildFixture([runtime, linksInApp], { only: ['links-in-app'] }, fixture());
    const resolve = await load(build.files.get(RENDERER_JS)!);
    setFlags({ 'links-in-app': false });
    expect(resolve({ href: 'https://example.com/doc' })).toBe('external-browser');
    expect(resolve({ href: 'https://example.com/doc', forceInApp: true })).toBe('app-browser');
    setFlags({ 'links-in-app': true });
    expect(resolve({ href: 'https://example.com/doc' })).toBe('app-browser');
  });

  it('stays in app when no runtime object exists in the page', async () => {
    const build = await buildFixture([runtime, linksInApp], { only: ['links-in-app'] }, fixture());
    const resolve = await load(build.files.get(RENDERER_JS)!);
    expect(globalThis.__zcodePatches).toBeUndefined();
    expect(resolve({ href: 'https://example.com/doc' })).toBe('app-browser');
    expect(resolve({ href: 'mailto:someone@example.com' })).toBe('external-browser');
  });
});

function fixture(renderer: string = FIXTURE): ReturnType<typeof clientFixture> {
  return withFile(clientFixture(), RENDERER_JS, renderer);
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}
