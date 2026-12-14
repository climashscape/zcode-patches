import type { Label, ResetWord, Value } from './protocol.js';
import type { RendererStrings } from './renderer-strings.js';

export type Locale = 'zh' | 'en';

export function labelText(label: Label, strings: RendererStrings): string {
  if (label.text) return label.text;
  return label.key ? strings.label[label.key] : '';
}

export function compactTokens(value: number, locale: Locale): string {
  const number = Math.abs(value);
  if (locale === 'zh') {
    if (number >= 1e8) return `${Math.round((value / 1e8) * 10) / 10}亿`;
    if (number >= 1e4) return `${Math.round(value / 1e4)}万`;
    return String(Math.round(value));
  }
  if (number >= 1e9) return `${Math.round((value / 1e9) * 10) / 10}B`;
  if (number >= 1e6) return `${Math.round((value / 1e6) * 10) / 10}M`;
  if (number >= 1e3) return `${Math.round(value / 1e3)}K`;
  return String(Math.round(value));
}

export function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function formatValue(value: Value, strings: RendererStrings, locale: Locale): string {
  switch (value.kind) {
    case 'percent':
      return `${Math.round(value.value)}%`;
    case 'tokens':
      return `${compactTokens(value.value, locale)} tok`;
    case 'money':
      return money(value.value);
    case 'count':
      return strings.count[value.unit](String(value.value));
    case 'window':
      return `${strings.windowShort[value.window]} ${Math.round(value.pct)}%`;
    case 'pending':
      return value.total === null ? strings.pending : `${compactTokens(value.total, locale)} tok`;
    case 'text':
      return value.value;
  }
}

export function durationText(target: number, locale: Locale): string {
  const minutes = Math.max(0, Math.ceil((target - Date.now()) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (locale === 'zh') {
    if (days > 0) return `${days}天${hours}小时`;
    if (hours > 0) return `${hours}小时${minutes % 60}分`;
    return `${minutes}分`;
  }
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

export function resetText(target: number, word: ResetWord, strings: RendererStrings, locale: Locale): string {
  const duration = durationText(target, locale);
  return locale === 'zh' ? `${duration}后${strings.reset[word]}` : `${strings.reset[word]} in ${duration}`;
}

export function clock(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = date.getHours();
  const minutes = date.getMinutes();
  return `${hours < 10 ? '0' : ''}${hours}:${minutes < 10 ? '0' : ''}${minutes}`;
}
