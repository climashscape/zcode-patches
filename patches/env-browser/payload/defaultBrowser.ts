import { isSafeAbsolutePath } from '../../env-kernel/lib/paths.js';
import {
  errorMessage,
  writeFileAtomic,
  writeIfChanged,
  type NodeFsLike,
  type NodePathLike,
} from '../../env-kernel/payload/util.js';

export const ENV_BROWSER_DESKTOP_FILE = 'zcode-env-browser.desktop';
export const BROWSER_LAUNCH_FLAG = '--zcode-env-browser';
export const XDG_COMMAND_TIMEOUT_MS = 5000;

export type ExecFileCallback = (error: unknown, stdout?: string, stderr?: string) => void;
export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: { timeout?: number },
  callback: ExecFileCallback,
) => unknown;

export interface DefaultBrowserOptions {
  fs: NodeFsLike;
  path: NodePathLike;
  env?: Record<string, string | undefined>;
  home?: string;
  execPath: string;
  iconPath?: string | null;
  execFile?: ExecFileLike;
  timeoutMs?: number;
  onLog?: (message: string) => void;
}

export interface DefaultBrowserRegistrationResult {
  desktopFile: string | null;
  written: boolean;
  failures: string[];
}

export interface ParsedBrowserLaunchArgv {
  request: boolean;
  url: string | null;
}

/** Resolve `<XDG_DATA_HOME or ~/.local/share>/applications`, rejecting unsafe overrides. */
export function resolveApplicationsDir(options: {
  path: NodePathLike;
  env?: Record<string, string | undefined>;
  home?: string;
}): string {
  const { path, env, home } = options;
  const xdgDataHome = env?.XDG_DATA_HOME?.trim();
  const dataHome = isSafeAbsolutePath(xdgDataHome)
    ? path.join(xdgDataHome)
    : isSafeAbsolutePath(home)
      ? path.join(home, '.local', 'share')
      : null;
  if (dataHome === null) {
    throw new Error('default browser: neither XDG_DATA_HOME nor a safe home directory is available');
  }
  return path.join(dataHome, 'applications');
}

/** Escape one Exec argument for a Desktop Entry `Exec=` line and keep field codes literal. */
export function escapeDesktopExecArg(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error('default browser: exec path contains a line break');
  }
  return value.replace(/%/g, '%%').replace(/(["\\$`])/g, '\\$1');
}

export function buildDesktopEntryContent(execPath: string, iconPath?: string | null): string {
  const escaped = escapeDesktopExecArg(execPath);
  const icon =
    typeof iconPath === 'string' && isSafeAbsolutePath(iconPath) && !/[\r\n\0]/.test(iconPath)
      ? iconPath
      : 'web-browser';
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=ZCode Browser',
    'Comment=ZCode Browser from the ZCode environment',
    `Exec="${escaped}" ${BROWSER_LAUNCH_FLAG} %u`,
    `Icon=${icon}`,
    'Terminal=false',
    'Categories=Network;WebBrowser;',
    'MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;',
    '',
  ].join('\n');
}

/** Decode and persist the browser icon atomically; returns the path when valid. */
export function materializeBrowserIcon(options: {
  fs: NodeFsLike;
  iconPath: string;
  iconBase64: unknown;
}): string | null {
  const { fs, iconPath } = options;
  const encoded = typeof options.iconBase64 === 'string' ? options.iconBase64.trim() : '';
  if (!encoded) return null;
  let bytes: Uint8Array;
  try {
    bytes = Buffer.from(encoded, 'base64');
  } catch {
    return null;
  }
  if (
    bytes.length < 8 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return null;
  }
  try {
    if (fs.existsSync(iconPath)) {
      const existing = fs.readFileSync(iconPath);
      if (
        existing.length === bytes.length &&
        Buffer.from(existing).every((value, index) => value === bytes[index])
      ) {
        return iconPath;
      }
    }
    writeFileAtomic(fs, iconPath, bytes, 0o600);
    return iconPath;
  } catch {
    return null;
  }
}

export function isAllowedBrowserLaunchUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const candidate = value.trim();
  if (!/^(?:https?|file):\/\//i.test(candidate)) return false;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

/**
 * Local file managers may pass a plain absolute path rather than a file://
 * URL. Convert it to a percent-encoded file URL so the browser can open it.
 */
export function fileUrlFromAbsolutePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const candidate = value.trim();
  if (!candidate.startsWith('/') || candidate.includes('\0')) return null;
  try {
    const encoded = candidate
      .split('/')
      .map((segment) =>
        encodeURIComponent(segment).replace(/[!'()*]/g, (char) => {
          const hex = char.charCodeAt(0).toString(16).toUpperCase();
          return `%${hex.length < 2 ? `0${hex}` : hex}`;
        }),
      )
      .join('/');
    return `file://${encoded}`;
  } catch {
    return null;
  }
}

function launchTarget(value: unknown): string | null {
  if (isAllowedBrowserLaunchUrl(value)) return value.trim();
  return fileUrlFromAbsolutePath(value);
}

/**
 * Read the first `--zcode-env-browser[=url]` request from an argv list. A bare
 * flag asks for a window; a following allowed URL or local absolute path also
 * becomes the tab target.
 */
export function parseBrowserLaunchArgv(argv: readonly string[]): ParsedBrowserLaunchArgv {
  if (!Array.isArray(argv)) return { request: false, url: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (typeof arg !== 'string') continue;
    if (arg === '--') break;
    if (arg === BROWSER_LAUNCH_FLAG) {
      // Electron may insert Chromium switches between the flag and the URL in
      // `second-instance` command lines (for example --allow-file-access-from-files
      // or --ozone-platform=x11), so scan forward for the first allowed target.
      for (let next = index + 1; next < argv.length; next += 1) {
        const candidate = argv[next];
        if (typeof candidate !== 'string') continue;
        if (candidate === '--') break;
        if (candidate.startsWith('-')) continue;
        const target = launchTarget(candidate);
        if (target) return { request: true, url: target };
      }
      return { request: true, url: null };
    }
    if (arg.startsWith(`${BROWSER_LAUNCH_FLAG}=`)) {
      const raw = arg.slice(BROWSER_LAUNCH_FLAG.length + 1);
      return { request: true, url: launchTarget(raw) };
    }
  }
  return { request: false, url: null };
}

function runXdgCommand(
  execFile: ExecFileLike | undefined,
  command: string,
  args: readonly string[],
  timeoutMs: number,
  onLog: (message: string) => void,
): Promise<string | null> {
  if (typeof execFile !== 'function') {
    const message = `${command} unavailable: execFile is not available`;
    onLog(message);
    return Promise.resolve(message);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (failure: string | null): void => {
      if (settled) return;
      settled = true;
      if (failure) onLog(failure);
      resolve(failure);
    };
    try {
      execFile(command, args, { timeout: timeoutMs }, (error, _stdout, stderr) => {
        if (!error) {
          finish(null);
          return;
        }
        const detail = errorMessage(error);
        const errText = typeof stderr === 'string' ? stderr.trim() : '';
        finish(`${command} failed: ${detail}${errText ? ` (${errText})` : ''}`);
      });
    } catch (error) {
      finish(`${command} failed: ${errorMessage(error)}`);
    }
  });
}

