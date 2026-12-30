// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import install from './payload/index.js';
import type { PaneArgs, WorkbenchHost } from './payload/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = {
  React: React as unknown as WorkbenchHost['React'],
  layoutGitGraph: () => ({ rows: [], paths: [], width: 0, height: 0, rowHeight: 44 }),
  DiffViewer: () => null,
  ContextMenuItem: () => null,
} satisfies WorkbenchHost;

const options = [
  { id: 'branch', label: '全部分支更改' },
  { id: 'last-turn', label: '上一轮更改' },
  { id: 'staged', label: '已暂存' },
  { id: 'unstaged', label: '未暂存' },
];

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) {
    await act(() => {
      root!.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  delete (globalThis as { __zcodePatches?: unknown }).__zcodePatches;
  delete (globalThis as { __zcodePatchesGitWorkbench?: unknown }).__zcodePatchesGitWorkbench;
});

function setup(enabled: boolean): {
  selected: string[];
  render: () => void;
} {
  (globalThis as { __zcodePatches?: unknown }).__zcodePatches = {
    flags: { 'git-workbench': enabled },
    subscribe: () => () => {},
  };
  install(host, {});
  const api = globalThis.__zcodePatchesGitWorkbench!;
  const selected: string[] = [];
  const args = {
    workspacePath: '/repo',
    gitService: {},
    gitState: {
      loading: false,
      error: null,
      revision: 0,
      summary: { isRepository: true, isGitAvailable: true },
      sourceOptions: [],
      datasets: {},
      placeholder: { enabled: false },
    },
    onRefresh: () => {},
    sourceId: 'unstaged',
    changes: [],
  } as unknown as PaneArgs;

  function Harness(): unknown {
    const pane = api.usePane(args);
    return pane.renderSourceBar({
      sourceId: 'unstaged',
      options,
      onSelect: (id) => selected.push(id),
    });
  }

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  return {
    selected,
    render: () => {
      void act(() => {
        root!.render(React.createElement(Harness));
      });
    },
  };
}

describe('git-workbench source bar', () => {
  it('renders the four sources as buttons ordered by common usage with the first active', () => {
    const { render } = setup(true);
    render();

    const buttons = [...container!.querySelectorAll<HTMLButtonElement>('[data-zp-source-id]')];
    expect(buttons.map((button) => button.textContent)).toEqual([
      '未暂存',
      '已暂存',
      '上一轮更改',
      '全部分支更改',
    ]);
    expect(buttons.map((button) => button.dataset.zpSourceId)).toEqual([
      'unstaged',
      'staged',
      'last-turn',
      'branch',
    ]);
    expect(buttons.map((button) => button.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ]);
  });

  it('selects another source once and ignores the current source', () => {
    const { selected, render } = setup(true);
    render();

    const buttons = [...container!.querySelectorAll<HTMLButtonElement>('[data-zp-source-id]')];
    void act(() => {
      buttons[0]!.click();
      buttons[1]!.click();
    });
    expect(selected).toEqual(['staged']);
  });

  it('renders nothing when the unit is disabled so the stock selector stays in charge', () => {
    const { render } = setup(false);
    render();
    expect(container!.querySelector('[data-zp-git-sources]')).toBeNull();
  });
});
