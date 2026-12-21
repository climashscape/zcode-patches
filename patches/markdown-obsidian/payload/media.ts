import { value } from '../../../src/payload-kit/flags.js';
import { localize } from '../../../src/payload-kit/i18n.js';

import { MEDIA_KEY } from '../keys.js';
import { candidates, isLocal, kindOf, textOf } from './expand.js';
import type { Component, Host, Services } from './types.js';

const LOADING = { zh: '加载中…', en: 'Loading…' };
const UNAVAILABLE = { zh: '无法预览该媒体', en: 'This media cannot be previewed' };

const BOX_CLASS =
  'my-4 flex min-h-32 w-full items-center justify-center rounded-xl border border-border bg-surface px-3 py-2 text-center text-ui-base text-foreground-subtle';

function message(text: { zh: string; en: string }): string {
  return localize(text);
}

function bytesFromBase64(source: unknown): Uint8Array<ArrayBuffer> {
  const text = atob(textOf(source));
  const bytes = new Uint8Array(new ArrayBuffer(text.length));
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
  return bytes;
}

/**
 * Resolve a local media path against `fileService.stat`. The hook is called
 * before any early return so the component keeps a stable hook order.
 */
function useResolvedPath(
  host: Host,
  source: string,
  workspacePath: string | undefined,
  basePath: string | undefined,
): [string | null, boolean] {
  const react = host.react;
  const list = react.useMemo(
    () => candidates(source, workspacePath, basePath),
    [source, workspacePath, basePath],
  );
  const key = react.useMemo(() => list.join('\n'), [list]);
  const [resolved, setResolved] = react.useState<string | null>(null);
  const [missing, setMissing] = react.useState(false);
  const services: Services | undefined = host.useServices();
  react.useEffect(() => {
    let stopped = false;
    setResolved(null);
    setMissing(false);
    const service = services?.fileService;
    if (!list.length || !service) {
      setMissing(true);
      return () => {
        stopped = true;
      };
    }
    void (async () => {
      for (const path of list) {
        if (stopped) return;
        try {
          const stat = await service.stat({ path });
          if (stopped) return;
          if (stat && stat.type === 'file') {
            setResolved(path);
            return;
          }
        } catch {
          // A path that cannot be read is not a candidate; keep looking.
        }
      }
      if (!stopped) setMissing(true);
    })();
    return () => {
      stopped = true;
    };
  }, [key, services]);
  return [resolved, missing];
}

function box(host: Host, state: 'error' | 'loading', text: string): unknown {
  return host.jsx.jsx('span', {
    className: BOX_CLASS,
    'data-zp-md-media-state': state,
    role: state === 'error' ? 'img' : 'status',
    children: text,
  });
}

/** Local video and audio go through the app's media preview service, not base64 data URLs. */
function player(host: Host): Component {
  return (props) => {
    const react = host.react;
    const path = typeof props.path === 'string' ? props.path : '';
    const kind = props.kind === 'video' ? 'video' : 'audio';
    const alt = typeof props.alt === 'string' ? props.alt : undefined;
    const [url, setUrl] = react.useState<string | null>(null);
    const [failed, setFailed] = react.useState(false);
    const services: Services | undefined = host.useServices();
    react.useEffect(() => {
      let stopped = false;
      let previewId: string | undefined;
      let objectUrl: string | undefined;
      setUrl(null);
      setFailed(false);
      const service = services?.mediaPreviewService;
      if (!service) {
        setFailed(true);
        return () => {
          stopped = true;
        };
      }
      service
        .prepare({ path, expectedKind: kind })
        .then((result) => {
          if (stopped) {
            if (result?.previewId && service.release) void service.release({ previewId: result.previewId });
            return;
          }
          if (result?.previewId) previewId = result.previewId;
          if (typeof result?.url === 'string') {
            setUrl(result.url);
            return;
          }
          try {
            const bytes = bytesFromBase64(result?.dataBase64);
            objectUrl = URL.createObjectURL(new Blob([bytes], { type: result?.mediaType }));
            setUrl(objectUrl);
          } catch {
            setFailed(true);
          }
        })
        .catch(() => {
          if (!stopped) setFailed(true);
        });
      return () => {
        stopped = true;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        if (previewId && service.release) void service.release({ previewId });
      };
    }, [path, kind, services]);
    if (failed || !url)
      return box(host, failed ? 'error' : 'loading', message(failed ? UNAVAILABLE : LOADING));
    const video = kind === 'video';
    return host.jsx.jsx('span', {
      className: 'my-4 flex w-full justify-center',
      'data-zp-md-media': kind,
      children: host.jsx.jsx(video ? 'video' : 'audio', {
        controls: true,
        playsInline: video || undefined,
        preload: 'metadata',
        src: url,
        'aria-label': alt,
        className: video
          ? 'max-h-90 max-w-full rounded-xl border border-border bg-background'
          : 'w-full max-w-2xl',
      }),
    });
  };
}

/** Shield/badge-like remote images stay inline at natural size instead of becoming thumbnails. */
function isBadgeSource(source: string): boolean {
  if (!/^https?:\/\//i.test(source)) return false;
  if (
    /^https?:\/\/(?:img\.shields\.io|shields\.io|badgen\.net|flat\.badge\.fury\.io|codecov\.io|coveralls\.io|travis-ci\.(?:org|com)|circleci\.com)\//i.test(
      source,
    )
  ) {
    return true;
  }
  return /\/badge\.svg(?:[?#]|$)/i.test(source);
}

/**
 * Replacement for the official MarkdownImage mapping. Remote images stay on
 * the official component; local media is stat-resolved first and video/audio
 * is handed to the player.
 */
export function createMedia(host: Host): Component {
  const Player = player(host);
  return (props) => {
    const src = typeof props.src === 'string' ? props.src : '';
    const workspacePath = typeof props.workspacePath === 'string' ? props.workspacePath : undefined;
    const basePath = typeof props.markdownBasePath === 'string' ? props.markdownBasePath : undefined;
    const local = isLocal(src);
    const enabled = value(MEDIA_KEY, true) !== false;
    const [resolved, missing] = useResolvedPath(host, local && enabled ? src : '', workspacePath, basePath);
    const kind = kindOf(src);
    if (!local && isBadgeSource(src)) {
      return host.jsx.jsx('img', {
        src,
        alt: textOf(props.alt),
        title: typeof props.title === 'string' ? props.title : undefined,
        draggable: false,
        loading: 'lazy',
        'data-zp-md-badge': 'true',
        style: {
          display: 'inline-block',
          height: 'auto',
          maxWidth: '100%',
          verticalAlign: 'middle',
        },
      });
    }
    if (!local || !enabled) return host.jsx.jsx(host.markdownImage, props);
    if (missing) {
      if (!kind) return host.jsx.jsx(host.markdownImage, props);
      return box(host, 'error', message(UNAVAILABLE));
    }
    if (!resolved) return box(host, 'loading', message(LOADING));
    if (kind) return host.jsx.jsx(Player, { path: resolved, kind, alt: props.alt });
    return host.jsx.jsx(host.markdownImage, {
      ...props,
      src: resolved,
      workspacePath: undefined,
      workspaceHomePath: undefined,
      markdownBasePath: undefined,
    });
  };
}
