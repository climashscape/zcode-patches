// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { FixtureFile } from '../../src/engine/asar/fixture.js';
import {
  buildFixture,
  clientFixture,
  MAIN,
  PRELOAD,
  RENDERER_CSS,
  RENDERER_JS,
  withFile,
} from '../../test/helpers/client.js';
import { runtime } from '../runtime/patch.js';
import { conversationWindow } from './patch.js';

const UNIT = 'conversation-window';
const MARKER = `zcode-patches:${UNIT}`;
const ENTRY = '/out/renderer/assets/index-abc123.js';

const readFixture = (name: string): string =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', name), 'utf8');

export function conversationFixture(overrides: Partial<Record<string, string>> = {}): FixtureFile[] {
  let files = withFile(clientFixture(), '/package.json', '{"name":"client","version":"4.2.1"}');
  files = withFile(files, MAIN, overrides[MAIN] ?? readFixture('main.txt'));
  files = withFile(files, PRELOAD, overrides[PRELOAD] ?? '"use strict";const r=require("electron");\n');
  files = withFile(files, RENDERER_JS, overrides[RENDERER_JS] ?? readFixture('renderer.txt'));
  files = withFile(files, RENDERER_CSS, overrides[RENDERER_CSS] ?? '.a{color:red}\n');
  if (overrides[ENTRY] !== undefined) {
    files = [...files, { path: ENTRY, content: overrides[ENTRY] }];
  } else {
    files = [...files, { path: ENTRY, content: readFixture('entry.txt') }];
  }
  return files;
}

describe('conversation-window build', () => {
  it('injects the bridge, registry, renderer UI and small-window styles', async () => {
    const build = await buildFixture([runtime, conversationWindow], { only: [UNIT] }, conversationFixture());
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', UNIT]);
    const markers = build.manifest.units[1]!.markers;
    expect(Object.keys(markers).sort()).toEqual([ENTRY, MAIN, PRELOAD, RENDERER_CSS, RENDERER_JS].sort());
    for (const count of Object.values(markers)) expect(count).toBeGreaterThanOrEqual(2);
    expect(markers[MAIN]!).toBeGreaterThan(2);
    expect(markers[RENDERER_JS]!).toBeGreaterThan(2);
    expect(markers[ENTRY]!).toBeGreaterThanOrEqual(2);

    const main = build.files.get(MAIN)!;
    expect(main).toContain(`/*${MARKER}:begin*/`);
    expect(main).toContain('__zcodeDetachMain');
    expect(main).toContain('isMainWindow(e)');
    expect(main).toContain('zp:detach:state');
    expect(main).toContain('zp:detach:open');
    expect(main).toContain('zcode:database-startup-state');
    expect(main).toContain('initialTaskId:e.bootstrap?.initialTaskId');
    expect(main).toContain('windowKind:e.bootstrap?.windowKind');
    expect(main).toContain('createWindowLifecycle:zx');
    expect(main).toContain('zp:detach:side-pane');

    const preload = build.files.get(PRELOAD)!;
    expect(preload).toContain(`/*${MARKER}:begin*/`);
    expect(preload).toContain('zcodeDetach');
    expect(preload).toContain('zp:detach:changed');
    expect(preload).toContain('pushSidePane');
    expect(preload).toContain('onSidePane');

    const renderer = build.files.get(RENDERER_JS)!;
    expect(renderer).toContain('__zcodeDetach');
    expect(renderer).toContain('data-zp-detach');
    expect(renderer).toContain('zp-detach-recall');
    expect(renderer).toContain('data-zp-conversation-window');
    expect(renderer).toContain('interceptSelect');
    expect(renderer).toContain('registerSelectTask');
    expect(renderer).toContain('data-zp-titlebar-pin');
    expect(renderer).toContain('reportSidePane?.({...oe(),activeTabId');
    expect(renderer).toContain('registerSidePaneApplier?.((payload)=>{');
    expect(renderer).toContain('const removed=Array.isArray(payload.removedIds)');

    const entry = build.files.get(ENTRY)!;
    expect(entry).toContain('zpdC=V===`conversation`');
    expect(entry).toContain('initialTaskId:zpdT');
    expect(entry).toContain('allowOpenWorkspace:!zpdC');

    const css = build.files.get(RENDERER_CSS)!;
    expect(css).toContain(`/*${MARKER}:begin*/`);
    expect(css).toContain('data-zp-conversation-window');
    expect(css).toContain('zp-detach-recall');
    expect(css).toContain('padding: 44px 4px 4px');
    expect(css).toContain('background: var(--color-background-win-alt, #2b2b2b)');
    expect(css).toContain('clip-path: inset(0 round 0 0 12px 12px) !important');
    expect(css).toContain('border-radius: 12px 12px 0 0;');
    expect(css).toContain('height: 100% !important');
  }, 60_000);

  it('reports missing targets and missing or duplicated anchors', async () => {
    const plainMain = 'import{createRequire as gB}from"node:module";const keep=1;\n';
    await expect(
      buildFixture([runtime, conversationWindow], {}, conversationFixture({ [MAIN]: plainMain })),
    ).rejects.toMatchObject({ code: 'anchor-missing' });

    const duplicatedMain = `${readFixture('main.txt')}\n${readFixture('main.txt')}`;
    await expect(
      buildFixture([runtime, conversationWindow], {}, conversationFixture({ [MAIN]: duplicatedMain })),
    ).rejects.toMatchObject({ code: 'anchor-count' });

    const withoutEntry = conversationFixture().filter(
      (file) => !/^\/out\/renderer\/assets\/index-[\w-]+\.js$/.test(file.path),
    );
    await expect(
      buildFixture([runtime, conversationWindow], { only: [UNIT] }, withoutEntry),
    ).rejects.toMatchObject({ code: 'target-missing' });

    const noRenderer = conversationFixture().filter((file) => file.path !== RENDERER_JS);
    await expect(
      buildFixture([runtime, conversationWindow], { only: [UNIT] }, noRenderer),
    ).rejects.toMatchObject({ code: 'target-missing' });

    const noPreload = conversationFixture().filter((file) => file.path !== PRELOAD);
    await expect(
      buildFixture([runtime, conversationWindow], { only: [UNIT] }, noPreload),
    ).rejects.toMatchObject({ code: 'target-missing' });
  }, 60_000);
});
