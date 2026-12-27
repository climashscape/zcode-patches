import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { buildFixture, clientFixture, HOST, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { worktreeNestedRepo } from './patch.js';

const HOST_FIXTURE = `
async function start(B,g,Xr,j,V,Qd,qM,X,t,e,Bu,oI,gM,Or,xI,gke){
let se=X.payload;
let Le=(await g(B.projectId)).roots.find(ae=>ae.isPrimary)?.rootPath;if(!Le||!Xr(Le,B.workspacePath))throw new Error("worktree.not-primary-root");return await j(B)?V({record:{id:Qd(),kind:"new-task",projectId:B.projectId,workspacePath:B.workspacePath,...qM(B),phase:"creating",ref:B.ref,worktreePath:null,output:"",error:null,promptText:"",parentSessionId:null,createdAt:t()},envelope:X,sourcePath:B.workspacePath,created:null,sessionId:"s",sentCommand:null,commandId:"c",localMode:!1,running:!1}):{ok:!1,error:{code:"unsupported-agent"}}}
async function fork(B,e,X,qM,Qd,V,t){
let se=(await e.repository()).resolveSessionDirectories({workspacePath:B.workspacePath,...qM(B),taskId:X.sessionId});if(!se.projectId)throw new Error("worktree.requires-project");return V({record:{id:Qd(),kind:"fork",projectId:se.projectId,workspacePath:B.workspacePath,...qM(B),phase:"creating",ref:null,worktreePath:null,output:"",error:null,promptText:null,parentSessionId:X.sessionId,createdAt:t()},envelope:X,sourcePath:se.cwd??se.workspacePath,created:null,sessionId:"s",sentCommand:null,commandId:"c",localMode:!1,running:!1})}
async function create(B,e,X){let se=await e.git.create({sourcePath:B.sourcePath,...X?{initializeBranch:X}:{},...B.record.ref?{startRef:B.record.ref}:{},...B.record.kind==="fork"?{carryChanges:!0}:{}},{});return se}
const svc={async listStartRefs(B){let se=(await g(B.projectId)).roots.find(Ce=>Ce.isPrimary)?.rootPath;return se?await e.git.listStartRefs({sourcePath:se}):null}};
`;

function fixture(host = HOST_FIXTURE) {
  return withFile(
    withFile(clientFixture(), HOST, host),
    '/package.json',
    '{"name":"client","version":"4.2.1"}',
  );
}

describe('worktree-nested-repo build', () => {
  it('rewrites source repo selection in startNewTask, forkToWorktree and listStartRefs', async () => {
    const build = await buildFixture(
      [runtime, worktreeNestedRepo],
      { only: ['worktree-nested-repo'] },
      fixture(),
    );
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'worktree-nested-repo']);
    expect(build.manifest.units[1]!.markers).toEqual({ [HOST]: 7 });
    const text = build.files.get(HOST)!;
    expect(text).toContain('typeof B.repoRoot==="string"');
    expect(text).toContain('typeof B.worktreeRoot==="string"');
    expect(text).toContain('sourcePath:__zpSource,created:null');
    expect(text).toContain('listStartRefs({sourcePath:__zpSource})');
    expect(text).toContain('carryChanges:B.carryChanges!==!1');
    expect(text).toContain('B.record.kind==="fork"&&B.record.carryChanges!==!1');
  });

  it('stops when any host anchor is missing or duplicated', async () => {
    await expect(
      buildFixture(
        [runtime, worktreeNestedRepo],
        { only: ['worktree-nested-repo'] },
        fixture('const keep=1;\n'),
      ),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    await expect(
      buildFixture(
        [runtime, worktreeNestedRepo],
        { only: ['worktree-nested-repo'] },
        fixture(`${HOST_FIXTURE}\n${HOST_FIXTURE}`),
      ),
    ).rejects.toMatchObject({ code: 'anchor-count' });
  });
});

function isInside(parent: string, child: string): boolean {
  const base = parent.replace(/\/+$/, '');
  return child === parent || child.startsWith(`${base}/`);
}

async function patchedHost(): Promise<string> {
  const build = await buildFixture(
    [runtime, worktreeNestedRepo],
    { only: ['worktree-nested-repo'] },
    fixture(),
  );
  return build.files.get(HOST)!;
}

function startEnv(overrides: Record<string, unknown> = {}) {
  const captured: Array<Record<string, unknown>> = [];
  const e = {
    git: {
      resolveManagedWorktree: (path: string) =>
        Promise.resolve(
          path === '/wt'
            ? { worktreeRoot: '/wt', sourceRoot: '/proj' }
            : path === '/nested-wt'
              ? { worktreeRoot: '/nested-wt', sourceRoot: '/proj/nested' }
              : null,
        ),
      listStartRefs: () => Promise.resolve({ head: { sha: 'abc123' } }),
    },
    repository: () =>
      Promise.resolve({
        resolveSessionDirectories: () => ({ projectId: 'p1', cwd: '/proj', workspacePath: '/proj' }),
      }),
  };
  const env: Record<string, unknown> = {
    __zcodePatches: { flags: { 'worktree-nested-repo': true } },
    Xr: (a: string, b: string) => a === b,
    Bu: isInside,
    oI: (from: string, to: string) => (isInside(from, to) ? to.slice(from.length + 1) : ''),
    gM: (a: string, b: string) => (b ? `${a.replace(/\/+$/, '')}/${b}` : a),
    j: () => Promise.resolve(true),
    V: (state: Record<string, unknown>) => {
      captured.push(state);
      return { ok: true, creationId: (state.record as { id: string }).id };
    },
    Qd: () => 'id1',
    qM: () => ({}),
    X: {
      type: 'createSession',
      commandId: 'cmd1',
      payload: { firstInput: { text: 'hello' } },
    },
    t: () => 123456,
    g: () =>
      Promise.resolve({
        roots: [
          { rootPath: '/proj', isPrimary: true },
          { rootPath: '/other', isPrimary: false },
        ],
      }),
    Or: (code: string) => ({ code }),
    xI: 'sess_',
    gke: (envValue: { payload?: { sessionId?: string } }) => envValue?.payload?.sessionId,
    e,
    ...overrides,
  };
  return { env, captured };
}

