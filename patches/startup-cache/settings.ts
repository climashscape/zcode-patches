import type { SettingDef } from '../../src/engine/unit.js';

import { STARTUP_CACHE_OPTIONS as OPTIONS } from './options.js';

export const STARTUP_CACHE_SETTINGS: SettingDef[] = [
  {
    key: OPTIONS.presentationTtl.key,
    kind: 'number',
    label: { zh: '工作区呈现缓存时长（小时）', en: 'Workspace presentation cache (hours)' },
    description: {
      zh: '每次进程启动后，第一次读取工作区呈现（模式、斜杠命令）时直接用上次的结果，时长内有效。0 表示不缓存。',
      en: 'Once per process, the first workspace presentation read (modes, slash commands) answers from the previous result while it is this young. 0 disables it.',
    },
    default: OPTIONS.presentationTtl.hours,
    min: 0,
    max: OPTIONS.presentationTtl.max,
  },
  {
    key: OPTIONS.scenesTtl.key,
    kind: 'number',
    label: { zh: '场景列表缓存时长（小时）', en: 'Client scenes cache (hours)' },
    description: {
      zh: '每次进程启动后，第一次拉取场景列表时直接用上次的结果，时长内有效。0 表示不缓存。',
      en: 'Once per process, the first client scenes fetch answers from the previous result while it is this young. 0 disables it.',
    },
    default: OPTIONS.scenesTtl.hours,
    min: 0,
    max: OPTIONS.scenesTtl.max,
  },
  {
    key: OPTIONS.archive.key,
    kind: 'path',
    label: { zh: '客户端归档路径', en: 'Client archive path' },
    description: {
      zh: '缓存用这个文件的大小和修改时间判断客户端是否升级，升级后缓存自动失效。留空则从宿主程序自身的位置推断。',
      en: 'The cache compares the size and modification time of this file to notice a client upgrade, which invalidates it. Leave empty to infer it from where the host program itself runs.',
    },
    placeholder: '',
    default: OPTIONS.archive.path,
  },
];
