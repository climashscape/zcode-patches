import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import {
  buildFixture,
  CLIENT_VERSION,
  clientFixture,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { diffWrap } from './patch.js';

const ID = 'diff-wrap';

/** The markdown preview pane, which reads the code preview settings from the store. */
const PREVIEW_PANE =
  'function mJn({source:e}){let{intl:d}=J(),f=Kf(e=>e.theme),p=Kf(e=>e.codePreviewSettings),' +
  'm=(0,Q.useMemo)(()=>e?1:null,[e]);return m}\n';

/** The full diff viewer in the shape the minified bundle ships it. */
const DIFF_VIEWER =
  'function Sqn(e){let t=Cqn(e),{options:n,disableWorkerPool:r=!1,lightTheme:i}=e,' +
  'f=(0,Q.useMemo)(()=>({diffStyle:`unified`,lineDiffType:`word-alt`,overflow:`scroll`,theme:i,...n}),[i,n]);' +
  'return f}\n';

const FIXTURE = `${PREVIEW_PANE}${DIFF_VIEWER}`;

function build(rendererJs: string = FIXTURE) {
  return buildFixture(
    [diffWrap],
    {},
    withFile(clientFixture(), RENDERER_JS, `${rendererJs}const a=1;\nexport{a};\n`),
  );
}

interface Runtime {
  flags: Record<string, boolean>;
  values: Record<string, unknown>;
}

/** Mount the patched viewer once and return the options it computed. */
function mount(patched: string, wrapLongLines: boolean, runtime: Runtime | undefined) {
  const source = patched.slice(patched.indexOf('function Sqn('), patched.indexOf('const a=1;'));
  const options = runInNewContext(`${source};Sqn({options:{unsafeCSS:"x"}})`, {
    Q: { useMemo: (compute: () => unknown) => compute() },
    Kf: (select: (state: { codePreviewSettings: { wrapLongLines: boolean } }) => unknown) =>
      select({ codePreviewSettings: { wrapLongLines } }),
    Cqn: (props: { patch?: string }) => Boolean(props.patch),
    __zcodePatches: runtime,
  }) as { overflow: string };
  return options.overflow;
}

const on: Runtime = { flags: { [ID]: true }, values: {} };
const off: Runtime = { flags: { [ID]: false }, values: {} };

describe(`${ID} unit build`, () => {
  it('makes the viewer read the wrap setting and carries one marker per rewrite', async () => {
    const { manifest, files } = await build();
    expect(manifest.clientVersion).toBe(CLIENT_VERSION);
    expect(manifest.units.map((unit) => unit.id)).toEqual([ID]);
    const js = files.get(RENDERER_JS)!;
    expect(js.split(`zcode-patches:${ID}`).length - 1).toBe(2);
    expect(js).toContain(
      'function Sqn(e){let zpWrap=Kf(e=>e.codePreviewSettings.wrapLongLines)&&' +
        'globalThis.__zcodePatches?.flags?.["diff-wrap"]!==false,t=Cqn(e),{options:n,disableWorkerPool:r=!1,',
    );
    expect(js).toContain('overflow:zpWrap?`wrap`:`scroll`');
    expect(js).not.toContain('overflow:`scroll`');
  });

  it('refuses anchors that match any number of times but one', async () => {
    await expect(build(`${PREVIEW_PANE}${DIFF_VIEWER}${DIFF_VIEWER}`)).rejects.toMatchObject({
      code: 'anchor-count',
    });
    await expect(build(PREVIEW_PANE)).rejects.toMatchObject({ code: 'anchor-missing' });
    await expect(build('const nothing=1;\n')).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('refuses a store read through more than one hook', async () => {
    await expect(build(`${FIXTURE}let stale=Zq(e=>e.codePreviewSettings);\n`)).rejects.toMatchObject({
      code: 'symbol-ambiguous',
    });
  });

  it('refuses when the overflow option belongs to another function', async () => {
    const split = DIFF_VIEWER.replace('f=(0,Q.useMemo)', 'function other(){}f=(0,Q.useMemo)');
    await expect(build(`${PREVIEW_PANE}${split}`)).rejects.toMatchObject({ code: 'anchor-shape' });
  });

  it('refuses a bundle that already uses the name it declares', async () => {
    await expect(build(`${FIXTURE}let zpWrap=1;\n`)).rejects.toMatchObject({ code: 'symbol-taken' });
  });

  it('stops with target-missing or entry-count when the renderer bundle is not there exactly once', async () => {
    const files = withFile(clientFixture(), RENDERER_JS, FIXTURE);
    await expect(
      buildFixture(
        [diffWrap],
        {},
        files.filter((file) => file.path !== RENDERER_JS),
      ),
    ).rejects.toMatchObject({
      code: 'target-missing',
      detail: { unit: ID, target: 'rendererJs' },
    });
    await expect(
      buildFixture([diffWrap], {}, [
        ...files,
        { path: '/out/renderer/assets/styles-zzz999.js', content: 'const b=2;\n' },
      ]),
    ).rejects.toMatchObject({ code: 'entry-count' });
  });
});

describe(`${ID} patched viewer`, () => {
  it('follows the code preview setting while the unit is on', async () => {
    const { files } = await build();
    const patched = files.get(RENDERER_JS)!;
    expect(mount(patched, true, on)).toBe('wrap');
    expect(mount(patched, false, on)).toBe('scroll');
  });

  it('leaves the official horizontal scrolling while the unit is off', async () => {
    const { files } = await build();
    expect(mount(files.get(RENDERER_JS)!, true, off)).toBe('scroll');
  });

  it('follows the setting when no runtime object exists', async () => {
    const { files } = await build();
    expect(mount(files.get(RENDERER_JS)!, true, undefined)).toBe('wrap');
  });
});
