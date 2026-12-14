/** Setting keys with the values the previous tool shipped; the payload and the settings page share them. */
export const STARTUP_CACHE_OPTIONS = {
  presentationTtl: { key: 'startup-cache.presentationTtlHours', hours: 24, max: 168 },
  scenesTtl: { key: 'startup-cache.scenesTtlHours', hours: 6, max: 720 },
  archive: { key: 'startup-cache.archive', path: '' },
} as const;
