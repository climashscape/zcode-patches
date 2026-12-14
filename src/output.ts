import { PatchError } from './engine/errors.js';

export interface Io {
  json: boolean;
  print(text: string): void;
  error(text: string): void;
}

export const io: Io = {
  json: false,
  print: (text) => void process.stdout.write(`${text}\n`),
  error: (text) => void process.stderr.write(`${text}\n`),
};

/** Print `data` as JSON, or the text a command renders from it. */
export function render<T>(data: T, text: (data: T) => string): void {
  io.print(io.json ? JSON.stringify(data, null, 2) : text(data));
}

/** Align columns; a cell never widens past the longest cell that shares its column. */
export function table(rows: string[][], headers: string[]): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? '').length)),
  );
  const line = (cells: string[]): string =>
    cells
      .map((cell, column) => (cell ?? '').padEnd(widths[column]!))
      .join('  ')
      .trimEnd();
  return [line(headers), ...rows.map(line)].join('\n');
}

/** Abort the command; the code is stable and machine-readable, the message says what to do. */
export function fail(code: string, message: string, detail?: unknown): never {
  throw new PatchError(code, message, detail);
}

export function bytes(size: number): string {
  return size >= 1 << 20 ? `${(size / (1 << 20)).toFixed(1)} MiB` : `${Math.round(size / 1024)} KiB`;
}
