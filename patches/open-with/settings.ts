import type { SettingDef } from '../../src/engine/unit.js';

/** Run-time discovery knobs; the application list itself is never configured here. */
export const OPEN_WITH_SETTINGS: SettingDef[] = [
  {
    key: 'open-with.includeNoDisplay',
    kind: 'toggle',
    label: { zh: '包含 NoDisplay 应用', en: 'Include NoDisplay applications' },
    description: {
      zh: '把标记为 NoDisplay 的桌面条目也列进打开方式。默认排除，与桌面环境的菜单一致。',
      en: 'List desktop entries marked NoDisplay as well. Off by default, matching desktop menus.',
    },
    default: false,
  },
  {
    key: 'open-with.extraDataDirs',
    kind: 'text',
    label: { zh: '额外数据目录', en: 'Extra data directories' },
    description: {
      zh: '除 XDG_DATA_HOME 与 XDG_DATA_DIRS 外，再按冒号分隔扫描这些目录下的 applications/。',
      en: 'Colon-separated extra roots whose applications/ directories are scanned in addition to XDG_DATA_HOME and XDG_DATA_DIRS.',
    },
    default: '',
    placeholder: '/opt/share',
  },
  {
    key: 'open-with.mimeCommand',
    kind: 'text',
    label: { zh: 'MIME 查询命令', en: 'MIME query command' },
    description: {
      zh: '优先用这个命令查询文件 MIME（默认 xdg-mime）；失败时回退到共享 MIME 数据库与扩展名。',
      en: 'Command used first to query a file’s MIME type (default xdg-mime); failures fall back to the shared MIME database and the extension.',
    },
    default: 'xdg-mime',
    placeholder: 'xdg-mime',
  },
  {
    key: 'open-with.cacheSeconds',
    kind: 'number',
    label: { zh: '应用列表缓存（秒）', en: 'Application cache (seconds)' },
    description: {
      zh: '扫描 .desktop 目录的结果缓存这么久；过期后下次打开菜单会在后台重扫。',
      en: 'Cache the desktop-entry scan for this long; after it expires the next menu open rescans in the background.',
    },
    default: 60,
    min: 5,
    max: 3600,
  },
];
