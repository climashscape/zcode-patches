import { describe, expect, it } from 'vitest';

import { buildFixture, clientFixture, RENDERER_JS, withFile } from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { uiPolish } from './patch.js';

const ID = 'ui-polish';

const RENDERER = [
  'var Q={jsx:(t,p)=>p,jsxs:(t,p)=>p};',
  'function A0t({plan:e}){return(0,Q.jsx)(`section`,{children:(0,Q.jsx)(`ul`,{className:`max-h-36 overflow-y-auto overscroll-contain`,children:e.items})})}',
  'function nlr(e,t,n){let r=new Map(t.map(e=>[e.id,e.scope]));return e.flatMap(e=>({pluginScope:n?r.get(e.id):void 0}))}',
  'export{A0t,nlr};',
].join('\n');

function fixture(renderer = RENDERER) {
  return withFile(
    withFile(clientFixture(), RENDERER_JS, `${renderer}\n`),
    '/package.json',
    '{"name":"client","version":"4.2.3"}',
  );
}

describe(`${ID} unit build`, () => {
  it('patches the todo preview height and plugin hook scope fallback', async () => {
    const { manifest, files } = await buildFixture([runtime, uiPolish], { only: [ID] }, fixture());
    expect(manifest.clientVersion).toBe('4.2.3');
    const js = files.get(RENDERER_JS)!;
    expect(js).toContain(
      'className:`max-h-36 overflow-y-auto overscroll-contain`,style:(globalThis.__zcodePatches?.flags?.["ui-polish"]===true)?{maxHeight:"min(60dvh,32rem)"}:void 0',
    );
    expect(js).toContain(
      'pluginScope:(n?r.get(e.id):void 0)??((globalThis.__zcodePatches?.flags?.["ui-polish"]===true)?"user":void 0)',
    );
  });

  it('rejects missing and duplicate anchors', async () => {
    await expect(
      buildFixture([runtime, uiPolish], { only: [ID] }, fixture('const keep=1;\n')),
    ).rejects.toMatchObject({ code: 'anchor-missing' });
    await expect(
      buildFixture([runtime, uiPolish], { only: [ID] }, fixture(`${RENDERER}\n${RENDERER}`)),
    ).rejects.toMatchObject({ code: 'anchor-count' });
  });
});
