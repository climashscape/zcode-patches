import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { buildFixture, clientFixture, HOST, RENDERER_JS, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { worktreeStartCommit } from './patch.js';

const ID = 'worktree-start-commit';

/** `listStartRefs` of the git worktree repository as ZCode 4.2.1 ships it. */
const HOST_FIXTURE =
  'async function j(N){let H=await f(N.sourcePath);if(!H)return null;' +
  'let[ne,J,q]=await Promise.all([r(H.checkoutRoot,["rev-parse","--verify","--quiet","HEAD"]),' +
  'r(H.checkoutRoot,["symbolic-ref","--quiet","--short","HEAD"]),' +
  'r(H.checkoutRoot,["for-each-ref","--format=%(refname)","refs/heads","refs/remotes"])]),' +
  'oe=ne.exitCode===0?ne.stdout.trim():"",B=[],X=[];' +
  'for(let se of q.stdout.split(/\\r?\\n/).filter(Boolean))se.startsWith("refs/heads/")' +
  '?B.push(se.slice(11)):se.startsWith("refs/remotes/")&&!se.endsWith("/HEAD")&&X.push(se.slice(13));' +
  'return{head:oe?{sha:oe,branchName:J.exitCode===0&&J.stdout.trim()||null}:null,localBranches:B,remoteBranches:X}}';

/** The start-ref picker, branch row and branch list as the renderer bundle ships them. */
const RENDERER_FIXTURE =
  'var TCt=30,ECt=7;' +
  'function OCt({projectId:e,workspaceIdentity:t,selectedRef:n,currentBranchLabel:r,onSelect:i,className:a})' +
  '{let{intl:o}=J(),s=ND()?.managedWorktreeService,[c,l]=(0,Q.useState)(!1),[u,d]=(0,Q.useState)(null),' +
  'f=t?.trim()||void 0;(0,Q.useEffect)(()=>{if(!c||!s)return;let t=!1;' +
  'return s.listStartRefs({projectId:e,...f?{workspaceIdentity:f}:{}}).then(e=>{t||d(e)},' +
  'e=>q.warn(`[worktree] 读取分支候选失败`,{error:e})),()=>{t=!0}},[f,s,c,e]);' +
  'let p=u?.head??null,m=p?p.branchName??o.formatMessage({id:`git.managedWorktree.ref.detached`},' +
  '{sha:p.sha.slice(0,ECt)}):r,h=n??r;return(0,$.jsx)(`div`,' +
  '{className:Z(`flex items-center px-1 pt-2`,a),children:(0,$.jsxs)(iC,{open:c,onOpenChange:l,children:[' +
  '(0,$.jsx)(aC,{asChild:!0,children:(0,$.jsxs)(X,{type:`button`,variant:`ghost`,size:`default`,' +
  '"data-worktree-branch-picker":`true`,"aria-label":o.formatMessage({id:`git.managedWorktree.ref.title`}),' +
  'className:`min-w-0 max-w-full rounded-full pl-3 pr-2 text-ui-base/relaxed`,children:[' +
  '(0,$.jsx)(bl,{className:`size-4 text-foreground-subtle`}),' +
  '(0,$.jsx)(`span`,{className:`min-w-0 max-w-25 truncate text-left`,children:h}),' +
  '(0,$.jsx)(zc,{className:`size-3.5 text-foreground-subtle`})]})}),' +
  '(0,$.jsxs)(oC,{side:`top`,align:`start`,avoidCollisions:!1,' +
  'className:`max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto`,children:[' +
  '(0,$.jsx)(dC,{className:`text-ui-sm text-foreground-subtle`,children:o.formatMessage({id:`git.managedWorktree.ref.title`})}),' +
  '(0,$.jsx)(kCt,{label:o.formatMessage({id:`git.managedWorktree.ref.currentHead`},{ref:m}),selected:n===null,onSelect:()=>i(null)}),' +
  '(0,$.jsx)(ACt,{label:o.formatMessage({id:`git.managedWorktree.ref.localBranches`}),refs:u?.localBranches??[],selectedRef:n,onSelect:i}),' +
  '(0,$.jsx)(ACt,{label:o.formatMessage({id:`git.managedWorktree.ref.remoteBranches`}),refs:u?.remoteBranches??[],selectedRef:n,onSelect:i}),' +
  '(0,$.jsx)(fC,{}),(0,$.jsx)(`p`,{className:`px-2 py-1 text-ui-sm text-foreground-subtle`,' +
  'children:o.formatMessage({id:`git.managedWorktree.ref.note`})})]})]})})}' +
  'function kCt({label:e,selected:t,onSelect:n,mono:r}){return(0,$.jsxs)(sC,' +
  '{onSelect:n,className:`justify-between gap-2`,children:[' +
  '(0,$.jsx)(`span`,{className:Z(`min-w-0 truncate`,r&&`font-mono text-ui-sm`),title:e,children:e}),' +
  't?(0,$.jsx)(Rc,{className:`size-4 shrink-0`}):null]})}' +
  'function ACt({label:e,refs:t,selectedRef:n,onSelect:r}){return t.length===0?null:' +
  '(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(fC,{}),' +
  '(0,$.jsx)(dC,{className:`text-ui-sm text-foreground-subtle`,children:e}),' +
  't.slice(0,TCt).map(e=>(0,$.jsx)(kCt,{label:e,mono:!0,selected:n===e,onSelect:()=>r(e)},e))]})}';

function fixture(host = HOST_FIXTURE, renderer = RENDERER_FIXTURE) {
  return withFile(
    withFile(
      withFile(clientFixture(), HOST, `${host}\n//ZP_HOST_END\n`),
      RENDERER_JS,
      `${renderer}\nconst a=1;\nexport{a};\n`,
    ),
    '/package.json',
    '{"name":"client","version":"4.2.1"}',
  );
}

function build(host = HOST_FIXTURE, renderer = RENDERER_FIXTURE) {
  return buildFixture([runtime, worktreeStartCommit], { only: [ID] }, fixture(host, renderer));
}

interface Commit {
  sha: string;
  shortSha: string;
  authorName: string;
  authoredAtMs: number;
  subject: string;
}

async function callListStartRefs(
  patchedHost: string,
  flags: Record<string, boolean>,
  run: (cwd: string, args: string[]) => unknown,
): Promise<{
  head: { sha: string; branchName: string | null } | null;
  localBranches: string[];
  remoteBranches: string[];
  commits: Commit[];
}> {
  const start = patchedHost.indexOf('async function j(');
  const end = patchedHost.indexOf('//ZP_HOST_END');
  const source = patchedHost.slice(start, end);
  return (await runInNewContext(`${source}; j({sourcePath:"/repo"})`, {
    f: () => ({ checkoutRoot: '/repo' }),
    r: (cwd: string, args: string[]) => run(cwd, args),
    __zcodePatches: { flags },
  })) as never;
}

interface Element {
  type: unknown;
  props: Record<string, unknown>;
  key?: unknown;
}

function collect(node: unknown, out: Element[] = []): Element[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collect(item, out);
    return out;
  }
  const element = node as Element;
  if ('type' in element && 'props' in element && element.props && typeof element.props === 'object') {
    out.push(element);
    const { children } = element.props;
    if (children !== undefined) collect(children, out);
  }
  return out;
}

