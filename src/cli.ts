#!/usr/bin/env node
import { parseArgs } from 'node:util';

import { applyCommand } from './commands/apply-command.js';
import { build } from './commands/build.js';
import { config } from './commands/config.js';
import { doctor } from './commands/doctor.js';
import { inspect } from './commands/inspect.js';
import { install } from './commands/install.js';
import { list } from './commands/list.js';
import { notify } from './commands/notify.js';
import { reinstall } from './commands/reinstall.js';
import { rollback } from './commands/rollback.js';
import { verify } from './commands/verify.js';
import type { Command } from './command.js';
import { PatchError } from './engine/errors.js';
import { io } from './output.js';
import { TOOL_VERSION } from './version.js';

const COMMANDS: Record<string, Command> = {
  list,
  inspect,
  build,
  verify,
  install,
  reinstall,
  rollback,
  doctor,
  config,
  notify,
  _apply: applyCommand,
};

const USAGE = `zcode-patches <command> [options]

${Object.values(COMMANDS)
  .filter((command) => !command.name.startsWith('_'))
  .map((command) => `  ${command.name.padEnd(9)} ${command.summary}`)
  .join('\n')}

zcode-patches <command> --help    options of one command
zcode-patches --version`;

async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === '--help' || name === '-h' || name === 'help') {
    io.print(USAGE);
    return name === undefined ? 1 : 0;
  }
  if (name === '--version' || name === '-v') {
    io.print(TOOL_VERSION);
    return 0;
  }
  const command = COMMANDS[name];
  if (!command) {
    io.error(`unknown command "${name}"\n\n${USAGE}`);
    return 2;
  }
  if (rest.some((arg) => arg === '--help' || arg === '-h')) {
    io.print(`zcode-patches ${command.name} [options]\n\n${command.summary}\n\n${command.options}`);
    return 0;
  }
  const json = rest.includes('--json');
  try {
    const parsed = parseArgs({
      args: rest.filter((arg) => arg !== '--json'),
      options: command.flags,
      strict: true,
      allowPositionals: true,
    });
    io.json = json;
    return await command.run(parsed);
  } catch (error) {
    if (error instanceof PatchError) {
      io.error(`error [${error.code}] ${error.message}`);
      if (json)
        io.error(
          JSON.stringify(
            { error: { code: error.code, message: error.message, detail: error.detail } },
            null,
            2,
          ),
        );
      else if (Array.isArray(error.detail)) for (const item of error.detail) io.error(`  ${String(item)}`);
      return 1;
    }
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (error instanceof Error && code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      io.error(`${error.message}\n\nzcode-patches ${command.name} [options]\n\n${command.options}`);
      return 2;
    }
    throw error;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    io.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exitCode = 1;
  },
);