export interface DefaultBrowserDesktopEntryOptions {
  fs: NodeFsLike;
  path: NodePathLike;
  env?: Record<string, string | undefined>;
  home?: string;
  execPath: string;
  iconPath?: string | null;
  /** Only rewrite an entry that already exists; never create a new one. */
  onlyIfExists?: boolean;
}

/**
 * Write or refresh the desktop entry for a runtime executable. Never throws.
 * When `onlyIfExists` is set, an absent entry is left absent and no xdg
 * defaults are touched.
 */
export function writeDefaultBrowserDesktopEntry(
  options: DefaultBrowserDesktopEntryOptions,
): DefaultBrowserRegistrationResult {
  const { fs, path, execPath } = options;
  const failures: string[] = [];
  let desktopFile: string | null = null;
  let written = false;
  try {
    const applicationsDir = resolveApplicationsDir({
      path,
      env: options.env ?? {},
      home: options.home,
    });
    desktopFile = path.join(applicationsDir, ENV_BROWSER_DESKTOP_FILE);
    if (options.onlyIfExists === true && !fs.existsSync(desktopFile)) {
      return { desktopFile, written: false, failures };
    }
    const content = buildDesktopEntryContent(execPath, options.iconPath);
    const existed = fs.existsSync(applicationsDir);
    fs.mkdirSync(applicationsDir, { recursive: true, mode: 0o755 });
    if (!existed) {
      try {
        fs.chmodSync(applicationsDir, 0o755);
      } catch {
        // Best effort; existing user directories keep their current mode.
      }
    }
    written = writeIfChanged(fs, desktopFile, content, 0o600);
  } catch (error) {
    const message = `default browser desktop entry failed: ${errorMessage(error)}`;
    failures.push(message);
  }
  return { desktopFile, written, failures };
}

/**
 * Write the desktop entry and point xdg defaults at it. Never throws: desktop
 * write problems skip the xdg calls, and xdg failures are logged and returned.
 */
export async function registerDefaultBrowser(
  options: DefaultBrowserOptions,
): Promise<DefaultBrowserRegistrationResult> {
  const { fs, path, execPath, execFile } = options;
  const onLog = options.onLog ?? (() => undefined);
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : XDG_COMMAND_TIMEOUT_MS;
  const failures: string[] = [];
  const entry = writeDefaultBrowserDesktopEntry({
    fs,
    path,
    env: options.env,
    home: options.home,
    execPath,
    iconPath: options.iconPath,
  });
  failures.push(...entry.failures);
  for (const message of entry.failures) onLog(message);
  const desktopFile = entry.desktopFile;
  const written = entry.written;
  if (desktopFile === null || failures.length > 0) {
    return { desktopFile, written, failures };
  }
  // Only claim the handler when the entry is new or changed; once the user
  // switches their default browser back, later starts must not steal it again.
  if (!written) return { desktopFile, written, failures };
  const settingsFailure = await runXdgCommand(
    execFile,
    'xdg-settings',
    ['set', 'default-web-browser', ENV_BROWSER_DESKTOP_FILE],
    timeoutMs,
    onLog,
  );
  if (settingsFailure) failures.push(settingsFailure);
  const mimeFailure = await runXdgCommand(
    execFile,
    'xdg-mime',
    ['default', ENV_BROWSER_DESKTOP_FILE, 'text/html', 'x-scheme-handler/http', 'x-scheme-handler/https'],
    timeoutMs,
    onLog,
  );
  if (mimeFailure) failures.push(mimeFailure);
  return { desktopFile, written, failures };
}
