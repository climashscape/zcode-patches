import { join } from 'node:path';

import { type ApplyPlan, applyPlan, writePlan } from '../apply.js';
import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { clientPids } from '../client.js';
import { type Command, options } from '../command.js';
import { fail, render } from '../output.js';
import { toolHome } from '../paths.js';
import { writeInstalled, readInstalled } from '../state.js';
import { TOOL_VERSION } from '../version.js';
import { buildStaged } from './build.js';

interface Options extends ArchiveArgs {
  only?: string;
  skip?: string;
  defer?: boolean;
  'max-wait'?: string;
}

const split = (value: string | undefined): string[] | undefined =>
  value === undefined
    ? undefined
    : value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Poll until no process of the installation is left, or the deadline passes. */
async function waitForExit(resourcesDir: string, hours: number): Promise<void> {
  const deadline = Date.now() + hours * 3600_000;
  let reported = false;
  for (;;) {
    const pids = clientPids(resourcesDir);
    if (pids.length === 0) return;
    if (Date.now() > deadline) {
      return fail('wait-timeout', `ZCode is still running after ${hours} h (pid ${pids.join(', ')})`);
    }
    if (!reported) {
      process.stderr.write(`waiting for ZCode to quit (pid ${pids.join(', ')}); up to ${hours} h\n`);
      reported = true;
    }
    await sleep(2000);
  }
}

export const install: Command = {
  name: 'install',
  summary: 'Build the queue and put the result in place; --defer waits in the terminal for the app to quit.',
  options: `${ARCHIVE_OPTIONS}
      --only <a,b>       install just these units and what they require
      --skip <a,b>       leave these units out
      --defer            wait here for the app to quit, then install (up to --max-wait hours)
      --max-wait <h>     give up waiting after h hours (default 6)
      --json             print machine-readable output`,
  flags: {
    ...ARCHIVE_FLAGS,
    only: { type: 'string' },
    skip: { type: 'string' },
    defer: { type: 'boolean' },
    'max-wait': { type: 'string' },
  },
  run: async (parsed) => {
    const args = options<Options>(parsed);
    const paths = toolHome();
    if (readInstalled(paths.stateFile)) {
      return fail('already-patched', 'this tool already installed a build; run zcode-patches rollback first');
    }
    const staged = buildStaged({ only: split(args.only), skip: split(args.skip) }, args);
    const live = join(staged.client.resourcesDir, 'app.asar');
    const plan: ApplyPlan = {
      action: 'install',
      resourcesDir: staged.client.resourcesDir,
      staged: staged.artifact,
      currentSha256: staged.manifest.sourceSha256,
      artifactSha256: staged.manifest.artifactSha256,
    };
    const planFile = writePlan(paths.cacheDir, plan);
    const hours = Number(args['max-wait'] ?? 6);
    const running = clientPids(staged.client.resourcesDir);

    if (running.length > 0 && !args.defer) {
      process.stderr.write(
        `error [client-running] ZCode is running (pid ${running.join(', ')}); quit it first or pass --defer\n`,
      );
      return 1;
    }
    if (args.defer) await waitForExit(staged.client.resourcesDir, hours);

    const { privileged } = applyPlan(plan, process.argv[1] ?? process.execPath, planFile);
    writeInstalled(paths.stateFile, {
      tool: 'zcode-patches',
      toolVersion: TOOL_VERSION,
      installedAt: new Date().toISOString(),
      resourcesDir: staged.client.resourcesDir,
      artifactSha256: staged.manifest.artifactSha256,
      units: staged.manifest.units.map((unit) => unit.id),
      manifest: staged.manifest,
    });
    const data = {
      installed: live,
      privileged,
      deferred: args.defer === true,
      units: staged.manifest.units.map((unit) => unit.id),
    };
    render(data, (view) =>
      [
        `installed ${view.installed}${view.privileged ? ' (with administrator help)' : ''}`,
        `units ${view.units.join(', ')}`,
        'restart ZCode to load it; zcode-patches rollback restores the official archive',
      ].join('\n'),
    );
    return 0;
  },
};
