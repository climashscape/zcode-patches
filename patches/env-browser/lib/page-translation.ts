import { installSelectionTranslation } from './selection-translation.js';
import { hasTranslatableLetter, preserveEdgeWhitespace, shouldSkipPageTranslation } from './translation.js';

export interface TranslationIpcLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  send?(channel: string, ...args: unknown[]): void;
  on?(channel: string, listener: (...args: unknown[]) => void): unknown;
}

export interface TranslationChannels {
  request: string;
  event: string;
  page: string;
}

export interface TranslationInstallOptions {
  channels: TranslationChannels;
  topFrame: boolean;
}

export interface TranslationController {
  dispose(): void;
}

interface PageRecord {
  node: Text;
  original: string;
  applied: string | null;
  appliedValue: string | null;
}

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'CODE',
  'PRE',
  'KBD',
  'SAMP',
  'VAR',
  'TEXTAREA',
  'INPUT',
  'SELECT',
  'OPTION',
  'OPTGROUP',
  'SVG',
  'CANVAS',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'VIDEO',
  'AUDIO',
  'MATH',
  'HEAD',
  'META',
  'LINK',
  'TITLE',
]);

const SENSITIVE_FIELD_PATTERN =
  /password|passwd|pwd|one-time-code|cc-number|cc-exp|cc-csc|cc-name|cvv|cvc|cardnumber|card-number|creditcard|payment/i;

function getDocument(): Document | null {
  try {
    return typeof document !== 'undefined' && document ? document : null;
  } catch {
    return null;
  }
}

function getWindow(): Window | null {
  try {
    return typeof window !== 'undefined' && window ? window : null;
  } catch {
    return null;
  }
}

function elementTag(element: Element): string {
  try {
    return typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
  } catch {
    return '';
  }
}

