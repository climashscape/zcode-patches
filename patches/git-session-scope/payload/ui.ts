import { normalizePath, repoLabel } from './paths.js';
import type { GitScopeRuntime } from './runtime.js';

export interface ReactLike {
  useState<T>(initial: T | (() => T)): [T, (next: T | ((previous: T) => T)) => void];
  useEffect(effect: () => void | (() => void), deps?: unknown[]): void;
  useRef<T>(initial: T): { current: T };
  createElement(type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): unknown;
}

export interface SelectorProps {
  workspacePath?: unknown;
  workspaceIdentity?: unknown;
  activeTaskId?: unknown;
  variant?: unknown;
  worktreeRoot?: unknown;
}

type ButtonClickEvent = { preventDefault?: () => void; stopPropagation?: () => void };
type KeyEventLike = {
  key: string;
  preventDefault?: () => void;
  stopPropagation?: () => void;
};

interface RepoOption {
  key: string;
  value: string | null;
  label: string;
  secondary?: string;
  title?: string;
  disabled?: boolean;
  attrs?: Record<string, string>;
}

interface RepoOptionGroup {
  label?: string;
  options: RepoOption[];
}

interface RepoMenuPosition {
  left: number;
  top: number | null;
  bottom: number | null;
  width: number;
  maxHeight: number;
}

interface RepoDropdownProps {
  React: ReactLike;
  triggerTestId: string;
  menuTestId: string;
  ariaLabel: string;
  title: string;
  displayText: string;
  muted?: boolean;
  locked?: boolean;
  value: string | null;
  placeholder: RepoOption | null;
  groups: RepoOptionGroup[];
  onChoose: (next: string | null) => void;
}

const PLACEHOLDER_KEY = '__zp_placeholder__';
const MENU_GUTTER = 8;
const MENU_MIN_WIDTH = 240;
const MENU_MAX_WIDTH = 360;
const MENU_MAX_HEIGHT = 320;
const MENU_GAP = 6;

