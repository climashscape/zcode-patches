import { describe, expect, it } from 'vitest';

import type { RuntimeApi } from '../../src/payload-kit/flags.js';
import { buildFixture, clientFixture, withFile, RENDERER_JS } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import {
  candidates,
  hasImageChildren,
  normalizePath,
  parseLocalLink,
  parseWikiTarget,
  resolveLink,
  wikiCandidates,
  within,
} from './payload/expand.js';
import markdownPayload from './payload/main.js';
import type { Api, Component, Host, JsxLike, ReactLike, Services } from './payload/types.js';
import { markdownObsidian } from './patch.js';

const ID = 'markdown-obsidian';
const MARKER = `zcode-patches:${ID}`;

/** Every anchor shape of the official bundle, in one module that parses and passes the scope gate. */
const RENDERER = [
  'const Q={useMemo:(f)=>f(),useState:(v)=>[v,()=>{}],useEffect:(f)=>{f()},useContext:()=>null};',
  'const $={jsx:(t,p)=>({t,p}),jsxs:(t,p)=>({t,p})};',
  'const vH=(x)=>x,bYt=(p)=>({type:"MarkdownImage",props:p}),bH=()=>null,O=1,b=1,k=1,A=1;',
  'const s="/w",c="/h",d="s1",f=()=>undefined,p="/home",t="cls",e="link",wQt=()=>true,TQt=()=>null;',
  'void new Uint8Array(0);void new ArrayBuffer(0);',
  'function TR(w,h,o){return h}',
  'const MessageResponse=({onOpenCodeViewer:o,onOpenFileLink:u,onOpenExternalUrl:c,renderZCodeFileCitations:v=!1,workspacePath:s,workspaceHomePath:p,workspaceIdentity:m,workspaceRemoteSessionId:g,codePreviewSettings:r,children:h})=>{let n=s||r.wrapLongLines,_=(0,Q.useMemo)(()=>vH(h),[h]),components={img:e=>(0,$.jsx)(bYt,{...e,workspacePath:s,workspaceHomePath:c,sessionId:d,readAttachment:f}),',
  'a:({children:e,className:t,href:n2,node:r2})=>{let i=typeof n2==`string`?decodeURI(n2):``,o2=TR(s,n2,{homePath:p});return o2}},',
  'z=(0,Q.useMemo)(()=>({}),[h]);return(0,$.jsx)(bH,{className:O,fallbackText:b,resetKey:k,scope:A,children:h})};',
  'function mqn({content:e,sourceKey:t,sourceTitle:n,sourcePath:r,selectionTarget:i,workspacePath:a,theme:o,codePreviewSettings:s,onOpenBrowserUrl:c,footer:l}){let z=(0,Q.useMemo)(()=>({}),[e,t,r]);return(0,$.jsx)(bH,{className:`min-w-0 break-words`,workspacePath:a,theme:o,codePreviewSettings:s,onOpenExternalUrl:c,children:e})}',
  'function same(t,e){let r=(t.onOpenExternalUrl===e.onOpenExternalUrl);bH.displayName="BH";return r}',
  'function ext(d,a){return wQt(d)&&a?(0,$.jsx)(TQt,{className:t,href:d,onOpenExternalUrl:a,children:e}):(0,$.jsx)(`span`,{children:e})}',
  'function Preview({source:e,workspacePath:t,onOpenBrowserUrl:n,onOpenCodeViewer:r,extra:i}){return 1}',
  'function Aqn({source:e,filePreview:t,fileTooLarge:n,filePartial:r=!1,onOpenPartialFile:i,onOpenBrowserUrl:a,markdownSelectionTarget:o,children:x}){',
  'return[(0,$.jsx)(mqn,{content:e,onOpenBrowserUrl:a,children:e}),(0,$.jsx)(mqn,{content:e,onOpenBrowserUrl:a,children:e}),(0,$.jsx)(Aqn,{source:e,onOpenBrowserUrl:a,markdownSelectionTarget:o})]}',
  'function vd(){let e=(0,Q.useContext)(hd);if(!e)throw Error(`useServices 必须在 ServiceProvider 内使用`);return e}',
  'function yd(){return(0,Q.useContext)(hd)}',
  'const a=1;',
  'export{a};',
].join('\n');

function fixture(renderer = RENDERER) {
  return withFile(clientFixture(), RENDERER_JS, renderer);
}

