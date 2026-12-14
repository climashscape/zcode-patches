/** One launchable application, shaped like the client's own editor definition. */
export interface AppDef {
  id: string;
  name: string;
  appPath: string;
  command: string | null;
  fileExtensions: string[];
  executableNames: string[];
  launchArgs?: string[];
  /** MIME types the desktop entry declares; never sent to the renderer. */
  mimeTypes: string[];
}

/** Editor-list entry for a folder-capable application; the base list drops entries with `fileExtensions`. */
export type MenuAppDef = Omit<AppDef, 'fileExtensions' | 'mimeTypes'>;

export interface ParsedExec {
  command: string;
  args: string[];
}

const FIELD_CODE = /%[fFuUdDnNickvm]/g;

/**
 * Split a desktop entry's `Exec=` line into an argument vector and drop the
 * field codes. `%i` is expanded by the desktop spec into two arguments, so it
 * is removed together with the icon name that follows it.
 */
export function parseExecLine(line: string): ParsedExec | undefined {
  const tokens = tokenize(line.trim());
  const argv: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token === '%i') {
      index += 1;
      continue;
    }
    const cleaned = token.split('%%').join('\u0000').replace(FIELD_CODE, '').split('\u0000').join('%');
    if (cleaned) argv.push(cleaned);
  }
  const command = argv[0];
  if (!command) return undefined;
  return { command, args: argv.slice(1) };
}

/** Desktop files occasionally wrap the real program in `sh -c`; those cannot be launched with one path argument. */
export function isShellCommand(command: string): boolean {
  const base = command.slice(command.lastIndexOf('/') + 1).toLowerCase();
  return base === 'sh' || base === 'bash' || base === 'dash' || base === 'zsh' || base === 'fish';
}

function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let token = '';
  let quoted = false;
  let started = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quoted) {
      if (char === '\\' && index + 1 < line.length) {
        index += 1;
        token += line[index]!;
      } else if (char === '"') {
        quoted = false;
      } else {
        token += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      started = true;
      continue;
    }
    if (char === ' ' || char === '\t') {
      if (started) {
        tokens.push(token);
        token = '';
        started = false;
      }
      continue;
    }
    token += char;
    started = true;
  }
  if (started) tokens.push(token);
  return tokens;
}
