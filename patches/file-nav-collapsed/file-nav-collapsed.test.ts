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
import { fileNavCollapsed } from './patch.js';

const ID = 'file-nav-collapsed';
const GUARD = `html:not([data-zp-off~="${ID}"])`;
const CLOSED = '[data-file-manager-pane][data-zp-file-nav="closed"]';

/** The file manager pane in the shape the minified bundle ships it. */
const FILE_MANAGER =
  'function OWn({source:e,workspacePath:t,narrowFlag:n,mobileMode:u}){' +
  'let _=Kf(e=>e.fileManagerNavigationOpenByWorkspace[t]),' +
  '[y,b]=(0,Q.useState)(e?null:!0),[x,S]=(0,Q.useState)(n?!e:null),' +
  'C=n||u?x??y??_??(!n||!e):y??_??!0,' +
  'w=!!(t&&(!e||e.path)),T=w&&C,E=T&&(u||n);' +
  'return(0,$.jsxs)(`div`,{className:`flex`,"data-file-manager-pane":!0,children:' +
  '(0,$.jsxs)(QJn,{layoutId:`file-manager-layout`,panelIds:eYn,disabled:!T||u||n,children:' +
  '[(0,$.jsx)(x5,{id:`directory`,"data-panel":"",role:`group`}),(0,$.jsx)($Jn,{role:`separator`})]})})}\n';

function build(rendererJs: string = FILE_MANAGER) {
  return buildFixture(
    [fileNavCollapsed],
    {},
    withFile(clientFixture(), RENDERER_JS, `${rendererJs}const a=1;\nexport{a};\n`),
  );
}

interface Runtime {
  flags: Record<string, boolean>;
  values: Record<string, unknown>;
}

interface Pane {
  nav: string | null;
  layout: unknown;
  disabled: boolean;
}

/** Mount the patched pane once; hooks take their first value, as on a real mount. */
function mount(
  patched: string,
  options: {
    hasFiles: boolean;
    savedPreference: boolean | undefined;
    narrow: boolean;
    mobile: boolean;
  },
  runtime: Runtime | undefined,
): Pane {
  const source = patched.slice(patched.indexOf('function OWn('), patched.indexOf('const a=1;'));
  const jsx = (type: unknown, props: Record<string, unknown>): unknown => ({ type, props });
  const tree = runInNewContext(
    `${source};OWn({source:${options.hasFiles ? '{path:"a.ts"}' : 'null'},workspacePath:"w",` +
      `narrowFlag:${options.narrow},mobileMode:${options.mobile}})`,
    {
      Q: { useState: (initial: unknown) => [initial, () => undefined] },
      $: { jsx, jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }) },
      Kf: (select: (state: Record<string, unknown>) => unknown) =>
        select({
          fileManagerNavigationOpenByWorkspace:
            options.savedPreference === undefined ? {} : { w: options.savedPreference },
        }),
      QJn: 'PanelGroup',
      x5: 'Panel',
      $Jn: 'Separator',
      eYn: ['directory', 'preview'],
      __zcodePatches: runtime,
    },
  ) as {
    props: { 'data-zp-file-nav': string | null; children: { props: Record<string, unknown> } };
  };
  const group = tree.props.children.props;
  return {
    nav: tree.props['data-zp-file-nav'],
    layout: group.defaultLayout,
    disabled: group.disabled as boolean,
  };
}

const on: Runtime = { flags: { [ID]: true }, values: {} };
const off: Runtime = { flags: { [ID]: false }, values: {} };
const desktop = { hasFiles: true, savedPreference: true, narrow: false, mobile: false };

