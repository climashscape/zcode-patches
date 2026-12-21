import { languageLabelForPath, pathLeaf } from '../lib/model.js';
import { localizedLanguage, type WorkbenchStrings } from '../lib/strings.js';
import type { Element, HostReact, WorkbenchHost } from './types.js';

export interface ViewKit {
  BackIcon: unknown;
  ForwardIcon: unknown;
  HistoryIcon: unknown;
  RevealIcon: unknown;
  CollapseAllIcon: unknown;
  PinIcon: unknown;
  CloseIcon: unknown;
  HeaderNav: unknown;
  TabBar: unknown;
  StatusBar: unknown;
  renderFileIcon: (path: string, kind?: 'file' | 'directory') => Element;
}

interface IconProps {
  className?: string;
}

interface KeyEventLike {
  key: string;
  target?: EventTarget | null;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  nativeEvent?: { isComposing?: boolean };
  preventDefault(): void;
  stopPropagation(): void;
}

interface MouseEventLike {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  button?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export function createViewKit(host: WorkbenchHost, React: HostReact): ViewKit {
  const create = (type: unknown, props: Record<string, unknown>, key?: unknown): Element => {
    const runtime = Array.isArray(props.children) ? host.jsx.jsxs : host.jsx.jsx;
    return key === undefined ? runtime(type, props) : runtime(type, props, key);
  };

  const makeIcon = (paths: readonly string[]): unknown => {
    return function WorkbenchIcon(props: IconProps): Element {
      return create('svg', {
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: props.className ?? 'size-4',
        'aria-hidden': 'true',
        children: paths.map((d, index) => create('path', { d }, `p${index}`)),
      });
    };
  };

  const BackIcon = makeIcon(['M19 12H5', 'm12 19-7-7 7-7']);
  const ForwardIcon = makeIcon(['M5 12h14', 'm12 5 7 7-7 7']);
  const HistoryIcon = makeIcon(['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5', 'M12 7v5l3 2']);
  const RevealIcon = makeIcon([
    'M12 2v4',
    'M12 18v4',
    'M2 12h4',
    'M18 12h4',
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  ]);
  const CollapseAllIcon = makeIcon(['m7 20 5-5 5 5', 'm7 4 5 5 5-5']);
  const PinIcon = makeIcon(['M12 17v5', 'M9 3h6l1 7 3 3H5l3-3 1-7Z']);
  const CloseIcon = makeIcon(['M18 6 6 18', 'm6 6 12 12']);

  const renderFileIcon = (path: string, kind: 'file' | 'directory' = 'file'): Element => {
    const descriptor = host.resolveFileDisplayDescriptor(
      path,
      kind === 'directory' ? { kind: 'directory' } : undefined,
    );
    return create(host.FileDisplayIcon, {
      src: descriptor.fileIconSrc,
      className: 'shrink-0 size-4',
    });
  };

  const renderButton = (options: {
    label: string;
    icon: unknown;
    onClick: (event: MouseEventLike) => void;
    small?: boolean;
    disabled?: boolean;
    className?: string;
    data?: Record<string, string>;
    key?: unknown;
  }): Element => {
    const props: Record<string, unknown> = {
      type: 'button',
      variant: 'ghost',
      size: options.small ? 'icon-sm' : 'icon-md',
      className: `text-foreground-subtle hover:bg-hover hover:text-foreground${
        options.className ? ` ${options.className}` : ''
      }`,
      title: options.label,
      'aria-label': options.label,
      disabled: options.disabled === true,
      onClick: options.onClick,
      children: create(options.icon, { className: 'size-4' }),
    };
    if (options.data) Object.assign(props, options.data);
    return create(host.Button, props, options.key);
  };

