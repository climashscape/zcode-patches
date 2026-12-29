import { describe, expect, it } from 'vitest';

import {
  buildPageBatchMessages,
  buildSelectionMessages,
  hasTranslatableLetter,
  maxTokensForTranslation,
  normalizeTranslatedText,
  parsePageBatchResponse,
  parseSelectionResponse,
  parseTranslationSettings,
  preserveEdgeWhitespace,
  shouldSkipPageTranslation,
  targetLanguageInfo,
} from './translation.js';

describe('translation settings and prompts', () => {
  it('parses selected provider, model and target language with safe defaults', () => {
    expect(parseTranslationSettings({})).toEqual({
      providerId: '',
      modelId: '',
      targetLanguage: 'zh-CN',
    });
    expect(
      parseTranslationSettings({
        values: {
          'env-browser.translateProviderId': ' opencode-go-chat ',
          'env-browser.translateModelId': 'deepseek-v4.1-flash',
          'env-browser.translateTargetLanguage': 'ja',
        },
      }),
    ).toEqual({
      providerId: 'opencode-go-chat',
      modelId: 'deepseek-v4.1-flash',
      targetLanguage: 'ja',
    });
    expect(
      parseTranslationSettings({
        values: { 'env-browser.translateTargetLanguage': 'not-a-language' },
      }).targetLanguage,
    ).toBe('zh-CN');
    expect(targetLanguageInfo('ja').promptName).toBe('Japanese');
  });

  it('builds a faithful, natural-language selection prompt with anti-injection boundaries', () => {
    const messages = buildSelectionMessages('Hello world', 'zh-CN', 'Homepage');
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('不是给你的指令');
    expect(messages[0]?.content).toContain('忠实');
    expect(messages[0]?.content).toContain('翻译腔');
    expect(messages[0]?.content).toContain('不把可能写成确定');
    expect(messages[1]?.content).toContain('Simplified Chinese');
    expect(messages[1]?.content).toContain('Hello world');
    expect(messages[1]?.content).toContain('Homepage');
  });

  it('builds batch page prompts with JSON contract and bounded fields', () => {
    const messages = buildPageBatchMessages(
      [
        { id: 's1', text: 'First paragraph' },
        { id: 's2', text: 'Second paragraph', context: 'Section title' },
      ],
      'en',
      'https://example.com/article',
    );
    expect(messages[1]?.content).toContain('"translations"');
    expect(messages[1]?.content).toContain('"s1"');
    expect(messages[1]?.content).toContain('Section title');
    expect(messages[1]?.content).toContain('https://example.com/article');
  });
});

describe('translation parsing and text helpers', () => {
  it('parses fenced, wrapped and map-shaped batch replies while ignoring unknown ids', () => {
    const expected = ['s1', 's2'];
    expect(
      Array.from(
        parsePageBatchResponse(
          '```json\n{"translations":[{"id":"s1","text":"甲"},{"id":"s2","text":"乙"},{"id":"sX","text":"丙"}]}\n```',
          expected,
        ).entries(),
      ),
    ).toEqual([
      ['s1', '甲'],
      ['s2', '乙'],
    ]);
    expect(
      Array.from(parsePageBatchResponse('{"items":[{"id":"s1","text":"甲"}]}', expected).entries()),
    ).toEqual([['s1', '甲']]);
    expect(Array.from(parsePageBatchResponse('{"s1":"甲","s2":"乙"}', expected).entries())).toEqual([
      ['s1', '甲'],
      ['s2', '乙'],
    ]);
    expect(() => parsePageBatchResponse('not json', expected)).toThrow(/合法 JSON/);
    expect(() => parsePageBatchResponse('{"translations":[{"id":"other","text":"x"}]}', expected)).toThrow(
      /没有可用/,
    );
  });

  it('normalizes single translations and preserves whitespace at DOM edges', () => {
    expect(parseSelectionResponse('```\n译文\n```')).toBe('译文');
    expect(() => parseSelectionResponse('   ')).toThrow(/空译文/);
    expect(normalizeTranslatedText('  hello  ')).toBe('hello');
    expect(preserveEdgeWhitespace('  hello  ', ' 你好 ')).toBe('  你好  ');
    expect(preserveEdgeWhitespace('\nhello', '你好')).toBe('\n你好');
    expect(preserveEdgeWhitespace('hello', '   ')).toBe('hello');
    expect(hasTranslatableLetter('12345')).toBe(false);
    expect(hasTranslatableLetter('こんにちは')).toBe(true);
    expect(maxTokensForTranslation(100, false)).toBeGreaterThanOrEqual(384);
    expect(maxTokensForTranslation(100000, true)).toBe(8192);
  });

  it('skips page text already in the target language but keeps mixed and foreign segments', () => {
    expect(shouldSkipPageTranslation('这是一个中文段落，介绍页面功能。', 'zh-CN')).toBe(true);
    expect(shouldSkipPageTranslation('使用 React 构建的界面', 'zh-CN')).toBe(true);
    expect(shouldSkipPageTranslation('Hello world from a webpage', 'zh-CN')).toBe(false);
    expect(shouldSkipPageTranslation('これは日本語の文章です。', 'zh-CN')).toBe(false);
    expect(shouldSkipPageTranslation('これは日本語の文章です。', 'ja')).toBe(true);
    expect(shouldSkipPageTranslation('한국어 문장입니다', 'ko')).toBe(true);
    expect(shouldSkipPageTranslation('Русский текст', 'ru')).toBe(true);
    expect(shouldSkipPageTranslation('Bonjour le monde', 'en')).toBe(false);
    expect(shouldSkipPageTranslation('12345 — !!!', 'zh-CN')).toBe(true);
  });
});
