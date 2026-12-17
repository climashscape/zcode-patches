import { assertParses, introducedGlobals, RUNTIME_GLOBALS, unresolvedGlobals } from './js-analysis.js';
import { fail } from './errors.js';
import type { BuildSession } from './session.js';
import { countMarker, moduleKind, resolveTargets } from './session.js';
import type { PatchUnit } from './unit.js';

export interface SelectionOptions {
  /** Build only these units (plus what they require). */
  only?: string[];
  /** Leave these units out of the build. */
  skip?: string[];
}

export interface PatchedEntry {
  entry: string;
  before: string;
  after: string;
  units: string[];
}

export interface PatchResult {
  units: PatchUnit[];
  entries: PatchedEntry[];
}

/** Choose the units for a build and order them as the queue lists them. */
export function selectUnits(queue: PatchUnit[], options: SelectionOptions = {}): PatchUnit[] {
  const byId = new Map<string, PatchUnit>();
  for (const unit of queue) {
    if (byId.has(unit.id)) fail('queue', `duplicate unit id ${unit.id}`);
    byId.set(unit.id, unit);
  }
  for (const unit of queue) {
    for (const need of unit.requires ?? []) {
      if (!byId.has(need)) fail('queue', `${unit.id} requires unknown unit ${need}`);
    }
  }
  assertAcyclic(queue);

  const chosen = new Set(
    options.only ? options.only : queue.filter((unit) => unit.defaultEnabled).map((unit) => unit.id),
  );
  for (const id of chosen) {
    if (!byId.has(id)) fail('unknown-unit', `unknown patch unit ${id}`, knownIds(queue));
  }
  for (const id of [...chosen]) {
    for (const need of byId.get(id)!.requires ?? []) {
      if (!options.skip?.includes(need)) chosen.add(need);
    }
  }
  for (const id of options.skip ?? []) {
    if (!byId.has(id)) fail('unknown-unit', `unknown patch unit ${id}`, knownIds(queue));
    chosen.delete(id);
  }
  for (const id of chosen) {
    for (const need of byId.get(id)!.requires ?? []) {
      if (!chosen.has(need)) {
        return fail(
          'missing-dependency',
          `${id} cannot be built without ${need}; unskip it or skip ${id} as well`,
          { unit: id, missing: need },
        );
      }
    }
  }
  return queue.filter((unit) => chosen.has(unit.id));
}

/**
 * Run every selected unit against the pristine archive and collect the patched
 * text. Units are applied in queue order so that tail appends land in a
 * predictable sequence; each one sees only the pristine text.
 */
export function runPatches(
  session: BuildSession,
  options: { checkSyntax?: boolean; checkScope?: boolean } = {},
): PatchResult {
  const targets = resolveTargets(session.archive, session.inputs.cliText !== undefined);
  for (const unit of session.selected) {
    if (!unit.compat.includes(session.inputs.clientVersion)) {
      return fail(
        'unsupported-client',
        `${unit.id} was verified on client ${unit.compat.join(', ')}, not ${session.inputs.clientVersion}`,
        { unit: unit.id, clientVersion: session.inputs.clientVersion },
      );
    }
    for (const target of unit.targets) {
      if (!targets[target]) {
        return fail(
          'target-missing',
          `${unit.id} needs the ${target} bundle, which this client does not have`,
          {
            unit: unit.id,
            target,
          },
        );
      }
    }
  }
  for (const unit of session.selected) unit.apply(session.context(unit));

  const checkSyntax = options.checkSyntax ?? true;
  const checkScope = options.checkScope ?? true;
  const entries: PatchedEntry[] = [];
  for (const entry of session.touchedEntries()) {
    const edits = session.editsFor(entry)!;
    const units = edits.units();
    const after = edits.apply();
    for (const unit of units) {
      if (countMarker(after, unit) === 0) {
        return fail('marker-missing', `${unit} changed ${entry} without leaving its marker in the output`);
      }
    }
    const kind = moduleKind(entry);
    if (kind !== 'css') {
      if (checkSyntax) assertParses(after, kind, entry);
      if (checkScope) {
        const introduced = introducedGlobals(
          unresolvedGlobals(edits.original, kind),
          unresolvedGlobals(after, kind),
          RUNTIME_GLOBALS,
        );
        if (introduced.length > 0) {
          return fail(
            'undefined-global',
            `patched ${entry} references names that are not defined anywhere in it: ${introduced.join(', ')}`,
            { entry, names: introduced },
          );
        }
      }
    }
    entries.push({ entry, before: edits.original, after, units });
  }
  return { units: [...session.selected], entries };
}

function assertAcyclic(queue: PatchUnit[]): void {
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (unit: PatchUnit): void => {
    const current = state.get(unit.id);
    if (current === 'done') return;
    if (current === 'visiting') fail('queue', `requires cycle through ${unit.id}`);
    state.set(unit.id, 'visiting');
    for (const need of unit.requires ?? []) {
      const next = queue.find((candidate) => candidate.id === need);
      if (next) visit(next);
    }
    state.set(unit.id, 'done');
  };
  for (const unit of queue) visit(unit);
}

function knownIds(queue: PatchUnit[]): string[] {
  return queue.map((unit) => unit.id);
}
