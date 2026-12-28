/** Every string the patch section shows; the catalog supplies unit titles and labels itself. */
export interface Strings {
  navGroup: string;
  heading: string;
  experimental: string;
  saved: string;
  save: string;
  clear: string;
  reset: string;
  secretSet: string;
  secretUnset: string;
  secretPlaceholder: string;
  problemsTitle: string;
  choose: string;
  current: string;
}

const STRINGS: Record<'zh' | 'en', Strings> = {
  zh: {
    navGroup: '补丁',
    heading: '补丁设置',
    experimental: '实验',
    saved: '已保存',
    save: '保存',
    clear: '清除',
    reset: '默认',
    secretSet: '已设置',
    secretUnset: '未设置',
    secretPlaceholder: '已设置，输入新值可替换',
    problemsTitle: '以下设置文件有问题，暂时按默认值运行：',
    choose: '请选择…',
    current: '（当前）',
  },
  en: {
    navGroup: 'Patches',
    heading: 'Patch settings',
    experimental: 'Experimental',
    saved: 'Saved',
    save: 'Save',
    clear: 'Clear',
    reset: 'Default',
    secretSet: 'Set',
    secretUnset: 'Not set',
    secretPlaceholder: 'Set; type a new value to replace it',
    problemsTitle: 'These settings files have problems; defaults are in use for now:',
    choose: 'Choose…',
    current: ' (current)',
  },
};

export function stringsFor(locale: 'zh' | 'en'): Strings {
  return STRINGS[locale];
}
