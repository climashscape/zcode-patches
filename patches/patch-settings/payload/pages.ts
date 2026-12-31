import type { LocalizedText, UnitCatalogEntry } from '../../../src/payload-kit/settings.js';

/** One page inside the Patches section, shown as a sidebar item in the host's group. */
export interface SettingsPageDef {
  id: string;
  label: LocalizedText;
  /** Inner SVG markup for the sidebar icon; drawn in the host's 24-unit outline style. */
  icon: string;
  /** Unit ids shown on this page; order follows the catalog, not this list. */
  units: readonly string[];
}

export interface SettingsPageGroup {
  def: SettingsPageDef;
  units: UnitCatalogEntry[];
}

const GENERAL_ICON = '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>';
const INTERFACE_ICON = '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>';
const CONVERSATION_ICON = '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>';
const CONTENT_ICON = '<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 17l9 5 9-5"/>';
const WORKSPACE_ICON =
  '<circle cx="6" cy="18" r="3"/><circle cx="18" cy="6" r="3"/><path d="M6 15V3M18 9a9 9 0 0 1-9 9"/>';
const ENVIRONMENT_ICON =
  '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 4 10 15 15 0 0 1-4 10 15 15 0 0 1-4-10 15 15 0 0 1 4-10z"/>';
const OTHER_ICON = '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>';

export const SETTINGS_PAGES: readonly SettingsPageDef[] = [
  {
    id: 'general',
    label: { zh: '通用', en: 'General' },
    icon: GENERAL_ICON,
    units: ['runtime', 'patch-settings', 'open-with', 'db-watch', 'startup-cache', 'open-probe', 'usage'],
  },
  {
    id: 'interface',
    label: { zh: '界面', en: 'Interface' },
    icon: INTERFACE_ICON,
    units: [
      'sidebar-appearance',
      'tool-groups-expanded',
      'dialog-layer',
      'file-nav-collapsed',
      'file-nav-workbench',
      'pinned-first',
      'links-in-app',
      'idle-particles',
      'icon-fill',
      'custom-css',
      'ui-polish',
      'browser-float',
    ],
  },
  {
    id: 'conversation',
    label: { zh: '对话', en: 'Conversation' },
    icon: CONVERSATION_ICON,
    units: [
      'session-curator',
      'conversation-window',
      'composer-suggestion',
      'steer-rewind-cut',
      'cli-prompt',
      'queue-send-now-steer',
    ],
  },
  {
    id: 'content',
    label: { zh: '内容', en: 'Content' },
    icon: CONTENT_ICON,
    units: ['longshot', 'picker', 'markdown-obsidian', 'study-memory'],
  },
  {
    id: 'workspaces',
    label: { zh: '工作区', en: 'Workspaces' },
    icon: WORKSPACE_ICON,
    units: [
      'git-session-scope',
      'worktree-nested-repo',
      'worktree-context',
      'worktree-file-tree',
      'worktree-start-commit',
      'git-workbench',
      'event-tasks',
    ],
  },
  {
    id: 'environment',
    label: { zh: '环境', en: 'Environment' },
    icon: ENVIRONMENT_ICON,
    units: ['env-kernel', 'env-browser', 'env-session', 'linux-cua'],
  },
];

export const OTHER_PAGE: SettingsPageDef = {
  id: 'other',
  label: { zh: '其他', en: 'Other' },
  icon: OTHER_ICON,
  units: [],
};

const PAGE_OF_UNIT: ReadonlyMap<string, string> = new Map(
  SETTINGS_PAGES.flatMap((page) => page.units.map((unit) => [unit, page.id] as const)),
);

/**
 * Group a catalog's units into the ordered pages of the Patches section.
 * Empty pages are dropped; unknown units land on the closing "Other" page so
 * a newly added unit stays visible without editing this table.
 */
export function pagesForCatalog(catalog: readonly UnitCatalogEntry[]): SettingsPageGroup[] {
  const allPages = [...SETTINGS_PAGES, OTHER_PAGE];
  const buckets = new Map<string, UnitCatalogEntry[]>(allPages.map((page) => [page.id, []]));
  for (const unit of catalog) {
    const pageId = PAGE_OF_UNIT.get(unit.id) ?? OTHER_PAGE.id;
    buckets.get(pageId)!.push(unit);
  }
  const groups: SettingsPageGroup[] = [];
  for (const def of allPages) {
    const units = buckets.get(def.id)!;
    if (units.length > 0) groups.push({ def, units });
  }
  return groups.length > 0 ? groups : [{ def: SETTINGS_PAGES[0]!, units: [] }];
}
