import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { findClient } from '../client.js';
import { type Command, options } from '../command.js';
import { AsarReader } from '../engine/asar/archive.js';
import { isManifest, type BuildManifest } from '../engine/manifest.js';
import { type Check, verifyArchive, verifyCliText } from '../engine/verify.js';
import { fail, render } from '../output.js';
import { toolHome } from '../paths.js';
import { readInstalled } from '../state.js';

interface Options extends ArchiveArgs {
  target?: string;
  manifest?: string;
  fast?: boolean;
}

const FLAGS = {
  ...ARCHIVE_FLAGS,
  target: { type: 'string', short: 't' },
  manifest: { type: 'string', short: 'm' },
  fast: { type: 'boolean' },
} as const;

const OPTIONS = `${ARCHIVE_OPTIONS}
  -t, --target <asar>    the archive to check (default: the installed app.asar)
  -m, --manifest <json>  the build record to check against (default: the install record)
      --fast             skip re-hashing every archive member
      --json             print machine-readable output`;

function readRecord(path: string): BuildManifest {
  if (!existsSync(path)) return fail('no-record', `no build record at ${path}`);
  const record: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isManifest(record)) return fail('no-record', `${path} is not a build record written by this tool`);
  return record;
}

/** The build record to verify against: the one given, the one next to an explicit target, or the install record. */
function resolveRecord(args: Options, target: string): BuildManifest {
  if (args.manifest) return readRecord(resolve(args.manifest));
  if (args.target && existsSync(`${target}.json`)) return readRecord(`${target}.json`);
  const installed = readInstalled(toolHome().stateFile);
  if (!installed)
    return fail(
      'no-record',
      'nothing is installed and no build record was given; run zcode-patches build first',
    );
  return installed.manifest;
}

const firstLine = (detail: string): string => {
  const line = detail.split('\n')[0] ?? '';
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
};

export const verify: Command = {
  name: 'verify',
  summary:
    'Check that a patched archive is intact, parses, and differs from the official one only where the build record says.',
  options: OPTIONS,
  flags: FLAGS,
  run: (parsed) => {
    const args = options<Options>(parsed);
    const client = findClient(args.resources);
    const target = args.target ? resolve(args.target) : client.liveArchive;
    const manifest = resolveRecord(args, target);
    const archive = AsarReader.open(target);
    let original: AsarReader | null = null;
    try {
      const backup = args.source ? resolve(args.source) : client.backupArchive;
      if (backup && existsSync(backup) && backup !== target) original = AsarReader.open(backup);
      const checks: Check[] = verifyArchive(archive, manifest, original, { deep: !args.fast });
      if (manifest.cli) {
        const cliLive = join(client.resourcesDir, manifest.cli.path);
        const cliBackup = `${cliLive}.orig`;
        if (!existsSync(cliLive)) {
          checks.push({ name: `cli ${manifest.cli.path}: present`, ok: false, detail: 'missing' });
        } else {
          const built = readFileSync(cliLive, 'utf8');
          const source = existsSync(cliBackup) ? readFileSync(cliBackup, 'utf8') : null;
          checks.push(...verifyCliText(built, manifest.cli, source));
        }
      }
      const failed = checks.filter((check) => !check.ok);
      const data = { archive: target, manifest: manifest.builtAt, total: checks.length, failed };
      render(data, (view: typeof data) =>
        [
          ...view.failed.map(
            (check) => `FAIL  ${check.name}${check.detail ? `\n      ${firstLine(check.detail)}` : ''}`,
          ),
          `${view.total} checks, ${view.failed.length} failed`,
        ].join('\n'),
      );
      return failed.length === 0 ? 0 : 1;
    } finally {
      original?.close();
      archive.close();
    }
  },
};
