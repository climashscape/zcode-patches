import type { SettingDef } from '../../src/engine/unit.js';

export const STUDY_MEMORY_ID = 'study-memory';
export const STUDY_MEMORY_KEYS = {
  directory: 'study-memory.directory',
  autoCapture: 'study-memory.autoCapture',
  socratic: 'study-memory.socratic',
} as const;

export const STUDY_MEMORY_DEFAULTS = {
  directory: '',
  autoCapture: true,
  socratic: false,
} as const;

export const STUDY_MEMORY_SETTINGS: SettingDef[] = [
  {
    key: STUDY_MEMORY_KEYS.directory,
    kind: 'path',
    label: { zh: '研读记忆目录', en: 'Study memory directory' },
    description: {
      zh: '保存问答 Markdown 笔记的目录（绝对路径）；留空时使用用户目录的 Documents/ZCodeStudy。可以直接指向 Obsidian 库中的文件夹。',
      en: 'Directory for the Markdown Q&A ledger (absolute path). Empty uses Documents/ZCodeStudy under your home directory. It can point at a folder in your Obsidian vault.',
    },
    default: STUDY_MEMORY_DEFAULTS.directory,
  },
  {
    key: STUDY_MEMORY_KEYS.autoCapture,
    kind: 'toggle',
    label: { zh: '自动记录原文问答', en: 'Remember source Q&A' },
    description: {
      zh: '带原文选区与提问的轮次结束后，把问题、回答和来源/章节/引文锚点自动写入研读记忆。',
      en: 'After a turn that carries a source selection and a question, write the question, answer and source/quote anchor into the ledger automatically.',
    },
    default: STUDY_MEMORY_DEFAULTS.autoCapture,
  },
  {
    key: STUDY_MEMORY_KEYS.socratic,
    kind: 'toggle',
    label: { zh: '苏格拉底模式', en: 'Socratic mode' },
    description: {
      zh: '选区提问时先用反问推进：状态机按提问→作答→收束推进阶段，只在阶段允许时给出讲解。',
      en: 'When a selection question starts, the state machine moves through ask -> attempt -> close and only allows explanations in the closing phase.',
    },
    default: STUDY_MEMORY_DEFAULTS.socratic,
  },
];
