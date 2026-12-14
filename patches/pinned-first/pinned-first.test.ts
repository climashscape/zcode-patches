import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import {
  buildFixture,
  CLIENT_VERSION,
  clientFixture,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { pinnedFirst } from './patch.js';

const ID = 'pinned-first';

/** The sidebar list in the shape the minified bundle ships it, plus one fragment through the same JSX module. */
const SIDEBAR =
  'function Sidebar({view:O,onSelect:x,refresh:c,all:g,unread:t}){return(0,$.jsx)(AM,{children:O===`projects`?' +
  '(0,$.jsx)(`p`,{children:1}):O===`grouped`?(0,$.jsx)(`h`,{children:2}):' +
  '(0,$.jsx)(vB,{kind:O,tasks:OF(O===`unread`?t:g,{kind:O}),onSelect:x,refresh:c},O)})}\n' +
  'const grouped=(0,$.jsxs)($.Fragment,{children:[1]});\n' +
  'const pinnedFlag=(e)=>e.pinned;\n';

const TASKS = [
  { id: 'a', pinned: false, updated: 3 },
  { id: 'b', pinned: true, updated: 1 },
  { id: 'c', pinned: true, updated: 2 },
  { id: 'd', pinned: false, updated: 4 },
];

interface Element {
  type: unknown;
  props: Record<string, unknown>;
  children?: unknown;
}

interface Runtime {
  flags: Record<string, boolean>;
  values: Record<string, unknown>;
}

function build(rendererJs: string = SIDEBAR) {
  return buildFixture(
    [pinnedFirst],
    {},
    withFile(clientFixture(), RENDERER_JS, `${rendererJs}const a=1;\nexport{a};\n`),
  );
}

/** Render the patched sidebar once and return what it puts in the list; `OF` mirrors the official row selection. */
function render(patched: string, view: string, runtime: Runtime | undefined): Element {
  const source = patched.slice(patched.indexOf('function Sidebar('), patched.indexOf('const a=1;'));
  const jsx = (type: unknown, props: Record<string, unknown>): Element => ({ type, props });
  const list = runInNewContext(
    `${source};Sidebar({view:${JSON.stringify(view)},all:ALL,unread:UNREAD,` +
      'onSelect:()=>undefined,refresh:()=>Promise.resolve()})',
    {
      $: {
        jsx,
        jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }),
        Fragment: '$.Fragment',
      },
      AM: 'List',
      vB: 'Rows',
      OF: (items: (typeof TASKS)[number][], { kind }: { kind: string }) =>
        items.filter((item) => (kind === 'pinned' ? item.pinned : true)),
      ALL: TASKS,
      UNREAD: TASKS,
      x: () => undefined,
      c: () => Promise.resolve(),
      __zcodePatches: runtime,
    },
  ) as Element;
  return list.props.children as Element;
}

const ids = (element: Element): string[] =>
  (element.props.tasks as { id: string }[]).map((task) => task.id).sort();

const on: Runtime = { flags: { [ID]: true }, values: {} };
const off: Runtime = { flags: { [ID]: false }, values: {} };

describe(`${ID} unit build`, () => {
  it('splits the timeline into a pinned section and the rest', async () => {
    const { manifest, files } = await build();
    expect(manifest.clientVersion).toBe(CLIENT_VERSION);
    expect(manifest.units.map((unit) => unit.id)).toEqual([ID]);
    const js = files.get(RENDERER_JS)!;
    expect(js.split(`zcode-patches:${ID}`).length - 1).toBe(1);
    expect(js).toContain(
      'O===`grouped`?(0,$.jsx)(`h`,{children:2}):O===`timeline`&&globalThis.__zcodePatches?.flags?.["pinned-first"]!==false?' +
        '(0,$.jsxs)($.Fragment,{children:[' +
        '(0,$.jsx)(vB,{key:`pinned`,kind:`pinned`,tasks:OF(g,{kind:`pinned`}),onSelect:x,refresh:c}),' +
        '(0,$.jsx)(vB,{key:`timeline`,kind:`timeline`,tasks:OF(g,{kind:`timeline`}).filter(zpTask=>!zpTask.pinned),onSelect:x,refresh:c})]' +
        '}):((0,$.jsx)(vB,{kind:O,tasks:OF(O===`unread`?t:g,{kind:O}),onSelect:x,refresh:c},O))/*zcode-patches:pinned-first*/})}',
    );
  });

  it('refuses a task list that matches any number of times but one', async () => {
    await expect(build(`${SIDEBAR}${SIDEBAR}`)).rejects.toMatchObject({ code: 'anchor-count' });
    await expect(build('const nothing=1;\n')).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('refuses when no fragment is built through the JSX module of the task list', async () => {
    // The only fragment now goes through another module, so it cannot be borrowed.
    const otherModule = SIDEBAR.replace('$.Fragment', 'Q.Fragment').replace('$.jsxs', 'Q.jsxs');
    await expect(build(otherModule)).rejects.toMatchObject({ code: 'anchor-missing' });
    const none = SIDEBAR.replace('const grouped=', 'const other=1;const grouped=').replace(
      /(const other=1;const grouped=)[^;]*;/,
      '$1 1;',
    );
    expect(none).not.toContain('jsxs');
    await expect(build(none)).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('refuses a bundle that already uses the name it declares', async () => {
    await expect(build(`${SIDEBAR}let zpTask=1;\n`)).rejects.toMatchObject({ code: 'symbol-taken' });
  });

  it('stops with target-missing when the renderer bundle is absent', async () => {
    const files = withFile(clientFixture(), RENDERER_JS, SIDEBAR).filter((file) => file.path !== RENDERER_JS);
    await expect(buildFixture([pinnedFirst], {}, files)).rejects.toMatchObject({
      code: 'target-missing',
      detail: { unit: ID, target: 'rendererJs' },
    });
  });
});

describe(`${ID} patched sidebar`, () => {
  it('renders pinned sessions first and the rest after them in the timeline view', async () => {
    const { files } = await build();
    const list = render(files.get(RENDERER_JS)!, 'timeline', on);
    expect(list).toMatchObject({ type: '$.Fragment' });
    const sections = list.props.children as Element[];
    expect(sections.map((section) => section.props.kind)).toEqual(['pinned', 'timeline']);
    expect(sections.map(ids)).toEqual([
      ['b', 'c'],
      ['a', 'd'],
    ]);
    for (const section of sections) {
      expect(section.props.onSelect).toBeTypeOf('function');
      expect(section.props.refresh).toBeTypeOf('function');
    }
  });

  it('leaves the unread view and the other views as they were', async () => {
    const { files } = await build();
    const unread = render(files.get(RENDERER_JS)!, 'unread', on);
    expect(unread).toMatchObject({ type: 'Rows', props: { kind: 'unread' } });
    expect(ids(unread)).toEqual(['a', 'b', 'c', 'd']);
    expect(render(files.get(RENDERER_JS)!, 'projects', on)).toMatchObject({ type: 'p' });
  });

  it('keeps the official mixed timeline while the unit is off', async () => {
    const { files } = await build();
    const official = render(files.get(RENDERER_JS)!, 'timeline', off);
    expect(official).toMatchObject({ type: 'Rows', props: { kind: 'timeline' } });
    expect(ids(official)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('splits the timeline when no runtime object exists', async () => {
    const { files } = await build();
    const list = render(files.get(RENDERER_JS)!, 'timeline', undefined);
    expect(list).toMatchObject({ type: '$.Fragment' });
  });
});
