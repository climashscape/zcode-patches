import { locate } from '../../src/engine/locate.js';

interface Hook {
  label: string;
  pattern: RegExp;
  expected: number | 'one-or-more';
}

const testId = (id: string): RegExp => new RegExp(`[\\w$]+=[\\"'\`]${id}[\\"'\`]`);
const attribute = (name: string): RegExp => new RegExp(`[\\"'\`]${name}[\\"'\`]`);

/**
 * What the renderer payload relies on in the official bundle. The bundle
 * minifies names but keeps test ids and attribute names as string literals, so
 * their presence is what "this client still has the conversation layout" means.
 * A test id is defined by exactly one constant; a second definition would mean
 * two components claim to be the same thing and the choice is not ours to make.
 */
export const HOOKS: readonly Hook[] = [
  { label: 'timeline test id', pattern: testId('v4-timeline'), expected: 1 },
  { label: 'workspace header test id', pattern: testId('workspace-header'), expected: 1 },
  { label: 'session title test id', pattern: testId('v4-session-title'), expected: 1 },
  { label: 'turn navigator test id', pattern: testId('v4-turn-navigator'), expected: 1 },
  { label: 'more button test id', pattern: testId('workspace-more-button'), expected: 1 },
  // Written inline as an attribute value, not through a test-id constant.
  {
    label: 'share trigger test id',
    pattern: attribute('conversation-share-trigger'),
    expected: 'one-or-more',
  },
  { label: 'composer dock attribute', pattern: attribute('data-v4-composer-dock'), expected: 'one-or-more' },
  {
    label: 'conversation frame attribute',
    pattern: attribute('data-workspace-conversation-frame'),
    expected: 'one-or-more',
  },
  {
    label: 'header variant attribute',
    pattern: attribute('data-workspace-header-variant'),
    expected: 'one-or-more',
  },
  { label: 'row count attribute', pattern: attribute('data-row-count'), expected: 'one-or-more' },
  { label: 'session title attribute', pattern: attribute('data-title'), expected: 'one-or-more' },
];

/** Abort the build when the official bundle no longer has what the payload looks for. */
export function checkHooks(renderer: string): void {
  for (const hook of HOOKS) locate(renderer, hook.pattern, hook.label, hook.expected);
}
