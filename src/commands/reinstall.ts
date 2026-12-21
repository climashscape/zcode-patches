import { existsSync, readFileSync } from 'node:fs';
import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { clientPids, findClient } from '../client.js';
import { type Command, options } from '../command.js';
import { AsarReader } from '../engine/asar/archive.js';
import { sha256FileStreaming } from '../engine/asar/rebuild.js';
import { assertPristine, readClientVersion } from '../engine/build.js';
import { type SelectionOptions } from '../engine/pipeline.js';
import { acquireInstallLock } from '../install-lock.js';
import { render } from '../output.js';
import { toolHome } from '../paths.js';
import { clearInstalled, readInstalled } from '../state.js';
import { installBuild, waitForExit } from './install.js';
import { restoreOfficial } from './rollback.js';

interface Options extends ArchiveArgs {
  only?: string;
  skip?: string;
  defer?: boolean;
  'max-wait'?: string;
  force?: boolean;
}

const split = (value: string | undefined): string[] | undefined =>
  value === undefined
    ? undefined
    : value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

function versionOf(path: string): string {
  const archive = AsarReader.open(path);
  try {
    return readClientVersion(archive);
  } finally {
    archive.close();
  }
}

/** True when the archive still is the official one, not one of this tool's builds. */
function isPristine(path: string): boolean {
  const archive = AsarReader.open(path);
  try {
    assertPristine(archive);
    return true;
  } catch {
    return false;
  } finally {
    archive.close();
  }
}

function isPristineCli(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    return !readFileSync(path, 'utf8').includes('zcode-patches:');
  } catch {
    return false;
  }
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * Reinstall over this tool's previous build. `install` refuses while an install
 * record exists, and `rollback` has no deferred mode, so a user who wants to
 * replace a patched archive has to coordinate two commands around the app's
 * lifetime. This command owns that sequence: wait, restore, install.
 *
 * It also owns the official-upgrade case: when the live archive is pristine and
 * newer than the kept copy/record, it archives the stale copy and rebuilds from
 * the live one instead of restoring an older client.
 */
export const reinstall: Command = {
  name: 'reinstall',
  summary:
    'Restore the official archive if this tool installed one, adopt a new live archive after an official update, then install the current queue; --defer waits for the app to quit.',
  options: `${ARCHIVE_OPTIONS}
      --only <a,b>       install just these units and what they require
      --skip <a,b>       leave these units out
      --defer            wait for the app to quit before touching the archive (up to --max-wait hours)
      --max-wait <h>     give up waiting after h hours (default 6)
      --force            roll back even when the kept official copy belongs to another client version
      --json             print machine-readable output`,
  flags: {
    ...ARCHIVE_FLAGS,
    only: { type: 'string' },
    skip: { type: 'string' },
    defer: { type: 'boolean' },
    'max-wait': { type: 'string' },
    force: { type: 'boolean' },
  },
  run: async (parsed) => {
    const args = options<Options>(parsed);
    const paths = toolHome();
    const lock = acquireInstallLock(paths, 'reinstall');
    try {
      const installed = readInstalled(paths.stateFile);
      const client = findClient(args.resources ?? installed?.resourcesDir);
      const running = clientPids(client.resourcesDir);
      if (running.length > 0 && !args.defer) {
        process.stderr.write(
          `error [client-running] ZCode is running (pid ${running.join(', ')}); quit it first or pass --defer\n`,
        );
        return 1;
      }
      if (args.defer) await waitForExit(client.resourcesDir, Number(args['max-wait'] ?? 6));

      const liveVersion = versionOf(client.liveArchive);
      const backupVersion = client.backupArchive ? versionOf(client.backupArchive) : undefined;
      const pristine = isPristine(client.liveArchive);
      const staleBackup = backupVersion !== undefined && backupVersion !== liveVersion;
      const staleRecord = installed !== undefined && installed.manifest.clientVersion !== liveVersion;
      const cliPristine = client.liveCli ? isPristineCli(client.liveCli) : false;
      const cliStaleBackup = Boolean(
        client.liveCli &&
        client.backupCli &&
        cliPristine &&
        sha256FileStreaming(client.backupCli) !== sha256FileStreaming(client.liveCli),
      );
      const cliStaleRecord = Boolean(client.liveCli && cliPristine && installed?.manifest.cli);
      // An official update replaced the patched archive with a new official one.
      // Adopt that archive; never restore the older copy over it.
      const adopt = (pristine && (staleBackup || staleRecord)) || cliStaleBackup || cliStaleRecord;

      if (adopt) {
        const archived =
          staleBackup && client.backupArchive
            ? `${client.backupArchive}.pre-upgrade-${backupVersion ?? 'unknown'}-${stamp()}`
            : null;
        const archivedCli =
          cliStaleBackup && client.backupCli ? `${client.backupCli}.pre-upgrade-${stamp()}` : null;
        const asarSource = pristine ? client.liveArchive : undefined;
        if (installed) clearInstalled(paths.stateFile);
        const outcome = installBuild(
          { only: split(args.only), skip: split(args.skip) } satisfies SelectionOptions,
          args,
          {
            ...(asarSource ? { sourcePath: asarSource } : {}),
            ...(archived && client.backupArchive
              ? { archiveBackup: { path: archived, sha256: sha256FileStreaming(client.backupArchive) } }
              : {}),
            ...(cliStaleBackup || cliStaleRecord
              ? client.liveCli
                ? { cliSourcePath: client.liveCli }
                : {}
              : {}),
            ...(archivedCli && client.backupCli
              ? { cliArchiveBackup: { path: archivedCli, sha256: sha256FileStreaming(client.backupCli) } }
              : {}),
          },
        );
        render(
          {
            reinstalled: outcome.installed,
            privileged: outcome.privileged,
            units: outcome.units,
            adopted: true,
            archived,
            archivedCli,
            clientVersion: liveVersion,
          },
          (view) =>
            [
              `adopted official ZCode ${view.clientVersion}`,
              view.archived ? `old official copy archived at ${view.archived}` : 'no stale official copy',
              ...(view.archivedCli ? [`old official CLI copy archived at ${view.archivedCli}`] : []),
              `reinstalled ${view.reinstalled}${view.privileged ? ' (with administrator help)' : ''}`,
              `units ${view.units.join(', ')}`,
              'restart ZCode to load it',
            ].join('\n'),
        );
        return 0;
      }

      const rolledBack = installed !== undefined;
      if (rolledBack) {
        restoreOfficial({ resources: client.resourcesDir, source: args.source }, args.force === true);
      }
      const outcome = installBuild(
        { only: split(args.only), skip: split(args.skip) } satisfies SelectionOptions,
        args,
      );
      render(
        {
          reinstalled: outcome.installed,
          privileged: outcome.privileged,
          units: outcome.units,
          adopted: false,
          archived: null,
          rolledBack,
        },
        (view) =>
          [
            `reinstalled ${view.reinstalled}${view.privileged ? ' (with administrator help)' : ''}`,
            view.rolledBack ? 'official copy restored first' : 'no previous install; official archive kept',
            `units ${view.units.join(', ')}`,
            'restart ZCode to load it',
          ].join('\n'),
      );
      return 0;
    } finally {
      lock.release();
    }
  },
};
