import type { SettingDef } from '../../src/engine/unit.js';

import { DEFAULTS, KEYS, LIMITS } from './options.js';

export const COMPOSER_SUGGESTION_SETTINGS: SettingDef[] = [
  {
    key: KEYS.enabled,
    kind: 'toggle',
    label: { zh: '总开关', en: 'Master switch' },
    description: {
      zh: '关闭后不发起任何建议请求，输入框显示原 placeholder。',
      en: 'When off, no suggestion request is made and the composer keeps its original placeholder.',
    },
    default: DEFAULTS.enabled,
  },
  {
    key: KEYS.habitPrompt,
    kind: 'textarea',
    label: { zh: '习惯 Prompt', en: 'Habit prompt' },
    description: {
      zh: '每次生成建议时原样拼入请求；改完立即生效，下一次上下文变化会重新生成。',
      en: 'Included verbatim in every suggestion request; changes take effect on the next context change.',
    },
    default: DEFAULTS.habitPrompt,
  },
  {
    key: KEYS.maxChars,
    kind: 'number',
    label: { zh: '最大字数', en: 'Max characters' },
    description: {
      zh: '建议超过这个字数即丢弃并回退原 placeholder。',
      en: 'Suggestions longer than this are discarded and the original placeholder returns.',
    },
    default: DEFAULTS.maxChars,
    min: LIMITS.maxChars.min,
    max: LIMITS.maxChars.max,
  },
  {
    key: KEYS.timeoutMs,
    kind: 'number',
    label: { zh: '超时（毫秒）', en: 'Timeout (ms)' },
    description: {
      zh: '单次建议请求超过这个时间即中止并回退原 placeholder。',
      en: 'A suggestion request taking longer than this is aborted and the original placeholder returns.',
    },
    default: DEFAULTS.timeoutMs,
    min: LIMITS.timeoutMs.min,
    max: LIMITS.timeoutMs.max,
  },
  {
    key: KEYS.debounceMs,
    kind: 'number',
    label: { zh: '防抖（毫秒）', en: 'Debounce (ms)' },
    description: {
      zh: '会话进入空闲并满足条件后，等待这么久再发起一次请求。',
      en: 'How long to wait after the session becomes idle and eligible before requesting.',
    },
    default: DEFAULTS.debounceMs,
    min: LIMITS.debounceMs.min,
    max: LIMITS.debounceMs.max,
  },
];