  const HeaderNav = (props: {
    strings: WorkbenchStrings;
    history: readonly string[];
    historyIndex: number;
    canBack: boolean;
    canForward: boolean;
    canReveal: boolean;
    onBack: () => void;
    onForward: () => void;
    onJumpHistory: (index: number) => void;
    onReveal: () => void;
    onCollapseAll: () => void;
  }): Element => {
    const [open, setOpen] = React.useState(false);
    const [position, setPosition] = React.useState({ left: 16, top: 48 });
    const wrapRef = React.useRef<HTMLElement | null>(null);
    const popoverRef = React.useRef<HTMLElement | null>(null);
    const strings = props.strings;

    const updatePosition = (): void => {
      const rect = wrapRef.current?.getBoundingClientRect();
      const width = 320;
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
      const rawLeft = rect ? rect.left : 16;
      const left = Math.max(8, Math.min(rawLeft, Math.max(8, viewportWidth - width - 8)));
      const rawTop = rect ? rect.bottom + 4 : 48;
      const top = Math.min(rawTop, Math.max(8, viewportHeight - 160));
      setPosition({ left, top });
    };

    React.useEffect(() => {
      if (!open) return undefined;
      const onDocumentPointerDown = (event: Event): void => {
        const target = event.target;
        if (!(target instanceof Node)) return;
        if (wrapRef.current?.contains(target)) return;
        if (popoverRef.current?.contains(target)) return;
        setOpen(false);
      };
      const onDocumentKeyDown = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      };
      const onWindowResize = (): void => updatePosition();
      document.addEventListener('pointerdown', onDocumentPointerDown, true);
      document.addEventListener('keydown', onDocumentKeyDown, true);
      window.addEventListener('resize', onWindowResize);
      return () => {
        document.removeEventListener('pointerdown', onDocumentPointerDown, true);
        document.removeEventListener('keydown', onDocumentKeyDown, true);
        window.removeEventListener('resize', onWindowResize);
      };
    }, [open]);

    const togglePopover = (): void => {
      if (!open) updatePosition();
      setOpen(!open);
    };

    const historyItems: Element[] = [];
    for (let index = props.history.length - 1; index >= 0; index -= 1) {
      const path = props.history[index]!;
      const current = index === props.historyIndex;
      historyItems.push(
        create(
          'button',
          {
            type: 'button',
            'data-zp-fnb-history-item': 'true',
            'data-current': current ? 'true' : undefined,
            title: path,
            onClick: () => {
              props.onJumpHistory(index);
              setOpen(false);
            },
            children: [
              renderFileIcon(path, 'file'),
              create('span', {
                'data-zp-fnb-item-name': 'true',
                children: pathLeaf(path),
              }),
              create('span', {
                'data-zp-fnb-item-path': 'true',
                children: path,
              }),
            ],
          },
          `${path}-${index}`,
        ),
      );
    }

    const historyPopover = open
      ? create('div', {
          ref: popoverRef,
          'data-zp-fnb-history-popover': 'true',
          style: { left: `${position.left}px`, top: `${position.top}px` },
          children: [
            create('div', {
              'data-zp-fnb-history-title': 'true',
              children: strings.historyCount(props.history.length),
            }),
            ...(historyItems.length > 0
              ? historyItems
              : [
                  create('div', {
                    'data-zp-fnb-quickopen-empty': 'true',
                    children: strings.historyEmpty,
                  }),
                ]),
          ],
        })
      : null;

    const historyControl = create('span', {
      ref: wrapRef,
      'data-zp-fnb-history-wrap': 'true',
      children: [
        renderButton({
          label: strings.historyCount(props.history.length),
          icon: HistoryIcon,
          onClick: togglePopover,
          className: 'relative',
        }),
        props.history.length > 0
          ? create('span', {
              'data-zp-fnb-history-badge': 'true',
              children: String(props.history.length),
            })
          : null,
        historyPopover,
      ],
    });

