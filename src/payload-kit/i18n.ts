import type { LocalizedText } from './settings.js';

/** Chinese for a Chinese UI language, English everywhere else. */
export function pickLocale(language: string | undefined): 'zh' | 'en' {
  return /^zh\b/i.test(language ?? '') ? 'zh' : 'en';
}

export function currentLocale(): 'zh' | 'en' {
  if (typeof document !== 'undefined') {
    return pickLocale(
      document.documentElement.lang || (typeof navigator === 'undefined' ? '' : navigator.language),
    );
  }
  return pickLocale(typeof process !== 'undefined' ? process.env.LANG : undefined);
}

export function localize(text: LocalizedText, locale: 'zh' | 'en' = currentLocale()): string {
  return locale === 'zh' ? text.zh : text.en;
}
