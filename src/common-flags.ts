import type { ParseArgsConfig } from 'node:util';

/** Options every command that touches a client archive accepts. */
export const ARCHIVE_FLAGS: ParseArgsConfig['options'] = {
  resources: { type: 'string', short: 'R' },
  source: { type: 'string', short: 's' },
};

export const ARCHIVE_OPTIONS = `  -R, --resources <dir>  installation's resources directory (default: detected)
  -s, --source <asar>    archive to read (default: the official one)`;

export interface ArchiveArgs {
  resources?: string;
  source?: string;
}
