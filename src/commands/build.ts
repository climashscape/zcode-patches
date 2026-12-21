import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { type Client, findClient, officialArchive } from '../client.js';
import { type Command, options } from '../command.js';
import { buildArchive, type CliBuildInput } from '../engine/build.js';
import type { BuildManifest } from '../engine/manifest.js';
import { selectUnits, type SelectionOptions } from '../engine/pipeline.js';
import { CLI, CLI_ENTRY } from '../engine/unit.js';
import { fail, render, table } from '../output.js';
import { savedSettings, toolHome } from '../paths.js';
import { TOOL_VERSION } from '../version.js';
import { QUEUE } from '../../patches/queue.js';

interface Options extends ArchiveArgs {
  only?: string;
  skip?: string;
  out?: string;
}

const split = (value: string | undefined): string[] | undefined =>
  value === undefined
    ? undefined
    : value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

/** The staged archive and its build record in the cache, which install and the deferred installer consume. */
export function stagedPaths(): { artifact: string; record: string } {
  return { artifact: `${toolHome().buildDir}/app.asar`, record: `${toolHome().buildDir}/build.json` };
}

export interface StagedBuild {
  artifact: string;
  record: string;
  manifest: BuildManifest;
  client: Client;
  sourcePath: string;
  /** Staged patched CLI bundle, present when the build includes CLI units. */
  cliArtifact?: string;
}

/** Build the queue and return everything install needs to verify it later; the default target is the cache. */
export function buildStaged(
  selection: SelectionOptions,
  args: ArchiveArgs,
  target: { artifact: string; record: string } = stagedPaths(),
  sourceOverride?: string,
  cliSourceOverride?: string,
): StagedBuild {
  const paths = toolHome();
  const client = findClient(args.resources);
  const sourcePath = sourceOverride ?? officialArchive(client, args.source);
  const chosen = selectUnits(QUEUE, selection);
  let cli: CliBuildInput | undefined;
  if (chosen.some((unit) => unit.targets.includes(CLI))) {
    if (!client.liveCli) {
      return fail(
        'target-missing',
        `selected CLI units need the client CLI bundle at resources/${CLI_ENTRY}, which this installation does not have`,
      );
    }
    const cliSourcePath = cliSourceOverride ?? client.backupCli ?? client.liveCli;
    if (!existsSync(cliSourcePath)) return fail('not-found', `no such CLI bundle: ${cliSourcePath}`);
    const sourceText = readFileSync(cliSourcePath, 'utf8');
    if (sourceText.includes('zcode-patches:')) {
      return fail(
        'already-patched',
        `${cliSourcePath} already contains patches; build from the official CLI bundle`,
        { entry: CLI_ENTRY },
      );
    }
    cli = { sourceText, outputPath: join(dirname(target.artifact), 'zcode.cjs') };
  }
  const built = buildArchive({
    sourcePath,
    outputPath: target.artifact,
    manifestPath: target.record,
    queue: QUEUE,
    selection,
    inputs: { buildSettings: savedSettings(paths), skillUsage: {}, resourcesDir: client.resourcesDir },
    toolVersion: TOOL_VERSION,
    ...(cli ? { cli } : {}),
  });
  return {
    ...target,
    manifest: built.manifest,
    client,
    sourcePath,
    ...(built.cliArtifact ? { cliArtifact: built.cliArtifact } : {}),
  };
}

export const build: Command = {
  name: 'build',
  summary: 'Apply the selected units to the official archive, verify the result and keep it in the cache.',
  options: `${ARCHIVE_OPTIONS}
      --only <a,b>       build just these units and what they require
      --skip <a,b>       leave these units out
  -o, --out <asar>       write the archive here instead of the cache
      --json             print machine-readable output`,
  flags: {
    ...ARCHIVE_FLAGS,
    only: { type: 'string' },
    skip: { type: 'string' },
    out: { type: 'string', short: 'o' },
  },
  run: (parsed) => {
    const args = options<Options>(parsed);
    const selection: SelectionOptions = { only: split(args.only), skip: split(args.skip) };
    return describeStaged(
      buildStaged(selection, args, args.out ? { artifact: args.out, record: `${args.out}.json` } : undefined),
    );
  },
};

function describeStaged(staged: StagedBuild): number {
  const cli = staged.manifest.cli
    ? {
        artifact: staged.cliArtifact,
        path: staged.manifest.cli.path,
        sourceSha256: staged.manifest.cli.sourceSha256,
        artifactSha256: staged.manifest.cli.artifactSha256,
        units: staged.manifest.cli.units.map((unit) => unit.id),
      }
    : undefined;
  const data = {
    artifact: staged.artifact,
    record: staged.record,
    clientVersion: staged.manifest.clientVersion,
    sourceSha256: staged.manifest.sourceSha256,
    artifactSha256: staged.manifest.artifactSha256,
    units: staged.manifest.units.map((unit) => unit.id),
    entries: staged.manifest.entries.map((entry) => ({ path: entry.path, kind: entry.kind })),
    ...(cli ? { cli } : {}),
  };
  render(data, (view: typeof data) => {
    const entries = table(
      view.entries.map((row) => [row.path, row.kind]),
      ['entry', 'kind'],
    );
    return [
      `built ${view.artifact}`,
      `client ${view.clientVersion}`,
      `units ${view.units.join(', ')}`,
      ...(view.cli
        ? [
            `cli ${view.cli.artifact ?? view.cli.path} (live ${view.cli.path})`,
            `cli units ${view.cli.units.join(', ')}`,
          ]
        : []),
      '',
      entries,
      '',
      'zcode-patches install   put this build in place',
    ].join('\n');
  });
  return 0;
}