function stringProp(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function useEnabledFlag(React: ReactLike, isEnabled: () => boolean): boolean {
  const [enabled, setEnabled] = React.useState<boolean>(() => isEnabled());
  React.useEffect(() => {
    const update = (): void => setEnabled(isEnabled());
    const unsubscribe = globalThis.__zcodePatches?.subscribe?.(update);
    if (typeof window !== 'undefined') window.addEventListener('zp:change', update);
    update();
    return () => {
      unsubscribe?.();
      if (typeof window !== 'undefined') window.removeEventListener('zp:change', update);
    };
  }, []);
  return enabled;
}

function useRevision(React: ReactLike, scope: GitScopeRuntime): number {
  const [revision, setRevision] = React.useState<number>(() => scope.getRevision());
  React.useEffect(() => scope.subscribe(() => setRevision(scope.getRevision())), []);
  return revision;
}

function svgIcon(React: ReactLike, className: string, paths: string[]): unknown {
  return React.createElement(
    'svg',
    {
      className,
      viewBox: '0 0 24 24',
      width: 14,
      height: 14,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    ...paths.map((d, index) => React.createElement('path', { key: index, d })),
  );
}

const REPO_ICON_PATHS = [
  'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
];
const CHEVRON_PATHS = ['m6 9 6 6 6-6'];
const CHECK_PATHS = ['M20 6 9 17l-5-5'];
const LOCK_PATHS = [
  'M7 11V7a5 5 0 0 1 10 0v4',
  'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z',
];
const REFRESH_PATHS = ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'];

function refreshButton(React: ReactLike, busy: boolean, onRefresh: () => void, testId: string): unknown {
  return React.createElement(
    'button',
    {
      type: 'button',
      className: 'zp-repo-refresh',
      'data-testid': testId,
      'aria-busy': busy,
      title: '刷新仓库列表',
      'aria-label': '刷新仓库列表',
      disabled: busy,
      onClick: (event: ButtonClickEvent) => {
        event.preventDefault?.();
        event.stopPropagation?.();
        onRefresh();
      },
    },
    busy ? '…' : svgIcon(React, 'zp-repo-refresh-icon', REFRESH_PATHS),
  );
}

interface FixedContainingBlock {
  left: number;
  top: number;
  width: number;
  height: number;
}

function fixedContainingBlock(trigger: HTMLElement): FixedContainingBlock {
  let element = trigger.parentElement;
  while (element && element !== document.body && element !== document.documentElement) {
    const style = getComputedStyle(element);
    const contain = style.contain.split(/\s+/);
    const createsFixedContext =
      style.transform !== 'none' ||
      style.perspective !== 'none' ||
      style.filter !== 'none' ||
      (style.backdropFilter !== '' && style.backdropFilter !== 'none') ||
      contain.some(
        (value) => value === 'layout' || value === 'paint' || value === 'content' || value === 'strict',
      ) ||
      /(^|\s)(transform|filter|perspective|backdrop-filter)(\s|$)/.test(style.willChange);
    if (createsFixedContext) {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left + element.clientLeft,
        top: rect.top + element.clientTop,
        width: element.clientWidth,
        height: element.clientHeight,
      };
    }
    element = element.parentElement;
  }
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

function measureMenuPosition(trigger: HTMLElement): RepoMenuPosition {
  const rect = trigger.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const anchor = fixedContainingBlock(trigger);
  const availableWidth = Math.max(120, viewportWidth - MENU_GUTTER * 2);
  const width = Math.max(120, Math.min(MENU_MAX_WIDTH, Math.max(rect.width, MENU_MIN_WIDTH), availableWidth));
  const viewportLeft = Math.min(
    Math.max(rect.left, MENU_GUTTER),
    Math.max(MENU_GUTTER, viewportWidth - width - MENU_GUTTER),
  );
  const spaceBelow = viewportHeight - rect.bottom - MENU_GUTTER;
  const spaceAbove = rect.top - MENU_GUTTER;
  const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;
  const maxHeight = Math.min(MENU_MAX_HEIGHT, Math.max(100, openUp ? spaceAbove : spaceBelow));
  if (openUp) {
    const viewportBottom = rect.top - MENU_GAP;
    return {
      left: viewportLeft - anchor.left,
      top: null,
      bottom: anchor.top + anchor.height - viewportBottom,
      width,
      maxHeight,
    };
  }
  const viewportTop = Math.min(
    rect.bottom + MENU_GAP,
    Math.max(MENU_GUTTER, viewportHeight - maxHeight - MENU_GUTTER),
  );
  return {
    left: viewportLeft - anchor.left,
    top: viewportTop - anchor.top,
    bottom: null,
    width,
    maxHeight,
  };
}

function findTriggerElement(value: unknown): HTMLElement | null {
  return value instanceof HTMLElement ? value : null;
}

function RepoDropdown(props: RepoDropdownProps): unknown {
  const {
    React,
    triggerTestId,
    menuTestId,
    ariaLabel,
    title,
    displayText,
    muted = false,
    locked = false,
    value,
    placeholder,
    groups,
    onChoose,
  } = props;
  const [open, setOpen] = React.useState(false);
  const [activeKey, setActiveKey] = React.useState<string | null>(null);
  const [position, setPosition] = React.useState<RepoMenuPosition | null>(null);
  const rootRef = React.useRef<HTMLElement | null>(null);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const menuRef = React.useRef<HTMLElement | null>(null);

  const allOptions: RepoOption[] = [];
  if (placeholder) allOptions.push(placeholder);
  for (const group of groups) allOptions.push(...group.options);
  const enabledKeys = allOptions.filter((option) => !option.disabled).map((option) => option.key);
  const currentKey = value !== null ? value : PLACEHOLDER_KEY;
  const menuId = `${menuTestId}-listbox`;
  const activeOptionIndex =
    activeKey !== null ? allOptions.findIndex((option) => option.key === activeKey) : -1;
  const activeOptionId = open && activeOptionIndex >= 0 ? `${menuId}-opt-${activeOptionIndex}` : undefined;

  const closeMenu = (restoreFocus: boolean): void => {
    setOpen(false);
    setPosition(null);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const updatePosition = (): void => {
    const trigger = findTriggerElement(triggerRef.current);
    if (!trigger) return;
    setPosition(measureMenuPosition(trigger));
  };

  const openMenu = (placement: 'selected' | 'first' | 'last'): void => {
    const trigger = findTriggerElement(triggerRef.current);
    if (!trigger) return;
    setPosition(measureMenuPosition(trigger));
    if (enabledKeys.length > 0) {
      if (placement === 'first') setActiveKey(enabledKeys[0]!);
      else if (placement === 'last') setActiveKey(enabledKeys[enabledKeys.length - 1]!);
      else if (value !== null && enabledKeys.includes(value)) setActiveKey(value);
      else setActiveKey(enabledKeys[0]!);
    } else {
      setActiveKey(null);
    }
    setOpen(true);
  };

  const chooseOption = (option: RepoOption): void => {
    if (option.disabled) return;
    closeMenu(true);
    if (option.key !== currentKey || option.value === null) onChoose(option.value);
  };

  const moveActive = (delta: 1 | -1): void => {
    if (enabledKeys.length === 0) return;
    const current = activeKey !== null ? enabledKeys.indexOf(activeKey) : -1;
    const next =
      current < 0
        ? delta > 0
          ? 0
          : enabledKeys.length - 1
        : (current + delta + enabledKeys.length) % enabledKeys.length;
    setActiveKey(enabledKeys[next]!);
  };

  const handleKeyDown = (event: KeyEventLike): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!open) openMenu('first');
      else moveActive(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!open) openMenu('last');
      else moveActive(-1);
      return;
    }
    if (event.key === 'Home' && open) {
      event.preventDefault?.();
      setActiveKey(enabledKeys[0] ?? null);
      return;
    }
    if (event.key === 'End' && open) {
      event.preventDefault?.();
      setActiveKey(enabledKeys[enabledKeys.length - 1] ?? null);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!open) {
        openMenu('selected');
        return;
      }
      const option = allOptions.find((candidate) => candidate.key === activeKey && !candidate.disabled);
      if (option) chooseOption(option);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault?.();
      event.stopPropagation?.();
      closeMenu(true);
      return;
    }
    if (event.key === 'Tab' && open) {
      setOpen(false);
      setPosition(null);
    }
  };

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: Event): void => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && rootRef.current?.contains(target)) return;
      setOpen(false);
      setPosition(null);
    };
    const handleViewportChange = (event: Event): void => {
      if (event.type === 'scroll') {
        const target = event.target instanceof Node ? event.target : null;
        if (target && menuRef.current?.contains(target)) return;
      }
      updatePosition();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open]);

  React.useEffect(() => {
    if (!open || activeKey === null) return;
    const id = `${menuId}-opt-${allOptions.findIndex((option) => option.key === activeKey)}`;
    document.getElementById(id)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeKey]);

  const renderOption = (option: RepoOption, index: number): unknown => {
    const selected = !option.disabled && option.key === currentKey;
    const active = !option.disabled && option.key === activeKey;
    return React.createElement(
      'button',
      {
        key: `opt-${option.key}`,
        id: `${menuId}-opt-${index}`,
        type: 'button',
        role: 'option',
        className: 'zp-repo-option',
        'aria-selected': selected,
        'aria-disabled': option.disabled ? 'true' : undefined,
        'data-active': active ? 'true' : undefined,
        disabled: option.disabled,
        title: option.title,
        tabIndex: -1,
        ...option.attrs,
        onMouseEnter: () => {
          if (!option.disabled) setActiveKey(option.key);
        },
        onMouseDown: (event: ButtonClickEvent) => {
          event.preventDefault?.();
        },
        onClick: (event: ButtonClickEvent) => {
          event.preventDefault?.();
          event.stopPropagation?.();
          chooseOption(option);
        },
      },
      React.createElement('span', { className: 'zp-repo-option-label' }, option.label),
      option.secondary
        ? React.createElement('span', { className: 'zp-repo-option-meta' }, option.secondary)
        : null,
      svgIcon(React, 'zp-repo-option-check', CHECK_PATHS),
    );
  };

  let optionIndex = 0;
  const menuChildren: unknown[] = [];
  if (placeholder) {
    menuChildren.push(renderOption(placeholder, optionIndex));
    optionIndex += 1;
  }
  groups.forEach((group, groupIndex) => {
    if (group.label) {
      menuChildren.push(
        React.createElement(
          'div',
          {
            key: `label-${groupIndex}`,
            className: 'zp-repo-menu-label',
            role: 'presentation',
          },
          group.label,
        ),
      );
    }
    for (const option of group.options) {
      menuChildren.push(renderOption(option, optionIndex));
      optionIndex += 1;
    }
  });

  const menuStyle: Record<string, string> = {
    left: `${position?.left ?? 0}px`,
    width: `${position?.width ?? MENU_MIN_WIDTH}px`,
    maxHeight: `${position?.maxHeight ?? MENU_MAX_HEIGHT}px`,
  };
  if (position?.top != null) menuStyle.top = `${position.top}px`;
  else if (position?.bottom != null) menuStyle.bottom = `${position.bottom}px`;

  const trigger = React.createElement(
    'button',
    {
      ref: triggerRef,
      type: 'button',
      className: 'zp-repo-trigger',
      'data-testid': triggerTestId,
      'aria-label': ariaLabel,
      'aria-haspopup': 'listbox',
      'aria-expanded': open,
      'aria-controls': open ? menuId : undefined,
      'aria-activedescendant': activeOptionId,
      title,
      onClick: (event: ButtonClickEvent) => {
        event.preventDefault?.();
        event.stopPropagation?.();
        if (open) closeMenu(true);
        else openMenu('selected');
      },
      onKeyDown: handleKeyDown,
    },
    svgIcon(React, 'zp-repo-trigger-icon', REPO_ICON_PATHS),
    React.createElement(
      'span',
      {
        className: 'zp-repo-trigger-text',
        'data-placeholder': muted ? 'true' : undefined,
      },
      displayText,
    ),
    locked ? svgIcon(React, 'zp-repo-trigger-lock', LOCK_PATHS) : null,
    svgIcon(React, 'zp-repo-chevron', CHEVRON_PATHS),
  );

  const menu =
    open && position
      ? React.createElement(
          'div',
          {
            ref: menuRef,
            id: menuId,
            role: 'listbox',
            className: 'zp-repo-menu',
            'data-testid': menuTestId,
            'aria-label': ariaLabel,
            style: menuStyle,
            onKeyDown: handleKeyDown,
          },
          ...menuChildren,
        )
      : null;

  return React.createElement(
    'span',
    {
      ref: rootRef,
      className: 'zp-repo-control',
      'data-open': open ? 'true' : 'false',
    },
    trigger,
    menu,
  );
}

