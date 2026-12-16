import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { fileNavWorkbench } from './patch.js';

const ID = 'file-nav-workbench';

real(`${ID} unit on the installed client`, () => {
  it('builds against ZCode 4.2.1 and injects every workbench anchor', async () => {
    const build = await buildReal([fileNavWorkbench]);
    expect(build.manifest.clientVersion).toBe('4.2.1');
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', ID]);
    const rendererEntry = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(entry.path),
    );
    const cssEntry = build.manifest.entries.find((entry) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.css$/.test(entry.path),
    );
    expect(rendererEntry).toBeTruthy();
    expect(cssEntry).toBeTruthy();
    const renderer = build.entries.get(rendererEntry!.path)!;
    const css = build.entries.get(cssEntry!.path)!;

    // Sixteen anchor edits plus the begin/end markers of the appended payload.
    expect(renderer.split(`zcode-patches:${ID}`).length - 1).toBe(18);
    expect(css.split(`zcode-patches:${ID}`).length - 1).toBe(2);

    expect(renderer).toContain('__zpFN=globalThis.__zcodePatchesFileNavWb?.usePanel(');
    expect(renderer).toContain('__zpFN?.headerNav??null');
    expect(renderer).toContain('__zpFN?.tabBar??null');
    expect(renderer).toContain('__zpFN?.statusBar??null,__zpFN?.overlay??null');
    expect(renderer).toContain('__zpFN?.onDirectoryResize?.()');
    expect(renderer).toContain('useTreeContext({workspacePath:e,workspaceIdentity:n');
    expect(renderer).toContain('registerWorkspaceService(t?.trim()||e,i)');
    expect(renderer).toContain('previewDefaultWrap?.(!!a)');
    expect(renderer).toContain('previewSettings?.(__zpRawSettings,!!a)??__zpRawSettings');
    expect(renderer).toContain('showLineNumbers:n.showLineNumbers');
    expect(renderer).not.toContain('forceLineNumbers');
    expect(renderer).toContain('directoryDefaultSize??`192px`');
    expect(renderer).toContain('conversationColumnDefaultSize??`52%`');
    expect(renderer).toContain('sidePaneDefaultSize??`45%`');
    expect(renderer).toContain('expandedSet(t?.trim()||e,e)');
    expect(renderer).toContain('saveExpanded?.(__zpKey,e,v)');
    expect(renderer).toContain('restoreExpanded?.((p)=>B(p,aj(e,p)');
    expect(renderer).toContain('globalThis.__zcodePatchesFileNavWb=');

    expect(css).toContain('html[data-zp-on~="file-nav-workbench"]');
    expect(css).toContain('[data-zp-fnb-tabs]');
    expect(css).toContain('[data-zp-fnb-status]');
    expect(css).toContain('[data-zp-fnb-quickopen-dialog]');
    const begin = css.indexOf(`/*zcode-patches:${ID}:begin*/`);
    const end = css.indexOf(`/*zcode-patches:${ID}:end*/`);
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(begin);
    const ownCss = css.slice(begin, end);
    expect(ownCss).not.toMatch(/font-size:\s*\d+px/);
    expect(ownCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(ownCss).not.toMatch(/\brgb\(/);
    expect(ownCss).toContain('var(--radius-lg)');
    expect(ownCss).toContain('var(--font-sans)');
    expect(ownCss).toContain('var(--text-ui-base)');
    expect(ownCss).toContain('[data-zp-fnb-active-line="true"]');
  }, 120_000);
});
