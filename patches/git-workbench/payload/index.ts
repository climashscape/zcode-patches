import { currentLocale } from '../../../src/payload-kit/i18n.js';
import { createHistoryComponent } from './history.js';
import { consumeHistoryRequest, requestHistoryOpen, subscribeHistoryRequests } from './store.js';
import { formatString, stringsFor } from './strings.js';
import type { ChangeLike, HistoryRenderProps, PaneArgs, PaneMode, WorkbenchHost } from './types.js';

type DiscardTarget = { change: ChangeLike; sourceId: string };
type StatusState = { kind: 'info' | 'error'; text: string } | null;

interface SourceBarOption {
  id: string;
  label: string;
  disabled?: boolean;
}

interface PaneApi {
  mode: PaneMode;
  renderSourceBar(args: {
    sourceId?: string;
    options: readonly SourceBarOption[];
    onSelect: (sourceId: string) => void;
  }): unknown;
  renderModeBar(args?: { sourceId?: string; changes?: readonly ChangeLike[]; loading?: boolean }): unknown;
  renderHistory(props: HistoryRenderProps): unknown;
  renderRowControls(args: { change: ChangeLike; sourceId: string }): unknown;
  renderRowMenu(args: { change: ChangeLike; sourceId: string }): unknown;
  renderOverlay(): unknown;
}

interface WorkbenchGlobalApi {
  usePane(args: PaneArgs): PaneApi;
  requestOpenHistory(workspacePath?: string): boolean;
  openHistoryRequested(): void;
  registerOpenGit(handler: () => void): boolean;
}

declare global {
  var __zcodePatchesGitWorkbench: WorkbenchGlobalApi | undefined;
}

const UNIT_ID = 'git-workbench';
// Ordered by how often each source is used in the agent review loop:
// working tree, index, last agent turn, then the widest branch comparison.
const SOURCE_ORDER = ['unstaged', 'staged', 'last-turn', 'branch'];
let openGitHandler: (() => void) | null = null;

function sourceRank(id: string): number {
  const index = SOURCE_ORDER.indexOf(id);
  return index < 0 ? SOURCE_ORDER.length : index;
}

function isEnabled(): boolean {
  return globalThis.__zcodePatches?.flags?.[UNIT_ID] === true;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return String(error);
}

function stopEvent(event: unknown): void {
  if (!event || typeof event !== 'object') return;
  const current = event as { preventDefault?: () => void; stopPropagation?: () => void };
  current.preventDefault?.();
  current.stopPropagation?.();
}

function keyOf(event: unknown): string {
  if (!event || typeof event !== 'object' || !('key' in event)) return '';
  const key = (event as { key?: unknown }).key;
  return typeof key === 'string' ? key : '';
}

