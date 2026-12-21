import { describe, expect, it } from 'vitest';

import { buildFixture, clientFixture, HOST, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { worktreeNestedRepo } from './patch.js';

const HOST_FIXTURE = `
async function start(B,g,Xr,j,V,Qd,qM,X,t){
let Le=(await g(B.projectId)).roots.find(ae=>ae.isPrimary)?.rootPath;if(!Le||!Xr(Le,B.workspacePath))throw new Error("worktree.not-primary-root");return await j(B)?V({record:{id:Qd(),kind:"new-task",projectId:B.projectId,workspacePath:B.workspacePath,...qM(B),phase:"creating",ref:B.ref,worktreePath:null,output:"",error:null,promptText:"",parentSessionId:null,createdAt:t()},envelope:X,sourcePath:B.workspacePath,created:null,sessionId:"s",sentCommand:null,commandId:"c",localMode:!1,running:!1}):{ok:!1,error:{code:"unsupported-agent"}}}
async function fork(B,e,X,qM,Qd,V){
let se=(await e.repository()).resolveSessionDirectories({workspacePath:B.workspacePath,...qM(B),taskId:X.sessionId});if(!se.projectId)throw new Error("worktree.requires-project");return V({record:{id:Qd(),kind:"fork",projectId:se.projectId,workspacePath:B.workspacePath,...qM(B),phase:"creating",ref:null,worktreePath:null,output:"",error:null,promptText:null,parentSessionId:X.sessionId,createdAt:0},envelope:X,sourcePath:se.cwd??se.workspacePath,created:null,sessionId:"s",sentCommand:null,commandId:"c",localMode:!1,running:!1})}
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
    expect(build.manifest.units[1]!.markers).toEqual({ [HOST]: 5 });
    const text = build.files.get(HOST)!;
    expect(text).toContain('typeof B.repoRoot==="string"');
    expect(text).toContain('sourcePath:__zpSource,created:null');
    expect(text).toContain('listStartRefs({sourcePath:__zpSource})');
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
