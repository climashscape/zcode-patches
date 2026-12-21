// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDomEnhancer } from './payload/dom.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function row(
  path: string,
  depth: number,
  options: { expanded?: boolean; file?: boolean; selected?: boolean } = {},
) {
  const element = document.createElement('div');
  element.setAttribute('role', 'treeitem');
  element.setAttribute('data-testid', `workspace-file-tree-row-${path}`);
  element.tabIndex = 0;
  element.style.setProperty('--workspace-file-tree-depth', String(depth));
  if (!options.file) element.setAttribute('aria-expanded', options.expanded === true ? 'true' : 'false');
  element.textContent = path.split('/').at(-1) ?? path;
  if (options.selected) element.classList.add('border-input-border-focused');
  return element;
}

function createFixture(selectedPath = '/w/project/src/a.ts') {
  const panel = document.createElement('div');
  panel.setAttribute('data-file-manager-pane', 'true');
  panel.innerHTML = `
    <div>
      <div class="overflow-x-auto">
        <div>
          <span class="shrink-0">project</span>
          <span class="shrink-0">src</span>
          <span class="inline-flex"><span>a.ts</span></span>
        </div>
      </div>
    </div>
    <div data-testid="workspace-file-tree-panel">
      <div class="sticky top-0">
        <div role="treeitem" tabindex="0" data-testid="workspace-file-tree-row-/w/project/src" style="--workspace-file-tree-depth:1" aria-expanded="true">src</div>
      </div>
      <input type="text" value="" aria-label="search" />
      <div role="tree"></div>
    </div>
    <div role="separator"></div>
    <div data-testid="preview-pane"><div data-line="3" class="line">line</div></div>
  `;
  const tree = panel.querySelector<HTMLElement>('[role="tree"]')!;
  const project = row('/w/project', 0, { expanded: true });
  const src = row('/w/project/src', 1, { expanded: true });
  const a = row('/w/project/src/a.ts', 2, { file: true, selected: selectedPath.endsWith('/a.ts') });
  const b = row('/w/project/src/b.ts', 2, { file: true });
  const docs = row('/w/project/docs', 1, { expanded: false });
  tree.append(project, src, a, b, docs);
  document.body.append(panel);
  return { panel, tree, project, src, a, b, docs };
}