describe('worktree-nested-repo runtime', () => {
  it('starts a new task directly inside an existing managed worktree', async () => {
    const host = await patchedHost();
    const source = host.slice(host.indexOf('async function start('), host.indexOf('async function fork('));
    const { env, captured } = startEnv({
      B: { projectId: 'p1', workspacePath: '/proj', worktreeRoot: '/wt' },
    });
    const result = await runInNewContext(
      `${source};(async()=>await start(B,g,Xr,j,V,Qd,qM,X,t,e,Bu,oI,gM,Or,xI,gke))()`,
      { ...env },
    );
    // `start` takes B as its first parameter in the fixture.
    expect(result).toEqual({ ok: true, creationId: 'id1' });
    expect(captured).toHaveLength(1);
    const state = captured[0] as {
      record: { kind: string; worktreePath: string; ref: null; promptText: string };
      created: { worktree: { path: string; head: string; sourceRoot: string }; cwd: string };
      sourcePath: string;
    };
    expect(state.record.kind).toBe('new-task');
    expect(state.record.worktreePath).toBe('/wt');
    expect(state.record.ref).toBeNull();
    expect(state.record.promptText).toBe('hello');
    expect(state.created.worktree).toEqual({ path: '/wt', head: 'abc123', sourceRoot: '/proj' });
    expect(state.created.cwd).toBe('/wt');
    expect(state.sourcePath).toBe('/proj');
  });

  it('maps a project subdirectory into the selected worktree and rejects unknown ones', async () => {
    const host = await patchedHost();
    const source = host.slice(host.indexOf('async function start('), host.indexOf('async function fork('));
    const nested = startEnv({
      B: { projectId: 'p1', workspacePath: '/proj/sub', worktreeRoot: '/wt' },
      g: () =>
        Promise.resolve({
          roots: [
            { rootPath: '/proj/sub', isPrimary: true },
            { rootPath: '/other', isPrimary: false },
          ],
        }),
      e: {
        git: {
          resolveManagedWorktree: () => Promise.resolve({ worktreeRoot: '/wt', sourceRoot: '/proj' }),
          listStartRefs: () => Promise.resolve({ head: { sha: 'abc123' } }),
        },
      },
    });
    await runInNewContext(`${source};(async()=>await start(B,g,Xr,j,V,Qd,qM,X,t,e,Bu,oI,gM,Or,xI,gke))()`, {
      ...nested.env,
    });
    expect((nested.captured[0] as { created: { cwd: string } }).created.cwd).toBe('/wt/sub');

    const missing = startEnv({
      B: { projectId: 'p1', workspacePath: '/proj', worktreeRoot: '/nope' },
    });
    await expect(
      runInNewContext(`${source};(async()=>await start(B,g,Xr,j,V,Qd,qM,X,t,e,Bu,oI,gM,Or,xI,gke))()`, {
        ...missing.env,
      }),
    ).rejects.toThrow('worktree.not-managed');
    expect(source).toContain('__zpExisting');
  });

  it('records the fork carry option and only passes carryChanges when allowed', async () => {
    const host = await patchedHost();
    const createSource = host.slice(host.indexOf('async function create('), host.indexOf('const svc='));
    const calls: Array<Record<string, unknown>> = [];
    const createEnv = {
      e: {
        git: {
          create: (args: Record<string, unknown>) => {
            calls.push(args);
            return Promise.resolve({ ok: true });
          },
        },
      },
    };
    for (const [carry, expected] of [
      [false, false],
      [true, true],
      [undefined, true],
    ] as const) {
      await runInNewContext(`${createSource};create(B,e,X)`, {
        ...createEnv,
        B: { sourcePath: '/proj', record: { kind: 'fork', ref: null, carryChanges: carry } },
        X: undefined,
      });
      expect('carryChanges' in calls.at(-1)!).toBe(expected);
    }

    const forkSource = host.slice(
      host.indexOf('async function fork('),
      host.indexOf('async function create('),
    );
    const forkEnv = startEnv();
    const forkCalls: Array<{ record: { carryChanges: boolean } }> = [];
    const runFork = (carryChanges: boolean | undefined) =>
      runInNewContext(`${forkSource};(async()=>await fork(B,e,X,qM,Qd,V,t))()`, {
        ...forkEnv.env,
        B: { workspacePath: '/proj', carryChanges },
        X: { type: 'forkAssistant', sessionId: 'sess' },
        V: (state: { record: { carryChanges: boolean } }) => {
          forkCalls.push(state);
          return { ok: true };
        },
        Qd: () => 'id1',
        qM: () => ({}),
        t: () => 123456,
      });
    await runFork(false);
    await runFork(undefined);
    expect(forkCalls.map((item) => item.record.carryChanges)).toEqual([false, true]);
    expect(createSource).toContain('B.record.kind==="fork"&&B.record.carryChanges!==!1');
    expect(forkSource).toContain('carryChanges:B.carryChanges!==!1');
  });
});
