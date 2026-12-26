import type { SettingDef } from '../../src/engine/unit.js';

/** User-facing knobs. The curator calls the explicitly bound model; it never falls back to the workspace default. */
export const SESSION_CURATOR_SETTINGS: SettingDef[] = [
  {
    key: 'session-curator.providerId',
    kind: 'text',
    label: { zh: '整理器模型供应商 ID', en: 'Curator model provider ID' },
    description: {
      zh: '给会话起标题与归组时调用的模型供应商（例如 opencode-go-chat）。留空时自动取待整理会话任务记录的模型（provider/model 与 thoughtLevel）；填了就以这里为准。',
      en: 'Provider for titling and grouping sessions (for example opencode-go-chat). When empty the model stored on the pending session task (provider/model and thoughtLevel) is used; fill it to override.',
    },
    default: '',
    placeholder: 'opencode-go-chat',
  },
  {
    key: 'session-curator.modelId',
    kind: 'text',
    label: { zh: '整理器模型 ID', en: 'Curator model ID' },
    description: {
      zh: '起标题与归组时使用的模型 ID（例如 deepseek-v4.1-flash），必须能与上面的供应商配对。与供应商 ID 一起留空时自动取任务记录的模型。',
      en: 'Model ID used for titling and grouping (for example deepseek-v4.1-flash); it must exist on the provider above. With the provider ID also empty, the model stored on the task is used.',
    },
    default: '',
    placeholder: 'deepseek-v4.1-flash',
  },
  {
    key: 'session-curator.reasoningLevel',
    kind: 'text',
    label: { zh: '整理器推理档位', en: 'Curator reasoning level' },
    description: {
      zh: '传给所选模型的 reasoningLevel（例如 opencode-go-chat 的 deepseek-v4.1-flash 支持 low、high、max）。留空时若任务记录的 thoughtLevel 与所选模型一致则自动采用；模型不定义该选项时保持为空。',
      en: 'Reasoning level passed to the bound model (for example opencode-go-chat deepseek-v4.1-flash accepts low, high, max). When empty, the thoughtLevel stored on the task is used if it belongs to the same model; models without this option need no value.',
    },
    default: '',
    placeholder: 'low',
  },
  {
    key: 'session-curator.idleSeconds',
    kind: 'number',
    label: { zh: '会话空闲门槛（秒）', en: 'Idle threshold (seconds)' },
    description: {
      zh: '会话最后一条消息超过这个时间（按活动时间判断，不依赖 runtime 驻留记录）才进入命名队列。',
      en: 'A session enters the queue only after its last activity is older than this; resident runtimes do not block idle sessions.',
    },
    default: 120,
    min: 0,
    max: 7200,
  },
  {
    key: 'session-curator.batchSize',
    kind: 'number',
    label: { zh: '每批会话数', en: 'Sessions per batch' },
    description: {
      zh: '一次模型请求最多处理多少条会话，过大时容易超出上下文。',
      en: 'Maximum sessions in one model request.',
    },
    default: 8,
    min: 1,
    max: 20,
  },
  {
    key: 'session-curator.pollSeconds',
    kind: 'number',
    label: { zh: '兜底轮询（秒）', en: 'Fallback poll (seconds)' },
    description: {
      zh: '文件监听不可用或漏事件时，隔多久扫描一次数据库。',
      en: 'How often to scan the database when file watching misses events.',
    },
    default: 60,
    min: 15,
    max: 3600,
  },
  {
    key: 'session-curator.minIntervalSeconds',
    kind: 'number',
    label: { zh: '最小间隔（秒）', en: 'Minimum interval (seconds)' },
    description: {
      zh: '事件触发时两次扫描模型调用之间的最小间隔，防止会话库写入触发密集重试。',
      en: 'Minimum gap between event-triggered scans/model calls so database writes do not cause retry bursts.',
    },
    default: 15,
    min: 1,
    max: 3600,
  },
  {
    key: 'session-curator.debounceMs',
    kind: 'number',
    label: { zh: '事件合并延迟（毫秒）', en: 'Event debounce (ms)' },
    description: {
      zh: '数据库连续写入时，等这么久没有新事件再扫描一次。',
      en: 'Wait this long after the last database write before scanning.',
    },
    default: 800,
    min: 100,
    max: 5000,
  },
  {
    key: 'session-curator.dryRun',
    kind: 'toggle',
    label: { zh: '仅扫描不写回', en: 'Scan only, do not write' },
    description: {
      zh: '调用模型并解析结果，但跳过写库与刷新，用于先观察取名质量。',
      en: 'Call the model and parse results but skip writes and refresh, for reviewing output first.',
    },
    default: false,
  },
  {
    key: 'session-curator.log',
    kind: 'toggle',
    label: { zh: '诊断日志', en: 'Diagnostic log' },
    description: {
      zh: '把扫描、模型请求与写库结果写进缓存目录的 session-curator.log（不记录会话正文）。',
      en: 'Write scan, model and apply summaries to session-curator.log in the cache directory (no session text).',
    },
    default: true,
  },
  {
    key: 'session-curator.dataDir',
    kind: 'path',
    label: { zh: '数据目录', en: 'Data directory' },
    description: {
      zh: 'ZCode 数据目录。留空时依次读取 ZCODE_DATA_DIR 与 ~/.zcode。',
      en: 'ZCode data directory. When empty, ZCODE_DATA_DIR and then ~/.zcode are used.',
    },
    default: '',
    placeholder: '~/.zcode',
  },
];
