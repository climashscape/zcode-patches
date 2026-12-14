/** Setting keys and shipped values, shared by the settings page and the payload. */
export const OPEN_PROBE_OPTIONS = {
  prepare: { key: 'open-probe.prepare', value: 'deferred' },
  registryDedup: { key: 'open-probe.registryDedup', value: true },
  dedupWindowSeconds: { key: 'open-probe.dedupWindowSeconds', value: 30, max: 3600 },
  timingLog: { key: 'open-probe.timingLog', value: true },
} as const;
