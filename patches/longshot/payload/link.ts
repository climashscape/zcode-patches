import { CHANNELS, type CallResult, type Method } from './protocol.js';

export interface Sender {
  send(channel: string, ...args: unknown[]): void;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Thrown when the page did not answer a call in time. */
export class RendererGone extends Error {}

/**
 * Request/response over the main → renderer call channel. The main process
 * only pushes; each call carries an id and the page answers on the result
 * channel with the same id.
 */
export class RendererLink {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(
    private readonly sender: Sender,
    private readonly timeoutMs: number,
    private readonly timeoutMessage: string,
  ) {}

  call<T>(method: Method, ...args: unknown[]): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RendererGone(this.timeoutMessage));
      }, this.timeoutMs);
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject, timer });
      this.sender.send(CHANNELS.call, { id, method, args });
    });
  }

  /** A call nobody waits for. */
  notify(method: Method, ...args: unknown[]): void {
    this.sender.send(CHANNELS.call, { id: 0, method, args });
  }

  /** Deliver the page's answer, if the call is still being waited for. */
  settle(result: CallResult): void {
    const pending = this.pending.get(result.id);
    if (!pending) return;
    this.pending.delete(result.id);
    clearTimeout(pending.timer);
    if (result.ok) pending.resolve(result.value);
    else pending.reject(new Error(result.error ?? 'renderer call failed'));
  }

  /** Reject everything still open; used when the export ends. */
  dispose(): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new RendererGone(this.timeoutMessage));
    }
  }
}
