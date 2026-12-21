export interface SchemaEnvelope {
  schemaVersion?: unknown;
  /** Legacy single-file version field used before the unified schemaVersion name. */
  version?: unknown;
}

export type SchemaMigration = (doc: Record<string, unknown>) => Record<string, unknown>;

export class SchemaTooNewError extends Error {
  readonly code = 'schema-too-new';

  constructor(
    readonly label: string,
    readonly found: number,
    readonly current: number,
  ) {
    super(
      `${label}: schemaVersion ${found} is newer than this tool supports (${current}); use the matching or a newer zcode-patches`,
    );
    this.name = 'SchemaTooNewError';
  }
}

export function schemaVersionOf(value: unknown, fallback = 1): number {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('schema document is not a JSON object');
  }
  const envelope = value as SchemaEnvelope;
  const raw = envelope.schemaVersion ?? envelope.version ?? fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    throw new Error(`invalid schemaVersion ${JSON.stringify(raw)}`);
  }
  return raw;
}

/**
 * Upgrade a JSON document to the current schema in memory. Versions above the
 * current one fail closed with an explicit error; migrations run in order and
 * must map schema N to N + 1.
 */
export function migrateSchema<T>(
  value: unknown,
  label: string,
  current: number,
  migrations: Record<number, SchemaMigration>,
): { value: T; from: number } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} is not a JSON object`);
  }
  const from = schemaVersionOf(value);
  if (from > current) throw new SchemaTooNewError(label, from, current);
  let doc: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  delete doc.version;
  let version = from;
  while (version < current) {
    const step = migrations[version];
    if (!step) throw new Error(`${label}: missing migration from schema ${version} to ${version + 1}`);
    doc = step(doc);
    version += 1;
  }
  doc.schemaVersion = current;
  delete doc.version;
  return { value: doc as T, from };
}
