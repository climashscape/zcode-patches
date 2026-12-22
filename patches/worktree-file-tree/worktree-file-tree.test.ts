import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { buildFixture, clientFixture, RENDERER_JS, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { worktreeFileTree } from './patch.js';

const ID = 'worktree-file-tree';

/** The code-viewer/file-manager branch of the side pane in the shape 4.2.1 ships it. */
const CODE_VIEWER_BRANCH =
  'function Pane(a,l,u,Te,t,B,j,ae,oe,V,Z5n,i,dt,G,Je,wE,p,Le,ze,d,f){return ' +
  'a.type===`code-viewer`||a.type===`file-manager`?(0,$.jsx)(SXn,{' +
  'markdownSelectionTarget:{sessionId:p,workspaceKey:Le,draftScopeKey:ze},' +
  'source:a.source,' +
  'target:a.type===`file-manager`?a.target:{workspacePath:a.source.workspacePath??l,' +
  'workspaceIdentity:a.source.workspacePath?a.source.workspaceIdentity:d,' +
  'workspaceRemoteSessionId:a.source.workspacePath?a.source.workspaceRemoteSessionId:f},' +
  'mobileOverlay:Te,canOpenLocalFileManager:!!t,onNavigate:e=>B(a.id,e),' +
  '...a.type===`code-viewer`?{appliedFocusRequestId:a.appliedFocusRequestId,' +
  'onFocusRequestApplied:e=>V(a.id,e)}:{},' +
  'onClose:()=>j(a.id),workspacePath:u??l,onOpenBrowserUrl:ae,onOpenCodeViewer:oe,' +
  'renderHeavyContent:Z5n({isActiveTab:a.id===Je,' +
  'isMediaPreview:a.source?.type===`media`||a.source?.type===`file`&&wE(a.source.path)!==null,' +
  'isMobileOverlay:Te,isResizeSettling:dt,isSidePaneVisible:i,visibleInlineSizePx:G})}):null}\n';

function fixture(rendererJs: string = CODE_VIEWER_BRANCH) {
  return withFile(
    withFile(clientFixture(), RENDERER_JS, `${rendererJs}const a=1;\nexport{a};\n`),
    '/package.json',
    '{"name":"client","version":"4.2.1"}',
  );
}

function build(rendererJs: string = CODE_VIEWER_BRANCH) {
  return buildFixture([runtime, worktreeFileTree], { only: [ID] }, fixture(rendererJs));
}

interface Runtime {
  flags: Record<string, boolean>;
  values: Record<string, unknown>;
}

function mount(
  patched: string,
  input: {
    tab: Record<string, unknown>;
    abs?: string;
    cwd?: string;
    runtime?: Runtime;
    gitScope?: unknown;
  },
): { type: unknown; props: Record<string, unknown> } {
  const source = patched.slice(patched.indexOf('function Pane('), patched.indexOf('const a=1;'));
  const noop = () => undefined;
  const args = [
    input.tab,
    input.abs ?? '/workspace/default',
    input.cwd,
    false,
    true,
    noop,
    noop,
    noop,
    noop,
    noop,
    () => ({}),
    true,
    false,
    800,
    'active-tab',
    () => null,
    'session-1',
    'workspace-key',
    'draft-key',
    undefined,
    undefined,
  ];
  return runInNewContext(`${source};Pane(...ARGS)`, {
    $: { jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }) },
    SXn: 'FileManagerPane',
    Z5n: () => ({}),
    wE: () => null,
    ARGS: args,
    __zcodePatches: input.runtime,
    __zcodePatchesGitScope: input.gitScope,
  }) as { type: unknown; props: Record<string, unknown> };
}

const on: Runtime = { flags: { [ID]: true }, values: {} };
const off: Runtime = { flags: { [ID]: false }, values: {} };

/** Stand-in for the git-session-scope load-time API, matching its target rewrite rules. */
function focusedScope(repo: string | null, session = 'session-1') {
  const fileTreeRoot = (workspacePath: string, sessionId: string | null | undefined): string | null =>
    sessionId === session && workspacePath === '/workspace/default' ? repo : null;
  const applyFileTreeRoot = (
    target: unknown,
    workspacePath: string,
    sessionId: string | null | undefined,
  ): unknown => {
    if (!target || typeof target !== 'object') return target;
    const record = target as Record<string, unknown>;
    const root = fileTreeRoot(workspacePath, sessionId);
    if (!root || record.workspacePath !== workspacePath) return target;
    return {
      ...record,
      workspacePath: root,
      workspaceRoot:
        typeof record.workspaceRoot === 'string' && record.workspaceRoot.trim()
          ? record.workspaceRoot
          : workspacePath,
    };
  };
  return { fileTreeRoot, applyFileTreeRoot };
}

