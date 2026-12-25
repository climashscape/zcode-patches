interface PendingHistoryRequest {
  workspacePath: string | null;
  timestamp: number;
}

const listeners = new Set<() => void>();
let pending: PendingHistoryRequest | null = null;

export function subscribeHistoryRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // A listener must never break the remaining panes.
    }
  }
}

export function requestHistoryOpen(workspacePath?: string): void {
  pending = { workspacePath: workspacePath?.trim() || null, timestamp: Date.now() };
  notify();
}

export function consumeHistoryRequest(workspacePath: string): boolean {
  if (!pending) return false;
  if (pending.workspacePath && pending.workspacePath !== workspacePath) return false;
  pending = null;
  return true;
}

export function hasPendingHistoryRequest(workspacePath: string): boolean {
  return Boolean(pending && (!pending.workspacePath || pending.workspacePath === workspacePath));
}