function mountPicker(
  patched: string,
  options: {
    selectedRef?: string | null;
    commits?: Commit[];
    locale?: string;
  } = {},
): { tree: Element; selected: string[] } {
  const source = patched.slice(patched.indexOf('var TCt=30,ECt=7;'), patched.lastIndexOf('export{a};'));
  const selected: string[] = [];
  let slot = 0;
  const state = [
    true,
    {
      head: { sha: '0000000000000000000000000000000000000000', branchName: 'main' },
      localBranches: ['main', 'feature'],
      remoteBranches: ['origin/main'],
      commits: options.commits ?? [],
    },
  ];
  const intl = { formatMessage: ({ id }: { id: string }) => id };
  const jsx = (type: unknown, props: Record<string, unknown>, key?: unknown) => ({
    type,
    props: props ?? {},
    key,
  });
  const tree = runInNewContext(`${source}; OCt(ARG)`, {
    ARG: {
      projectId: 'project-1',
      workspaceIdentity: 'workspace-1',
      selectedRef: options.selectedRef ?? null,
      currentBranchLabel: 'main',
      onSelect: (value: string) => selected.push(value),
      className: '',
    },
    $: { jsx, jsxs: jsx, Fragment: 'Fragment' },
    Q: {
      useState: (initial: unknown) => {
        const value = slot < state.length ? state[slot] : initial;
        slot += 1;
        return [value, () => undefined];
      },
      useEffect: () => undefined,
    },
    J: () => ({ intl, locale: options.locale ?? 'zh-CN' }),
    ND: () => ({}),
    Z: (...values: unknown[]) => values.filter(Boolean).join(' '),
    q: { warn: () => undefined },
    iC: 'DropdownMenu',
    aC: 'Trigger',
    X: 'Button',
    bl: 'BranchIcon',
    zc: 'Chevron',
    oC: 'Content',
    dC: 'Label',
    fC: 'Separator',
    sC: 'Item',
    Rc: 'Check',
  });
  return { tree: tree as Element, selected };
}

