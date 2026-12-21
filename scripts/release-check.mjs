// Validate a release commit/tag against package metadata, generated compatibility and README claims.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
let tag;
let allowDirty = false;
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--tag') tag = args[++index];
  else if (arg === '--allow-dirty') allowDirty = true;
  else throw new Error(`unknown argument ${arg}`);
}

const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(message);
};

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const version = pkg.version;
check(
  typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version),
  `package.json version is not stable semver: ${version}`,
);
check(pkg.name === 'zcode-patches', `package name is ${pkg.name}`);
check(lock.version === version, `package-lock.json version ${lock.version} differs from ${version}`);
check(
  lock.packages?.['']?.version === version,
  `package-lock.json root package ${lock.packages?.['']?.version} differs from ${version}`,
);

const status = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
if (status.status === 0 && status.stdout.trim() && !allowDirty) {
  errors.push(`working tree is dirty:\n${status.stdout.trim()}`);
}

if (tag !== undefined) {
  check(tag === `v${version}`, `tag ${tag} must equal v${version}`);
  if (tag === `v${version}`) {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    const tagCommit = spawnSync('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], {
      cwd: root,
      encoding: 'utf8',
    });
    check(tagCommit.status === 0, `tag ${tag} does not exist in this checkout`);
    if (tagCommit.status === 0) {
      check(
        tagCommit.stdout.trim() === head,
        `tag ${tag} points to ${tagCommit.stdout.trim()}, HEAD is ${head}`,
      );
    }
    const mainRefs = ['refs/remotes/origin/main', 'refs/heads/main'].filter(
      (ref) => spawnSync('git', ['rev-parse', '--verify', ref], { cwd: root }).status === 0,
    );
    check(mainRefs.length > 0, 'cannot find origin/main or main to verify the release ancestry');
    if (mainRefs.length > 0) {
      const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', 'HEAD', mainRefs[0]], { cwd: root });
      check(ancestor.status === 0, `${tag} is not reachable from ${mainRefs[0]}`);
    }
  }
}

const compatPath = join(root, 'dist', 'compat.json');
const cliPath = join(root, 'dist', 'src', 'cli.js');
check(existsSync(compatPath), 'dist/compat.json is missing; run npm run build');
check(existsSync(cliPath), 'dist/src/cli.js is missing; run npm run build');

if (existsSync(compatPath) && existsSync(cliPath)) {
  const compat = JSON.parse(readFileSync(compatPath, 'utf8'));
  check(compat.schemaVersion === 1, `dist/compat.json schemaVersion is ${compat.schemaVersion}`);
  check(
    compat.toolVersion === version,
    `dist/compat.json toolVersion ${compat.toolVersion} differs from ${version}`,
  );
  const clients = Array.isArray(compat.supportedClients) ? compat.supportedClients : [];
  check(clients.length > 0, 'dist/compat.json has no supported ZCode clients');
  for (const file of ['README.md', 'README_CN.md']) {
    const text = readFileSync(join(root, file), 'utf8');
    const match =
      file === 'README.md'
        ? /Default-enabled units support ZCode `([^`]+)`/.exec(text)
        : /默认启用单元支持 ZCode `([^`]+)`/.exec(text);
    check(match !== null, `${file} has no compatibility declaration`);
    if (match)
      check(
        JSON.stringify(match[1].split(/,\s*/)) === JSON.stringify(clients),
        `${file} compatibility ${match[1]} differs from ${clients.join(', ')}`,
      );
  }
  const reported = execFileSync(process.execPath, [cliPath, '--version'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  check(reported === version, `built CLI reports ${reported}, expected ${version}`);
  const listed = JSON.parse(
    execFileSync(process.execPath, [cliPath, 'list', '--json'], { cwd: root, encoding: 'utf8' }),
  );
  check(
    JSON.stringify(listed.compat?.supportedClients) === JSON.stringify(clients),
    'built CLI supportedClients differs from dist/compat.json',
  );
}

if (errors.length > 0) {
  for (const error of errors) console.error(`release-check: ${error}`);
  process.exit(1);
}
console.log(
  `release check ok: ${pkg.name}@${version}${tag ? ` (${tag})` : ''}; supported ZCode ${JSON.parse(readFileSync(compatPath, 'utf8')).supportedClients.join(', ')}`,
);
