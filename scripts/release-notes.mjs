// Generate the draft GitHub Release skeleton: compatibility table plus a manual verification checklist.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
let out;
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === '--out') out = args[++index];
  else throw new Error(`unknown argument ${args[index]}`);
}
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const compat = JSON.parse(readFileSync(join(root, 'dist', 'compat.json'), 'utf8'));
const rows = Object.entries(compat.clients)
  .map(([client, row]) => {
    const optional = row.optionalUnits.length > 0 ? row.optionalUnits.join(', ') : '-';
    return `| ${client} | ${row.supported ? 'yes' : 'no'} | ${row.defaultUnits.length} | ${optional} |`;
  })
  .join('\n');
const notes = `# zcode-patches ${pkg.version}

## Compatibility

Default-enabled units support ZCode: ${compat.supportedClients.map((client) => `\`${client}\``).join(', ') || '(none)'}.

| ZCode | Default set supported | Available default units | Available optional units |
| --- | --- | --- | --- |
${rows}

## Verification checklist (edit before publishing)

| ZCode version | Verified on | Baseline commit | Full queue verify | Real tests | UI selfcheck |
| --- | --- | --- | --- | --- | --- |
| ${compat.supportedClients.join(', ')} | TODO | TODO | TODO | TODO | TODO |

## Changes

Write the user-facing summary here.
`;
if (out) writeFileSync(out, notes);
else process.stdout.write(notes);
