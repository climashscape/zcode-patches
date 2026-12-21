import type { Command } from '../command.js';
import { computeCompatMatrix, type CompatMatrix } from '../engine/compat.js';
import { io, render, table } from '../output.js';
import { TOOL_VERSION } from '../version.js';
import { QUEUE } from '../../patches/queue.js';

interface View {
  units: ReturnType<typeof rowOf>[];
  compat: CompatMatrix;
}

const rowOf = (unit: (typeof QUEUE)[number]) => ({
  id: unit.id,
  defaultEnabled: unit.defaultEnabled,
  experimental: unit.experimental === true,
  targets: unit.targets,
  requires: unit.requires ?? [],
  compat: unit.compat,
  title: unit.title.en,
  description: unit.description.en,
  settings: (unit.settings ?? []).map((setting) => ({ key: setting.key, kind: setting.kind })),
});

export const list: Command = {
  name: 'list',
  summary: 'Every patch unit in the queue, in build order.',
  options: '      --json  print machine-readable output',
  flags: {},
  run: () => {
    const data: View = { units: QUEUE.map(rowOf), compat: computeCompatMatrix(QUEUE, TOOL_VERSION) };
    render(data, (view: View) =>
      [
        table(
          view.units.map((unit) => [
            unit.id,
            unit.defaultEnabled ? 'on' : 'off',
            unit.experimental ? 'experimental' : 'stable',
            unit.targets.join(','),
            unit.requires.join(','),
          ]),
          ['unit', 'default', 'channel', 'targets', 'requires'],
        ),
        `supported ZCode: ${view.compat.supportedClients.join(', ') || '(none)'}`,
      ].join('\n'),
    );
    if (!io.json && data.units.length > 0) {
      io.print('\nzcode-patches inspect targets   map targets to archive entries');
    }
    return 0;
  },
};
