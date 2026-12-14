import { resolveToolPaths } from '../../../src/payload-kit/paths.js';

export interface IconHost {
  /** Node's `require` bound to the main bundle, created with `createRequire(import.meta.url)`. */
  require<T>(id: string): T;
}

export interface IconData {
  /** File name inside the tool's `icon-fill` cache directory. */
  file: string;
  /** Base64 of the full-frame PNG generated at build time. */
  png: string;
}

interface IconFs {
  mkdirSync(path: string, options: { recursive: boolean; mode: number }): void;
  writeFileSync(path: string, data: Uint8Array, options: { mode: number }): void;
  renameSync(from: string, to: string): void;
}

interface IconPath {
  join(...parts: string[]): string;
}

/** Put the build-time icon where the inlined path expressions look for it. */
export default (host: IconHost, data: IconData): void => {
  try {
    const fs = host.require<IconFs>('node:fs');
    const path = host.require<IconPath>('node:path');
    // The name is minted at build time (`icon-fill-<hash>.png`); accept only
    // that shape so a corrupted build record cannot address another file.
    if (!/^[a-z0-9][a-z0-9.-]*\.png$/i.test(data.file) || data.file.includes('..')) return;
    const paths = resolveToolPaths((id) => host.require(id), process.env);
    const dir = path.join(paths.cacheDir, 'icon-fill');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, data.file);
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, Buffer.from(data.png, 'base64'), { mode: 0o600 });
    fs.renameSync(temp, target);
  } catch {
    // A read-only or full cache directory leaves the official icon in place.
  }
};
