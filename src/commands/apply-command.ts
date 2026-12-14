import { performPlan, readPlan } from '../apply.js';
import type { Command } from '../command.js';
import { fail } from '../output.js';

/** Hidden entry point: the privileged process re-verifies one plan and applies it. */
export const applyCommand: Command = {
  name: '_apply',
  summary: 'Internal: apply one install plan.',
  options: 'zcode-patches _apply <plan.json>',
  flags: {},
  run: (parsed) => {
    const file = parsed.positionals[0];
    if (!file) return fail('usage', '_apply needs a plan file');
    performPlan(readPlan(file));
    return 0;
  },
};
