/** The quick-action offsets in the order the logo row shows them, with the values the previous tool shipped. */
export const QUICK_ACTION_OFFSETS = [
  { variable: '--zp-sidebar-top', key: 'sidebar-appearance.top', fallback: 12 },
  { variable: '--zp-sidebar-new-left', key: 'sidebar-appearance.newLeft', fallback: 120 },
  { variable: '--zp-sidebar-new-width', key: 'sidebar-appearance.newWidth', fallback: 64 },
  { variable: '--zp-sidebar-automations-left', key: 'sidebar-appearance.automationsLeft', fallback: 188 },
  { variable: '--zp-sidebar-plugins-left', key: 'sidebar-appearance.pluginsLeft', fallback: 224 },
  { variable: '--zp-sidebar-env-apps-left', key: 'sidebar-appearance.envAppsLeft', fallback: 260 },
] as const;
