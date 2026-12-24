/**
 * Main-process side of study memory: answers read-only recall requests from
 * the renderer preview. All data comes from the same Markdown ledger file the
 * CLI writes; the renderer never touches the filesystem itself.
 */

import { isAppWindow } from '../../../src/payload-kit/bridge.js';
import { flag, value } from '../../../src/payload-kit/flags.js';
import type { StudyFs, StudyOs, StudyPath } from '../lib/fs-ledger.js';
import { normalizeSourcePath, readEntries, resolveLedgerDir } from '../lib/fs-ledger.js';
import { selectEntries, toPublicEntry, type PublicStudyEntry } from '../lib/ledger.js';

export interface MainHost {
  require<T>(id: string): T;
}

interface MainElectron {
  ipcMain: {
    handle(channel: string, listener: (event: SenderEvent, ...args: unknown[]) => unknown): void;
    removeHandler?(channel: string): void;
  };
}

interface SenderEvent {
  sender?: {
    getURL?(): string;
    isDestroyed?(): boolean;
  };
}

export const RECALL_CHANNEL = 'zp:study:recall';

function isAppEvent(event: SenderEvent): boolean {
  try {
    const sender = event?.sender;
    if (!sender || sender.isDestroyed?.()) return false;
    return isAppWindow(sender.getURL?.() ?? '');
  } catch {
    return false;
  }
}

export default function install(host: MainHost): void {
  const fs = host.require<StudyFs>('node:fs');
  const path = host.require<StudyPath>('node:path');
  const os = host.require<StudyOs>('node:os');
  const electron = host.require<MainElectron>('electron');

  const handler = (event: SenderEvent, sourcePath: unknown, workspacePath: unknown): PublicStudyEntry[] => {
    try {
      if (!flag('study-memory', false)) return [];
      if (!isAppEvent(event)) return [];
      if (typeof sourcePath !== 'string' || !sourcePath.trim() || sourcePath.length > 4096) return [];
      const workspace = typeof workspacePath === 'string' ? workspacePath : undefined;
      const configured = String(value('study-memory.directory', ''));
      const dir = resolveLedgerDir(fs, path, os, configured);
      const source = normalizeSourcePath(fs, path, sourcePath, workspace);
      if (!source) return [];
      const entries = selectEntries(readEntries(fs, path, dir), source, '', 8);
      return entries.map(toPublicEntry);
    } catch {
      return [];
    }
  };

  try {
    electron.ipcMain.removeHandler?.(RECALL_CHANNEL);
  } catch {
    // A missing remover only matters on hot reload.
  }
  electron.ipcMain.handle(RECALL_CHANNEL, handler);
}
