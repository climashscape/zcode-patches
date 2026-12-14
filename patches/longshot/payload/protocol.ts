/**
 * The contract between the three processes of the long-shot export. Everything
 * that crosses a process boundary is plain data from this module.
 */

export const UNIT_ID = 'longshot';

/** Channel names; the `zp:` prefix keeps them apart from the client's own and from the settings bridge. */
export const CHANNELS = {
  /** Renderer → main: start an export. */
  capture: 'zp:longshot-capture',
  /** Main → renderer: run one method of the capture surface. */
  call: 'zp:longshot-call',
  /** Renderer → main: the outcome of a call. */
  result: 'zp:longshot-result',
} as const;

/** Name under which the preload exposes the long-shot bridge on `window`. */
export const BRIDGE_KEY = 'zcodeLongshot';

/** DOM event the preload raises in the main world when the main process calls; `detail` is the call as JSON text. */
export const CALL_EVENT = 'zp:longshot-call';

export type Locale = 'zh' | 'en';
export type ExportTarget = 'file' | 'clipboard';

export interface CaptureRequest {
  scope: 'range';
  to: ExportTarget;
  /** The UI language of the page, so the main process words its dialogs and errors the same way. */
  locale: Locale;
}

/** What the renderer tells the main process once it entered the capture state. */
export interface PrepareInfo {
  rect: { x: number; y: number; width: number; height: number };
  /** Height of the visible content area, i.e. the viewport minus the composer strip covering it. */
  clientHeight: number;
  /** Content height: scroll height minus the room the composer takes in the flow. */
  scrollHeight: number;
  maxScrollTop: number;
  dockHeight: number;
  dockOverlay: number;
  scrollTop: number;
  rangeStart: number;
  rangeEnd: number;
  title: string;
  dpr: number;
}

export interface ScrollInfo {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  maxScrollTop: number;
}

export type Method =
  'prepare' | 'scrollTo' | 'isCanceled' | 'title' | 'progress' | 'done' | 'fail' | 'dismiss' | 'finish';

export interface Call {
  id: number;
  method: Method;
  args: unknown[];
}

export interface CallResult {
  id: number;
  ok: boolean;
  value?: unknown;
  error?: string;
}

export function isCallResult(value: unknown): value is CallResult {
  if (typeof value !== 'object' || value === null) return false;
  const { id, ok } = value as { id?: unknown; ok?: unknown };
  return typeof id === 'number' && Number.isInteger(id) && typeof ok === 'boolean';
}

/** Result of a request that reached the main process. */
export type CaptureOutcome = { ok: true } | { ok: false; error: string };

/** What the renderer needs from the preload; a plain-data bridge across the context isolation boundary. */
export interface LongshotBridge {
  start(request: CaptureRequest): Promise<CaptureOutcome>;
  reply(result: CallResult): void;
}

const METHODS: readonly Method[] = [
  'prepare',
  'scrollTo',
  'isCanceled',
  'title',
  'progress',
  'done',
  'fail',
  'dismiss',
  'finish',
];

/** True when `value` is shaped like a call the main process may send. */
export function isCall(value: unknown): value is Call {
  if (typeof value !== 'object' || value === null) return false;
  const { id, method, args } = value as { id?: unknown; method?: unknown; args?: unknown };
  return (
    typeof id === 'number' &&
    Number.isInteger(id) &&
    typeof method === 'string' &&
    METHODS.includes(method as Method) &&
    Array.isArray(args)
  );
}

/** True when `value` is a request the renderer may send. */
export function isCaptureRequest(value: unknown): value is CaptureRequest {
  if (typeof value !== 'object' || value === null) return false;
  const { scope, to, locale } = value as Record<string, unknown>;
  return scope === 'range' && (to === 'file' || to === 'clipboard') && (locale === 'zh' || locale === 'en');
}

export function isPrepareInfo(value: unknown): value is PrepareInfo {
  if (typeof value !== 'object' || value === null) return false;
  const info = value as Record<string, unknown>;
  const numeric = ['clientHeight', 'scrollHeight', 'maxScrollTop', 'scrollTop', 'rangeStart', 'rangeEnd'];
  if (!numeric.every((key) => isFiniteNumber(info[key]))) return false;
  const rect = info.rect;
  if (typeof rect !== 'object' || rect === null) return false;
  const { x, y, width, height } = rect as Record<string, unknown>;
  return [x, y, width, height].every(isFiniteNumber);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
