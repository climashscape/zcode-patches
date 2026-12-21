import { join } from 'node:path';

import { type ApplyPlan, applyPlan, writePlan } from '../apply.js';
import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { clientPids, findClient } from '../client.js';
import { type Command, options } from '../command.js';
import { acquireInstallLock } from '../install-lock.js';
import { fail, render } from '../output.js';
import { toolHome } from '../paths.js';
import { type SelectionOptions } from '../engine/pipeline.js';
import { INSTALLED_SCHEMA_VERSION, readInstalled, writeInstalled } from '../state.js';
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
export async function waitForExit(resourcesDir: string, hours: number): Promise<void> {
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

export interface InstallOutcome {
  installed: string;
  privileged: boolean;
  units: string[];
}

export interface InstallBuildOptions {
  /** Build from this archive instead of the official copy (used when adopting a new official client). */
  sourcePath?: string;
  /** Move a stale official copy here in the same privileged step, before the new one is kept. */
  archiveBackup?: { path: string; sha256: string };
  /** Build the CLI bundle from this copy instead of the kept official one. */
  cliSourcePath?: string;
  /** Move a stale official CLI copy here before installing, as for the archive backup. */
  cliArchiveBackup?: { path: string; sha256: string };
}

/** Build the queue and put it in place. Shared with `reinstall`, which calls it after restoring the official archive. */
export function installBuild(
  selection: SelectionOptions,
  args: ArchiveArgs,
  options: InstallBuildOptions = {},
): InstallOutcome {
  const paths = toolHome();
  if (readInstalled(paths.stateFile)) {
    return fail('already-patched', 'this tool already installed a build; run zcode-patches rollback first');
  }
  const staged = buildStaged(selection, args, undefined, options.sourcePath, options.cliSourcePath);
  const live = join(staged.client.resourcesDir, 'app.asar');
  const plan: ApplyPlan = {
    action: 'install',
    resourcesDir: staged.client.resourcesDir,
    staged: staged.artifact,
    currentSha256: staged.manifest.sourceSha256,
    artifactSha256: staged.manifest.artifactSha256,
    ...(options.archiveBackup ? { archiveBackup: options.archiveBackup } : {}),
    ...(staged.manifest.cli
      ? {
          cli: {
            staged: staged.cliArtifact ?? join(staged.client.resourcesDir, 'unused'),
            currentSha256: staged.manifest.cli.sourceSha256,
            artifactSha256: staged.manifest.cli.artifactSha256,
            ...(options.cliArchiveBackup ? { archiveBackup: options.cliArchiveBackup } : {}),
          },
        }
      : {}),
  };
  if (staged.manifest.cli && !staged.cliArtifact) {
    return fail('no-staged', 'the CLI bundle was built but no staged CLI artifact is available');
  }
  const planFile = writePlan(paths.cacheDir, plan);
  const { privileged } = applyPlan(plan, process.argv[1] ?? process.execPath, planFile);
  writeInstalled(paths.stateFile, {
    schemaVersion: INSTALLED_SCHEMA_VERSION,
    tool: 'zcode-patches',
    toolVersion: TOOL_VERSION,
    installedAt: new Date().toISOString(),
    resourcesDir: staged.client.resourcesDir,
    artifactSha256: staged.manifest.artifactSha256,
    units: staged.manifest.units.map((unit) => unit.id),
    manifest: staged.manifest,
  });
  return {
    installed: live,
    privileged,
    units: staged.manifest.units.map((unit) => unit.id),
  };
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
    const lock = acquireInstallLock(paths, 'install');
    try {
      if (readInstalled(paths.stateFile)) {
        return fail(
          'already-patched',
          'this tool already installed a build; run zcode-patches rollback first',
        );
      }
      const client = findClient(args.resources);
      const hours = Number(args['max-wait'] ?? 6);
      const running = clientPids(client.resourcesDir);
      if (running.length > 0 && !args.defer) {
        process.stderr.write(
          `error [client-running] ZCode is running (pid ${running.join(', ')}); quit it first or pass --defer\n`,
        );
        return 1;
      }
      if (args.defer) await waitForExit(client.resourcesDir, hours);

      const outcome = installBuild({ only: split(args.only), skip: split(args.skip) }, args);
      render(
        {
          installed: outcome.installed,
          privileged: outcome.privileged,
          deferred: args.defer === true,
          units: outcome.units,
        },
        (view) =>
          [
            `installed ${view.installed}${view.privileged ? ' (with administrator help)' : ''}`,
            `units ${view.units.join(', ')}`,
            'restart ZCode to load it; zcode-patches rollback restores the official archive',
          ].join('\n'),
      );
      return 0;
    } finally {
      lock.release();
    }
  },
};
