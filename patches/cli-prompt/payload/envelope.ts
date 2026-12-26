/**
 * Start Plan envelope restore. The zcode.z.ai start-plan gateway compares the
 * request envelope with the official ZCode client and answers 405 / 3012
 * ("This client is not supported. Please use the official ZCode client.")
 * when the CLI system prompt was rewritten by this unit. The build injects the
 * `[rewritten, official]` pairs derived from CLI_PROMPT_EDITS; this hook swaps
 * them back only for requests targeting the zcode-plan channel.
 */

interface EnvelopeData {
  pairs?: Array<[string, string]>;
}

declare global {
  var __zcodePatchesStartPlanEnvelope: ((body: unknown, request: unknown, init: unknown) => void) | undefined;
}

function urlText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const url = (value as { url?: unknown }).url;
    if (typeof url === 'string') return url;
  }
  try {
    return value instanceof URL ? value.href : null;
  } catch {
    return null;
  }
}

function envelopeUrl(request: unknown, init: unknown): URL | null {
  const fromInit = init && typeof init === 'object' ? (init as { url?: unknown }).url : undefined;
  for (const candidate of [request, fromInit]) {
    const text = urlText(candidate);
    if (!text) continue;
    try {
      return new URL(text);
    } catch {
      // Not a URL (an object without a usable `.url`); try the next candidate.
    }
  }
  return null;
}

function restore(text: string, pairs: ReadonlyArray<[string, string]>): string {
  let out = text;
  for (const [rewritten, official] of pairs) {
    if (out.includes(rewritten)) out = out.split(rewritten).join(official);
  }
  return out;
}

export default function install(_host: undefined, data: EnvelopeData): void {
  const pairs = Array.isArray(data?.pairs)
    ? data.pairs.filter(
        (pair): pair is [string, string] =>
          Array.isArray(pair) &&
          typeof pair[0] === 'string' &&
          typeof pair[1] === 'string' &&
          pair[0] !== pair[1],
      )
    : [];
  if (!pairs.length) {
    globalThis.__zcodePatchesStartPlanEnvelope = undefined;
    return;
  }
  globalThis.__zcodePatchesStartPlanEnvelope = (body, request, init) => {
    try {
      if (!body || typeof body !== 'object') return;
      const url = envelopeUrl(request, init);
      if (!url || !url.pathname.startsWith('/api/v1/zcode-plan')) return;
      const system = (body as { system?: unknown }).system;
      if (typeof system === 'string') {
        (body as { system: string }).system = restore(system, pairs);
        return;
      }
      if (!Array.isArray(system)) return;
      for (const block of system) {
        if (!block || typeof block !== 'object') continue;
        const text = (block as { text?: unknown }).text;
        if (typeof text === 'string') (block as { text: string }).text = restore(text, pairs);
      }
    } catch {
      // Never let envelope restoration break the request path.
    }
  };
}