function elementAttr(element: Element, name: string): string {
  try {
    const value = element.getAttribute(name);
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

function hasSensitiveField(form: Element): boolean {
  let inputs: Array<Element> = [];
  try {
    inputs = Array.from(form.querySelectorAll('input, textarea, select'));
  } catch {
    return false;
  }
  for (const input of inputs) {
    const tag = elementTag(input);
    const type = elementAttr(input, 'type').toLowerCase();
    if (tag === 'INPUT' && type === 'password') return true;
    const hints = [
      elementAttr(input, 'autocomplete'),
      elementAttr(input, 'name'),
      elementAttr(input, 'id'),
      elementAttr(input, 'data-format'),
      elementAttr(input, 'inputmode'),
    ].join(' ');
    if (SENSITIVE_FIELD_PATTERN.test(hints)) return true;
  }
  return false;
}

function elementAllowed(element: Element): boolean {
  const tag = elementTag(element);
  if (!tag || SKIP_TAGS.has(tag)) return false;
  if (elementAttr(element, 'translate').toLowerCase() === 'no') return false;
  if (elementAttr(element, 'aria-hidden').toLowerCase() === 'true') return false;
  if (
    elementAttr(element, 'contenteditable').toLowerCase() !== '' &&
    elementAttr(element, 'contenteditable').toLowerCase() !== 'false'
  ) {
    return false;
  }
  const className = typeof element.className === 'string' ? element.className : '';
  if (/(^|\s)(notranslate|no-translate)(\s|$)/i.test(className)) return false;
  try {
    if (element.hasAttribute('data-zp-no-translate') || element.hasAttribute('data-zp-translate-skip')) {
      return false;
    }
  } catch {
    // Attribute checks are best-effort on unusual nodes.
  }
  const hints = [
    elementAttr(element, 'autocomplete'),
    elementAttr(element, 'name'),
    elementAttr(element, 'id'),
    elementAttr(element, 'data-format'),
  ].join(' ');
  if (tag === 'FORM' || tag === 'LABEL' || tag === 'FIELDSET') {
    if (SENSITIVE_FIELD_PATTERN.test(hints) || hasSensitiveField(element)) return false;
  } else if (SENSITIVE_FIELD_PATTERN.test(elementAttr(element, 'autocomplete'))) {
    return false;
  }
  const win = getWindow();
  if (win && typeof win.getComputedStyle === 'function') {
    try {
      const style = win.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
    } catch {
      // Visibility checks are best-effort.
    }
  }
  return true;
}

function ancestorAllowed(element: Element): boolean {
  let current: Element | null = element;
  let depth = 0;
  while (current && depth < 64) {
    if (!elementAllowed(current)) return false;
    const parent: Element | null = current.parentElement;
    if (!parent) return true;
    current = parent;
    depth += 1;
  }
  return current !== null;
}

export function installTranslation(
  ipc: TranslationIpcLike,
  options: TranslationInstallOptions,
): TranslationController {
  const doc = getDocument();
  const win = getWindow();
  if (!doc || !win || typeof ipc.invoke !== 'function') return { dispose: () => undefined };

  const selection = installSelectionTranslation(ipc, { requestChannel: options.channels.request });

  // ---- full-page translation ------------------------------------------------
  const MAX_BATCHES_IN_FLIGHT = 2;
  const pageState = {
    active: false,
    paused: false,
    epoch: 0,
    processing: false,
    targetLanguage: '',
    observer: null as MutationObserver | null,
    drainTimer: null as ReturnType<typeof setTimeout> | null,
    queue: [] as PageRecord[],
    queued: new Set<Text>(),
    records: [] as PageRecord[],
    byNode: new WeakMap<Text, PageRecord>(),
    seq: 0,
    total: 0,
    done: 0,
  };

  const reportPageState = (
    state: 'idle' | 'translating' | 'translated' | 'error',
    extra: { progress?: number; total?: number; error?: string } = {},
  ): void => {
    if (!options.topFrame || typeof ipc.send !== 'function') return;
    try {
      ipc.send(options.channels.event, { state, ...extra });
    } catch {
      // State reporting is advisory.
    }
  };

  const restorePageRecords = (): void => {
    for (const record of pageState.records) {
      try {
        if (record.appliedValue !== null && record.node.nodeValue === record.appliedValue) {
          record.node.nodeValue = record.original;
        }
      } catch {
        // Node may have been detached.
      }
    }
    pageState.records = [];
    pageState.byNode = new WeakMap<Text, PageRecord>();
  };

  const enqueueText = (node: Text): void => {
    if (!pageState.active) return;
    if (pageState.queued.has(node)) return;
    const parent = node.parentElement;
    if (parent && !ancestorAllowed(parent)) return;
    const value = node.nodeValue ?? '';
    const existing = pageState.byNode.get(node);
    if (existing) {
      if (existing.appliedValue !== null && value === existing.appliedValue) return;
      existing.original = value;
      existing.applied = null;
      existing.appliedValue = null;
      if (shouldSkipPageTranslation(value, pageState.targetLanguage)) return;
      pageState.queue.push(existing);
      pageState.queued.add(node);
      return;
    }
    if (
      !value.trim() ||
      !hasTranslatableLetter(value) ||
      value.length > 20000 ||
      shouldSkipPageTranslation(value, pageState.targetLanguage)
    ) {
      return;
    }
    const record: PageRecord = { node, original: value, applied: null, appliedValue: null };
    pageState.byNode.set(node, record);
    pageState.records.push(record);
    pageState.queue.push(record);
    pageState.queued.add(node);
    pageState.total += 1;
  };

  const scanNode = (node: Node, epoch: number): void => {
    if (!pageState.active || pageState.epoch !== epoch) return;
    if (node.nodeType === 3) {
      enqueueText(node as Text);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (!elementAllowed(element)) return;
    let children: ArrayLike<Node>;
    try {
      children = element.childNodes;
    } catch {
      return;
    }
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index];
      if (child) scanNode(child, epoch);
    }
  };

  const schedulePageDrain = (delay = 40): void => {
    if (!pageState.active || pageState.paused || pageState.drainTimer !== null) return;
    const epoch = pageState.epoch;
    pageState.drainTimer = setTimeout(() => {
      pageState.drainTimer = null;
      void drainPageQueue(epoch);
    }, delay);
  };

  const takePageBatch = (): Array<{ id: string; record: PageRecord; text: string }> => {
    const batch: Array<{ id: string; record: PageRecord; text: string }> = [];
    let chars = 0;
    while (pageState.queue.length > 0 && batch.length < 40) {
      const record = pageState.queue.shift()!;
      pageState.queued.delete(record.node);
      let node: Text;
      try {
        node = record.node;
        if (!node.isConnected) continue;
      } catch {
        continue;
      }
      const current = node.nodeValue ?? '';
      if (record.appliedValue !== null && current === record.appliedValue) continue;
      if (current !== record.original) {
        record.original = current;
        record.applied = null;
        record.appliedValue = null;
      }
      if (!current.trim() || !hasTranslatableLetter(current)) continue;
      if (shouldSkipPageTranslation(current, pageState.targetLanguage)) continue;
      if (batch.length > 0 && chars + current.length > 6000) {
        pageState.queue.unshift(record);
        pageState.queued.add(record.node);
        break;
      }
      batch.push({ id: 's' + (pageState.seq += 1), record, text: current });
      chars += current.length;
    }
    return batch;
  };

  const requeueBatch = (batch: Array<{ record: PageRecord }>): void => {
    for (const item of batch) {
      if (!pageState.queued.has(item.record.node)) {
        pageState.queue.push(item.record);
        pageState.queued.add(item.record.node);
      }
    }
  };

  const processPageBatch = async (
    batch: Array<{ id: string; record: PageRecord; text: string }>,
    epoch: number,
  ): Promise<void> => {
    let response: unknown;
    try {
      response = await ipc.invoke(options.channels.request, {
        kind: 'page',
        pageUrl: (() => {
          try {
            return win.location?.href || '';
          } catch {
            return '';
          }
        })(),
        segments: batch.map((item) => ({ id: item.id, text: item.text })),
      });
    } catch (error) {
      if (pageState.active && pageState.epoch === epoch) requeueBatch(batch);
      throw error;
    }
    if (!pageState.active || pageState.epoch !== epoch || pageState.paused) return;
    const record = response && typeof response === 'object' ? (response as Record<string, unknown>) : null;
    if (!record || record.ok !== true || !Array.isArray(record.translations)) {
      const errorRecord =
        record && typeof record.error === 'object' && record.error !== null
          ? (record.error as Record<string, unknown>)
          : null;
      const message =
        errorRecord && typeof errorRecord.message === 'string' && errorRecord.message
          ? errorRecord.message
          : '翻译失败';
      if (pageState.active && pageState.epoch === epoch) requeueBatch(batch);
      throw new Error(message);
    }
    const translated = new Map<string, string>();
    for (const item of record.translations as unknown[]) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as { id?: unknown; text?: unknown };
      if (typeof entry.id === 'string' && typeof entry.text === 'string' && entry.text.trim()) {
        translated.set(entry.id, entry.text);
      }
    }
    for (const item of batch) {
      const text = translated.get(item.id);
      if (!text) continue;
      const node = item.record.node;
      if (!node.isConnected) continue;
      const current = node.nodeValue ?? '';
      if (current !== item.record.original) {
        item.record.original = current;
        item.record.applied = null;
        item.record.appliedValue = null;
        if (!pageState.queued.has(node)) {
          pageState.queue.push(item.record);
          pageState.queued.add(node);
        }
        continue;
      }
      const applied = preserveEdgeWhitespace(item.record.original, text);
      item.record.applied = applied;
      item.record.appliedValue = applied;
      node.nodeValue = applied;
      pageState.done += 1;
    }
    reportPageState('translating', { progress: pageState.done, total: pageState.total });
  };

  const drainPageQueue = async (epoch: number): Promise<void> => {
    if (!pageState.active || pageState.paused || pageState.processing || pageState.epoch !== epoch) return;
    pageState.processing = true;
    try {
      while (
        pageState.active &&
        !pageState.paused &&
        pageState.epoch === epoch &&
        pageState.queue.length > 0
      ) {
        const batches: Array<Array<{ id: string; record: PageRecord; text: string }>> = [];
        for (let index = 0; index < MAX_BATCHES_IN_FLIGHT; index += 1) {
          const batch = takePageBatch();
          if (batch.length === 0) break;
          batches.push(batch);
          if (pageState.queue.length === 0) break;
        }
        if (batches.length === 0) break;
        const results = await Promise.allSettled(batches.map((batch) => processPageBatch(batch, epoch)));
        const rejected = results.find(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        );
        if (rejected) throw rejected.reason;
      }
      if (
        pageState.active &&
        !pageState.paused &&
        pageState.epoch === epoch &&
        pageState.queue.length === 0
      ) {
        reportPageState('translated', { progress: pageState.done, total: pageState.total });
      }
    } catch (error) {
      if (pageState.active && pageState.epoch === epoch) {
        pageState.paused = true;
        reportPageState('error', {
          error: error instanceof Error ? error.message : String(error),
          progress: pageState.done,
          total: pageState.total,
        });
      }
    } finally {
      pageState.processing = false;
      if (pageState.active && !pageState.paused && pageState.queue.length > 0) {
        schedulePageDrain();
      }
    }
  };

  const startPageTranslation = (targetLanguage = ''): void => {
    if (pageState.active && !pageState.paused) return;
    if (pageState.active && pageState.paused) {
      pageState.paused = false;
      if (targetLanguage) pageState.targetLanguage = targetLanguage;
      reportPageState('translating', { progress: pageState.done, total: pageState.total });
      schedulePageDrain(0);
      return;
    }
    restorePageRecords();
    pageState.active = true;
    pageState.paused = false;
    pageState.targetLanguage = targetLanguage;
    pageState.epoch += 1;
    const epoch = pageState.epoch;
    pageState.queue = [];
    pageState.queued.clear();
    pageState.seq = 0;
    pageState.total = 0;
    pageState.done = 0;
    if (pageState.drainTimer !== null) {
      clearTimeout(pageState.drainTimer);
      pageState.drainTimer = null;
    }
    const root = doc.body || doc.documentElement;
    if (!root) {
      pageState.active = false;
      reportPageState('error', { error: '页面正文尚未就绪' });
      return;
    }
    pageState.observer = new MutationObserver((mutations) => {
      if (!pageState.active || pageState.epoch !== epoch) return;
      let changed = false;
      for (const mutation of mutations) {
        if (mutation.type === 'characterData') {
          const node = mutation.target as Text;
          const record = pageState.byNode.get(node);
          if (record && record.appliedValue !== null && node.nodeValue === record.appliedValue) continue;
          enqueueText(node);
          changed = true;
        } else if (mutation.type === 'childList') {
          for (let index = 0; index < mutation.addedNodes.length; index += 1) {
            const added = mutation.addedNodes[index];
            if (added) scanNode(added, epoch);
          }
          changed = true;
        }
      }
      if (changed) schedulePageDrain(60);
    });
    pageState.observer.observe(root, { childList: true, subtree: true, characterData: true });
    scanNode(root, epoch);
    reportPageState('translating', { progress: 0, total: pageState.total });
    if (pageState.queue.length > 0) schedulePageDrain(0);
    else reportPageState('translated', { progress: 0, total: pageState.total });
  };

  const stopPageTranslation = (): void => {
    if (!pageState.active && pageState.records.length === 0) {
      reportPageState('idle');
      return;
    }
    pageState.active = false;
    pageState.paused = false;
    pageState.targetLanguage = '';
    pageState.epoch += 1;
    if (pageState.observer) {
      try {
        pageState.observer.disconnect();
      } catch {
        // ignore
      }
      pageState.observer = null;
    }
    if (pageState.drainTimer !== null) {
      clearTimeout(pageState.drainTimer);
      pageState.drainTimer = null;
    }
    pageState.queue = [];
    pageState.queued.clear();
    restorePageRecords();
    pageState.seq = 0;
    pageState.total = 0;
    pageState.done = 0;
    reportPageState('idle');
  };

  const onPageCommand = (_event: unknown, rawPayload: unknown): void => {
    if (!rawPayload || typeof rawPayload !== 'object') return;
    const payload = rawPayload as { enabled?: unknown; kind?: unknown; targetLanguage?: unknown };
    if (payload.kind === 'selection') {
      selection.requestSelectionTranslation();
      return;
    }
    const targetLanguage = typeof payload.targetLanguage === 'string' ? payload.targetLanguage : '';
    if (payload.enabled === true) startPageTranslation(targetLanguage);
    else if (payload.enabled === false) stopPageTranslation();
  };

  if (options.topFrame && typeof ipc.on === 'function') {
    try {
      ipc.on(options.channels.page, onPageCommand);
    } catch {
      // Without the command channel the page translator stays dormant.
    }
  }

  return {
    dispose(): void {
      selection.dispose();
      stopPageTranslation();
    },
  };
}
