import { flag } from '../../../src/payload-kit/flags.js';
import type { PublicStudyEntry } from '../lib/ledger.js';

interface StudyBridge {
  recall(sourcePath: string, workspacePath?: string): Promise<PublicStudyEntry[]>;
}

const SHOWN = 4;
const SLOT_SELECTOR = '[data-zp-study-memory]';
const ROOT_SELECTOR = '[data-zp-study-path]';

function add(parent: HTMLElement, tag: string, className: string | null, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function render(slot: HTMLElement, entries: PublicStudyEntry[]): void {
  slot.replaceChildren();
  if (entries.length === 0) {
    slot.setAttribute('data-zp-study-state', 'empty');
    return;
  }
  slot.setAttribute('data-zp-study-state', 'ready');
  const open = entries.filter((entry) => entry.status === 'open').length;
  const head = add(slot, 'div', 'zp-study-head');
  add(head, 'span', null, '研读记忆');
  add(head, 'span', 'zp-study-count', `${entries.length} 条旧问答${open ? ` · ${open} 条未解决` : ''}`);
  for (const entry of entries.slice(0, SHOWN)) {
    const row = add(slot, 'div', 'zp-study-item');
    row.setAttribute('data-zp-study-id', entry.id);
    const question = add(row, 'div', 'zp-study-q');
    add(
      question,
      'span',
      `zp-study-status${entry.status === 'open' ? ' is-open' : ''}`,
      entry.status === 'open' ? '未解决' : '已解决',
    );
    add(question, 'span', null, `问：${entry.question}`);
    add(row, 'div', 'zp-study-a', `答：${entry.answer}`);
    const meta: string[] = [];
    if (entry.heading) meta.push(`章节：${entry.heading}`);
    if (entry.lines) meta.push(`L${entry.lines[0]}–L${entry.lines[1]}`);
    if (entry.quote) meta.push(`引文：${entry.quote}`);
    if (entry.created) meta.push(entry.created.slice(0, 10));
    if (meta.length > 0) add(row, 'div', 'zp-study-meta', meta.join(' · '));
  }
  if (entries.length > SHOWN) {
    add(slot, 'div', 'zp-study-more', `另有 ${entries.length - SHOWN} 条记录在研读记忆中`);
  }
}

export default function install(_host: unknown): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const doc = document;
  const pending = new WeakMap<Element, string>();
  let scheduled = false;

  const bridge = (): StudyBridge | undefined =>
    (window as unknown as { zcodeStudy?: StudyBridge }).zcodeStudy;

  const load = (slot: HTMLElement): void => {
    const enabled = flag('study-memory', false);
    const sourcePath = slot.getAttribute('data-zp-study-for') ?? '';
    const root = slot.closest(ROOT_SELECTOR);
    const workspace = root?.getAttribute('data-zp-study-workspace') ?? '';
    const key = `${enabled ? '1' : '0'}|${sourcePath}|${workspace}`;
    if (!enabled || !sourcePath) {
      pending.delete(slot);
      slot.replaceChildren();
      slot.removeAttribute('data-zp-study-state');
      return;
    }
    if (pending.get(slot) === key) return;
    pending.set(slot, key);
    const api = bridge();
    if (!api?.recall) {
      slot.setAttribute('data-zp-study-state', 'empty');
      return;
    }
    Promise.resolve(api.recall(sourcePath, workspace))
      .then((entries) => {
        if (pending.get(slot) !== key) return;
        render(slot, Array.isArray(entries) ? entries : []);
      })
      .catch(() => {
        if (pending.get(slot) === key) render(slot, []);
      });
  };

  const scan = (): void => {
    scheduled = false;
    for (const node of doc.querySelectorAll<HTMLElement>(SLOT_SELECTOR)) load(node);
  };
  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(scan, 25);
  };

  const observer = new MutationObserver(schedule);
  observer.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-zp-study-path', 'data-zp-study-workspace', 'data-zp-study-for'],
  });
  window.addEventListener('zp:change', schedule);
  scan();
}
