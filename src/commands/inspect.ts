import { type Command, options } from '../command.js';
import { ARCHIVE_FLAGS, ARCHIVE_OPTIONS, type ArchiveArgs } from '../common-flags.js';
import { findClient, officialArchive } from '../client.js';
import { AsarReader } from '../engine/asar/archive.js';
import { describeTargets } from '../engine/build.js';
import { bytes, fail as abort, render, table } from '../output.js';

const fail = (message: string): never => abort('usage', message);

interface Options extends ArchiveArgs {
  limit?: string;
  find?: string;
  context?: string;
  max?: string;
  head?: string;
}

interface Match {
  index: number;
  groups: Record<string, string>;
  code: string;
}

const FLAGS = {
  ...ARCHIVE_FLAGS,
  limit: { type: 'string', short: 'n' },
  find: { type: 'string', short: 'f' },
  context: { type: 'string', short: 'C' },
  max: { type: 'string', short: 'm' },
  head: { type: 'string' },
} as const;

const OPTIONS = `${ARCHIVE_OPTIONS}
  -n, --limit <n>        entries: stop after n rows (default 200)
  -f, --find <regex>     show: print every match with its captured names
  -C, --context <n>      show: characters of surrounding code (default 120)
  -m, --max <n>          show: print at most n matches (default 20)
      --head <n>         show: print the first n bytes instead of searching
      --json             print machine-readable output`;

const USAGE = `zcode-patches inspect targets [options]
zcode-patches inspect entries [<regex>] [options]
zcode-patches inspect show <entry> [--find <regex> | --head <n>] [options]`;

const count = (raw: string | undefined, fallback: number, name: string, min = 1): number => {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) return fail(`--${name} needs an integer >= ${min}`);
  return value;
};

const toPattern = (source: string): RegExp => {
  try {
    return new RegExp(source);
  } catch (error) {
    return fail(`not a valid regular expression: ${(error as Error).message}`);
  }
};

/** Every match of `pattern` in `text`, scanned the same way the build scans its anchors. */
export function findAll(
  text: string,
  pattern: RegExp,
): Array<{ index: number; text: string; groups: Record<string, string> }> {
  const scanner = new RegExp(pattern.source, `${pattern.flags.replace(/[gy]/g, '')}g`);
  const found: Array<{ index: number; text: string; groups: Record<string, string> }> = [];
  for (const match of scanner[Symbol.matchAll](text)) {
    const groups: Record<string, string> = {};
    for (const [name, value] of Object.entries(match.groups ?? {}))
      if (value !== undefined) groups[name] = value;
    found.push({ index: match.index ?? 0, text: match[0], groups });
  }
  return found;
}

/** Read one entry; a missing path lists the entries whose file name matches. */
export function readEntry(archive: AsarReader, entry: string): { text: string; size: number } {
  if (!archive.member(entry)) {
    const stem = entry.split('/').pop() ?? entry;
    const near = archive.find((path) => path.endsWith(`/${stem}`)).slice(0, 5);
    return abort(
      'not-found',
      `no entry ${entry} in ${archive.path}`,
      near.map((path) => `similar: ${path}`),
    );
  }
  const buffer = archive.read(entry);
  return { text: buffer.toString('utf8'), size: buffer.length };
}

const absolute = (entry: string): string =>
  entry.startsWith('/') ? entry : `/${entry.replace(/^\.\//, '')}`;

export const inspect: Command = {
  name: 'inspect',
  summary: 'Look inside a client archive without changing it: targets, entries and code.',
  options: `${USAGE}\n\n${OPTIONS}`,
  flags: FLAGS,
  run: (parsed) => {
    const args = options<Options>(parsed);
    const [sub, argument] = parsed.positionals;
    const path = officialArchive(
      args.source ? { resourcesDir: '', liveArchive: '' } : findClient(args.resources),
      args.source,
    );
    const archive = AsarReader.open(path);
    try {
      if (sub === 'targets') return targets(archive);
      if (sub === 'entries') return entries(archive, argument, args);
      if (sub === 'show' && argument) return show(archive, argument, args);
      return fail(USAGE);
    } finally {
      archive.close();
    }
  },
};

function targets(archive: AsarReader): number {
  const rows = Object.entries(describeTargets(archive)).map(([target, entry]) => ({
    target,
    entry: entry!,
    size: archive.member(entry!)!.size,
  }));
  interface View {
    archive: string;
    targets: typeof rows;
  }
  const data: View = { archive: archive.path, targets: rows };
  render(data, (view: View) =>
    [
      view.archive,
      table(
        view.targets.map((row) => [row.target, row.entry, bytes(row.size)]),
        ['target', 'entry', 'size'],
      ),
    ].join('\n'),
  );
  return 0;
}

function entries(archive: AsarReader, pattern: string | undefined, args: Options): number {
  const filter = pattern ? toPattern(pattern) : undefined;
  const limit = count(args.limit, 200, 'limit');
  const all = archive.members.filter((member) => !filter || filter.test(member.path));
  interface View {
    archive: string;
    total: number;
    shown: number;
    entries: Array<{ path: string; size: number; unpacked: boolean }>;
  }
  const data: View = {
    archive: archive.path,
    total: all.length,
    shown: Math.min(all.length, limit),
    entries: all
      .slice(0, limit)
      .map((member) => ({ path: member.path, size: member.size, unpacked: member.unpacked })),
  };
  render(data, (view: View) => {
    const body = table(
      view.entries.map((row) => [row.path, bytes(row.size), row.unpacked ? 'unpacked' : '']),
      ['entry', 'size', ''],
    );
    const more = view.total - view.shown;
    return more > 0 ? `${body}\n… ${more} more` : body;
  });
  return 0;
}

function show(archive: AsarReader, entry: string, args: Options): number {
  const text = readEntry(archive, absolute(entry)).text;
  const head = count(args.head, 0, 'head', 0);
  if (head > 0) {
    const data = { entry, bytes: head, text: text.slice(0, head) };
    render(data, (view: typeof data) => view.text);
    return 0;
  }
  if (!args.find) return fail('give --find <regex> or --head <n>');
  const context = count(args.context, 120, 'context', 0);
  const max = count(args.max, 20, 'max');
  const found = findAll(text, toPattern(args.find));
  interface View {
    entry: string;
    total: number;
    matches: Match[];
  }
  const data: View = {
    entry,
    total: found.length,
    matches: found.slice(0, max).map((match) => ({
      index: match.index,
      groups: match.groups,
      code: text.slice(Math.max(0, match.index - context), match.index + match.text.length + context),
    })),
  };
  render(data, (view: View) => {
    if (view.total === 0) return '0 matches';
    const lines = view.matches.map(
      (match) =>
        `@${match.index}${
          Object.keys(match.groups).length
            ? `  ${Object.entries(match.groups)
                .map(([name, value]) => `${name}=${value}`)
                .join(' ')}`
            : ''
        }\n${match.code}`,
    );
    const more = view.total - view.matches.length;
    return [...lines, ...(more > 0 ? [`… ${more} more`] : [])].join('\n\n');
  });
  return 0;
}
