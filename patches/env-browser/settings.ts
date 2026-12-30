import type { SettingDef } from '../../src/engine/unit.js';

import {
  TRANSLATION_SETTING_KEYS,
  TRANSLATION_TARGET_DEFAULT,
  translationTargetOptions,
} from './lib/translation.js';

export const ENV_BROWSER_SETTINGS: SettingDef[] = [
  {
    key: 'env-browser.openOnStartup',
    kind: 'toggle',
    label: { zh: '启动时打开 ZCode Browser', en: 'Open ZCode Browser on startup' },
    description: {
      zh: 'ZCode 启动完成后自动打开 ZCode Browser 窗口；关闭后仍可在运行期从补丁设置或主进程接口打开。',
      en: 'Opens the ZCode Browser window once ZCode is ready. Turned off, it can still be opened at runtime through the patch settings or the main-process bridge.',
    },
    default: true,
  },
  {
    key: 'env-browser.defaultBrowser',
    kind: 'toggle',
    label: { zh: '设为系统默认浏览器', en: 'Set as the system default browser' },
    description: {
      zh: '开启且单元启用时，在用户应用目录写入 zcode-env-browser.desktop，并调用 xdg-settings 与 xdg-mime 将 http、https 及本地 HTML 文件指向它；可随时在系统设置里换回其它浏览器。',
      en: 'When enabled with the unit on, writes zcode-env-browser.desktop under the user applications directory and calls xdg-settings and xdg-mime so http, https and local HTML files open in it; switch back to another browser anytime in system settings.',
    },
    default: true,
  },
  {
    key: 'env-browser.passkey',
    kind: 'toggle',
    label: { zh: '启用通行密钥（WebAuthn）', en: 'Enable passkeys (WebAuthn)' },
    description: {
      zh: 'ZCode Browser 在本机充当软件安全密钥：网站调用 WebAuthn 注册或登录时，由内置认证器生成并保存私钥、完成签名，不需要实体安全密钥；适用于 npm 等只接受安全密钥的站点。',
      en: 'ZCode Browser acts as a local software security key: when a site calls WebAuthn to register or sign in, the built-in authenticator creates and stores the key and signs the assertion, with no physical security key required.',
    },
    default: true,
  },
  {
    key: 'env-browser.passkeyDomains',
    kind: 'text',
    label: { zh: '通行密钥允许的网站', en: 'Passkey allowed sites' },
    description: {
      zh: '留空表示所有 HTTPS 站点可用；填写域名（空格或逗号分隔，如 npmjs.com）后仅该域名及其子域可用。',
      en: 'Empty allows every HTTPS site; list domains separated by spaces or commas (for example npmjs.com) to restrict passkeys to those domains and their subdomains.',
    },
    default: '',
  },
  {
    key: TRANSLATION_SETTING_KEYS.providerId,
    kind: 'select',
    optionsFrom: 'model-provider',
    label: { zh: '翻译模型供应商', en: 'Translation model provider' },
    description: {
      zh: '从 ZCode 当前启用的模型供应商下拉选择翻译使用的供应商；未选择时选区与整页翻译会提示先完成设置。',
      en: 'Choose an enabled ZCode model provider for translation; while empty, selection and full-page translation ask you to finish this setting first.',
    },
    default: '',
  },
  {
    key: TRANSLATION_SETTING_KEYS.modelId,
    kind: 'select',
    optionsFrom: 'model',
    dependsOn: [TRANSLATION_SETTING_KEYS.providerId],
    label: { zh: '翻译模型', en: 'Translation model' },
    description: {
      zh: '从所选供应商当前启用的模型下拉选择翻译使用的模型；切换供应商会清空这里的模型选择。',
      en: 'Choose an enabled model of the selected provider; changing providers clears this choice.',
    },
    default: '',
  },
  {
    key: TRANSLATION_SETTING_KEYS.targetLanguage,
    kind: 'select',
    options: translationTargetOptions().map((option) => ({
      value: option.value,
      label: { zh: option.label.zh, en: option.label.en },
    })),
    label: { zh: '翻译目标语言', en: 'Translation target language' },
    description: {
      zh: '选区翻译与整页翻译统一译成该语言。',
      en: 'Selection and full-page translations are rendered into this language.',
    },
    default: TRANSLATION_TARGET_DEFAULT,
  },
];
