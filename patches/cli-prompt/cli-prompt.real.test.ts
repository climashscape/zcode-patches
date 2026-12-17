import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { CLI_PROMPT_EDITS, cliPrompt } from './patch.js';

real('cli-prompt unit on the installed client CLI bundle', () => {
  it('builds the CLI channel artifact and passes archive and CLI verification', async () => {
    const build = await buildReal([cliPrompt]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'cli-prompt']);
    const cliManifest = build.manifest.cli;
    expect(cliManifest?.path).toBe(CLI_ENTRY);
    if (!cliManifest) throw new Error('CLI manifest missing');
    const record = cliManifest.units.find((unit) => unit.id === 'cli-prompt')!;
    expect(record.markers[CLI_ENTRY]).toBeGreaterThan(CLI_PROMPT_EDITS.length);
    const cli = build.entries.get(CLI_ENTRY)!;
    expect(cli.slice(0, 400)).toContain('zcode-patches:cli-prompt:begin');
    expect(cli).toContain('globalThis.__zcodePatchesCliPromptOn===true');
    for (const edit of CLI_PROMPT_EDITS) expect(cli).toContain(JSON.stringify(edit.next));
  }, 180_000);
});