function setup(selectedPath = '/w/project/src/a.ts') {
  const fixture = createFixture(selectedPath);
  const calls = {
    openQuickOpen: vi.fn(),
    moveHistory: vi.fn(),
    revealPath: vi.fn(() => Promise.resolve(true)),
    resizeDirectory: vi.fn(),
    highlightCurrentLine: vi.fn(() => true),
  };
  let quickOpenOpen = false;
  const enhancer = createDomEnhancer({
    panelRef: { current: fixture.panel },
    getWorkspacePath: () => '/w/project',
    getActivePath: () => selectedPath,
    isEnabled: () => true,
    isQuickOpenOpen: () => quickOpenOpen,
    openQuickOpen: () => calls.openQuickOpen(),
    moveHistory: (delta) => calls.moveHistory(delta),
    revealPath: calls.revealPath,
    resizeDirectory: (delta) => calls.resizeDirectory(delta),
    highlightCurrentLine: () => calls.highlightCurrentLine(),
  });
  const dispose = enhancer.mount();
  return { ...fixture, calls, enhancer, dispose, setQuickOpen: (value: boolean) => (quickOpenOpen = value) };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('file navigation DOM enhancer', () => {
  it('applies the WAI-ARIA tree semantics with one roving tab stop', async () => {
    const fixture = setup();
    await sleep(40);
    const mainRows = Array.from(fixture.tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    expect(mainRows.map((element) => element.getAttribute('aria-level'))).toEqual(['1', '2', '3', '3', '2']);
    expect(mainRows[2]!.getAttribute('aria-selected')).toBe('true');
    expect(mainRows[0]!.getAttribute('aria-selected')).toBe('false');
    expect(mainRows.filter((element) => element.tabIndex === 0)).toHaveLength(1);
    expect(mainRows[2]!.tabIndex).toBe(0);
    const sticky = fixture.panel.querySelector<HTMLElement>('.sticky [role="treeitem"]')!;
    expect(sticky.tabIndex).toBe(-1);
    expect(sticky.getAttribute('data-zp-fnb-sticky')).toBe('true');
    fixture.dispose();
  });

  it('supports arrow navigation, Home/End, type-ahead, and Enter activation', async () => {
    const fixture = setup();
    await sleep(40);
    const activated: string[] = [];
    const rowByPath = new Map<string, HTMLElement>();
    for (const element of fixture.tree.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
      const id = element.getAttribute('data-testid')!;
      rowByPath.set(id.slice('workspace-file-tree-row-'.length), element);
      element.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') activated.push(id);
      });
    }
    const a = rowByPath.get('/w/project/src/a.ts')!;
    a.focus();
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await sleep(30);
    expect((document.activeElement as HTMLElement).getAttribute('data-testid')).toContain('b.ts');

    a.focus();
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await sleep(30);
    expect((document.activeElement as HTMLElement).getAttribute('data-testid')).toContain('/src');

    rowByPath.get('/w/project')!.focus();
    rowByPath
      .get('/w/project')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    await sleep(30);
    expect((document.activeElement as HTMLElement).getAttribute('data-testid')).toContain('docs');

    rowByPath.get('/w/project')!.focus();
    rowByPath
      .get('/w/project')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }));
    await sleep(30);
    expect((document.activeElement as HTMLElement).getAttribute('data-testid')).toContain('/docs');

    rowByPath.get('/w/project/src/a.ts')!.focus();
    rowByPath
      .get('/w/project/src/a.ts')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(activated).toContain('workspace-file-tree-row-/w/project/src/a.ts');
    fixture.dispose();
  });

  it('focuses the fuzzy filter with / and handles result navigation and Escape clear', async () => {
    const fixture = setup();
    await sleep(40);
    const input = fixture.panel.querySelector<HTMLInputElement>('input')!;
    fixture.panel.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(input);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await sleep(30);
    expect((document.activeElement as HTMLElement).getAttribute('data-testid')).toContain('/w/project');

    input.value = 'a.ts';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const first = fixture.tree.querySelector<HTMLElement>('[role="treeitem"]')!;
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    fixture.dispose();
  });

  it('opens Quick Open and moves history from panel-scoped shortcuts', async () => {
    const fixture = setup();
    await sleep(40);
    fixture.panel.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true }),
    );
    expect(fixture.calls.openQuickOpen).toHaveBeenCalledTimes(1);
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }),
    );
    expect(fixture.calls.moveHistory).toHaveBeenCalledWith(-1);
    fixture.dispose();
  });

  it('makes breadcrumb directories clickable and wires separator keyboard resizing', async () => {
    const fixture = setup();
    await sleep(40);
    const spans = fixture.panel.querySelectorAll<HTMLElement>(
      '.overflow-x-auto > div > span:not(.inline-flex)',
    );
    expect(spans).toHaveLength(2);
    expect(spans[0]!.getAttribute('data-zp-fnb-breadcrumb-path')).toBe('/w/project');
    expect(spans[1]!.getAttribute('data-zp-fnb-breadcrumb-path')).toBe('/w/project/src');
    spans[1]!.click();
    expect(fixture.calls.revealPath).toHaveBeenCalledWith('/w/project/src', { directory: true });

    const separator = fixture.panel.querySelector<HTMLElement>('[role="separator"]')!;
    expect(separator.tabIndex).toBe(0);
    separator.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    );
    expect(fixture.calls.resizeDirectory).toHaveBeenCalledWith(16);
    fixture.dispose();
  });

  it('opens the first filtered result with Enter while the search input is focused', async () => {
    const fixture = setup();
    await sleep(40);
    const input = fixture.panel.querySelector<HTMLInputElement>('input')!;
    const first = fixture.tree.querySelector<HTMLElement>('[role="treeitem"]')!;
    let activated = false;
    first.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') activated = true;
    });
    input.value = 'a.ts';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(activated).toBe(true);
    fixture.dispose();
  });

  it('reveals the workspace root by focusing its first tree entry', async () => {
    const fixture = setup();
    await sleep(40);
    const revealed = await fixture.enhancer.revealInDom('/w/project', { directory: true });
    expect(revealed).toBe(true);
    expect((document.activeElement as HTMLElement).getAttribute('data-testid')).toBe(
      'workspace-file-tree-row-/w/project',
    );
    expect(fixture.project.getAttribute('data-zp-fnb-reveal')).toBe('true');
    fixture.dispose();
    expect(fixture.project.hasAttribute('data-zp-fnb-reveal')).toBe(false);
  });

  it('highlights the clicked code line and clears on unmount', async () => {
    const fixture = setup();
    await sleep(40);
    const line = fixture.panel.querySelector<HTMLElement>('[data-line="3"]')!;
    line.click();
    expect(line.getAttribute('data-zp-fnb-active-line')).toBe('true');
    expect(line.classList.contains('zp-fnb-active-line')).toBe(true);
    fixture.dispose();
    expect(line.hasAttribute('data-zp-fnb-active-line')).toBe(false);
  });

  it('restores the official DOM attributes when the enhancer unmounts', async () => {
    const fixture = setup();
    await sleep(40);
    fixture.dispose();
    const rows = Array.from(fixture.panel.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    for (const element of rows) {
      expect(element.tabIndex).toBe(0);
      expect(element.hasAttribute('aria-level')).toBe(false);
      expect(element.hasAttribute('aria-selected')).toBe(false);
      expect(element.hasAttribute('data-zp-fnb-sticky')).toBe(false);
    }
    const breadcrumb = fixture.panel.querySelector<HTMLElement>('.overflow-x-auto > div > span');
    expect(breadcrumb!.hasAttribute('data-zp-fnb-breadcrumb-path')).toBe(false);
    expect(breadcrumb!.hasAttribute('role')).toBe(false);
    const separator = fixture.panel.querySelector<HTMLElement>('[role="separator"]')!;
    expect(separator.hasAttribute('tabindex')).toBe(false);
    expect(separator.hasAttribute('data-zp-fnb-divider')).toBe(false);
  });
});
