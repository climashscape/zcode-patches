import type { PatchBridge, SuggestionResultPayload } from '../../../src/payload-kit/bridge.js';
import { flag, value } from '../../../src/payload-kit/flags.js';
import { currentLocale } from '../../../src/payload-kit/i18n.js';

import { COMPOSER_SUGGESTION_ID, DEFAULTS, HABIT_PROMPT, KEYS, LIMITS } from '../options.js';
import {
  buildSuggestionContext,
  extractConversation,
  fingerprint,
  type BuiltSuggestionContext,
} from '../lib/context.js';
import { validateSuggestion } from '../lib/output.js';

interface InputApiLike {
  getText?(): string;
  setText?(text: string): void;
  focus?(): void;
}

interface RefLike<T> {
  current: T | null;
}

interface LexicalEditorLike {
  registerCommand?(
    command: unknown,
    listener: (event?: { preventDefault?(): void; stopPropagation?(): void }) => boolean,
    priority: number,
  ): () => void;
  registerUpdateListener?(listener: () => void): () => void;
  getRootElement?(): HTMLElement | null;
}

interface ReactLike {
  useState<T>(initial: T | (() => T)): [T, (next: T | ((previous: T) => T)) => void];
  useRef<T>(initial: T): { current: T };
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
}

export interface RendererHost {
  React?: ReactLike;
  useLexicalComposerContext?: () => [LexicalEditorLike];
  KEY_TAB_COMMAND?: unknown;
  KEY_ESCAPE_COMMAND?: unknown;
}

interface HookProps {
  sessionId?: string | null;
  snapshot?: unknown;
  inputRef?: RefLike<InputApiLike>;
  workspacePath?: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  isWebRemoteControl?: boolean;
  draftMode?: boolean;
  draftConfig?: unknown;
  layout?: string;
  disabled?: boolean;
  blockingRequestId?: string | null;
  inputPending?: boolean;
  pending?: boolean;
  canStop?: boolean;
  fallbackPlaceholder?: string;
  modelSelectionView?: unknown;
}

interface ViewState {
  suggestion: string | null;
  visible: boolean;
  key: string;
  identity: string;
  messageId: string;
}

interface PendingRequest {
  key: string;
  hash: string;
  identity: string;
  fallbackPlaceholder: string;
  built: BuiltSuggestionContext;
}

interface ActiveRequest {
  requestId: string;
  sessionId: string;
  contextHash: string;
  key: string;
  identity: string;
  messageId: string;
  fallbackPlaceholder: string;
}

interface Controller {
  setProps(props: HookProps): void;
  getProps(): HookProps;
  getState(): ViewState;
  mount(): void;
  dispose(): void;
  evaluate(): void;
  renderPlaceholder(props: HookProps): string | null;
  onEditorText(text: string): void;
  handleTab(): boolean;
  handleEscape(): boolean;
  fill(source: 'tab' | 'click'): boolean;
  isFocused(): boolean;
}

const STATS_KEY = 'zp-composer-suggestion-stats';
const MAX_KEYS = 600;
const MAX_SHOWN_PER_SESSION = 60;

class BoundedSet {
  private readonly items = new Set<string>();
  constructor(private readonly limit: number) {}
  has(value: string): boolean {
    return this.items.has(value);
  }
  add(value: string): void {
    if (this.items.has(value)) return;
    this.items.add(value);
    if (this.items.size > this.limit) {
      const first = this.items.values().next().value;
      if (first !== undefined) this.items.delete(first);
    }
  }
}

function storage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
} | null {
  try {
    const candidate = (globalThis as unknown as { localStorage?: unknown }).localStorage as
      { getItem?: unknown; setItem?: unknown } | undefined;
    return typeof candidate?.getItem === 'function' && typeof candidate?.setItem === 'function'
      ? (candidate as { getItem(key: string): string | null; setItem(key: string, value: string): void })
      : null;
  } catch {
    return null;
  }
}

