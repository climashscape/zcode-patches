import type { SettingDef } from '../../src/engine/unit.js';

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
];