describe(`${ID} unit build`, () => {
  it('collapses the navigation on mount and guards its stylesheet', async () => {
    const { manifest, files } = await build();
    expect(manifest.clientVersion).toBe(CLIENT_VERSION);
    expect(manifest.units.map((unit) => unit.id)).toEqual([ID]);
    const js = files.get(RENDERER_JS)!;
    // The engine keeps the source's whitespace inside each rule, so compare without it.
    const css = files.get(RENDERER_CSS)!.replace(/\s+/g, '');
    // Four rewrites in the bundle; begin and end marker in the stylesheet.
    expect(js.split(`zcode-patches:${ID}`).length - 1).toBe(4);
    expect(css.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    expect(js).toContain(
      '[y,b]=(0,Q.useState)(globalThis.__zcodePatches?.flags?.["file-nav-collapsed"]!==false?(_!==void 0?null:!1):(e?null:!0))',
    );
    expect(js).toContain(
      'C=n||u?x??y??_??(globalThis.__zcodePatches?.flags?.["file-nav-collapsed"]!==false?!1:!n||!e):y??_??(globalThis.__zcodePatches?.flags?.["file-nav-collapsed"]!==false?!1:!0)',
    );
    expect(js).toContain(
      'layoutId:`file-manager-layout`,panelIds:eYn,defaultLayout:globalThis.__zcodePatches?.flags?.["file-nav-collapsed"]!==false&&_===void 0?{"directory":0,"preview":100}:void 0',
    );
    expect(js).toContain(
      '"data-zp-file-nav":globalThis.__zcodePatches?.flags?.["file-nav-collapsed"]!==false?(T?`open`:`closed`):null',
    );
    for (const rule of [
      '[data-panel][id="directory"]{visibility:hidden!important;flex-basis:0!important;flex-grow:0!important;width:0!important;min-width:0!important;max-width:0!important;overflow:hidden!important;border:0!important;}',
      '[data-panel][id="preview"]{flex-basis:100%!important;flex-grow:1!important;}',
      '[role="separator"]{display:none!important;}',
    ]) {
      expect(css).toContain(`${GUARD}${CLOSED}${rule}`);
    }
  });

  it('refuses anchors that match any number of times but one', async () => {
    await expect(build(`${FILE_MANAGER}${FILE_MANAGER}`)).rejects.toMatchObject({ code: 'anchor-count' });
    await expect(build('const nothing=1;\n')).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('refuses a fallback that reads another state', async () => {
    const other = FILE_MANAGER.replace(
      'C=n||u?x??y??_??(!n||!e):y??_??!0',
      'C=n||u?x??z??_??(!n||!e):z??_??!0',
    );
    await expect(build(other)).rejects.toMatchObject({ code: 'anchor-shape' });
  });

  it('refuses a pane whose show variable is not derived from the fallback', async () => {
    const other = FILE_MANAGER.replace('T=w&&C,', 'T=w&&E,');
    await expect(build(other)).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('stops with target-missing when the stylesheet is absent', async () => {
    const files = withFile(clientFixture(), RENDERER_JS, FILE_MANAGER).filter(
      (file) => file.path !== RENDERER_CSS,
    );
    await expect(buildFixture([fileNavCollapsed], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
      detail: { unit: ID, target: 'rendererCss' },
    });
  });
});

describe(`${ID} patched pane`, () => {
  it('respects saved open and closed preferences on mount', async () => {
    const { files } = await build();
    const patched = files.get(RENDERER_JS)!;

    const savedOpen = mount(patched, { ...desktop, savedPreference: true }, on);
    expect(savedOpen.nav).toBe('open');
    expect(savedOpen.layout).toBeUndefined();
    expect(savedOpen.disabled).toBe(false);

    const savedClosed = mount(patched, { ...desktop, savedPreference: false }, on);
    expect(savedClosed.nav).toBe('closed');
    expect(savedClosed.layout).toBeUndefined();
    expect(savedClosed.disabled).toBe(true);
  });

  it('collapses only when no preference has ever been saved', async () => {
    const { files } = await build();
    const patched = files.get(RENDERER_JS)!;
    const fresh = mount(patched, { ...desktop, savedPreference: undefined }, on);
    expect(fresh.nav).toBe('closed');
    expect(fresh.layout).toEqual({ directory: 0, preview: 100 });
    expect(fresh.disabled).toBe(true);

    // A blank file tab starts collapsed too when the workspace has no saved preference.
    const empty = mount(patched, { ...desktop, hasFiles: false, savedPreference: undefined }, on);
    expect(empty.nav).toBe('closed');
    expect(empty.layout).toEqual({ directory: 0, preview: 100 });
  });

  it('restores the official open default while the unit is off', async () => {
    const { files } = await build();
    const patched = files.get(RENDERER_JS)!;
    const stored = mount(patched, { ...desktop, savedPreference: true }, off);
    expect(stored.nav).toBeNull();
    expect(stored.layout).toBeUndefined();
    expect(stored.disabled).toBe(false);
    const fresh = mount(patched, { ...desktop, savedPreference: undefined }, off);
    expect(fresh.nav).toBeNull();
    expect(fresh.layout).toBeUndefined();
    expect(fresh.disabled).toBe(false);
    const storedClosed = mount(patched, { ...desktop, savedPreference: false }, off);
    expect(storedClosed.nav).toBeNull();
    expect(storedClosed.layout).toBeUndefined();
    expect(storedClosed.disabled).toBe(true);
    // With the unit off, the official source-driven state still opens an empty
    // file manager even when the saved preference is closed.
    const emptyStoredClosed = mount(patched, { ...desktop, hasFiles: false, savedPreference: false }, off);
    expect(emptyStoredClosed.nav).toBeNull();
    expect(emptyStoredClosed.disabled).toBe(false);
  });

  it('keeps the narrow-screen overlay default closed without a saved preference', async () => {
    const { files } = await build();
    const patched = files.get(RENDERER_JS)!;
    const narrow = mount(patched, { ...desktop, narrow: true, savedPreference: undefined }, on);
    expect(narrow.nav).toBe('closed');
    expect(narrow.disabled).toBe(true);
  });

  it('collapses a fresh workspace when no runtime object exists', async () => {
    const { files } = await build();
    const patched = files.get(RENDERER_JS)!;
    const fresh = mount(patched, { ...desktop, savedPreference: undefined }, undefined);
    expect(fresh.nav).toBe('closed');
    expect(fresh.layout).toEqual({ directory: 0, preview: 100 });
    const savedOpen = mount(patched, { ...desktop, savedPreference: true }, undefined);
    expect(savedOpen.nav).toBe('open');
    expect(savedOpen.layout).toBeUndefined();
  });
});