const codeViewer = (workspacePath?: string) => ({
  type: 'code-viewer',
  id: 'tab-1',
  source: {
    type: 'file',
    path: '/worktree/repo/note.txt',
    ...(workspacePath === undefined ? {} : { workspacePath }),
    workspaceIdentity: 'identity-a',
    workspaceRemoteSessionId: 'remote-a',
  },
});

describe(`${ID} unit build`, () => {
  it('rewrites the code-viewer tree fallback and carries one marker', async () => {
    const { manifest, files } = await build();
    expect(manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    expect(manifest.units.find((unit) => unit.id === ID)!.markers[RENDERER_JS]).toBe(1);
    const js = files.get(RENDERER_JS)!;
    const flag = 'globalThis.__zcodePatches?.flags?.["worktree-file-tree"]===true';
    expect(js).toContain(
      `workspacePath:(${flag}&&u&&u!==l?u:void 0)` +
        '??globalThis.__zcodePatchesGitScope?.fileTreeRoot?.(l,p)' +
        `??(${flag}?u:void 0)??a.source.workspacePath??l,` +
        'workspaceRoot:a.source.workspacePath??l,',
    );
    expect(js).toContain(
      `target:a.type===\`file-manager\`?(${flag}&&u&&u!==l&&a.target?.workspacePath===l` +
        '?{...a.target,workspacePath:u,workspaceRoot:a.target?.workspaceRoot??l}:' +
        '(globalThis.__zcodePatchesGitScope?.applyFileTreeRoot?.(a.target,l,p)??a.target))',
    );
    expect(js).toContain(
      `workspacePath:(${flag}&&u&&u!==l?u:void 0)` +
        '??globalThis.__zcodePatchesGitScope?.fileTreeRoot?.(l,p)??u??l,',
    );
    expect(js.split(`zcode-patches:${ID}`).length - 1).toBe(1);
  });

  it('refuses a branch that matches zero or several times', async () => {
    await expect(build(`${CODE_VIEWER_BRANCH}${CODE_VIEWER_BRANCH}`)).rejects.toMatchObject({
      code: 'anchor-count',
    });
    await expect(build('const nothing=1;\n')).rejects.toMatchObject({ code: 'anchor-missing' });
  });

  it('stops with target-missing when the renderer bundle is absent', async () => {
    const files = fixture().filter((file) => file.path !== RENDERER_JS);
    await expect(buildFixture([worktreeFileTree, runtime], { only: [ID] }, files)).rejects.toMatchObject({
      code: 'target-missing',
      detail: { unit: ID, target: 'rendererJs' },
    });
  });
});

describe(`${ID} patched side pane`, () => {
  it('prefers the task cwd for the tree target in worktree tasks while on', async () => {
    const { files } = await build();
    const element = mount(files.get(RENDERER_JS)!, {
      tab: codeViewer('/workspace/default'),
      cwd: '/workspace/worktrees/3107/repo',
      runtime: on,
    });
    expect(element.props.workspacePath).toBe('/workspace/worktrees/3107/repo');
    expect(element.props.target).toMatchObject({
      workspacePath: '/workspace/worktrees/3107/repo',
      workspaceIdentity: 'identity-a',
      workspaceRemoteSessionId: 'remote-a',
    });
  });

  it('keeps the source workspace and fallback when the unit is off or no task cwd exists', async () => {
    const { files } = await build();
    const offElement = mount(files.get(RENDERER_JS)!, {
      tab: codeViewer('/workspace/default'),
      cwd: '/workspace/worktrees/3107/repo',
      runtime: off,
    });
    expect(offElement.props.target).toMatchObject({ workspacePath: '/workspace/default' });

    const normalElement = mount(files.get(RENDERER_JS)!, {
      tab: codeViewer('/workspace/default'),
      runtime: on,
    });
    expect(normalElement.props.target).toMatchObject({ workspacePath: '/workspace/default' });

    const bareElement = mount(files.get(RENDERER_JS)!, {
      tab: codeViewer(),
      cwd: '/workspace/worktrees/3107/repo',
      runtime: on,
    });
    expect(bareElement.props.target).toMatchObject({
      workspacePath: '/workspace/worktrees/3107/repo',
    });
  });

  it('leaves file-manager tabs on their own target', async () => {
    const { files } = await build();
    const element = mount(files.get(RENDERER_JS)!, {
      tab: { type: 'file-manager', id: 'tab-2', source: {}, target: { workspacePath: '/from-tab' } },
      cwd: '/workspace/worktrees/3107/repo',
      runtime: on,
    });
    expect(element.props.target).toMatchObject({ workspacePath: '/from-tab' });
  });

  it('uses the task cwd for a file-manager tab rooted at the project workspace', async () => {
    const { files } = await build();
    const tab = {
      type: 'file-manager',
      id: 'tab-2',
      source: {},
      target: { workspacePath: '/workspace/default', workspaceIdentity: 'identity-a' },
    };
    const element = mount(files.get(RENDERER_JS)!, {
      tab,
      cwd: '/workspace/worktrees/3107/repo',
      runtime: on,
    });
    expect(element.props.target).toMatchObject({
      workspacePath: '/workspace/worktrees/3107/repo',
      workspaceIdentity: 'identity-a',
    });

    const offElement = mount(files.get(RENDERER_JS)!, {
      tab,
      cwd: '/workspace/worktrees/3107/repo',
      runtime: off,
    });
    expect(offElement.props.target).toMatchObject({ workspacePath: '/workspace/default' });
  });

  it('focuses the file tree on the session repository when the scope resolves one', async () => {
    const { files } = await build();
    const scope = focusedScope('/workspace/default/repos/alpha');
    const tab = {
      type: 'file-manager',
      id: 'tab-2',
      source: {},
      target: { workspacePath: '/workspace/default', workspaceIdentity: 'identity-a' },
    };
    const element = mount(files.get(RENDERER_JS)!, { tab, runtime: on, gitScope: scope });
    expect(element.props.target).toMatchObject({
      workspacePath: '/workspace/default/repos/alpha',
      workspaceRoot: '/workspace/default',
      workspaceIdentity: 'identity-a',
    });
    expect(element.props.workspacePath).toBe('/workspace/default/repos/alpha');

    const viewer = mount(files.get(RENDERER_JS)!, { tab: codeViewer(), runtime: on, gitScope: scope });
    expect(viewer.props.target).toMatchObject({
      workspacePath: '/workspace/default/repos/alpha',
      workspaceRoot: '/workspace/default',
    });
    expect(viewer.props.workspacePath).toBe('/workspace/default/repos/alpha');

    const viewerWithRoot = mount(files.get(RENDERER_JS)!, {
      tab: codeViewer('/workspace/default'),
      runtime: on,
      gitScope: scope,
    });
    expect(viewerWithRoot.props.target).toMatchObject({
      workspacePath: '/workspace/default/repos/alpha',
    });
  });

  it('keeps explicit targets, unrelated sessions and the worktree cwd ahead of the focused repo', async () => {
    const { files } = await build();
    const scope = focusedScope('/workspace/default/repos/alpha');
    const explicit = {
      type: 'file-manager',
      id: 'tab-3',
      source: {},
      target: { workspacePath: '/workspace/default/repos/beta' },
    };
    const explicitElement = mount(files.get(RENDERER_JS)!, {
      tab: explicit,
      runtime: on,
      gitScope: scope,
    });
    expect(explicitElement.props.target).toMatchObject({
      workspacePath: '/workspace/default/repos/beta',
    });

    const otherSession = mount(files.get(RENDERER_JS)!, {
      tab: {
        type: 'file-manager',
        id: 'tab-4',
        source: {},
        target: { workspacePath: '/workspace/default' },
      },
      runtime: on,
      gitScope: focusedScope('/workspace/default/repos/alpha', 'session-other'),
    });
    expect(otherSession.props.target).toMatchObject({ workspacePath: '/workspace/default' });

    const worktree = mount(files.get(RENDERER_JS)!, {
      tab: {
        type: 'file-manager',
        id: 'tab-5',
        source: {},
        target: { workspacePath: '/workspace/default' },
      },
      cwd: '/workspace/worktrees/3107/repo',
      runtime: on,
      gitScope: scope,
    });
    expect(worktree.props.target).toMatchObject({
      workspacePath: '/workspace/worktrees/3107/repo',
      workspaceRoot: '/workspace/default',
    });
    expect(worktree.props.workspacePath).toBe('/workspace/worktrees/3107/repo');

    // A normal task reports its workspace as cwd; it must not shadow the focused repository.
    const sameRootCwd = mount(files.get(RENDERER_JS)!, {
      tab: {
        type: 'file-manager',
        id: 'tab-5b',
        source: {},
        target: { workspacePath: '/workspace/default' },
      },
      cwd: '/workspace/default',
      runtime: on,
      gitScope: scope,
    });
    expect(sameRootCwd.props.target).toMatchObject({
      workspacePath: '/workspace/default/repos/alpha',
    });
    expect(sameRootCwd.props.workspacePath).toBe('/workspace/default/repos/alpha');

    const withoutScope = mount(files.get(RENDERER_JS)!, {
      tab: {
        type: 'file-manager',
        id: 'tab-6',
        source: {},
        target: { workspacePath: '/workspace/default' },
      },
      runtime: on,
    });
    expect(withoutScope.props.target).toMatchObject({ workspacePath: '/workspace/default' });
  });
});
