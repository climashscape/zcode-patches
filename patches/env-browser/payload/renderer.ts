interface RendererBridgeLike {
  reportSidePane?(payload: unknown): void;
}

interface RendererScope {
  zcodeEnvBrowserApp?: RendererBridgeLike;
  __zcodeEnvBrowserRenderer?: { reportSidePane(payload: unknown): void };
}

/**
 * Renderer-side reporter for the ZCode side pane tabs. Installed once when
 * the renderer bundle is evaluated; forwards changed tab snapshots to the
 * preload bridge exposed in the main window and skips identical payloads.
 */
export default function rendererPayload(_host?: unknown, _data?: unknown): void {
  const scope = globalThis as unknown as RendererScope;
  let lastSerialized: string | null = null;
  scope.__zcodeEnvBrowserRenderer = {
    reportSidePane(payload: unknown): void {
      try {
        const serialized = JSON.stringify(payload);
        if (serialized === lastSerialized) return;
        lastSerialized = serialized;
        const bridge =
          scope.zcodeEnvBrowserApp ??
          (typeof window !== 'undefined'
            ? (window as unknown as RendererScope).zcodeEnvBrowserApp
            : undefined);
        bridge?.reportSidePane?.(payload);
      } catch {
        // Reporting is advisory; never break the host renderer.
      }
    },
  };
}
