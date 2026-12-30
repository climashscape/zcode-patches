export interface ValidateSuggestionOptions {
  maxChars: number;
  fallbackPlaceholder?: string;
}

export type SuggestionValidation = { ok: true; value: string } | { ok: false; reason: string };

const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
  ['『', '』'],
  ['《', '》'],
  ['`', '`'],
];

function stripOuterQuotes(value: string): string {
  let current = value;
  for (let round = 0; round < 3; round += 1) {
    const trimmed = current.trim();
    let changed = false;
    for (const [open, close] of QUOTE_PAIRS) {
      if (trimmed.length >= 2 && trimmed.startsWith(open) && trimmed.endsWith(close)) {
        current = trimmed.slice(open.length, trimmed.length - close.length).trim();
        changed = true;
        break;
      }
    }
    if (!changed) return trimmed;
  }
  return current.trim();
}

function looksLikeListOrExplanation(value: string): boolean {
  if (/^(?:[-*•·]\s+|\d+\s*[.、)）]\s*|[（(]\d+[)）]\s*|[a-zA-Z]\s*[.)]\s*)/u.test(value)) {
    return true;
  }
  if (/^#{1,6}\s/.test(value)) return true;
  if (value.includes('```')) return true;
  if (/[:：]\s*\S/u.test(value)) return true;
  if (/^(?:建议|可以|你可以|回复|输出|答案|理由|说明|suggestion|answer|reply)\s*[:：]/iu.test(value)) {
    return true;
  }
  if (/^(?:因为|所以|例如|理由是)/u.test(value)) return true;
  if (/\n\s*(?:[-*•·]|\d+[.、)）]|解释|说明)[\s\S]*$/u.test(value)) return true;
  return false;
}

/** Normalize one model reply; anything not a short single-line sentence is rejected. */
export function validateSuggestion(raw: unknown, options: ValidateSuggestionOptions): SuggestionValidation {
  if (typeof raw !== 'string') return { ok: false, reason: 'not-string' };
  const maxChars = Math.max(1, Math.floor(options.maxChars));
  let value = raw.replace(/^\uFEFF/, '').trim();
  if (!value) return { ok: false, reason: 'empty' };
  value = stripOuterQuotes(value);
  if (!value) return { ok: false, reason: 'empty' };
  if (/[\r\n]/.test(value)) return { ok: false, reason: 'multiline' };
  if (/^(?:none|null|n\/a)$/i.test(value)) return { ok: false, reason: 'none' };
  const length = Array.from(value).length;
  if (length > maxChars) return { ok: false, reason: 'too-long' };
  if (looksLikeListOrExplanation(value)) return { ok: false, reason: 'format' };
  const fallback = (options.fallbackPlaceholder ?? '').trim();
  if (fallback && value.trim() === fallback) return { ok: false, reason: 'equals-placeholder' };
  if (!/[\p{L}\p{N}]/u.test(value)) return { ok: false, reason: 'no-text' };
  return { ok: true, value };
}
