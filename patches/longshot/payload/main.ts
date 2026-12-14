import { flag, value } from '../../../src/payload-kit/flags.js';
import { fileLog, type LogFs, type LogSink } from '../../../src/payload-kit/log.js';
import { resolveToolPaths } from '../../../src/payload-kit/paths.js';
import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { CaptureAbort, runCapture, type CaptureEnv, type CaptureLimits } from './driver.js';
import { RendererLink } from './link.js';
import {
  CHANNELS,
  isCallResult,
  isCaptureRequest,
  UNIT_ID,
  type CaptureOutcome,
  type CaptureRequest,
  type Method,
} from './protocol.js';
import { DEFAULTS, KEYS } from './settings.js';
import { pixelSize, type Bitmap, type Rect } from './stitch.js';
import { mainStringsFor } from './strings.js';

/** Node's `require` bound to the host bundle, created with `createRequire(import.meta.url)`. */
export interface MainHost {
  require<T>(id: string): T;
}

export interface WebContentsLike {
  getURL(): string;
  isDestroyed(): boolean;
  getType?(): string;
  getZoomFactor?(): number;
  send(channel: string, ...args: unknown[]): void;
  capturePage(rect: Rect): Promise<{ isEmpty(): boolean; toBitmap(): Uint8Array } | null>;
}

export interface CaptureElectron {
  ipcMain: {
    on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
    handle(
      channel: string,
      listener: (event: { sender: WebContentsLike }, ...args: unknown[]) => unknown,
    ): void;
    removeHandler(channel: string): void;
  };
  app: { getPath(name: string): string };
  dialog: {
    showSaveDialog(options: {
      title: string;
      defaultPath: string;
      filters: Array<{ name: string; extensions: string[] }>;
    }): Promise<{ canceled: boolean; filePath?: string }>;
  };
  clipboard: { write(items: unknown[]): Promise<void>; writeImage(image: unknown): void };
  ClipboardItem?: new (items: Record<string, unknown>) => unknown;
  nativeImage: {
    createFromBitmap(data: Buffer, size: { width: number; height: number }): { toPNG(): Uint8Array };
    createFromBuffer(buffer: Uint8Array): unknown;
  };
}

type MainFs = LogFs & {
  mkdirSync(path: string, options: { recursive: boolean; mode?: number }): void;
  writeFileSync(path: string, data: Uint8Array): void;
  unlinkSync(path: string): void;
};

export interface CaptureDeps {
  electron: CaptureElectron;
  fs: MainFs;
  path: { join(...parts: string[]): string; extname(path: string): string; basename(path: string): string };
  os: { tmpdir(): string };
  log: LogSink;
  /** The unit's switch in this process. */
  isEnabled(): boolean;
}

const timestamp = (): string => {
  const now = new Date();
  const pad = (part: number): string => (part < 10 ? '0' : '') + part;
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
};

/** Strip what a file name may not contain and keep it to `max` characters. */
const fileNamePart = (text: string, max: number): string =>
  text
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const limitsOf = (): CaptureLimits => ({
  maxRows: value(KEYS.maxRows, DEFAULTS.maxRows),
  minRangePx: value(KEYS.minRangePx, DEFAULTS.minRangePx),
  overlap: {
    ratio: value(KEYS.overlapRatio, DEFAULTS.overlapRatio),
    minPx: value(KEYS.overlapMinPx, DEFAULTS.overlapMinPx),
    maxPx: value(KEYS.overlapMaxPx, DEFAULTS.overlapMaxPx),
  },
});

