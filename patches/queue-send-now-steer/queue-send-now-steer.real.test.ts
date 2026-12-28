import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { CLI_ENTRY } from '../../src/engine/unit.js';
import { queueSendNowSteer } from './patch.js';

real('queue-send-now-steer unit on the installed client CLI bundle', () => {
  it('builds the CLI channel artifact and passes archive and CLI verification', async () => {
    const build = await buildReal([queueSendNowSteer]);
    expect(build.manifest.units.map((unit) => unit.id)).toEqual(['runtime', 'queue-send-now-steer']);
    const cliManifest = build.manifest.cli;
    expect(cliManifest?.path).toBe(CLI_ENTRY);
    if (!cliManifest) throw new Error('CLI manifest missing');
    const record = cliManifest.units.find((unit) => unit.id === 'queue-send-now-steer')!;
    expect(record.markers[CLI_ENTRY]).toBeGreaterThan(0);
    const cli = build.entries.get(CLI_ENTRY)!;
    expect(cli.slice(0, 400)).toContain('zcode-patches:queue-send-now-steer:begin');
    expect(cli).toContain('__zcodePatchesQueueSendNowSteer?.enabled?.()===!0');
    expect(cli).toContain('__zpIntent.requestedDelivery="guide"');
    expect(cli).toContain('let __zpOld=globalThis.__zcodePatchesQueueSendNowSteer');
    expect(cli).toContain('...(b.attachments?.length?{attachments:b.attachments}:{})');
  }, 180_000);
});
