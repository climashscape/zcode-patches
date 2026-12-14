/**
 * Rolling diagnostic log. It is only ever written from the main and host
 * processes; the file system calls are injected so payloads stay testable.
 */
export interface LogSink {
  (message: string): void;
}

export interface LogFs {
  appendFileSync(path: string, text: string): void;
  readFileSync(path: string): string;
  writeFileSync(path: string, text: string): void;
}

const MAX_BYTES = 256 * 1024;
const KEEP_BYTES = 128 * 1024;
const TAG = '[zcode-patches] ';

/** Log to a file that keeps its newest `KEEP_BYTES` once it passes `MAX_BYTES`. */
export function fileLog(path: string, fs: LogFs): LogSink {
  let written = 0;
  // The path is always this tool's own cache directory plus a constant name; a
  // caller that hands us anything else gets no log rather than a stray write.
  const own = path.startsWith('/') && !path.split('/').includes('..');
  return (message) => {
    const line = `${new Date().toISOString()} ${message}\n`;
    try {
      if (!own) throw new Error(`refusing a log path outside the tool's own directory: ${path}`);
      if (written > MAX_BYTES) {
        const text = fs.readFileSync(path);
        const tail = text.slice(-KEEP_BYTES);
        fs.writeFileSync(path, tail.slice(tail.indexOf('\n') + 1));
        written = KEEP_BYTES;
      }
      fs.appendFileSync(path, line);
      written += line.length;
    } catch {
      // Diagnostics must never take the host down.
    }
    try {
      process.stderr.write(`${TAG}${message}\n`);
    } catch {
      // stderr may be closed; nothing to do.
    }
  };
}

export const quietLog: LogSink = () => {};
