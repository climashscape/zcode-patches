import type { ParseArgsConfig } from 'node:util';

/** What the CLI hands a command after parsing its options. */
export interface Parsed {
  values: Record<string, string | boolean | string[] | undefined>;
  positionals: string[];
}

/** One subcommand: how it parses its options and what it prints when asked for help. */
export interface Command {
  name: string;
  /** One sentence, shown in the command list and under the command's own help. */
  summary: string;
  /** The full usage block: one line per subcommand form, then the options. */
  options: string;
  flags: ParseArgsConfig['options'];
  run(args: Parsed): number | Promise<number>;
}

/** The command's own option type, as parsed. Every flag it declares must appear here. */
export function options<T>(args: Parsed): T {
  return args.values as unknown as T;
}
