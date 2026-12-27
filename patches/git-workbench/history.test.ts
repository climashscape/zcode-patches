// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { createHistoryComponent } from './payload/history.js';
import { stringsFor } from './payload/strings.js';
import type { GitServiceLike, GraphCommit, LayoutGitGraph, WorkbenchHost } from './payload/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const layoutGitGraph: LayoutGitGraph = (commits) => ({
  rows: commits.map((commit, index) => ({
    commit,
    rowIndex: index,
    laneIndex: 0,
    x: 14,
    y: 22 + index * 44,
  })),
  paths: [],
  width: 28,
  height: commits.length * 44,
  rowHeight: 44,
});

const host = {
  React: React as unknown as WorkbenchHost['React'],
  layoutGitGraph,
  DiffViewer: () => null,
  ContextMenuItem: () => null,
} satisfies WorkbenchHost;

const commits: GraphCommit[] = [
  {
    hash: '163531c2a6de3cec7394ff42db9f19209a17f2b0',
    parents: ['38a1c21'],
    refs: [
      { name: 'HEAD', kind: 'head' },
      { name: 'main', kind: 'branch' },
      { name: 'v0.4.1', kind: 'tag' },
      { name: 'origin/main', kind: 'remote' },
    ],
    subject: 'Release 0.4.1',
    authorName: 'climashscape',
    authoredAtMs: 1798350900000,
  },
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
});

describe('git workbench history refs', () => {
  it('shows every ref badge instead of folding the overflow into +N', async () => {
    const gitService = {
      getGitWorkbenchCapabilities: () =>
        Promise.resolve({
          commitDetails: false,
          commitDiff: false,
          commitGraphFilter: false,
        }),
      getCommitGraph: () => Promise.resolve({ commits, hasMore: false }),
    } as unknown as GitServiceLike;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const History = createHistoryComponent(host) as (props: Record<string, unknown>) => unknown;

    await act(async () => {
      root!.render(
        React.createElement(History, {
          gitService,
          gitState: {},
          workspacePath: '/repo',
          onRefresh: () => {},
          active: true,
          strings: stringsFor('zh'),
          locale: 'zh',
        }),
      );
      await Promise.resolve();
    });

    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (container.querySelector('[data-zp-gw-commit]')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }

    const refs = [...container.querySelectorAll('[data-zp-gw-commit] .zp-gw-ref')].map(
      (node) => node.textContent,
    );
    expect(refs).toEqual(['HEAD', 'main', 'v0.4.1', 'origin/main']);
    expect(container.querySelector('.zp-gw-ref-more')).toBeNull();
    expect(container.textContent).not.toContain('+1');
  });
});
