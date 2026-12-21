import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { canWrite, hasEscalation, privilegeHint } from '../privilege.js';
import { findClient } from '../client.js';
import { type Command, options } from '../command.js';
import { AsarReader } from '../engine/asar/archive.js';
import { readClientVersion } from '../engine/build.js';
import { verifyArchive, verifyCliText } from '../engine/verify.js';
import { render, table } from '../output.js';
import { nodeFs, toolHome } from '../paths.js';
import { loadStore } from '../payload-kit/store.js';
import { readInstalled } from '../state.js';
import { TOOL_VERSION } from '../version.js';

interface Options extends ArchiveArgs {
  fast?: boolean;
}

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

export const doctor: Command = {
  name: 'doctor',
  summary: 'Report whether the client, the official copy and the installed build are in a good state.',
  options: `${ARCHIVE_OPTIONS}
      --fast             skip re-hashing every archive member
      --json             print machine-readable output`,
  flags: { ...ARCHIVE_FLAGS, fast: { type: 'boolean' } },
  run: (parsed) => {
    const args = options<Options>(parsed);
    const checks: Check[] = [];
    const add = (name: string, ok: boolean, detail?: string): void => {
      checks.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
    };

    add(
      'node: version is 22 or newer',
      Number(process.versions.node.split('.')[0]) >= 22,
      process.versions.node,
    );
    add('tool: version', true, TOOL_VERSION);
    const paths = toolHome();
    const store = loadStore(nodeFs, paths);
    const storeDetail =
      store.problems.length > 0
        ? store.problems.join('; ')
        : `settings v${store.schemas.settings}, secrets v${store.schemas.secrets}${
            store.migrations.length > 0 ? `; ${store.migrations.join('; ')}` : ''
          }`;
    add('store: schemaVersion supported', !store.blocked && store.problems.length === 0, storeDetail);

    let client: ReturnType<typeof findClient> | undefined;
    try {
      client = findClient(args.resources);
      add('client: installation found', true, client.resourcesDir);
    } catch (error) {
      add('client: installation found', false, (error as Error).message);
    }

    if (client) {
      const backup = client.backupArchive;
      add(
        'official copy: present beside the live archive',
        Boolean(backup),
        backup ?? 'missing (created on first install)',
      );
      const installed = (() => {
        try {
          return readInstalled(paths.stateFile);
        } catch (error) {
          add('install record: readable', false, (error as Error).message);
          return undefined;
        }
      })();
      add('install record: present', Boolean(installed), paths.stateFile);
      const archive = AsarReader.open(client.liveArchive);
      let liveVersion: string | undefined;
      try {
        try {
          liveVersion = readClientVersion(archive);
          add('client: version readable', true, liveVersion);
        } catch (error) {
          add('client: version readable', false, (error as Error).message);
        }
        if (backup) {
          try {
            const official = AsarReader.open(backup);
            try {
              const liveVersion = safeVersion(archive);
              const backupVersion = safeVersion(official);
              add(
                'official copy: version matches the live archive',
                liveVersion === backupVersion,
                liveVersion === backupVersion
                  ? backupVersion
                  : `${backupVersion} (run reinstall to adopt ${liveVersion})`,
              );
            } finally {
              official.close();
            }
          } catch (error) {
            add('official copy: version matches the live archive', false, (error as Error).message);
          }
        }
        if (installed) {
          add(
            'install record: tool version matches',
            installed.toolVersion === TOOL_VERSION,
            installed.toolVersion === TOOL_VERSION
              ? TOOL_VERSION
              : `${installed.toolVersion} installed, current tool is ${TOOL_VERSION} (run zcode-patches reinstall)`,
          );
          add('install record: schemaVersion', true, `schemaVersion ${installed.schemaVersion}`);
          if (liveVersion !== undefined) {
            add(
              'install record: client version matches live archive',
              installed.manifest.clientVersion === liveVersion,
              installed.manifest.clientVersion === liveVersion
                ? liveVersion
                : `${installed.manifest.clientVersion} recorded, live client is ${liveVersion} (run zcode-patches reinstall)`,
            );
          }
          const result = verifyArchive(archive, installed.manifest, backup ? AsarReader.open(backup) : null, {
            deep: !args.fast,
          });
          for (const check of result.filter((item) => !item.ok)) add(check.name, false, check.detail);
          if (result.every((item) => item.ok)) add('installed: matches its build record', true);
          add('installed: units', true, installed.units.join(', ') || '(none)');
          if (installed.manifest.cli) {
            const cliLive = join(client.resourcesDir, installed.manifest.cli.path);
            const cliBackup = `${cliLive}.orig`;
            add('cli bundle: present', existsSync(cliLive), cliLive);
            add('cli official copy: present beside the live bundle', existsSync(cliBackup), cliBackup);
            if (existsSync(cliLive)) {
              const built = readFileSync(cliLive, 'utf8');
              const source = existsSync(cliBackup) ? readFileSync(cliBackup, 'utf8') : null;
              const cliResult = verifyCliText(built, installed.manifest.cli, source);
              for (const check of cliResult.filter((item) => !item.ok)) add(check.name, false, check.detail);
              if (cliResult.every((item) => item.ok)) add('cli installed: matches its build record', true);
            }
          }
        }
      } finally {
        archive.close();
      }
      const writable = canWrite(client.resourcesDir);
      add(
        'permissions: install path available',
        writable || hasEscalation(),
        writable ? 'direct' : `needs ${privilegeHint()}`,
      );
      const logs = join(toolHome().logDir);
      add('logs: directory', true, existsSync(logs) ? logs : `${logs} (created on first run)`);
    }

    const failed = checks.filter((check) => !check.ok);
    render({ checks, failed: failed.length }, (view: { checks: Check[]; failed: number }) =>
      [
        table(
          view.checks.map((check) => [check.ok ? 'ok' : 'FAIL', check.name, check.detail ?? '']),
          ['', 'check', 'detail'],
        ),
        `${view.checks.length} checks, ${view.failed} failed`,
      ].join('\n'),
    );
    return failed.length === 0 ? 0 : 1;
  },
};

function safeVersion(archive: AsarReader): string {
  try {
    return readClientVersion(archive);
  } catch (error) {
    return (error as Error).message;
  }
}
