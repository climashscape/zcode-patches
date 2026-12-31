import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { gitWorkbench } from './patch.js';

const ID = 'git-workbench';

real(`${ID} unit on the installed client`, () => {
  it('builds every host, renderer and intl anchor and passes verification', async () => {
    const build = await buildReal([gitWorkbench]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const host = build.entries.get('/out/host/index.js')!;
    expect(host).toContain('async getGitWorkbenchCapabilities()');
    expect(host).toContain('async getCommitDetails(S,k)');
    expect(host).toContain('async getCommitFileDiff(S,k,P)');
    expect(host).toContain('--fixed-strings');
    const rendererPath = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry.path),
    )?.path;
    expect(rendererPath).toBeDefined();
    const renderer = build.entries.get(rendererPath!)!;
    expect(renderer).toContain('__zpGW=globalThis.__zcodePatchesGitWorkbench?.usePane(');
    expect(renderer).toContain('"data-zp-git-mode":__zpGW?.mode??"changes"');
    expect(renderer).toContain('__zpGW?.renderModeBar?.({sourceId:M.id,changes:N,loading:n.loading})');
    expect(renderer).toContain(
      '__zpGW?.renderSourceBar?.({sourceId:j.id,options:n.sourceOptions.map(e=>({id:e.id,label:g.formatMessage({id:U2n(e.id)}),disabled:e.disabled})),onSelect:ee})',
    );
    expect(renderer).toContain('??(0,$.jsxs)(p_,{value:j.id,onValueChange:ee');
    expect(renderer).toContain('?`unstaged`:`branch`');
    expect(renderer).toContain('__zpGW?.renderRowControls?.({change:e,sourceId:__zpSource})');
    expect(renderer).toContain('__zpGW?.renderRowMenu?.({change:e,sourceId:__zpSource})');
    expect(renderer).toContain('__zpGW?.renderHistory?.({gitService:h,gitState:n,workspacePath:t');
    expect(renderer).toContain('requestOpenHistory?.(e)');
    expect(renderer).toContain('zp-open-git-history');
    const openReview = /openReviewTab:\(\)=>[\w$]+\(([\w$]+)\)/.exec(renderer);
    expect(openReview).not.toBeNull();
    expect(renderer).toContain(`registerOpenGit?.(()=>{${openReview![1]}()})`);
    const intlPath = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/IntlProvider-[\w-]+\.js$/.test(entry.path),
    )?.path;
    expect(intlPath).toBeDefined();
    const intl = build.entries.get(intlPath!)!;
    expect(intl).toContain('"zp.gitWorkbench.history":`打开 Git 历史`');
    expect(intl).toContain('"zp.gitWorkbench.history":`Open Git history`');
    const cssPath = build.manifest.entries.find((entry) => entry.path.endsWith('.css'))?.path;
    expect(cssPath).toBeDefined();
    expect(build.entries.get(cssPath!)).toContain('html[data-zp-on~="git-workbench"]');
  }, 180_000);
});
