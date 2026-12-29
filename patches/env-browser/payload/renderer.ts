interface RendererBridgeLike {
  reportSidePane?(payload: unknown): void;
}

interface RendererApiLike {
  reportSidePane(payload: unknown): void;
  setSidePaneUrls(urls: unknown): void;
}

interface RendererScope {
  zcodeEnvBrowserApp?: RendererBridgeLike;
  __zcodeEnvBrowserRenderer?: RendererApiLike;
}

type UnknownRecord = Record<string, unknown>;

function readRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null;
}

function nonEmptyText(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function sanitizeUrls(raw: unknown): Record<string, string> {
  const urls: Record<string, string> = {};
  const record = readRecord(raw);
  if (!record) return urls;
  for (const [id, value] of Object.entries(record)) {
    const url = nonEmptyText(value);
    if (!id || !url) continue;
    urls[id.slice(0, 256)] = url.slice(0, 4096);
  }
  return urls;
}

/**
 * Side pane tabs only carry `initialUrl` (browser) or `restoreUrl`
 * (browser-use); the live address lives in the host's URL memory keyed by
 * tab id. Merge it into `url` so the standalone browser can actually load
 * the reported session tabs.
 */
function mergeTabUrls(payload: unknown, urls: Record<string, string>): unknown {
  const record = readRecord(payload);
  if (!record) return payload;
  const tabs = Array.isArray(record.tabs) ? record.tabs : [];
  const merged = tabs.map((raw) => {
    const tab = readRecord(raw);
    if (!tab) return raw;
    const id = nonEmptyText(tab.id);
    const url =
      (id ? urls[id] : '') ||
      nonEmptyText(tab.url) ||
      nonEmptyText(tab.initialUrl) ||
      nonEmptyText(tab.restoreUrl);
    if (!url || tab.url === url) return tab;
    return { ...tab, url };
  });
  return { ...record, tabs: merged };
}

/**
 * Renderer-side reporter for the ZCode side pane tabs. Installed once when
 * the renderer bundle is evaluated; forwards changed tab snapshots to the
 * preload bridge exposed in the main window and skips identical payloads.
 */
export default function rendererPayload(_host?: unknown, _data?: unknown): void {
  const scope = globalThis as unknown as RendererScope;
  let lastPayload: unknown = null;
  let lastUrls: Record<string, string> = {};
  let lastSerialized: string | null = null;

  const emit = (): void => {
    if (lastPayload === null) return;
    try {
      const merged = mergeTabUrls(lastPayload, lastUrls);
      const serialized = JSON.stringify(merged);
      if (serialized === lastSerialized) return;
      lastSerialized = serialized;
      const bridge =
        scope.zcodeEnvBrowserApp ??
        (typeof window !== 'undefined' ? (window as unknown as RendererScope).zcodeEnvBrowserApp : undefined);
      bridge?.reportSidePane?.(merged);
    } catch {
      // Reporting is advisory; never break the host renderer.
    }
  };

  scope.__zcodeEnvBrowserRenderer = {
    reportSidePane(payload: unknown): void {
      lastPayload = payload;
      emit();
    },
    setSidePaneUrls(urls: unknown): void {
      lastUrls = sanitizeUrls(urls);
      emit();
    },
  };
}
