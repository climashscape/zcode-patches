import { fail } from './errors.js';
import type { PatchUnit } from './unit.js';

export const COMPAT_SCHEMA_VERSION = 1 as const;

export interface CompatClientRow {
  /** Every default-enabled unit and its dependency closure builds on this client. */
  supported: boolean;
  /** Default-closure units whose compat includes this client. */
  defaultUnits: string[];
  /** Default-closure units that do not declare this client yet. */
  missingDefaultUnits: string[];
  /** Available non-default (usually experimental) units for this client. */
  optionalUnits: string[];
}

export interface CompatMatrix {
  schemaVersion: typeof COMPAT_SCHEMA_VERSION;
  toolVersion: string;
  supportedClients: string[];
  clients: Record<string, CompatClientRow>;
}

function compareVersions(a: string, b: string): number {
  const left = a.split(/[.+-]/);
  const right = b.split(/[.+-]/);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const l = left[index] ?? '0';
    const r = right[index] ?? '0';
    const ln = /^\d+$/.test(l) ? Number(l) : NaN;
    const rn = /^\d+$/.test(r) ? Number(r) : NaN;
    if (Number.isFinite(ln) && Number.isFinite(rn)) {
      if (ln !== rn) return ln - rn;
    } else if (l !== r) {
      return l.localeCompare(r);
    }
  }
  return 0;
}

/** Default selection plus every unit pulled in by `requires`, in queue order. */
export function defaultClosure(queue: readonly PatchUnit[]): PatchUnit[] {
  const byId = new Map(queue.map((unit) => [unit.id, unit]));
  const chosen = new Set(queue.filter((unit) => unit.defaultEnabled).map((unit) => unit.id));
  const pending = [...chosen];
  while (pending.length > 0) {
    const id = pending.pop()!;
    for (const need of byId.get(id)?.requires ?? []) {
      const dependency = byId.get(need);
      if (!dependency) return fail('queue', `${id} requires unknown unit ${need}`);
      if (!chosen.has(need)) {
        chosen.add(need);
        pending.push(need);
      }
    }
  }
  return queue.filter((unit) => chosen.has(unit.id));
}

/** Per-client matrix computed from unit compat declarations. */
export function computeCompatMatrix(queue: readonly PatchUnit[], toolVersion: string): CompatMatrix {
  const closure = defaultClosure(queue);
  const closureIds = new Set(closure.map((unit) => unit.id));
  const clients = [...new Set(queue.flatMap((unit) => unit.compat))].sort(compareVersions);
  const rows: Record<string, CompatClientRow> = {};
  const supportedClients: string[] = [];
  for (const client of clients) {
    const defaultUnits = closure.filter((unit) => unit.compat.includes(client)).map((unit) => unit.id);
    const missingDefaultUnits = closure
      .filter((unit) => !unit.compat.includes(client))
      .map((unit) => unit.id);
    const optionalUnits = queue
      .filter((unit) => !closureIds.has(unit.id) && unit.compat.includes(client))
      .map((unit) => unit.id);
    const supported = missingDefaultUnits.length === 0;
    if (supported) supportedClients.push(client);
    rows[client] = { supported, defaultUnits, missingDefaultUnits, optionalUnits };
  }
  return { schemaVersion: COMPAT_SCHEMA_VERSION, toolVersion, supportedClients, clients: rows };
}