function recordMetric(name: string, latencyMs?: number): void {
  try {
    const store = storage();
    if (!store) return;
    const parsed: unknown = JSON.parse(store.getItem(STATS_KEY) ?? '{}');
    const stats =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    const current = typeof stats[name] === 'number' ? stats[name] : 0;
    stats[name] = current + 1;
    if (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0) {
      const previous =
        typeof stats.latency === 'object' && stats.latency !== null
          ? (stats.latency as Record<string, unknown>)
          : {};
      const count = typeof previous.count === 'number' ? previous.count : 0;
      const total = typeof previous.total === 'number' ? previous.total : 0;
      const max = typeof previous.max === 'number' ? previous.max : 0;
      stats.latency = {
        last: Math.round(latencyMs),
        total: total + Math.round(latencyMs),
        count: count + 1,
        max: Math.max(max, Math.round(latencyMs)),
      };
    }
    store.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // Stats must never break typing or sending.
  }
}

function recordLatency(latencyMs: number): void {
  try {
    const store = storage();
    if (!store) return;
    const parsed: unknown = JSON.parse(store.getItem(STATS_KEY) ?? '{}');
    const stats =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    const previous =
      typeof stats.latency === 'object' && stats.latency !== null
        ? (stats.latency as Record<string, unknown>)
        : {};
    const count = typeof previous.count === 'number' ? previous.count : 0;
    const total = typeof previous.total === 'number' ? previous.total : 0;
    const max = typeof previous.max === 'number' ? previous.max : 0;
    stats.latency = {
      last: Math.round(latencyMs),
      total: total + Math.round(latencyMs),
      count: count + 1,
      max: Math.max(max, Math.round(latencyMs)),
    };
    store.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // Stats must never break typing or sending.
  }
}

