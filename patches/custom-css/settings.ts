import type { SettingDef } from '../../src/engine/unit.js';

export const CUSTOM_CSS_SETTINGS: SettingDef[] = [
  {
    key: 'custom-css.text',
    kind: 'textarea',
    label: { zh: '自定义样式', en: 'Custom CSS' },
    description: {
      zh: '注入到渲染层末尾的 CSS 文本。留空即不生效。',
      en: 'CSS text appended to the renderer. Empty means nothing is injected.',
    },
    default: '',
  },
];
