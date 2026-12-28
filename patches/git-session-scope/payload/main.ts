import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { resolveToolPaths } from '../../../src/payload-kit/paths.js';
import { parseScopeSyncState, SYNC_CHANNEL, SYNC_FILE_NAME } from './sync.js';

interface MainHost {
  require<T>(id: string): T;
}

interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, input: unknown) => unknown): void;
}

interface ElectronLike {
  ipcMain?: IpcMainLike;
}

interface SenderLike {
  getURL?: () => string;
}

interface IpcEventLike {
  sender?: SenderLike;
}

interface MainFs {
  mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): unknown;
  writeFileSync(path: string, data: string, options?: { mode?: number }): void;
  renameSync(oldPath: string, newPath: string): void;
}

interface MainPath {
  join(...parts: string[]): string;
}

/**
 * Receive the renderer's session-to-repository map and persist it beside the
 * shared settings so the host process can merge it into session directories
 * served to remote clients (including the unpatched mobile web page).
 */
export default function install(host: MainHost, _data: unknown): void {
  const electron = host.require<ElectronLike>('electron');
  const ipcMain = electron?.ipcMain;
  if (!ipcMain || typeof ipcMain.handle !== 'function') return;
  const fs = host.require<MainFs>('node:fs');
  const path = host.require<MainPath>('node:path');
  const paths = resolveToolPaths((id) => host.require(id));
  const file = path.join(paths.patchesDir, SYNC_FILE_NAME);
  const tempPid = typeof process !== 'undefined' && typeof process.pid === 'number' ? process.pid : 'main';
  const tempFile = `${file}.${tempPid}.tmp`;

  ipcMain.handle(SYNC_CHANNEL, (event, input) => {
    try {
      const senderUrl =
        event && typeof event === 'object' ? ((event as IpcEventLike).sender?.getURL?.() ?? '') : '';
      if (typeof senderUrl !== 'string' || !isAppWindow(senderUrl)) {
        return { ok: false, error: 'forbidden' };
      }
      const state = parseScopeSyncState(input);
      if (!state) return { ok: false, error: 'invalid' };
      fs.mkdirSync(paths.patchesDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tempFile, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(tempFile, file);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
