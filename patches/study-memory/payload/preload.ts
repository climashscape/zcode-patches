import type { PublicStudyEntry } from '../lib/ledger.js';

export interface PreloadElectron {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: { invoke(channel: string, ...args: unknown[]): Promise<unknown> };
}

export interface StudyPreviewApi {
  recall(sourcePath: string, workspacePath?: string): Promise<PublicStudyEntry[]>;
}

export const STUDY_BRIDGE_KEY = 'zcodeStudy';

/** Expose the read-only preview recall bridge; all data stays plain. */
export default function install(host: { electron: PreloadElectron }): void {
  const { contextBridge, ipcRenderer } = host.electron;
  const api: StudyPreviewApi = {
    recall: (sourcePath: string, workspacePath?: string) =>
      ipcRenderer.invoke(
        'zp:study:recall',
        typeof sourcePath === 'string' ? sourcePath : '',
        typeof workspacePath === 'string' ? workspacePath : '',
      ) as Promise<PublicStudyEntry[]>,
  };
  contextBridge.exposeInMainWorld(STUDY_BRIDGE_KEY, api);
}