function createDraftRepoSelector(
  React: ReactLike,
  scope: GitScopeRuntime,
  isEnabled: () => boolean,
): (props: SelectorProps) => unknown {
  return function DraftRepoSelector(props: SelectorProps): unknown {
    const enabled = useEnabledFlag(React, isEnabled);
    useRevision(React, scope);
    const workspacePath = normalizePath(stringProp(props.workspacePath));
    const identity = stringProp(props.workspaceIdentity).trim() || undefined;
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => {
      if (enabled && workspacePath) void scope.ensureDiscovery(workspacePath, identity);
    }, [enabled, workspacePath, identity]);
    React.useEffect(() => {
      if (enabled) scope.noteActiveTask(null);
    }, [enabled, workspacePath]);
    if (!enabled || !workspacePath) return null;
    if (!scope.isDraftActive(workspacePath, identity)) return null;
    const repos = scope.getRepos(workspacePath);
    const selected = scope.draftRepoFor(workspacePath, identity, false);
    if (repos.length === 0 && !selected) return null;

    const choices = selected && !repos.includes(selected) ? [selected, ...repos] : repos;
    const placeholder: RepoOption | null =
      choices.length !== 1
        ? {
            key: PLACEHOLDER_KEY,
            value: null,
            label: '选择会话仓库…',
            title: '尚未选择会话仓库',
          }
        : null;
    const options: RepoOption[] = choices.map((repo) => ({
      key: repo,
      value: repo,
      label: repoLabel(workspacePath, repo),
      title: repo,
      attrs: { 'data-repo-root': repo },
    }));
    const groups: RepoOptionGroup[] = options.length > 0 ? [{ options }] : [];
    const displayText = selected ? repoLabel(workspacePath, selected) : '选择仓库…';
    const title = selected ? `会话仓库：${selected}` : '选择会话仓库';
    const control = React.createElement(RepoDropdown, {
      React,
      triggerTestId: 'zp-draft-repo-select',
      menuTestId: 'zp-draft-repo-menu',
      ariaLabel: '会话仓库',
      title,
      displayText,
      muted: !selected,
      value: selected,
      placeholder,
      groups,
      onChoose: (next: string | null) => {
        scope.setDraftRepo(workspacePath, identity, next);
      },
    });
    const refresh = refreshButton(
      React,
      busy,
      () => {
        setBusy(true);
        scope
          .refreshDiscovery(workspacePath, identity)
          .catch(() => undefined)
          .finally(() => setBusy(false));
      },
      'zp-repo-refresh-draft',
    );
    return React.createElement(
      'span',
      {
        className: 'zp-repo-picker zp-repo-picker-draft',
        'data-testid': 'zp-draft-repo-picker',
      },
      control,
      refresh,
    );
  };
}