const COMMITS: Commit[] = [
  {
    sha: 'c0ffee1234567890abcdef1234567890abcdef12',
    shortSha: 'c0ffee1',
    authorName: 'Alice',
    authoredAtMs: 1_700_000_000_000,
    subject: 'first change',
  },
  {
    sha: 'abcdef1234567890abcdef1234567890abcdef1234',
    shortSha: 'abcdef1',
    authorName: 'Bob',
    authoredAtMs: 1_700_000_100_000,
    subject: 'second change',
  },
];

describe(`${ID} build`, () => {
  it('adds recent commits to the git start-ref list and the picker', async () => {
    const { manifest, files } = await build();
    expect(manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const host = files.get(HOST)!;
    const renderer = files.get(RENDERER_JS)!;
    expect(host).toContain('globalThis.__zcodePatches?.flags?.["worktree-start-commit"]===true');
    expect(host).toContain('commits:__zpCommits}}');
    expect(host).toContain('"log","HEAD","--branches","--tags","--remotes"');
    expect(renderer).toContain('locale:__zpLocale');
    expect(renderer).toContain('commits.slice(0,30).map(__zpC=>');
    expect(manifest.units.find((unit) => unit.id === ID)!.markers).toEqual({
      [HOST]: 2,
      [RENDERER_JS]: 3,
    });
  });

  it('stops when any anchor is missing or duplicated', async () => {
    await expect(build('const host=1;\n', RENDERER_FIXTURE)).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    await expect(build(HOST_FIXTURE, 'const renderer=1;\n')).rejects.toMatchObject({
      code: 'anchor-missing',
    });
    await expect(build(`${HOST_FIXTURE}\n${HOST_FIXTURE}`, RENDERER_FIXTURE)).rejects.toMatchObject({
      code: 'anchor-count',
    });
    await expect(build(HOST_FIXTURE, `${RENDERER_FIXTURE}\n${RENDERER_FIXTURE}`)).rejects.toMatchObject({
      code: 'anchor-count',
    });
  });
});

describe(`${ID} host listStartRefs`, () => {
  it('parses git log commits with short sha, author, time and subject when the unit is on', async () => {
    const { files } = await build();
    const host = files.get(HOST)!;
    const calls: Array<{ cwd: string; args: string[] }> = [];
    const result = await callListStartRefs(host, { [ID]: true }, (cwd, args) => {
      calls.push({ cwd, args });
      if (args[0] === 'rev-parse') return { exitCode: 0, stdout: 'abc123\n' };
      if (args[0] === 'symbolic-ref') return { exitCode: 0, stdout: 'main\n' };
      if (args[0] === 'for-each-ref') {
        return {
          exitCode: 0,
          stdout: 'refs/heads/main\nrefs/remotes/origin/dev\nrefs/remotes/origin/HEAD\n',
        };
      }
      if (args[0] === 'log') {
        return {
          exitCode: 0,
          stdout:
            '1111111111111111111111111111111111111111\t1111111\tAlice\t1700000000\tFix the start\tpath\n' +
            '2222222222222222222222222222222222222222\t2222222\tBob\t1700000100\tSecond change\n',
        };
      }
      return { exitCode: 1, stdout: '' };
    });
    expect(result.head).toEqual({ sha: 'abc123', branchName: 'main' });
    expect(result.localBranches).toEqual(['main']);
    expect(result.remoteBranches).toEqual(['origin/dev']);
    expect(result.commits).toEqual([
      {
        sha: '1111111111111111111111111111111111111111',
        shortSha: '1111111',
        authorName: 'Alice',
        authoredAtMs: 1700000000000,
        subject: 'Fix the start\tpath',
      },
      {
        sha: '2222222222222222222222222222222222222222',
        shortSha: '2222222',
        authorName: 'Bob',
        authoredAtMs: 1700000100000,
        subject: 'Second change',
      },
    ]);
    const log = calls.find((call) => call.args[0] === 'log');
    expect(log?.cwd).toBe('/repo');
    expect(log?.args).toContain('--max-count=30');
    expect(log?.args).toContain('--format=%H%x09%h%x09%an%x09%at%x09%s');
  });

  it('leaves commits empty when the unit is off, git log fails or the runner throws', async () => {
    const { files } = await build();
    const host = files.get(HOST)!;
    let logCalls = 0;
    const off = await callListStartRefs(host, {}, (_cwd, args) => {
      if (args[0] === 'rev-parse') return { exitCode: 0, stdout: 'abc123\n' };
      if (args[0] === 'symbolic-ref') return { exitCode: 0, stdout: 'main\n' };
      if (args[0] === 'for-each-ref') return { exitCode: 0, stdout: 'refs/heads/main\n' };
      if (args[0] === 'log') logCalls += 1;
      return { exitCode: 0, stdout: '' };
    });
    expect(off.commits).toEqual([]);
    expect(logCalls).toBe(0);

    const failed = await callListStartRefs(host, { [ID]: true }, (_cwd, args) => {
      if (args[0] === 'rev-parse') return { exitCode: 0, stdout: 'abc123\n' };
      if (args[0] === 'symbolic-ref') return { exitCode: 0, stdout: 'main\n' };
      if (args[0] === 'for-each-ref') return { exitCode: 0, stdout: 'refs/heads/main\n' };
      return { exitCode: 128, stdout: '' };
    });
    expect(failed.commits).toEqual([]);

    const thrown = await callListStartRefs(host, { [ID]: true }, (_cwd, args) => {
      if (args[0] === 'rev-parse') return { exitCode: 0, stdout: 'abc123\n' };
      if (args[0] === 'symbolic-ref') return { exitCode: 0, stdout: 'main\n' };
      if (args[0] === 'for-each-ref') return { exitCode: 0, stdout: 'refs/heads/main\n' };
      throw new Error('git unavailable');
    });
    expect(thrown.commits).toEqual([]);
  });
});

describe(`${ID} renderer start-ref picker`, () => {
  it('lists recent commits under a localized heading and selects their full sha', async () => {
    const { files } = await build();
    const renderer = files.get(RENDERER_JS)!;
    const { tree, selected } = mountPicker(renderer, { commits: COMMITS });
    const elements = collect(tree);
    const heading = elements.find((element) => element.props.children === '最近提交');
    expect(heading).toBeDefined();
    const row = elements.find((element) => element.props.label === 'c0ffee1 first change');
    expect(row).toBeDefined();
    expect(row?.props.mono).toBe(true);
    expect(row?.props.selected).toBe(false);
    (row!.props.onSelect as () => void)();
    expect(selected).toEqual(['c0ffee1234567890abcdef1234567890abcdef12']);

    const english = mountPicker(renderer, { commits: COMMITS, locale: 'en-US' });
    expect(
      collect(english.tree).find((element) => element.props.children === 'Recent commits'),
    ).toBeDefined();
  });

  it('shows the short sha for a commit ref and keeps branch refs unchanged', async () => {
    const { files } = await build();
    const renderer = files.get(RENDERER_JS)!;
    const commit = mountPicker(renderer, {
      commits: COMMITS,
      selectedRef: COMMITS[0]!.sha,
    });
    const commitElements = collect(commit.tree);
    expect(commitElements.find((element) => element.props.children === 'c0ffee1')).toBeDefined();
    const row = commitElements.find((element) => element.props.label === 'c0ffee1 first change');
    expect(row?.props.selected).toBe(true);

    const branch = mountPicker(renderer, {
      commits: COMMITS,
      selectedRef: 'feature',
    });
    expect(collect(branch.tree).find((element) => element.props.children === 'feature')).toBeDefined();
  });

  it('hides the commit section when the source lists no commits', async () => {
    const { files } = await build();
    const renderer = files.get(RENDERER_JS)!;
    const { tree } = mountPicker(renderer, { commits: [] });
    const elements = collect(tree);
    expect(elements.find((element) => element.props.children === '最近提交')).toBeUndefined();
    expect(
      elements.find((element) => typeof element.props.label === 'string' && element.props.mono),
    ).toBeUndefined();
  });
});