function runtimeState(flags: Record<string, boolean>, values: Record<string, unknown> = {}): RuntimeApi {
  const listeners = new Set<
    (state: { flags: Record<string, boolean>; values: RuntimeApi['values'] }) => void
  >();
  const runtime: RuntimeApi = {
    version: 'test',
    catalog: [],
    flags,
    values: values as RuntimeApi['values'],
    apply: (state) => {
      runtime.flags = state.flags;
      runtime.values = state.values;
      for (const listener of listeners) listener(state);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return runtime;
}

describe(`${ID} build`, () => {
  it('rewrites every markdown site and appends the payload', async () => {
    const build = await buildFixture([runtime, markdownObsidian], { only: [ID] }, fixture());
    expect(build.manifest.units.find((unit) => unit.id === ID)?.markers).toEqual({
      [RENDERER_JS]: 14,
    });
    const text = build.files.get(RENDERER_JS)!;
    expect(text.split(MARKER).length - 1).toBe(14);
    expect(text).toContain('children:h,markdownBasePath:__zpMdBase})=>{');
    expect(text).toContain('markdownBasePath:__zpMdBase');
    expect(text).toContain('onOpenCodeViewer:__zpMdDoc');
    expect(text).toContain('onOpenCodeViewer:__zpMdDoc2');
    expect(text).toContain('globalThis.__zcodePatchesMd?.Media??bYt');
    expect(text).toContain('globalThis.__zcodePatchesMd?.wiki?.(i)');
    expect(text).toContain('window.zcode?.openExternal');
    expect(text).toContain(`/*${MARKER}:begin*/`);
    expect(text).toContain(`/*${MARKER}:end*/`);
  });

  it('stops when an anchor is missing, doubled or the renderer is absent', async () => {
    const noHead = RENDERER.replace(/const MessageResponse=.*\n/, '');
    await expect(buildFixture([runtime, markdownObsidian], {}, fixture(noHead))).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    const doubleImg = `${RENDERER}\nconst again={img:e=>(0,$.jsx)(bYt,{...e,workspacePath:s,workspaceHomePath:c,sessionId:d,readAttachment:f})};`;
    await expect(buildFixture([runtime, markdownObsidian], {}, fixture(doubleImg))).rejects.toMatchObject({
      code: 'anchor-count',
    });
    const files = fixture().filter((file) => file.path !== RENDERER_JS);
    await expect(buildFixture([runtime, markdownObsidian], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
    });
  });

  it('stops on a normalization or workspace mismatch and on a taken name', async () => {
    const wrongDep = RENDERER.replace('vH(h),[h])', 'vH(h),[q])');
    await expect(buildFixture([runtime, markdownObsidian], {}, fixture(wrongDep))).rejects.toMatchObject({
      code: 'anchor-mismatch',
    });
    const wrongWorkspace = RENDERER.replace('TR(s,n2,{homePath:p})', 'TR(q,n2,{homePath:p})');
    await expect(
      buildFixture([runtime, markdownObsidian], {}, fixture(wrongWorkspace)),
    ).rejects.toMatchObject({ code: 'anchor-mismatch' });
    const taken = `${RENDERER}\nvar __zpMdBase=1;`;
    await expect(buildFixture([runtime, markdownObsidian], {}, fixture(taken))).rejects.toMatchObject({
      code: 'symbol-taken',
    });
  });
});

interface Element {
  type: unknown;
  props: Record<string, unknown>;
}

function element(value: unknown): Element {
  return value as Element;
}

function fakeHost(services?: Services): Host {
  const react: ReactLike = {
    useMemo: (factory) => factory(),
    useState: (initial) => [initial, () => undefined],
    useEffect: (effect) => {
      const cleanup = effect();
      void cleanup;
    },
  };
  const jsx: JsxLike = {
    jsx: (type, props) => ({ type, props }),
    jsxs: (type, props) => ({ type, props }),
    Fragment: 'Fragment',
  };
  const MarkdownImage: Component = (props) => ({ type: 'MarkdownImage', props });
  return {
    react,
    jsx,
    useServices: () => services,
    resolveLink: (_workspace, href) => `resolved:${String(href)}`,
    markdownImage: MarkdownImage,
  };
}

function install(
  host: Host,
  flags: Record<string, boolean>,
  values: Record<string, unknown> = {},
): Api | undefined {
  globalThis.__zcodePatches = runtimeState(flags, values);
  markdownPayload(host);
  return (globalThis as typeof globalThis & { __zcodePatchesMd?: Api }).__zcodePatchesMd;
}

describe(`${ID} payload`, () => {
  it('expands media embeds and wiki links outside code spans and fences', () => {
    const host = fakeHost();
    const api = install(host, { [ID]: true })!;
    expect(api.expand('![[raw/Media/x.webp]]', false)).toBe('![x.webp](<raw/Media/x.webp>)');
    expect(api.expand('![[clip.mp4|一段视频]]', false)).toBe('![一段视频](<clip.mp4>)');
    expect(
      api.expand('<img src="../../assets/仓库调研/designcraft/og.png" alt="og" width="640">', true),
    ).toBe('![og](<../../assets/仓库调研/designcraft/og.png>)');
    expect(api.expand(`<IMG SRC='img/a.png' alt="A">`, false)).toBe('![A](<img/a.png>)');
    expect(api.expand('<img data-src="ignored.png" src=img/b.png alt=unquoted>', false)).toBe(
      '![unquoted](<img/b.png>)',
    );
    expect(api.expand('`<img src="x.png">`', false)).toBe('`<img src="x.png">`');
    expect(api.expand('```\n<img src="x.png">\n```', false)).toContain('<img src="x.png">');
    expect(api.expand('[license](LICENSE)', false)).toBe(
      '[license](https://zcode-local-link.invalid/?p=LICENSE)',
    );
    expect(
      api.expand('[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)', true),
    ).toBe(
      '[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](https://zcode-local-link.invalid/?p=LICENSE)',
    );
    expect(api.expand('[docs](docs/readme.md)', false)).toBe(
      '[docs](https://zcode-local-link.invalid/?p=docs%2Freadme.md)',
    );
    expect(api.expand('[anchor](#head)', false)).toBe('[anchor](#head)');
    expect(api.expand('[ext](https://example.com/x)', false)).toBe('[ext](https://example.com/x)');
    expect(api.expand('[[note]]', false)).toBe('[note](https://zcode-wikilink.invalid/?t=note)');
    expect(api.expand('`![[inline.png]]`', false)).toBe('`![[inline.png]]`');
    expect(api.expand('```\n![[fenced.png]]\n```', false)).toContain('![[fenced.png]]');
    expect(api.expand('a ==mark== b', false)).toBe('a <mark>mark</mark> b');
  });

  it('applies preview-only markup and leaves chat messages alone', () => {
    const api = install(fakeHost(), { [ID]: true })!;
    const note = '---\ntitle: Note\n---\n%%hidden%%\n> [!note] Lead\ntext ^block';
    const preview = api.expand(note, true);
    expect(preview).not.toContain('title: Note');
    expect(preview).not.toContain('%%hidden%%');
    expect(preview).toContain('**Note — Lead**');
    expect(preview).not.toContain('^block');
    expect(api.expand(note, false)).toContain('---');
  });

  it('parses wiki targets and resolves note-relative paths', () => {
    const api = install(fakeHost(), { [ID]: true })!;
    expect(api.wiki('not-a-link')).toBeNull();
    const href = api.expand('[[dir/note#Head|Alias]]', false).match(/\]\(([^)]+)\)/)![1]!;
    expect(api.wiki(href)).toEqual({
      target: 'dir/note',
      alias: 'Alias',
      heading: 'Head',
    });
    expect(parseWikiTarget('https://zcode-wikilink.invalid/?t=a&h=b&a=c')).toEqual({
      target: 'a',
      alias: 'c',
      heading: 'b',
    });
    expect(api.abs('note.md', '/vault')).toBe('/vault/note.md');
    expect(api.abs('/abs/note.md', '/vault')).toBe('/abs/note.md');
    expect(candidates('img/a.png', '/vault', '/vault/dir/note.md')).toEqual([
      '/vault/dir/img/a.png',
      '/vault/img/a.png',
    ]);
    expect(candidates('../../assets/og.png', '/vault', '/vault/wiki/调研/note.md')).toEqual([
      '/vault/assets/og.png',
    ]);
    expect(parseLocalLink('https://zcode-local-link.invalid/?p=LICENSE')).toBe('LICENSE');
    expect(parseLocalLink('not-a-sentinel')).toBeNull();
    expect(
      resolveLink(
        fakeHost(),
        '/vault',
        'https://zcode-local-link.invalid/?p=LICENSE',
        '/home',
        '/vault/docs/README.md',
      ),
    ).toBe('resolved:/vault/docs/LICENSE');
    expect(
      resolveLink(
        fakeHost(),
        '/vault',
        'https://zcode-local-link.invalid/?p=..%2F..%2FREADME.md',
        '/home',
        '/vault/docs/a/README.md',
      ),
    ).toBe('resolved:/vault/README.md');
    expect(hasImageChildren({ props: { node: { tagName: 'img' } } })).toBe(true);
    expect(hasImageChildren([null, { props: { src: 'a.png', alt: 'A' } }])).toBe(true);
    expect(hasImageChildren([{ props: { node: { tagName: 'a' } } }])).toBe(false);
    expect(hasImageChildren('text')).toBe(false);
    expect(wikiCandidates('note', '/vault/dir/note.md', '/vault')).toContain('/vault/dir/note.md');
    expect(normalizePath('/vault/dir/../note.md')).toBe('/vault/note.md');
    expect(normalizePath('/vault/../../etc/passwd')).toBe('/etc/passwd');
    expect(within('/vault', '/vault/note.md')).toBe(true);
    expect(within('/vault', '/vaultx/note.md')).toBe(false);
    expect(within('/vault', '/etc/passwd')).toBe(false);
    expect(candidates('/etc/passwd', '/vault', '/vault/dir/note.md')).not.toContain('/etc/passwd');
    expect(candidates('../../secret', '/vault', '/vault/dir/note.md')).toEqual([]);
    expect(wikiCandidates('/etc/passwd', '/vault/dir/note.md', '/vault')).toEqual([]);
    expect(wikiCandidates('../../secret', '/vault/dir/note.md', '/vault')).toEqual([]);
  });

  it('renders remote images officially and local media through the api', () => {
    const host = fakeHost({
      fileService: {
        stat: () => Promise.resolve({ type: 'file' }),
      },
    });
    const api = install(host, { [ID]: true })!;
    expect(element(api.Media({ src: 'https://x/a.png', workspacePath: '/w' })).type).toBe(host.markdownImage);
    const badge = element(
      api.Media({
        src: 'https://img.shields.io/badge/license-Apache--2.0-blue',
        alt: 'license',
        workspacePath: '/w',
      }),
    );
    expect(badge.type).toBe('img');
    expect(badge.props['data-zp-md-badge']).toBe('true');
    expect(badge.props.style).toEqual({
      display: 'inline-block',
      height: 'auto',
      maxWidth: '100%',
      verticalAlign: 'middle',
    });
    expect(
      element(
        api.Media({
          src: 'https://github.com/climaskcape/zcode-patches/actions/workflows/ci.yml/badge.svg',
          alt: 'CI',
          workspacePath: '/w',
        }),
      ).type,
    ).toBe('img');
    expect(api.hasImage({ props: { node: { tagName: 'img' } } })).toBe(true);
    // Local paths start in the loading state; resolution happens in the effect.
    const loading = element(api.Media({ src: 'a.png', workspacePath: '/w' }));
    expect(loading.props['data-zp-md-media-state']).toBe('loading');
    const wiki = element(
      api.WikiLink({ target: 'note', alias: 'Note', workspacePath: '/w', children: 'Note' }),
    );
    expect(wiki.type).toBe('a');
    expect(wiki.props.title).toBe('note');
  });

  it('releases the busy state when resolving a wiki link throws', async () => {
    const states: Array<[boolean, boolean]> = [];
    const cells: unknown[] = [];
    let slot = 0;
    const base = fakeHost({
      fileService: { stat: () => Promise.reject(new Error('boom')) },
    });
    const host: Host = {
      ...base,
      react: {
        useMemo: (factory) => factory(),
        useState: <T>(initial: T) => {
          const index = slot++;
          if (index >= cells.length) cells[index] = initial;
          return [
            cells[index] as T,
            (next: T) => {
              cells[index] = typeof next === 'function' ? (next as (value: T) => T)(cells[index] as T) : next;
              states.push([cells[0] as boolean, cells[1] as boolean]);
            },
          ] as [T, (value: T) => void];
        },
        useEffect: (effect) => void effect(),
      },
    };
    const api = install(host, { [ID]: true })!;
    slot = 0;
    cells.length = 0;
    const wiki = element(api.WikiLink({ target: 'note', workspacePath: '/w', children: 'Note' }));
    (wiki.props.onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states[states.length - 1]).toEqual([false, true]);
  });

  it('keeps the official components while the unit is off', () => {
    const off = install(fakeHost(), { [ID]: false });
    expect(off).toBeUndefined();
    const runtimeApi = runtimeState({ [ID]: true });
    globalThis.__zcodePatches = runtimeApi;
    markdownPayload(fakeHost());
    const on = (globalThis as typeof globalThis & { __zcodePatchesMd?: Api }).__zcodePatchesMd;
    expect(on).toBeDefined();
    expect(on!.expand('![[a.png]]', false)).toContain('a.png');
    runtimeApi.apply({ flags: { [ID]: false }, values: {} });
    expect((globalThis as typeof globalThis & { __zcodePatchesMd?: Api }).__zcodePatchesMd).toBe(undefined);
  });
});
