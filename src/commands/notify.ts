import { existsSync, utimesSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { Command } from '../command.js';
import { options } from '../command.js';
import { fail, render } from '../output.js';

interface Options {
  'data-dir'?: string;
}

const DATABASES = [
  ['v2', 'tasks-index.sqlite'],
  ['cli', 'db', 'db.sqlite'],
] as const;

/**
 * Tell a running client that an external program just changed the session
 * databases. Touching the files raises the directory watchers and moves the
 * mtime the fallback poller compares; the content is not changed.
 */
export const notify: Command = {
  name: 'notify',
  summary: 'Nudge a running client to re-read the session databases after an external edit.',
  options: `      --data-dir <dir>   ZCode data directory (default: ZCODE_DATA_DIR or ~/.zcode)
      --json             print machine-readable output`,
  flags: { 'data-dir': { type: 'string' } },
  run: (parsed) => {
    const args = options<Options>(parsed);
    const dataDir =
      args['data-dir']?.trim() || process.env.ZCODE_DATA_DIR?.trim() || join(homedir(), '.zcode');
    const touched: string[] = [];
    const missing: string[] = [];
    const now = new Date();
    for (const parts of DATABASES) {
      const file = join(dataDir, ...parts);
      if (!existsSync(file)) {
        missing.push(file);
        continue;
      }
      utimesSync(file, now, now);
      touched.push(file);
    }
    if (touched.length === 0) {
      return fail('not-found', `no session database under ${dataDir}`, [
        'pass --data-dir or set ZCODE_DATA_DIR',
      ]);
    }
    render({ dataDir, touched, missing }, (view) =>
      [
        ...view.touched.map((file) => `touched ${file}`),
        ...view.missing.map((file) => `missing ${file}`),
      ].join('\n'),
    );
    return 0;
  },
};
