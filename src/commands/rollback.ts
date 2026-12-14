import { join } from 'node:path';

import { type ApplyPlan, applyPlan, writePlan } from '../apply.js';
import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { clientPids, findClient } from '../client.js';
import { type Command, options } from '../command.js';
import { render } from '../output.js';
import { toolHome } from '../paths.js';
import { clearInstalled, readInstalled } from '../state.js';

interface Options extends ArchiveArgs {
  force?: boolean;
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
    const paths = toolHome();
    const installed = readInstalled(paths.stateFile);
    const client = findClient(args.resources ?? installed?.resourcesDir);
    if (!installed && !args.force) {
      process.stderr.write(
        'error [not-installed] nothing was installed by this tool; pass --force to restore anyway\n',
      );
      return 1;
    }
    const running = clientPids(client.resourcesDir);
    if (running.length > 0) {
      process.stderr.write(
        `error [client-running] ZCode is running (pid ${running.join(', ')}); quit it before rolling back\n`,
      );
      return 1;
    }
    const plan: ApplyPlan = {
      action: 'rollback',
      resourcesDir: client.resourcesDir,
      force: args.force === true,
    };
    const planFile = writePlan(paths.cacheDir, plan);
    const { privileged } = applyPlan(plan, process.argv[1] ?? process.execPath, planFile);
    clearInstalled(paths.stateFile);
    const live = join(client.resourcesDir, 'app.asar');
    const data = { restored: live, privileged };
    render(data, (view) =>
      [
        `restored ${view.restored}${view.privileged ? ' (with administrator help)' : ''}`,
        'start ZCode to load the official archive',
      ].join('\n'),
    );
    return 0;
  },
};