/** Wire one export to Electron: dialog, capture, encoding, file and clipboard. */
function createEnv(
  deps: CaptureDeps,
  wc: WebContentsLike,
  link: RendererLink,
  request: CaptureRequest,
): CaptureEnv {
  const { electron, fs, path, os } = deps;
  const strings = mainStringsFor(request.locale);
  const call = <T>(method: Method, ...args: unknown[]): Promise<T> => link.call<T>(method, ...args);
  return {
    strings,
    limits: limitsOf(),
    zoom: typeof wc.getZoomFactor === 'function' ? wc.getZoomFactor() || 1 : 1,
    call,
    notify: (method, ...args) => link.notify(method, ...args),
    log: deps.log,
    chooseFile: async () => {
      const title = fileNamePart(
        await call<string>('title'),
        value(KEYS.fileNameMaxLength, DEFAULTS.fileNameMaxLength),
      );
      const prefix = fileNamePart(
        value(KEYS.fileNamePrefix, DEFAULTS.fileNamePrefix),
        value(KEYS.fileNameMaxLength, DEFAULTS.fileNameMaxLength),
      );
      const name = `${prefix}${title || strings.untitled}-${timestamp()}.png`;
      const custom = value(KEYS.saveDirectory, DEFAULTS.saveDirectory).trim();
      let directory = custom;
      if (directory) {
        try {
          fs.mkdirSync(directory, { recursive: true });
        } catch {
          // A directory that cannot be made just makes the dialog open elsewhere.
        }
      } else {
        try {
          directory = electron.app.getPath('pictures');
        } catch {
          directory = os.tmpdir();
        }
      }
      const save = await electron.dialog.showSaveDialog({
        title: strings.dialogTitle,
        defaultPath: path.join(directory, name),
        filters: [{ name: strings.pngFilter, extensions: ['png'] }],
      });
      if (save.canceled || !save.filePath) return null;
      return path.extname(save.filePath).toLowerCase() === '.png' ? save.filePath : `${save.filePath}.png`;
    },
    capture: async (rect) => {
      const image = await wc.capturePage(rect);
      if (!image || image.isEmpty()) return null;
      const data = image.toBitmap();
      if (data.length === 0) throw new CaptureAbort(strings.bitmapUnavailable, false);
      return { ...pixelSize(data.length, rect), data };
    },
    encode: (image: Bitmap) => {
      const png = electron.nativeImage
        .createFromBitmap(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength), {
          width: image.width,
          height: image.height,
        })
        .toPNG();
      if (png.length === 0) throw new CaptureAbort(strings.encodeFailed, false);
      return png;
    },
    writeFile: (file, bytes) => fs.writeFileSync(file, bytes),
    removeFile: (file) => {
      try {
        fs.unlinkSync(file);
      } catch {
        // Nothing to clean up when the file was never created.
      }
    },
    baseName: (file) => path.basename(file),
    copyToClipboard: async (png) => {
      // Electron 44 moved the clipboard to the W3C shape; the sync call stays for older clients.
      if (typeof electron.ClipboardItem === 'function') {
        await electron.clipboard.write([
          new electron.ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) }),
        ]);
        return;
      }
      electron.clipboard.writeImage(electron.nativeImage.createFromBuffer(png));
    },
  };
}

/** Listen for export requests from the app's own pages; returns a function that stops listening. */
export function installCapture(deps: CaptureDeps): () => void {
  const { electron } = deps;
  const links = new Map<WebContentsLike, RendererLink>();
  let busy = false;

  const onResult = (event: unknown, result: unknown): void => {
    const sender = (event as { sender?: WebContentsLike } | undefined)?.sender;
    if (isCallResult(result) && sender) links.get(sender)?.settle(result);
  };
  electron.ipcMain.on(CHANNELS.result, onResult);

  const refuse = (error: string): CaptureOutcome => ({ ok: false, error });
  electron.ipcMain.handle(CHANNELS.capture, async (event, raw: unknown): Promise<CaptureOutcome> => {
    const wc = event.sender;
    // Only the app's main pages may start an export, never an embedded browser tab.
    if (!wc || wc.isDestroyed() || !isAppWindow(wc.getURL())) return refuse('untrusted sender');
    if (typeof wc.getType === 'function' && wc.getType() !== 'window') return refuse('untrusted sender');
    if (!isCaptureRequest(raw)) return refuse('malformed request');
    const strings = mainStringsFor(raw.locale);
    if (!deps.isEnabled()) return refuse(strings.disabled);
    if (busy) return refuse(strings.busy);
    busy = true;
    const link = new RendererLink(
      wc,
      value(KEYS.callTimeoutMs, DEFAULTS.callTimeoutMs),
      strings.rendererGone,
    );
    links.set(wc, link);
    try {
      await runCapture(createEnv(deps, wc, link, raw), raw);
      return { ok: true };
    } finally {
      links.delete(wc);
      // Whatever happened, the page must leave its capture state.
      if (!wc.isDestroyed()) {
        try {
          link.notify('finish');
        } catch {
          // The window went away; nothing to restore.
        }
      }
      link.dispose();
      busy = false;
    }
  });

  return () => {
    electron.ipcMain.removeListener(CHANNELS.result, onResult);
    electron.ipcMain.removeHandler(CHANNELS.capture);
  };
}

/** Runs once in the main process: loads Electron and the file system and starts listening. */
export default (host: MainHost): (() => void) => {
  const fs = host.require<MainFs>('node:fs');
  const paths = resolveToolPaths((id) => host.require(id), process.env);
  try {
    fs.mkdirSync(paths.logDir, { recursive: true, mode: 0o700 });
  } catch {
    // Without a log directory the log simply stays empty.
  }
  return installCapture({
    electron: host.require<CaptureElectron>('electron'),
    fs,
    path: host.require('node:path'),
    os: host.require('node:os'),
    log: fileLog(`${paths.logDir}/longshot.log`, fs),
    isEnabled: () => flag(UNIT_ID, true),
  });
};
