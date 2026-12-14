import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import {
  buildFixture,
  CLIENT_VERSION,
  clientFixture,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { toolGroupsExpanded } from './patch.js';

const ID = 'tool-groups-expanded';
const GUARD = `html:not([data-zp-off~="${ID}"])`;

/** The summary group component in the shape the minified bundle ships it. */
const SUMMARY_GROUP =
  'function _2e({summary:e,children:t,contentKey:n,refreshVersion:r,statistics:i,' +
  'statisticsIcon:a,collapsedStatistics:o,lastRowId:s,hasActiveItem:c})' +
  '{let[l,u]=(0,Q.useState)(!1),d=(0,Q.useId)(),f=Yze(l,t);' +
  'return(0,$.jsx)(LS,{open:l,onOpenChange:u,contentId:d})}\n';

function fixtureWith(rendererJs: string) {
  return withFile(clientFixture(), RENDERER_JS, `const a=1;\n${rendererJs}export{a};\n`);
}

function build(rendererJs: string = SUMMARY_GROUP) {
  return buildFixture([runtime, toolGroupsExpanded], {}, fixtureWith(rendererJs));
}

interface Rendered {
  open: boolean;
  onOpenChange: (next: boolean) => Rendered;
}

/** Run the patched component the way React would: hooks take their first value per mount. */
function mount(
  patched: string,
  runtime: { flags: Record<string, boolean>; values: Record<string, unknown> } | undefined,
) {
  let current: unknown;
  let mounted = false;
  const useState = (initial: unknown): [unknown, (next: unknown) => void] => {
    if (!mounted) current = initial;
    return [
      current,
      (next) => {
        current = typeof next === 'function' ? (next as (value: unknown) => unknown)(current) : next;
      },
    ];
  };
  const source = patched.slice(patched.indexOf('function _2e('), patched.lastIndexOf('export{a};'));
  const render = (): Rendered => {
    const props = runInNewContext(`${source};_2e({})`, {
      Q: { useState, useId: () => ':r1:' },
      $: { jsx: (_type: string, props: Record<string, unknown>) => props },
      LS: 'Collapsible',
      Yze: (_open: unknown, children: unknown) => children,
      __zcodePatches: runtime,
    }) as { open: boolean; onOpenChange: (next: boolean) => void };
    mounted = true;
    return {
      open: props.open,
      onOpenChange: (next) => {
        props.onOpenChange(next);
        return render();
      },
    };
  };
  return render();
}

const on = { flags: { [ID]: true }, values: {} };
const off = { flags: { [ID]: false }, values: {} };

describe(`${ID} unit build`, () => {
  it('starts every summary group open and guards its stylesheet', async () => {
    const { manifest, files } = await build();
    expect(manifest.clientVersion).toBe(CLIENT_VERSION);
    expect(manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const js = files.get(RENDERER_JS)!;
    const css = files.get(RENDERER_CSS)!;
    // One rewritten initialiser in the bundle; begin and end marker in the stylesheet.
    expect(js.split(`zcode-patches:${ID}`).length - 1).toBe(1);
    expect(css.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    expect(js).toContain(
      'let[zpOpenState,u]=(0,Q.useState)(globalThis.__zcodePatches?.flags?.["tool-groups-expanded"]!==false?!0:!1),',
    );
    expect(js).toContain(
      '"tool-groups-expanded.keep-open"]===true)?!0:zpOpenState/*zcode-patches:tool-groups-expanded*/,',
    );
    // The engine keeps the source's whitespace inside each rule, so compare without it.
    const rules = css.replace(/\s+/g, '');
    expect(css).toContain(`/*zcode-patches:${ID}:begin*/`);
    expect(css).toContain(`/*zcode-patches:${ID}:end*/`);
    expect(rules).toContain(
      `${GUARD}[data-consecutive-summary-group][data-summary-group-scroll]{max-height:none!important;overflow:visible!important;}`,
    );
    expect(files.get(RENDERER_CSS)!.startsWith('.a{color:red}\n')).toBe(true);
  });

  it('refuses a summary group head that matches any number of times but one', async () => {
    await expect(build(SUMMARY_GROUP + SUMMARY_GROUP)).rejects.toMatchObject({ code: 'anchor-count' });
    await expect(build('const nothing=1;\n')).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('refuses a bundle that already uses the name it declares', async () => {
    await expect(build(`${SUMMARY_GROUP}let zpOpenState=1;\n`)).rejects.toMatchObject({
      code: 'symbol-taken',
    });
  });

  it('stops with target-missing when the stylesheet is absent', async () => {
    const files = fixtureWith(SUMMARY_GROUP).filter((file) => file.path !== RENDERER_CSS);
    await expect(buildFixture([runtime, toolGroupsExpanded], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
      detail: { unit: ID, target: 'rendererCss' },
    });
  });
});

describe(`${ID} patched component`, () => {
  it('mounts expanded and still lets the header collapse it', async () => {
    const { files } = await build();
    const group = mount(files.get(RENDERER_JS)!, on);
    expect(group.open).toBe(true);
    const collapsed = group.onOpenChange(false);
    expect(collapsed.open).toBe(false);
    expect(collapsed.onOpenChange(true).open).toBe(true);
  });

  it('stays open through a click when keep-open is set', async () => {
    const { files } = await build();
    const group = mount(files.get(RENDERER_JS)!, {
      flags: { [ID]: true },
      values: { 'tool-groups-expanded.keep-open': true },
    });
    expect(group.open).toBe(true);
    expect(group.onOpenChange(false).open).toBe(true);
  });

  it('mounts collapsed and ignores keep-open while the unit is switched off', async () => {
    const { files } = await build();
    const patched = files.get(RENDERER_JS)!;
    expect(mount(patched, off).open).toBe(false);
    expect(
      mount(patched, {
        flags: { [ID]: false },
        values: { 'tool-groups-expanded.keep-open': true },
      }).open,
    ).toBe(false);
  });

  it('falls back to the default when no runtime object exists', async () => {
    const { files } = await build();
    expect(mount(files.get(RENDERER_JS)!, undefined).open).toBe(true);
  });
});