function createSessionRepoSelector(
  React: ReactLike,
  scope: GitScopeRuntime,
  isEnabled: () => boolean,
): (props: SelectorProps) => unknown {
  return function SessionRepoSelector(props: SelectorProps): unknown {
    const enabled = useEnabledFlag(React, isEnabled);
    useRevision(React, scope);
    const workspacePath = normalizePath(stringProp(props.workspacePath));
    const identity = stringProp(props.workspaceIdentity).trim() || undefined;
    const activeTaskId = stringProp(props.activeTaskId);
    const variant = stringProp(props.variant);
    const worktreeRoot = stringProp(props.worktreeRoot);
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => {
      if (enabled && workspacePath) void scope.ensureDiscovery(workspacePath, identity);
    }, [enabled, workspacePath, identity]);
    React.useEffect(() => {
      if (enabled) scope.noteActiveTask(activeTaskId || null, worktreeRoot || null);
    }, [enabled, activeTaskId, worktreeRoot]);
    if (!enabled || !workspacePath || !activeTaskId) return null;
    if (variant === 'draft') return null;
    if (scope.isWorktreeTask(activeTaskId, worktreeRoot || null)) return null;

    const repos = scope.getRepos(workspacePath);
    const view = scope.sessionView(activeTaskId);
    const touchedRoots = view.touched.map((item) => item.repoRoot).filter(Boolean);
    const allRepos = [...new Set([...touchedRoots, ...repos, ...(view.effective ? [view.effective] : [])])];
    if (allRepos.length === 0) return null;

    const value = view.effective && allRepos.includes(view.effective) ? view.effective : null;
    const latest = touchedRoots[0] ?? null;
    const touchedSet = new Set(touchedRoots);
    const secondaryFor = (repo: string, agentState: 'latest' | 'touched' | 'plain'): string => {
      const parts: string[] = [];
      if (agentState === 'latest') parts.push('Agent 最新改动');
      else if (agentState === 'touched') parts.push('Agent 改动过');
      if (view.locked && view.manual === repo) parts.push('已锁定');
      return parts.join(' · ');
    };

    const placeholder: RepoOption | null = !value
      ? {
          key: PLACEHOLDER_KEY,
          value: null,
          disabled: true,
          label: '尚未选择（自动跟随 Agent 改动）',
          title: '尚未绑定仓库；Agent 首次写文件后自动跟随',
        }
      : null;
    const groups: RepoOptionGroup[] = [];
    if (touchedRoots.length > 0) {
      groups.push({
        label: 'Agent 最近改动',
        options: touchedRoots.map((repo) => ({
          key: repo,
          value: repo,
          label: repoLabel(workspacePath, repo),
          secondary: secondaryFor(repo, repo === latest ? 'latest' : 'touched'),
          title: repo,
          attrs: { 'data-repo-root': repo, 'data-agent-touched': 'true' },
        })),
      });
    }
    const others = allRepos.filter((repo) => !touchedSet.has(repo));
    if (others.length > 0) {
      groups.push({
        label: '工作区仓库',
        options: others.map((repo) => ({
          key: repo,
          value: repo,
          label: repoLabel(workspacePath, repo),
          secondary: secondaryFor(repo, 'plain'),
          title: repo,
          attrs: { 'data-repo-root': repo },
        })),
      });
    }
    const displayText = value ? repoLabel(workspacePath, value) : '自动跟随';
    const title = view.locked
      ? `当前仓库已锁定：${view.manual ?? ''}`
      : view.effective
        ? `当前会话关注的仓库：${view.effective}`
        : '尚未绑定仓库；Agent 首次写文件后自动跟随';
    const control = React.createElement(RepoDropdown, {
      React,
      triggerTestId: 'zp-session-repo-select',
      menuTestId: 'zp-session-repo-menu',
      ariaLabel: '会话仓库',
      title,
      displayText,
      muted: !value,
      locked: view.locked,
      value,
      placeholder,
      groups,
      onChoose: (next: string | null) => {
        if (!next) return;
        scope.selectSessionRepo(workspacePath, identity, activeTaskId, next);
      },
    });
    const refresh = refreshButton(
      React,
      busy,
      () => {
        setBusy(true);
        scope
          .refreshDiscovery(workspacePath, identity)
          .catch(() => undefined)
          .finally(() => setBusy(false));
      },
      'zp-repo-refresh',
    );
    return React.createElement(
      'span',
      {
        className: 'zp-repo-picker zp-repo-picker-session',
        'data-testid': 'zp-session-repo-picker',
        'data-locked': view.locked ? 'true' : 'false',
        'data-manual-repo': view.manual ?? '',
        'data-latest-repo': latest ?? '',
        'data-effective-repo': view.effective ?? '',
      },
      control,
      refresh,
    );
  };
}

export function createSelectorComponents(
  React: ReactLike,
  scope: GitScopeRuntime,
  isEnabled: () => boolean,
): {
  DraftRepoSelector: (props: SelectorProps) => unknown;
  SessionRepoSelector: (props: SelectorProps) => unknown;
} {
  return {
    DraftRepoSelector: createDraftRepoSelector(React, scope, isEnabled),
    SessionRepoSelector: createSessionRepoSelector(React, scope, isEnabled),
  };
}
