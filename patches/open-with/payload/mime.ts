/** One line of the shared MIME database, already converted to a matcher. */
export interface GlobRule {
  mime: string;
  weight: number;
  pattern: RegExp;
}

/** Common types for the rare system without a shared MIME database. */
const FALLBACK: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/**
 * Parse `mime/globs2` (`mime:weight:glob[:flags]`) or the older `mime/globs`
 * (`mime:glob`). Malformed lines are skipped so a partial system database still
 * contributes its valid rules.
 */
export function parseGlobs(text: string, legacy = false): GlobRule[] {
  const rules: GlobRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (legacy) {
      const at = line.indexOf(':');
      if (at <= 0) continue;
      const mime = line.slice(0, at).trim();
      const glob = line.slice(at + 1).trim();
      if (!isMime(mime) || !glob) continue;
      rules.push({ mime, weight: 50, pattern: globPattern(glob, false) });
      continue;
    }
    const match = /^([\w.+-]+\/[\w.+-]+):(\d+):(.+?)(?::([a-z,]+))?$/.exec(line);
    if (!match) continue;
    const mime = match[1]!;
    const weight = Number(match[2]);
    const glob = match[3]!;
    const flags = match[4] ?? '';
    if (!Number.isFinite(weight) || !glob) continue;
    rules.push({ mime, weight, pattern: globPattern(glob, flags.split(',').includes('cs')) });
  }
  return rules;
}

/** Highest-weight rule that matches the file name. */
export function mimeFromName(name: string, rules: readonly GlobRule[]): string | undefined {
  let best: GlobRule | undefined;
  for (const rule of rules) {
    if (!rule.pattern.test(name)) continue;
    if (!best || rule.weight > best.weight) best = rule;
  }
  return best?.mime;
}

/** Last resort when neither xdg-mime nor the shared database knows the file. */
export function mimeFromExtension(name: string): string | undefined {
  const at = name.lastIndexOf('.');
  if (at <= 0 || at === name.length - 1) return undefined;
  return FALLBACK[name.slice(at + 1).toLowerCase()];
}

export function isMime(value: string): boolean {
  return /^[\w.+-]+\/[\w.+-]+$/.test(value);
}

function globPattern(glob: string, caseSensitive: boolean): RegExp {
  let source = '';
  for (const char of glob) {
    if (char === '*') source += '.*';
    else if (char === '?') source += '.';
    else if ('\\^$+.[]{}()|'.includes(char)) source += `\\${char}`;
    else source += char;
  }
  return new RegExp(`^${source}$`, caseSensitive ? '' : 'i');
}