function numberSetting(key: string, fallback: number, min: number, max: number): number {
  const raw = value(key, fallback);
  const numeric = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function requestId(): string {
  try {
    const cryptoApi = (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
    if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  } catch {
    // Fall back to timestamp + random below.
  }
  return `zp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function identityOf(props: HookProps): string {
  return [
    props.sessionId ?? '',
    props.workspacePath ?? '',
    props.workspaceIdentity ?? '',
    props.draftMode === true ? 'draft' : 'session',
  ].join('\0');
}

function snapshotBusy(snapshot: unknown): boolean {
  if (typeof snapshot !== 'object' || snapshot === null) return false;
  const root = snapshot as Record<string, unknown>;
  const control =
    typeof root.control === 'object' && root.control !== null
      ? (root.control as Record<string, unknown>)
      : undefined;
  if (!control) return false;
  if (control.canStop === true) return true;
  if (control.stopState !== undefined && control.stopState !== 'idle') return true;
  if (control.phase === 'running' || control.phase === 'prewarming') return true;
  const pending = root.pendingInteractions;
  if (Array.isArray(pending) && pending.length > 0) return true;
  return false;
}

export default (host: RendererHost): void => {
  const controllers = new Map<object, Controller>();
  const editorRoots = new WeakMap<object, LexicalEditorLike>();
  const requestedKeys = new BoundedSet(MAX_KEYS);
  const suppressedKeys = new BoundedSet(MAX_KEYS);
  const shownBySession = new Map<string, Set<string>>();

  function isEnabled(): boolean {
    return flag(COMPOSER_SUGGESTION_ID, true) && value(KEYS.enabled, DEFAULTS.enabled) !== false;
  }

  function isLocalDesktop(props: HookProps): boolean {
    if (props.isWebRemoteControl === true) return false;
    if (props.disabled === true) return false;
    if (props.blockingRequestId) return false;
    if ((props.workspaceIdentity ?? '').trim()) return false;
    if ((props.remoteSessionId ?? '').trim()) return false;
    return true;
  }

  function isBusy(props: HookProps): boolean {
    if (props.pending || props.inputPending || props.canStop) return true;
    return snapshotBusy(props.snapshot);
  }

  function inputText(inputRef: HookProps['inputRef']): string | null {
    try {
      const api = inputRef?.current;
      if (!api || typeof api.getText !== 'function') return null;
      const text = api.getText();
      return typeof text === 'string' ? text : null;
    } catch {
      return null;
    }
  }

  function localeTag(): string {
    return currentLocale() === 'zh' ? 'zh-CN' : 'en-US';
  }

  function rememberShown(sessionId: string, suggestion: string): void {
    let set = shownBySession.get(sessionId);
    if (!set) {
      set = new Set();
      shownBySession.set(sessionId, set);
    }
    if (set.size >= MAX_SHOWN_PER_SESSION) {
      const first = set.values().next().value;
      if (first !== undefined) set.delete(first);
    }
    set.add(suggestion);
  }

  function wasShown(sessionId: string, suggestion: string): boolean {
    return shownBySession.get(sessionId)?.has(suggestion) === true;
  }

  function createController(
    setTick: (next: number | ((previous: number) => number)) => void,
    propsRef: { current: HookProps },
    inputRef: HookProps['inputRef'],
  ): Controller {
    let state: ViewState = { suggestion: null, visible: false, key: '', identity: '', messageId: '' };
    let phase: 'idle' | 'debouncing' | 'requesting' | 'shown' = 'idle';
    let currentKey = '';
    let currentIdentity = '';
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    let pending: PendingRequest | null = null;
    let activeRequest: ActiveRequest | null = null;
    let mounted = false;
    let fillingText: string | null = null;
    let lastProps: HookProps = propsRef.current;
    let unsubscribeResult: (() => void) | undefined;
    let recheckTimer: ReturnType<typeof setTimeout> | undefined;

    const bump = (): void => setTick((tick) => tick + 1);

    function setView(next: ViewState): void {
      const changed =
        state.suggestion !== next.suggestion ||
        state.visible !== next.visible ||
        state.key !== next.key ||
        state.identity !== next.identity ||
        state.messageId !== next.messageId;
      state = next;
      if (changed) bump();
    }

    function cancelActive(reason: string): void {
      if (debounceTimer !== undefined) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      pending = null;
      if (!activeRequest) return;
      const requestIdValue = activeRequest.requestId;
      activeRequest = null;
      try {
        const bridge = (globalThis as unknown as { zcodePatches?: PatchBridge }).zcodePatches;
        if (bridge && typeof bridge.cancelSuggestion === 'function') {
          void Promise.resolve(bridge.cancelSuggestion(requestIdValue)).catch(() => undefined);
        }
      } catch {
        // Cancelling is best effort.
      }
      void reason;
    }

    function hide(countDismiss: boolean): void {
      if (state.visible && countDismiss) recordMetric('dismissed');
      setView({ suggestion: null, visible: false, key: '', identity: state.identity, messageId: '' });
      if (phase !== 'idle') phase = 'idle';
    }

    function hideAndCancel(countDismiss: boolean): void {
      cancelActive('context');
      hide(countDismiss);
    }

    function onTyped(): void {
      const hadAttempt = phase !== 'idle' || state.visible;
      if (currentKey) suppressedKeys.add(currentKey);
      cancelActive('typed');
      hide(false);
      if (hadAttempt) recordMetric('typed_through');
    }

    function eligibleForRequest(props: HookProps): boolean {
      if (!isEnabled() || !isLocalDesktop(props) || isBusy(props)) return false;
      const text = inputText(inputRef);
      return text === '';
    }

    function send(key: string, request: PendingRequest): void {
      if (!mounted || currentKey !== key) return;
      const props = lastProps;
      if (!eligibleForRequest(props)) return;
      if (suppressedKeys.has(key) || requestedKeys.has(key)) return;
      const bridge = (globalThis as unknown as { zcodePatches?: PatchBridge }).zcodePatches;
      if (!bridge || typeof bridge.requestSuggestion !== 'function') {
        phase = 'idle';
        return;
      }
      requestedKeys.add(key);
      const requestIdValue = requestId();
      const sessionId =
        props.draftMode === true
          ? `draft:${request.built.context.workspaceName}`
          : String(props.sessionId ?? '');
      const input = {
        requestId: requestIdValue,
        sessionId,
        contextHash: request.hash,
        lastMessageId: request.built.lastMessageId,
        fallbackPlaceholder: request.fallbackPlaceholder,
        providerId: request.built.providerId,
        modelId: request.built.modelId,
        context: request.built.context,
      };
      phase = 'requesting';
      activeRequest = {
        requestId: requestIdValue,
        sessionId,
        contextHash: request.hash,
        key,
        identity: request.identity,
        messageId: request.built.lastMessageId,
        fallbackPlaceholder: request.fallbackPlaceholder,
      };
      void Promise.resolve(bridge.requestSuggestion(input)).then(
        (ack) => {
          if (!mounted || activeRequest?.requestId !== requestIdValue) return;
          if (!ack || ack.accepted !== true) {
            if (ack?.reason === 'disabled') suppressedKeys.add(key);
            activeRequest = null;
            phase = 'idle';
            bump();
          }
        },
        () => {
          if (!mounted || activeRequest?.requestId !== requestIdValue) return;
          activeRequest = null;
          phase = 'idle';
          recordMetric('error');
          bump();
        },
      );
    }

    function handleResult(result: SuggestionResultPayload): void {
      if (!mounted) return;
      const active = activeRequest;
      if (!active) return;
      if (
        result.requestId !== active.requestId ||
        result.sessionId !== active.sessionId ||
        result.contextHash !== active.contextHash
      ) {
        return;
      }
      activeRequest = null;
      if (phase === 'requesting') phase = 'idle';
      const props = lastProps;
      if (result.status === 'timeout') {
        recordMetric('timeout');
        bump();
        return;
      }
      if (result.status !== 'ok') {
        if (result.status === 'error') recordMetric('error');
        bump();
        return;
      }
      if (!eligibleForRequest(props)) {
        bump();
        return;
      }
      if (active.key !== currentKey) {
        bump();
        return;
      }
      const validation = validateSuggestion(result.suggestion, {
        maxChars: numberSetting(KEYS.maxChars, DEFAULTS.maxChars, LIMITS.maxChars.min, LIMITS.maxChars.max),
        fallbackPlaceholder: active.fallbackPlaceholder,
      });
      if (!validation.ok) {
        bump();
        return;
      }
      if (wasShown(active.sessionId, validation.value)) {
        bump();
        return;
      }
      rememberShown(active.sessionId, validation.value);
      phase = 'shown';
      recordMetric('shown');
      recordLatency(result.latencyMs);
      setView({
        suggestion: validation.value,
        visible: true,
        key: active.key,
        identity: active.identity,
        messageId: active.messageId,
      });
    }

    function evaluate(): void {
      if (!mounted) return;
      const props = lastProps;
      const identity = identityOf(props);
      if (identity !== currentIdentity) {
        if (state.visible || phase !== 'idle' || activeRequest) hideAndCancel(true);
        currentIdentity = identity;
        currentKey = '';
      }
      if (!isEnabled() || !isLocalDesktop(props) || isBusy(props)) {
        if (state.visible || phase !== 'idle' || activeRequest) hideAndCancel(true);
        return;
      }
      const text = inputText(inputRef);
      if (text === null) {
        if (recheckTimer === undefined) {
          recheckTimer = setTimeout(() => {
            recheckTimer = undefined;
            evaluate();
          }, 50);
        }
        return;
      }
      if (text !== '') {
        if (fillingText !== null && text === fillingText) return;
        if (state.visible || phase !== 'idle' || activeRequest) onTyped();
        return;
      }
      if (fillingText !== null && text === fillingText) return;
      const draftMode = props.draftMode === true;
      if (!draftMode && (typeof props.snapshot !== 'object' || props.snapshot === null)) {
        if (state.visible || phase !== 'idle' || activeRequest) hideAndCancel(true);
        return;
      }
      const built = buildSuggestionContext({
        snapshot: props.snapshot,
        draftMode,
        draftConfig: props.draftConfig,
        workspacePath: props.workspacePath,
        locale: localeTag(),
      });
      if (!built.eligible || !built.providerId || !built.modelId) {
        if (state.visible || phase !== 'idle' || activeRequest) hideAndCancel(true);
        return;
      }
      const rawPrompt = value(KEYS.habitPrompt, HABIT_PROMPT);
      const habitPrompt = typeof rawPrompt === 'string' && rawPrompt.trim() ? rawPrompt : HABIT_PROMPT;
      const maxChars = numberSetting(
        KEYS.maxChars,
        DEFAULTS.maxChars,
        LIMITS.maxChars.min,
        LIMITS.maxChars.max,
      );
      const fallbackPlaceholder = props.fallbackPlaceholder ?? '';
      const contextHash = fingerprint({
        context: built.context,
        lastMessageId: built.lastMessageId,
        providerId: built.providerId,
        modelId: built.modelId,
        fallbackPlaceholder,
        habitPrompt,
        maxChars,
      });
      const key = [
        draftMode ? `draft:${built.context.workspaceName}` : String(props.sessionId ?? ''),
        built.lastMessageId,
        contextHash,
      ].join('\0');
      if (key === currentKey) return;
      if (state.visible || phase !== 'idle' || activeRequest) hideAndCancel(true);
      currentKey = key;
      if (suppressedKeys.has(key) || requestedKeys.has(key)) return;
      if (!eligibleForRequest(props)) return;
      const debounceMs = numberSetting(
        KEYS.debounceMs,
        DEFAULTS.debounceMs,
        LIMITS.debounceMs.min,
        LIMITS.debounceMs.max,
      );
      pending = {
        key,
        hash: contextHash,
        identity,
        fallbackPlaceholder,
        built,
      };
      phase = 'debouncing';
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined;
        if (!mounted || !pending || pending.key !== key) return;
        const request = pending;
        pending = null;
        send(key, request);
      }, debounceMs);
    }

    function renderPlaceholder(props: HookProps): string | null {
      if (!isEnabled() || !isLocalDesktop(props) || isBusy(props)) return null;
      if (!state.visible || !state.suggestion) return null;
      if (state.identity !== identityOf(props)) return null;
      const text = inputText(inputRef);
      if (text !== '') return null;
      if (props.draftMode !== true) {
        const extracted = extractConversation(props.snapshot);
        if (
          extracted.lastKind !== 'assistant' ||
          extracted.streaming ||
          !extracted.lastText ||
          extracted.lastMessageId !== state.messageId
        ) {
          return null;
        }
      } else if (state.messageId !== 'draft') {
        return null;
      }
      return state.suggestion;
    }

    function onEditorText(text: string): void {
      if (!mounted) return;
      if (fillingText !== null && (text === fillingText || text.startsWith(fillingText))) return;
      if (text !== '') {
        if (state.visible || phase !== 'idle' || activeRequest) onTyped();
        return;
      }
      if (recheckTimer === undefined) {
        recheckTimer = setTimeout(() => {
          recheckTimer = undefined;
          evaluate();
        }, 0);
      }
    }

    function fill(source: 'tab' | 'click'): boolean {
      if (!state.visible || !state.suggestion) return false;
      const props = lastProps;
      if (!isEnabled() || !isLocalDesktop(props) || isBusy(props)) return false;
      if (inputText(inputRef) !== '') return false;
      const suggestion = state.suggestion;
      const input = inputRef?.current;
      if (!input || typeof input.setText !== 'function') return false;
      try {
        fillingText = suggestion;
        recordMetric(source === 'tab' ? 'accepted_tab' : 'accepted_click');
        cancelActive('accepted');
        setView({ suggestion: null, visible: false, key: '', identity: state.identity, messageId: '' });
        phase = 'idle';
        input.setText(suggestion);
        input.focus?.();
        setTimeout(() => {
          if (fillingText === suggestion) fillingText = null;
        }, 300);
        bump();
        return true;
      } catch {
        fillingText = null;
        recordMetric('error');
        bump();
        return false;
      }
    }

    function handleTab(): boolean {
      if (!state.visible || !state.suggestion) return false;
      if (inputText(inputRef) !== '') return false;
      return fill('tab');
    }

    function handleEscape(): boolean {
      if (!isEnabled()) return false;
      if (inputText(inputRef) !== '') return false;
      if (!state.visible && phase === 'idle' && !activeRequest) return false;
      if (currentKey) suppressedKeys.add(currentKey);
      const wasVisible = state.visible;
      cancelActive('escape');
      hide(false);
      if (wasVisible) recordMetric('dismissed');
      bump();
      return true;
    }

    const controller: Controller = {
      setProps(props) {
        lastProps = props;
      },
      getProps() {
        return lastProps;
      },
      getState() {
        return state;
      },
      mount() {
        mounted = true;
        if (inputRef) controllers.set(inputRef, controller);
        const bridge = (globalThis as unknown as { zcodePatches?: PatchBridge }).zcodePatches;
        if (bridge && typeof bridge.onSuggestionResult === 'function') {
          try {
            unsubscribeResult = bridge.onSuggestionResult(handleResult);
          } catch {
            unsubscribeResult = undefined;
          }
        }
        if (recheckTimer === undefined) {
          recheckTimer = setTimeout(() => {
            recheckTimer = undefined;
            evaluate();
          }, 0);
        }
      },
      dispose() {
        mounted = false;
        if (inputRef) {
          if (controllers.get(inputRef) === controller) controllers.delete(inputRef);
        }
        if (debounceTimer !== undefined) clearTimeout(debounceTimer);
        debounceTimer = undefined;
        if (recheckTimer !== undefined) clearTimeout(recheckTimer);
        recheckTimer = undefined;
        cancelActive('dispose');
        try {
          unsubscribeResult?.();
        } catch {
          unsubscribeResult = undefined;
        }
        unsubscribeResult = undefined;
        state = { suggestion: null, visible: false, key: '', identity: state.identity, messageId: '' };
        phase = 'idle';
        currentKey = '';
      },
      evaluate,
      renderPlaceholder,
      onEditorText,
      handleTab,
      handleEscape,
      fill,
      isFocused() {
        try {
          const editor = inputRef ? editorRoots.get(inputRef) : undefined;
          const root = editor?.getRootElement?.();
          if (!root || typeof document === 'undefined') return false;
          const active = document.activeElement;
          return Boolean(active && (active === root || root.contains(active)));
        } catch {
          return false;
        }
      },
    };
    return controller;
  }

  function usePlaceholder(props: HookProps): string | null {
    const React = host.React;
    if (!React) return null;
    const [, setTick] = React.useState(0);
    const propsRef = React.useRef<HookProps>(props);
    propsRef.current = props;
    const controllerRef = React.useRef<Controller | null>(null);
    if (!controllerRef.current) {
      controllerRef.current = createController(setTick, propsRef, props.inputRef);
    }
    const controller = controllerRef.current;
    controller.setProps(props);
    React.useEffect(() => {
      const runtime = globalThis.__zcodePatches;
      let offRuntime: (() => void) | undefined;
      try {
        offRuntime = runtime?.subscribe?.(() => {
          controller.evaluate();
          setTick((tick) => tick + 1);
        });
      } catch {
        offRuntime = undefined;
      }
      const onWindowChange = (): void => {
        controller.evaluate();
        setTick((tick) => tick + 1);
      };
      try {
        window.addEventListener('zp:change', onWindowChange);
      } catch {
        // Non-browser test environments may lack window events.
      }
      return () => {
        try {
          offRuntime?.();
        } catch {
          // Ignore unsubscribe failures.
        }
        try {
          window.removeEventListener('zp:change', onWindowChange);
        } catch {
          // Ignore remove failures.
        }
      };
    }, []);
    React.useEffect(() => {
      controller.mount();
      return () => controller.dispose();
    }, []);
    React.useEffect(() => {
      controller.evaluate();
    });
    return controller.renderPlaceholder(props);
  }

  function placeholderProps(text: string): Record<string, unknown> {
    if (!isEnabled()) return {};
    const candidates: Controller[] = [];
    for (const controller of controllers.values()) {
      const props = controller.getProps();
      const state = controller.getState();
      if (!state.visible || state.suggestion !== text) continue;
      if (controller.renderPlaceholder(props) !== text) continue;
      candidates.push(controller);
    }
    if (candidates.length === 0) return {};
    const focused = candidates.find((controller) => controller.isFocused()) ?? candidates[0]!;
    return {
      'data-zp-suggestion': '1',
      title: 'Tab 填入',
      onClick: (event?: { preventDefault?(): void; stopPropagation?(): void }) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        focused.fill('click');
      },
      style: { pointerEvents: 'auto', cursor: 'pointer' },
    };
  }

  function LexicalPlugin(props: { inputApiRef?: object }): null {
    const React = host.React;
    const useLexicalContext = host.useLexicalComposerContext;
    if (!React || !useLexicalContext || !props.inputApiRef) return null;
    const [editor] = useLexicalContext();
    React.useEffect(() => {
      if (!editor || !props.inputApiRef) return;
      const inputRef = props.inputApiRef;
      editorRoots.set(inputRef, editor);
      const cleanups: Array<() => void> = [];
      try {
        if (editor.registerCommand && host.KEY_TAB_COMMAND !== undefined) {
          cleanups.push(
            editor.registerCommand(
              host.KEY_TAB_COMMAND,
              (event) => {
                const controller = controllers.get(inputRef);
                if (!controller || !controller.handleTab()) return false;
                event?.preventDefault?.();
                event?.stopPropagation?.();
                return true;
              },
              1,
            ),
          );
        }
        if (editor.registerCommand && host.KEY_ESCAPE_COMMAND !== undefined) {
          cleanups.push(
            editor.registerCommand(
              host.KEY_ESCAPE_COMMAND,
              (event) => {
                const controller = controllers.get(inputRef);
                if (!controller || !controller.handleEscape()) return false;
                event?.preventDefault?.();
                return true;
              },
              1,
            ),
          );
        }
        if (editor.registerUpdateListener) {
          cleanups.push(
            editor.registerUpdateListener(() => {
              const controller = controllers.get(inputRef);
              if (!controller) return;
              const api = (inputRef as RefLike<InputApiLike>).current;
              if (!api || typeof api.getText !== 'function') return;
              try {
                const text = api.getText();
                if (typeof text === 'string') controller.onEditorText(text);
              } catch {
                // Ignore editor read failures.
              }
            }),
          );
        }
      } catch {
        // A failing plugin must not take the editor down.
      }
      return () => {
        for (const cleanup of cleanups) {
          try {
            cleanup();
          } catch {
            // Ignore cleanup failures.
          }
        }
      };
    }, [editor, props.inputApiRef]);
    return null;
  }

  (globalThis as unknown as { __zpSuggestion?: unknown }).__zpSuggestion = {
    usePlaceholder,
    LexicalPlugin,
    placeholderProps,
  };
};
