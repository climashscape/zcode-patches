// Compiles the Linux Computer Use native addon (AT-SPI + X11/XInput2) with
// g++ against the host Node headers and the system AT-SPI/X11 development
// libraries. The resulting binary is embedded into the linux-cua patch payload
// at build time and also copied into dist/ for npm consumers.
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const nativeDir = join(root, 'patches', 'linux-cua', 'native');
const outputPath = join(nativeDir, 'ax_native.node');
const quiet = process.argv.includes('--quiet');

function log(message) {
  if (!quiet) process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`build-native: ${message}\n`);
  process.exit(1);
}

if (process.platform !== 'linux') {
  log('build-native: skipping on non-linux host');
  process.exit(0);
}

if (!existsSync(nativeDir)) fail(`missing native source directory ${nativeDir}`);

function findNodeInclude() {
  const candidates = [
    process.env.ZCODE_PATCHES_NODE_INCLUDE,
    resolve(dirname(process.execPath), '..', 'include', 'node'),
    '/usr/include/nodejs',
    '/usr/include/node',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'node_api.h'))) return candidate;
  }
  fail(
    'node_api.h not found; set ZCODE_PATCHES_NODE_INCLUDE to a Node include directory ' +
      `(checked: ${candidates.join(', ')})`,
  );
}

function pkgConfig(module) {
  const result = spawnSync('pkg-config', ['--cflags', '--libs', module], { encoding: 'utf8' });
  if (result.status !== 0) {
    fail(`pkg-config failed for ${module}: ${(result.stderr || '').trim()}`);
  }
  return result.stdout.trim().split(/\s+/).filter(Boolean);
}

const nodeInclude = findNodeInclude();
const atspiFlags = pkgConfig('atspi-2');
const sources = readdirSync(nativeDir)
  .filter((name) => name.endsWith('.cc'))
  .sort()
  .map((name) => join(nativeDir, name));
if (sources.length === 0) fail(`no .cc sources in ${nativeDir}`);

const args = [
  '-std=c++17',
  '-O2',
  '-fPIC',
  '-shared',
  '-fvisibility=hidden',
  '-DNDEBUG',
  `-I${nodeInclude}`,
  ...atspiFlags.filter((flag) => flag.startsWith('-I')),
  ...sources,
  '-o',
  `${outputPath}.tmp`,
  ...atspiFlags.filter((flag) => !flag.startsWith('-I')),
  '-lX11',
  '-lXi',
  '-lXtst',
  '-lXrandr',
  '-lglib-2.0',
  '-ldbus-1',
  '-lpthread',
];

log(`build-native: compiling ${sources.length} source file(s) with g++`);
const compiled = spawnSync('g++', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
if (compiled.status !== 0) {
  if (existsSync(`${outputPath}.tmp`)) unlinkSync(`${outputPath}.tmp`);
  fail(`g++ failed (${compiled.status}):\n${compiled.stderr || compiled.stdout}`);
}
renameSync(`${outputPath}.tmp`, outputPath);
log(`build-native: wrote ${outputPath} (${statSync(outputPath).size} bytes)`);

const distDir = process.env.ZCODE_PATCHES_DIST_NATIVE_DIR;
if (distDir) {
  mkdirSync(distDir, { recursive: true });
  const distTarget = join(distDir, 'ax_native.node');
  if (distTarget !== outputPath) copyFileSync(outputPath, distTarget);
  log(`build-native: copied to ${distTarget}`);
}
