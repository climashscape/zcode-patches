/** The fields of a desktop entry this unit uses. */
export interface DesktopEntry {
  id: string;
  name: string;
  exec: string;
  tryExec?: string;
  mimeTypes: string[];
  hidden: boolean;
  noDisplay: boolean;
  terminal: boolean;
}

/** `subdir/app.desktop` → `subdir-app.desktop`, the XDG desktop id. */
export function desktopId(relativePath: string): string {
  return relativePath.replaceAll('/', '-');
}

/** Parse only the `[Desktop Entry]` group; later groups are actions and not launch candidates. */
export function parseDesktopEntry(text: string): Record<string, string> | undefined {
  const fields: Record<string, string> = {};
  let inEntry = false;
  let seenEntry = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      inEntry = line === '[Desktop Entry]';
      seenEntry = seenEntry || inEntry;
      continue;
    }
    if (!inEntry) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    fields[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return seenEntry ? fields : undefined;
}

export function toEntry(
  id: string,
  fields: Record<string, string>,
  locale: string,
): DesktopEntry | undefined {
  if (fields.Type !== 'Application' || !fields.Exec) return undefined;
  return {
    id,
    name: localizedName(fields, locale),
    exec: fields.Exec,
    ...(fields.TryExec ? { tryExec: fields.TryExec } : {}),
    mimeTypes: (fields.MimeType ?? '')
      .split(';')
      .map((mime) => mime.trim().toLowerCase())
      .filter(Boolean),
    hidden: fields.Hidden === 'true',
    noDisplay: fields.NoDisplay === 'true',
    terminal: fields.Terminal === 'true',
  };
}

/** Prefer `Name[zh_CN]`, then `Name[zh]`, then the untranslated `Name`. */
export function localizedName(fields: Record<string, string>, locale: string): string {
  const language = locale.split('.')[0] ?? '';
  const candidates = [fields[`Name[${language}]`], fields[`Name[${language.split('_')[0]}]`], fields.Name];
  return (candidates.find((value) => typeof value === 'string' && value.trim()) ?? '').trim();
}
