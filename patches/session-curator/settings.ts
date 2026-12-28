import type { SettingDef } from '../../src/engine/unit.js';

/** User-facing knobs. The curator only calls the model explicitly bound in these settings. */
export const SESSION_CURATOR_SETTINGS: SettingDef[] = [
  {
    key: 'session-curator.providerId',
    kind: 'select',
    optionsFrom: 'model-provider',
    label: { zh: '整理器模型供应商', en: 'Curator model provider' },
    description: {
      zh: '必填。从已启用的模型供应商下拉列表选择给会话起标题与归组的供应商；未选择时不调用模型。',
      en: 'Required. Choose an enabled model provider for titling and grouping sessions from the list; no model is called while empty.',
    },
    default: '',
  },
  {
    key: 'session-curator.modelId',
    kind: 'select',
    optionsFrom: 'model',
    dependsOn: ['session-curator.providerId'],
    label: { zh: '整理器模型', en: 'Curator model' },
    description: {
      zh: '必填。从所选供应商已启用的模型下拉列表选择起标题与归组使用的模型；切换供应商会清空这里的模型选择。',
      en: 'Required. Choose an enabled model of the selected provider for titling and grouping; changing providers clears this choice.',
    },
    default: '',
  },
  {
    key: 'session-curator.reasoningLevel',
    kind: 'select',
    optionsFrom: 'reasoning-level',
    dependsOn: ['session-curator.providerId', 'session-curator.modelId'],
    emptyLabel: { zh: '默认（不传档位）', en: 'Default (no reasoning level)' },
    label: { zh: '整理器推理档位', en: 'Curator reasoning level' },
    description: {
      zh: '可选。从所选模型支持的推理档位下拉列表选择；选默认项时请求不传 reasoningLevel。',
      en: 'Optional. Choose from the reasoning levels supported by the selected model; choosing the default option sends no reasoningLevel.',
    },
    default: '',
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