export default function install(host: WorkbenchHost, _data: unknown): void {
  const React = host.React;
  const HistoryComponent = createHistoryComponent(host);
  const e = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): unknown =>
    React.createElement(type, props, ...children);

  const usePane = (args: PaneArgs): PaneApi => {
    const argsRef = React.useRef(args);
    argsRef.current = args;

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

    const [mode, setMode] = React.useState<PaneMode>('changes');
    const [historyMounted, setHistoryMounted] = React.useState(false);
    const [selectedPaths, setSelectedPaths] = React.useState<ReadonlySet<string>>(() => new Set<string>());
    const [status, setStatus] = React.useState<StatusState>(null);
    const [pendingDiscard, setPendingDiscard] = React.useState<DiscardTarget | null>(null);
    const [busy, setBusy] = React.useState(false);

    React.useEffect(() => {
      setMode('changes');
      setHistoryMounted(false);
      setSelectedPaths(new Set<string>());
      setStatus(null);
      setPendingDiscard(null);
      if (!isEnabled()) return undefined;
      const sync = (): void => {
        if (consumeHistoryRequest(argsRef.current.workspacePath)) {
          setMode('history');
          setHistoryMounted(true);
        }
      };
      sync();
      return subscribeHistoryRequests(sync);
    }, [args.workspacePath]);

    React.useEffect(() => {
      setSelectedPaths(new Set<string>());
      setStatus(null);
      setPendingDiscard(null);
    }, [args.sourceId, args.workspacePath]);

    React.useEffect(() => {
      setSelectedPaths((current) => {
        if (current.size === 0) return current;
        const present = new Set(args.changes.map((change) => change.path));
        const next = new Set([...current].filter((path) => present.has(path)));
        return next.size === current.size ? current : next;
      });
    }, [args.changes]);

    const perform = async (kind: 'stage' | 'unstage' | 'discard', paths: string[]): Promise<void> => {
      if (!isEnabled() || paths.length === 0 || busy) return;
      const current = argsRef.current;
      setBusy(true);
      setStatus(null);
      try {
        if (kind === 'stage') {
          await current.gitService.stagePaths({
            workspacePath: current.workspacePath,
            paths,
          });
        } else if (kind === 'unstage') {
          await current.gitService.unstagePaths({
            workspacePath: current.workspacePath,
            paths,
          });
        } else {
          await current.gitService.discardPaths({
            workspacePath: current.workspacePath,
            paths,
            staged: false,
          });
        }
        const affected = new Set(paths);
        setSelectedPaths((existing) => {
          if (existing.size === 0) return existing;
          const next = new Set([...existing].filter((path) => !affected.has(path)));
          return next.size === existing.size ? existing : next;
        });
        setStatus(null);
        current.onRefresh();
      } catch (err) {
        setStatus({ kind: 'error', text: errorText(err) });
      } finally {
        setBusy(false);
      }
    };

    const toggleSelected = (path: string): void => {
      setSelectedPaths((current) => {
        const next = new Set(current);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      });
    };

    const closeDiscard = (): void => setPendingDiscard(null);

    const confirmDiscard = (): void => {
      const target = pendingDiscard;
      if (!target) return;
      setPendingDiscard(null);
      void perform('discard', [target.change.path]);
    };

    const renderSourceBar = ({
      sourceId,
      options,
      onSelect,
    }: {
      sourceId?: string;
      options: readonly SourceBarOption[];
      onSelect: (sourceId: string) => void;
    }): unknown => {
      if (!enabled) return null;
      const ordered = [...options].sort((a, b) => sourceRank(a.id) - sourceRank(b.id));
      return e(
        'div',
        {
          className: 'zp-gw-sources',
          'data-zp-git-sources': 'true',
          role: 'tablist',
        },
        ordered.map((option) =>
          e(
            'button',
            {
              key: option.id,
              type: 'button',
              role: 'tab',
              'aria-selected': option.id === sourceId,
              'data-zp-source-id': option.id,
              disabled: option.disabled === true,
              className: `zp-gw-source${option.id === sourceId ? ' zp-gw-source-active' : ''}`,
              onClick: () => {
                if (option.disabled || option.id === sourceId) return;
                onSelect(option.id);
              },
            },
            option.label,
          ),
        ),
      );
    };

    const renderModeBar = (): unknown => {
      if (!enabled) return null;
      const current = argsRef.current;
      const locale = currentLocale();
      const strings = stringsFor(locale);
      const mutable = current.sourceId === 'unstaged' || current.sourceId === 'staged';
      const allPaths = current.changes.map((change) => change.path);
      const present = new Set(allPaths);
      const selected = [...selectedPaths].filter((path) => present.has(path));
      const selectedCount = selected.length;

      const controls: unknown[] = [
        e(
          'div',
          { key: 'segments', className: 'zp-gw-segmented', role: 'tablist' },
          e(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': mode === 'changes',
              className: `zp-gw-segment${mode === 'changes' ? ' zp-gw-segment-active' : ''}`,
              onClick: () => setMode('changes'),
            },
            strings.changes,
          ),
          e(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': mode === 'history',
              className: `zp-gw-segment${mode === 'history' ? ' zp-gw-segment-active' : ''}`,
              onClick: () => {
                setHistoryMounted(true);
                setMode('history');
              },
            },
            strings.history,
          ),
        ),
      ];

      if (mode === 'changes' && mutable && allPaths.length > 0) {
        const bulk: unknown[] = [];
        if (selectedCount > 0) {
          bulk.push(
            e(
              'span',
              { key: 'count', className: 'zp-gw-selected-count' },
              formatString(strings.selected, { count: selectedCount }),
            ),
          );
        }
        bulk.push(
          e(
            'button',
            {
              key: 'bulk',
              type: 'button',
              className: 'zp-gw-button',
              disabled: busy,
              onClick: () =>
                void perform(
                  current.sourceId === 'unstaged' ? 'stage' : 'unstage',
                  selectedCount > 0 ? selected : allPaths,
                ),
            },
            current.sourceId === 'unstaged'
              ? selectedCount > 0
                ? formatString(strings.stageSelected, { count: selectedCount })
                : strings.stageAll
              : selectedCount > 0
                ? formatString(strings.unstageSelected, { count: selectedCount })
                : strings.unstageAll,
          ),
        );
        if (selectedCount > 0) {
          bulk.push(
            e(
              'button',
              {
                key: 'clear',
                type: 'button',
                className: 'zp-gw-button zp-gw-button-quiet',
                disabled: busy,
                onClick: () => setSelectedPaths(new Set<string>()),
              },
              strings.clearSelection,
            ),
          );
        }
        controls.push(e('div', { key: 'bulk', className: 'zp-gw-bulk' }, bulk));
      } else if (mode === 'changes' && !mutable) {
        controls.push(e('span', { key: 'readonly', className: 'zp-gw-readonly' }, strings.readOnly));
      }

      if (status) {
        controls.push(
          e(
            'span',
            {
              key: 'status',
              className: `zp-gw-status zp-gw-status-${status.kind}`,
              role: status.kind === 'error' ? 'alert' : 'status',
            },
            status.text,
          ),
        );
      }

      return e(
        'div',
        {
          className: 'zp-gw-modebar',
          'data-zp-git-modebar': 'true',
        },
        controls,
      );
    };

    const renderRowControls = ({ change, sourceId }: { change: ChangeLike; sourceId: string }): unknown => {
      if (!enabled) return null;
      if (sourceId !== 'unstaged' && sourceId !== 'staged') return null;
      const locale = currentLocale();
      const strings = stringsFor(locale);
      const checked = selectedPaths.has(change.path);
      const actionLabel = sourceId === 'unstaged' ? strings.stage : strings.unstage;
      return e(
        'span',
        {
          className: `zp-gw-row-controls${busy ? ' zp-gw-row-controls-busy' : ''}`,
          'data-zp-gw-row-controls': 'true',
          'aria-busy': busy,
          onClick: stopEvent,
          onMouseDown: stopEvent,
        },
        e(
          'span',
          {
            role: 'checkbox',
            tabIndex: 0,
            'aria-checked': checked,
            'aria-disabled': busy,
            'aria-label': change.workspaceRelativePath,
            className: `zp-gw-check${checked ? ' zp-gw-check-checked' : ''}`,
            onClick: (event: unknown) => {
              stopEvent(event);
              if (!busy) toggleSelected(change.path);
            },
            onKeyDown: (event: unknown) => {
              const key = keyOf(event);
              if (key !== 'Enter' && key !== ' ') return;
              stopEvent(event);
              if (!busy) toggleSelected(change.path);
            },
          },
          checked ? e('span', { className: 'zp-gw-check-dot' }) : null,
        ),
        e(
          'span',
          {
            role: 'button',
            tabIndex: 0,
            className: 'zp-gw-row-action',
            'aria-disabled': busy,
            title: actionLabel,
            onClick: (event: unknown) => {
              stopEvent(event);
              if (busy) return;
              void perform(sourceId === 'unstaged' ? 'stage' : 'unstage', [change.path]);
            },
            onKeyDown: (event: unknown) => {
              const key = keyOf(event);
              if (key !== 'Enter' && key !== ' ') return;
              stopEvent(event);
              if (busy) return;
              void perform(sourceId === 'unstaged' ? 'stage' : 'unstage', [change.path]);
            },
          },
          actionLabel,
        ),
      );
    };

    const renderRowMenu = ({ change, sourceId }: { change: ChangeLike; sourceId: string }): unknown => {
      if (!enabled || busy) return null;
      if (sourceId !== 'unstaged' || change.isUntracked || change.isConflicted) return null;
      const strings = stringsFor(currentLocale());
      return e(
        host.ContextMenuItem,
        {
          key: 'zp-gw-discard',
          onSelect: () => setPendingDiscard({ change, sourceId }),
        },
        strings.discard,
      );
    };

    const renderOverlay = (): unknown => {
      if (!enabled || !pendingDiscard) return null;
      const strings = stringsFor(currentLocale());
      const target = pendingDiscard.change;
      const path = target.workspaceRelativePath || target.path;
      return e(
        'div',
        {
          className: 'zp-gw-modal-backdrop',
          'data-zp-gw-overlay': 'true',
          onClick: closeDiscard,
        },
        e(
          'div',
          {
            className: 'zp-gw-modal',
            role: 'dialog',
            'aria-modal': true,
            onClick: stopEvent,
          },
          e('h3', { className: 'zp-gw-modal-title' }, strings.discardTitle),
          e('p', { className: 'zp-gw-modal-body' }, formatString(strings.discardBody, { path })),
          e(
            'div',
            { className: 'zp-gw-modal-actions' },
            e(
              'button',
              {
                type: 'button',
                className: 'zp-gw-button',
                disabled: busy,
                onClick: closeDiscard,
              },
              strings.cancel,
            ),
            e(
              'button',
              {
                type: 'button',
                className: 'zp-gw-button zp-gw-button-danger',
                disabled: busy,
                onClick: confirmDiscard,
              },
              strings.discardConfirm,
            ),
          ),
        ),
      );
    };

    const renderHistory = (props: HistoryRenderProps): unknown => {
      if (!enabled || !historyMounted) return null;
      const locale = currentLocale();
      return e(HistoryComponent, {
        ...props,
        active: mode === 'history',
        strings: stringsFor(locale),
        locale,
      });
    };

    return {
      mode: enabled ? mode : 'changes',
      renderSourceBar,
      renderModeBar,
      renderHistory,
      renderRowControls,
      renderRowMenu,
      renderOverlay,
    };
  };

  const api: WorkbenchGlobalApi = {
    usePane,
    requestOpenHistory(workspacePath?: string) {
      if (!isEnabled() || !openGitHandler) return false;
      requestHistoryOpen(workspacePath);
      try {
        openGitHandler();
        return true;
      } catch {
        return false;
      }
    },
    openHistoryRequested() {
      if (!isEnabled()) return;
      requestHistoryOpen();
    },
    registerOpenGit(handler: () => void) {
      openGitHandler = handler;
      return true;
    },
  };

  globalThis.__zcodePatchesGitWorkbench = api;
}
