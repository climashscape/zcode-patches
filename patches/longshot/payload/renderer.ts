import { flag, value, type RuntimeApi } from '../../../src/payload-kit/flags.js';
import { currentLocale } from '../../../src/payload-kit/i18n.js';
import { createHeaderButtons } from './button.js';
import { createCaptureSurface, type CaptureSurface } from './capture.js';
import {
  CALL_EVENT,
  isCall,
  UNIT_ID,
  type Call,
  type CaptureRequest,
  type LongshotBridge,
} from './protocol.js';
import { createSelection } from './selection.js';
import { DEFAULTS, KEYS } from './settings.js';
import { stringsFor } from './strings.js';
import { createToast, infoToastMs } from './toast.js';

const FRAME = 'section[data-workspace-conversation-frame]';
const TIMELINE = '[data-testid="v4-timeline"]';
/** Header content arrives in bursts; one delayed pass serves them all. */
const SCAN_DEBOUNCE_MS = 900;
/** A timeline smaller than this on either side is a hidden pane, not the one to export. */
const MIN_TIMELINE_SIDE_PX = 40;

/** The unit's switch; without the runtime the unit is on. */
export const isEnabled = (): boolean => flag(UNIT_ID, true);

/** The timeline of the conversation `anchor` belongs to; when there are several, the one the user is looking at. */
function timelineOf(anchor: HTMLElement | null): HTMLElement | null {
  const frame = anchor?.closest<HTMLElement>(FRAME);
  const list = [...(frame ?? document).querySelectorAll<HTMLElement>(TIMELINE)];
  let largest: HTMLElement | null = null;
  let largestArea = 0;
  for (const el of list) {
    const rect = el.getBoundingClientRect();
    if (rect.width > MIN_TIMELINE_SIDE_PX && rect.height > MIN_TIMELINE_SIDE_PX) return el;
    const area = rect.width * rect.height;
    if (!largest || area > largestArea) {
      largest = el;
      largestArea = area;
    }
  }
  return largest;
}

/** The capture surface and the pill it reports to; both are made by `startLongshot`. */
type Surface = CaptureSurface;

/**
 * Everything the renderer does for the long-shot export: the header button,
 * the range selection, the capture surface the main process drives and the
 * status pill. Returns a function that removes all of it again.
 */
export function startLongshot(bridge: LongshotBridge, runtime: Pick<RuntimeApi, 'subscribe'>): () => void {
  const strings = (): ReturnType<typeof stringsFor> => stringsFor(currentLocale());
  // The pill and the export action need the surface, and the surface needs them;
  // this holder breaks the cycle without a reassigned binding.
  const refs: { surface?: Surface } = {};
  const toast = createToast(() => refs.surface?.requestCancel());
  const setCapturing = (on: boolean): void => {
    if (on) document.body.setAttribute('data-zp-capture', 'true');
    else document.body.removeAttribute('data-zp-capture');
  };
  const startExport = async (to: CaptureRequest['to']): Promise<void> => {
    const sel = selection.current;
    if (!sel || sel.start === null || sel.end === null || refs.surface?.busy()) return;
    if (Math.abs(sel.end - sel.start) < value(KEYS.minRangePx, DEFAULTS.minRangePx)) {
      toast.show(strings().rangeTooShort, infoToastMs(), false);
      return;
    }
    toast.show(strings().preparing, 0, false);
    try {
      const outcome = await bridge.start({ scope: 'range', to, locale: currentLocale() });
      if (!outcome.ok) toast.fail(strings().exportFailed(outcome.error));
    } catch {
      toast.fail(strings().cannotStart);
    }
  };
  const selection = createSelection({
    strings,
    offersFile: () => value(KEYS.exportToFile, DEFAULTS.exportToFile),
    offersClipboard: () => value(KEYS.exportToClipboard, DEFAULTS.exportToClipboard),
    onExport: (to) => void startExport(to),
  });
  const surface = createCaptureSurface({ selection, toast, strings, setCapturing });
  refs.surface = surface;

  const buttons = createHeaderButtons((anchor) => {
    const el = timelineOf(anchor);
    if (!el) {
      toast.show(strings().noTimeline, infoToastMs(), false);
      return;
    }
    selection.toggle(el);
  }, strings);

  /** Bring the page in line with the unit switch and the current DOM. */
  const sync = (): void => {
    if (!isEnabled()) {
      selection.exit();
      surface.abort();
      buttons.removeAll();
      return;
    }
    buttons.ensureAll();
  };

  /** One call from the main process; throws a message meant for the user when it cannot be done. */
  const handle = (call: Call): unknown => {
    const [first, second] = call.args;
    switch (call.method) {
      case 'prepare':
        if (!isEnabled()) throw new Error('unit disabled');
        return surface.prepare();
      case 'scrollTo':
        if (typeof first !== 'number' || !Number.isFinite(first)) throw new Error('bad scrollTo argument');
        return surface.scrollTo(first);
      case 'isCanceled':
        return surface.isCanceled();
      case 'title':
        return surface.title();
      case 'finish':
        return surface.finish();
      case 'progress':
        if (typeof first === 'string') toast.progress(first, typeof second === 'number' ? second : null);
        return null;
      case 'done':
        if (typeof first === 'string') toast.done(first);
        // A finished export needs no outer range left marked; failures and
        // canceled save dialogs keep the toolbar for a retry.
        selection.exit();
        return null;
      case 'fail':
        if (typeof first === 'string') toast.fail(first);
        return null;
      case 'dismiss':
        toast.hide();
        return null;
      default:
        throw new Error(`unknown method ${String(call.method)}`);
    }
  };

  const onCall = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail;
    // The preload lives in an isolated world, so the call arrives as JSON text.
    if (typeof detail !== 'string') return;
    let call: unknown;
    try {
      call = JSON.parse(detail);
    } catch {
      return;
    }
    if (!isCall(call)) return;
    // Notifications that end an export (done, fail, finish) still run while the unit is off.
    void Promise.resolve()
      .then(() => handle(call))
      .then(
        (result) => bridge.reply({ id: call.id, ok: true, value: result }),
        (error: unknown) =>
          bridge.reply({
            id: call.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
      );
  };

  const scan = (): void => {
    sync();
    selection.refresh();
  };
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  const observer = new MutationObserver(() => {
    if (scanTimer !== undefined) return;
    scanTimer = setTimeout(() => {
      scanTimer = undefined;
      scan();
    }, SCAN_DEBOUNCE_MS);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const interval = setInterval(
    () => {
      if (!document.hidden) scan();
    },
    value(KEYS.rescanMs, DEFAULTS.rescanMs),
  );
  window.addEventListener(CALL_EVENT, onCall);
  const unsubscribe = runtime.subscribe(sync);
  sync();

  return () => {
    unsubscribe();
    window.removeEventListener(CALL_EVENT, onCall);
    observer.disconnect();
    if (scanTimer !== undefined) clearTimeout(scanTimer);
    clearInterval(interval);
    selection.exit();
    surface.abort();
    buttons.removeAll();
    toast.hide();
  };
}

/**
 * Runs once when the renderer's main module is evaluated. Pages without the
 * long-shot bridge, such as embedded browser tabs, are left alone.
 */
export default (): void => {
  const bridge = (globalThis as { zcodeLongshot?: LongshotBridge }).zcodeLongshot;
  const runtime = globalThis.__zcodePatches;
  if (!bridge || !runtime) return;
  startLongshot(bridge, runtime);
};
