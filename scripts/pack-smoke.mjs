// Build, pack, inspect and install the npm tarball in a scratch directory.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

if (!existsSync(join(root, 'dist', 'src', 'cli.js')) || !existsSync(join(root, 'dist', 'compat.json'))) {
  throw new Error('dist is missing; run npm run build before npm run smoke:pack');
}

const work = mkdtempSync(join(tmpdir(), 'zcode-patches-pack-smoke-'));
const packDir = join(work, 'pack');
const prefix = join(work, 'install');
mkdirSync(packDir, { recursive: true });

try {
  const packed = spawnSync(npm, ['pack', '--json', '--pack-destination', packDir], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (packed.status !== 0) {
    throw new Error(`npm pack failed: ${packed.stderr || packed.stdout}`);
  }
  const result = JSON.parse(packed.stdout);
  const filename = result[0]?.filename;
  if (!filename) throw new Error('npm pack returned no filename');
  const tarball = join(packDir, filename);

  const entries = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean);
  for (const required of [
    'package/package.json',
    'package/README.md',
    'package/LICENSE',
    'package/dist/src/cli.js',
    'package/dist/compat.json',
    'package/dist/payloads.gen.js',
  ]) {
    if (!entries.includes(required)) throw new Error(`tarball is missing ${required}`);
  }
  for (const entry of entries) {
    if (
      entry.startsWith('package/src/') ||
      entry.startsWith('package/test/') ||
      entry.startsWith('package/patches/') ||
      entry.startsWith('package/log/') ||
      entry.startsWith('package/.github/') ||
      entry.startsWith('package/node_modules/') ||
      entry.endsWith('.ts')
    ) {
      throw new Error(`tarball contains an unexpected entry: ${entry}`);
    }
  }

  const installed = spawnSync(
    npm,
    ['install', '--prefix', prefix, '--no-audit', '--no-fund', '--ignore-scripts', tarball],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (installed.status !== 0) {
    throw new Error(`installing the tarball failed: ${installed.stderr || installed.stdout}`);
  }
  const cli = join(prefix, 'node_modules', 'zcode-patches', 'dist', 'src', 'cli.js');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const compat = JSON.parse(readFileSync(join(root, 'dist', 'compat.json'), 'utf8'));
  const version = execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8' }).trim();
  if (version !== pkg.version) throw new Error(`installed CLI reports ${version}, expected ${pkg.version}`);
  const listed = JSON.parse(execFileSync(process.execPath, [cli, 'list', '--json'], { encoding: 'utf8' }));
  if (JSON.stringify(listed.compat?.supportedClients) !== JSON.stringify(compat.supportedClients)) {
    throw new Error('installed CLI compatibility matrix differs from dist/compat.json');
  }
  if (compat.toolVersion !== pkg.version) {
    throw new Error('dist/compat.json toolVersion differs from package.json');
  }
  console.log(`pack smoke ok: ${filename} (${entries.length} files, version ${version})`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
