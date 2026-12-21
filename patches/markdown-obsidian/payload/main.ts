import { flag, value } from '../../../src/payload-kit/flags.js';

import { WIKI_KEY } from '../keys.js';
import { absPath, expand, hasImageChildren, parseWikiTarget, resolveLink } from './expand.js';
import { createMedia } from './media.js';
import type { Api, Host } from './types.js';
import { createWikiLink } from './wiki.js';

const ID = 'markdown-obsidian';

/**
 * Runtime half of the unit. The replacement sites in the renderer reach this
 * object through `globalThis.__zcodePatchesMd`; the payload installs it only
 * while the unit is enabled, so turning the unit off restores the official
 * components on the next render without a restart.
 */
export default (host: Host): void => {
  const api: Api = {
    expand,
    abs: absPath,
    wiki: (href) => (value(WIKI_KEY, true) !== false ? parseWikiTarget(href) : null),
    resolveLink: (workspacePath, href, homePath, basePath) =>
      resolveLink(host, workspacePath, href, homePath, basePath),
    hasImage: hasImageChildren,
    Media: createMedia(host),
    WikiLink: createWikiLink(host),
  };
  const apply = (): void => {
    const root = globalThis as typeof globalThis & { __zcodePatchesMd?: Api };
    if (flag(ID, true)) root.__zcodePatchesMd = api;
    else delete root.__zcodePatchesMd;
  };
  apply();
  globalThis.__zcodePatches?.subscribe?.(apply);
};
