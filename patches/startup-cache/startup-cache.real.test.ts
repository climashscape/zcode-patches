import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { startupCache } from './patch.js';

real('startup-cache on the installed client', () => {
  it('builds and passes every verification check', async () => {
    const build = await buildReal([startupCache]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'startup-cache']);
    expect(build.manifest.units[1]!.markers).toEqual({ '/out/host/index.js': 5 });
    const text = build.entries.get('/out/host/index.js')!;
    const guard = 'globalThis.__zcodePatches?.hooks?.["startup-cache"]';
    const workspace = /async readWorkspacePresentation\((\w+)\)\{/.exec(text)?.[1];
    expect(workspace).toBeTruthy();
    expect(text).toContain(
      `async readWorkspacePresentation(${workspace}){try{const __zpCached=await ${guard}?.presentation?.(${workspace});if(__zpCached)return __zpCached}catch(error){};/*zcode-patches:startup-cache*/let F=Date.now();`,
    );
    const put = text.indexOf(`try{await ${guard}?.putPresentation?.(${workspace},`);
    expect(put).toBeGreaterThanOrEqual(0);
    expect(text.slice(put, put + 300)).toMatch(
      /^try\{await .+?\)\}catch\(error\)\{\};\/\*zcode-patches:startup-cache\*\/return \w+\.info\(/,
    );
    expect(text).toMatch(
      /function \w+\(\w+\)\{return\{list:\w+\(async\(\)=>\{try\{const __zpCached=await globalThis\.__zcodePatches\?\.hooks\?\.\["startup-cache"\]\?\.scenes\?\.\(\);if\(__zpCached\)return __zpCached\}catch\(error\)\{\}const __zpFresh=await \w+\(\w+\.apiClient,\w+,\{method:"GET"\}\);try\{await globalThis\.__zcodePatches\?\.hooks\?\.\["startup-cache"\]\?\.putScenes\?\.\(__zpFresh\)\}catch\(error\)\{\}return __zpFresh\},"list"\)\}\}\/\*zcode-patches:startup-cache\*\//,
    );
    expect(text).toContain('/*zcode-patches:startup-cache:begin*/');
  }, 120_000);
});
