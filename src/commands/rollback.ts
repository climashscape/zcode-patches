import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { type ApplyPlan, applyPlan, writePlan } from '../apply.js';
import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { clientPids, findClient } from '../client.js';
import { type Command, options } from '../command.js';
import { acquireInstallLock } from '../install-lock.js';
import { fail, render } from '../output.js';
import { toolHome } from '../paths.js';
import { clearInstalled, readInstalled } from '../state.js';

interface Options extends ArchiveArgs {
  force?: boolean;
}

export interface RollbackOutcome {
  restored: string;
  privileged: boolean;
}

/**
 * Restore the official archive and forget the install record. Shared with
 * `reinstall`, which must undo its own previous build before installing again.
 */
export function restoreOfficial(args: ArchiveArgs, force = false): RollbackOutcome {
  const paths = toolHome();
  const installed = readInstalled(paths.stateFile);
  const client = findClient(args.resources ?? installed?.resourcesDir);
  if (!installed && !force) {
    return fail('not-installed', 'nothing was installed by this tool; pass --force to restore anyway');
  }
  const running = clientPids(client.resourcesDir);
  if (running.length > 0) {
    return fail(
      'client-running',
      `ZCode is running (pid ${running.join(', ')}); quit it before rolling back`,
    );
  }
  const cliRollback = installed?.manifest.cli
    ? { backupSha256: installed.manifest.cli.sourceSha256 }
    : force && existsSync(join(client.resourcesDir, 'glm', 'zcode.cjs.orig'))
      ? {}
      : undefined;
  const plan: ApplyPlan = {
    action: 'rollback',
    resourcesDir: client.resourcesDir,
    force,
    ...(cliRollback ? { cliRollback } : {}),
  };
  const planFile = writePlan(paths.cacheDir, plan);
  const { privileged } = applyPlan(plan, process.argv[1] ?? process.execPath, planFile);
  clearInstalled(paths.stateFile);
  return { restored: join(client.resourcesDir, 'app.asar'), privileged };
}

export const rollback: Command = {
  name: 'rollback',
  summary: 'Put the official archive back, using the copy kept beside it at install time.',
  options: `${ARCHIVE_OPTIONS}
      --force            roll back even when no install record is present
      --json             print machine-readable output`,
  flags: { ...ARCHIVE_FLAGS, force: { type: 'boolean' } },
  run: (parsed) => {
    const args = options<Options>(parsed);
    const lock = acquireInstallLock(toolHome(), 'rollback');
    try {
      const outcome = restoreOfficial(args, args.force === true);
      render({ restored: outcome.restored, privileged: outcome.privileged }, (view) =>
        [
          `restored ${view.restored}${view.privileged ? ' (with administrator help)' : ''}`,
          'start ZCode to load the official archive',
        ].join('\n'),
      );
      return 0;
    } finally {
      lock.release();
    }
  },
};
