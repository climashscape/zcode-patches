import type { SettingDef } from '../../src/engine/unit.js';

/**
 * Every knob the watcher needs. The data directory is auto-detected from
 * `ZCODE_DATA_DIR` and `~/.zcode`; the setting only exists for installations
 * that keep the database somewhere else.
 */
export const DB_WATCH_SETTINGS: SettingDef[] = [
  {
    key: 'db-watch.dataDir',
    kind: 'path',
    label: { zh: '数据目录', en: 'Data directory' },
    description: {
      zh: 'ZCode 数据目录。留空时依次读取 ZCODE_DATA_DIR 与 ~/.zcode。',
      en: 'ZCode data directory. When empty, ZCODE_DATA_DIR and then ~/.zcode are used.',
    },
    default: '',
    placeholder: '~/.zcode',
  },
  {
    key: 'db-watch.debounceMs',
    kind: 'number',
    label: { zh: '合并延迟（毫秒）', en: 'Debounce (ms)' },
    description: {
      zh: '数据库连续写入时，等这么久没有新事件再刷新一次。',
      en: 'Wait this long after the last database write before refreshing once.',
    },
    default: 60,
    min: 10,
    max: 2000,
  },
  {
    key: 'db-watch.fallbackSeconds',
    kind: 'number',
    label: { zh: '兜底轮询（秒）', en: 'Fallback poll (seconds)' },
    description: {
      zh: '文件监听不可用或丢事件时，按这个间隔比较数据库的修改时间与大小。',
      en: 'When file watching is unavailable or misses an event, compare database mtime and size at this interval.',
    },
    default: 300,
    min: 30,
    max: 3600,
  },
  {
    key: 'db-watch.log',
    kind: 'toggle',
    label: { zh: '诊断日志', en: 'Diagnostic log' },
    description: {
      zh: '把刷新与监听错误写进缓存目录的 db-watch.log。',
      en: 'Write refreshes and watch errors to db-watch.log in the cache directory.',
    },
    default: true,
  },
];
