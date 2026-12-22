import { languageLabelForPath, pathLeaf } from '../lib/model.js';
import { localizedLanguage, type WorkbenchStrings } from '../lib/strings.js';
import type { Element, HostReact, WorkbenchHost } from './types.js';

export interface ViewKit {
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

export function createViewKit(host: WorkbenchHost, _React: HostReact): ViewKit {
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
    canReveal: boolean;
    onReveal: () => void;
    onCollapseAll: () => void;
  }): Element => {
    const strings = props.strings;
    return create('div', {
      'data-zp-fnb-header-actions': 'true',
      children: [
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
