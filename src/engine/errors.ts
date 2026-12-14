/** Error thrown for every condition that must abort a build, install or rollback. */
export class PatchError extends Error {
  readonly code: string;
  readonly detail: unknown;

  constructor(code: string, message: string, detail?: unknown) {
    super(message);
    this.name = 'PatchError';
    this.code = code;
    this.detail = detail;
  }
}

export function fail(code: string, message: string, detail?: unknown): never {
  throw new PatchError(code, message, detail);
}