    return create('div', {
      'data-zp-fnb-header-actions': 'true',
      children: [
        renderButton({
          label: strings.back,
          icon: BackIcon,
          onClick: props.onBack,
          disabled: !props.canBack,
        }),
        renderButton({
          label: strings.forward,
          icon: ForwardIcon,
          onClick: props.onForward,
          disabled: !props.canForward,
        }),
        historyControl,
        renderButton({
          label: strings.reveal,
          icon: RevealIcon,
          onClick: props.onReveal,
          disabled: !props.canReveal,
          data: { 'data-zp-fnb-reveal-action': 'true' },
        }),
        renderButton({
          label: strings.collapseAll,
          icon: CollapseAllIcon,
          onClick: props.onCollapseAll,
          data: { 'data-zp-fnb-collapse-all': 'true' },
        }),
      ],
    });
  };

  const TabBar = (props: {
    strings: WorkbenchStrings;
    tabs: readonly { path: string; pinned: boolean }[];
    activePath: string | null;
    onSelect: (path: string) => void;
    onClose: (path: string) => void;
    onTogglePin: (path: string) => void;
  }): Element => {
    const strings = props.strings;
    const tabElements = props.tabs.map((tab) => {
      const active = props.activePath !== null && tab.path === props.activePath;
      const preview = !tab.pinned;
      const title = pathLeaf(tab.path);
      const onKeyDown = (event: KeyEventLike): void => {
        if (event.target instanceof HTMLElement && event.target.closest('button')) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        props.onSelect(tab.path);
      };
      const onAuxClick = (event: MouseEventLike): void => {
        if (event.button !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose(tab.path);
      };
      return create(
        'div',
        {
          role: 'tab',
          'aria-selected': active,
          tabIndex: active ? 0 : -1,
          title: tab.path,
          'data-zp-fnb-tab': 'true',
          'data-active': active ? 'true' : 'false',
          'data-pinned': tab.pinned ? 'true' : 'false',
          'data-preview': preview ? 'true' : 'false',
          onClick: (event: MouseEventLike) => {
            if (event.button === 1) {
              event.preventDefault();
              return;
            }
            props.onSelect(tab.path);
          },
          onKeyDown,
          onAuxClick,
          children: [
            renderFileIcon(tab.path, 'file'),
            create('span', {
              'data-zp-fnb-tab-title': 'true',
              children: title,
            }),
            renderButton({
              label: tab.pinned ? strings.unpin : strings.pin,
              icon: PinIcon,
              small: true,
              className: 'zp-fnb-pin-button',
              data: { 'data-zp-fnb-pin-button': 'true' },
              onClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                props.onTogglePin(tab.path);
              },
            }),
            renderButton({
              label: strings.closeTab,
              icon: CloseIcon,
              small: true,
              className: 'zp-fnb-tab-button',
              data: { 'data-zp-fnb-tab-button': 'true' },
              onClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                props.onClose(tab.path);
              },
            }),
          ],
        },
        tab.path,
      );
    });

    return create('div', {
      role: 'tablist',
      'aria-label': strings.openFiles,
      'data-zp-fnb-tabs': 'true',
      children: tabElements,
    });
  };

  const StatusBar = (props: {
    strings: WorkbenchStrings;
    source: { path?: string } | null;
  }): Element | null => {
    const path = props.source?.path;
    if (!path) return null;
    const strings = props.strings;
    const language = localizedLanguage(languageLabelForPath(path), strings);
    return create('div', {
      'data-zp-fnb-status': 'true',
      title: path,
      children: [
        renderFileIcon(path, 'file'),
        create('span', {
          'data-zp-fnb-status-name': 'true',
          children: pathLeaf(path),
        }),
        create('span', { 'data-zp-fnb-status-spacer': 'true' }),
        create('span', {
          'data-zp-fnb-status-part': 'true',
          'data-kind': 'language',
          children: language,
        }),
        create('span', {
          'data-zp-fnb-status-part': 'true',
          'data-kind': 'readonly',
          children: strings.readOnly,
        }),
      ],
    });
  };

  return {
    BackIcon,
    ForwardIcon,
    HistoryIcon,
    RevealIcon,
    CollapseAllIcon,
    PinIcon,
    CloseIcon,
    HeaderNav,
    TabBar,
    StatusBar,
    renderFileIcon,
  };
}
