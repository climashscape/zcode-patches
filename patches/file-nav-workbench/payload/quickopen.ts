import { filterFileEntries, pathLeaf, relativePathOf } from '../lib/model.js';
import type { WorkbenchStrings } from '../lib/strings.js';
import type { Element, FilterBackend, HostReact, WorkbenchHost, WorkspaceFileEntry } from './types.js';

export interface QuickOpenCacheEntry {
  workspaceKey: string;
  packed: string;
}

export interface QuickOpenProps {
  strings: WorkbenchStrings;
  workspaceKey: string;
  workspacePath: string;
  recentPaths: readonly string[];
  limit: number;
  cacheRef: { current: QuickOpenCacheEntry | null };
  getService: (workspaceKey: string) => unknown;
  renderFileIcon: (path: string, kind?: 'file' | 'directory') => Element;
  onChoose: (path: string, pin: boolean) => void;
  onClose: () => void;
}

interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  nativeEvent?: { isComposing?: boolean };
  preventDefault(): void;
  stopPropagation(): void;
}

interface MouseEventLike {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

interface ChangeEventLike {
  currentTarget: { value: string };
}

interface QuickItem {
  path: string;
  name: string;
  relativePath: string;
}

export function createQuickOpenModal(
  host: WorkbenchHost,
  React: HostReact,
  renderFileIcon: (path: string, kind?: 'file' | 'directory') => Element,
): (props: QuickOpenProps) => Element {
  const create = (type: unknown, props: Record<string, unknown>, key?: unknown): Element => {
    const runtime = Array.isArray(props.children) ? host.jsx.jsxs : host.jsx.jsx;
    return key === undefined ? runtime(type, props) : runtime(type, props, key);
  };

  return function QuickOpenModal(props: QuickOpenProps): Element {
    const strings = props.strings;
    const [query, setQuery] = React.useState('');
    const [results, setResults] = React.useState<WorkspaceFileEntry[]>([]);
    const [loaded, setLoaded] = React.useState(false);
    const [loadingIndex, setLoadingIndex] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [selected, setSelected] = React.useState(0);
    const backendRef = React.useRef<FilterBackend | null>(null);
    const seqRef = React.useRef(0);
    const inputRef = React.useRef<HTMLInputElement | null>(null);
    const listRef = React.useRef<HTMLElement | null>(null);

    React.useEffect(() => {
      let completed = false;
      const previousFocus =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const backend = host.createFilterBackend();
      backendRef.current = backend;

      const initialize = async (): Promise<void> => {
        try {
          const cache = props.cacheRef.current;
          let packed: string;
          if (cache && cache.workspaceKey === props.workspaceKey) {
            packed = cache.packed;
          } else {
            setLoadingIndex(true);
            let service: unknown;
            for (let attempt = 0; attempt < 100 && !completed; attempt += 1) {
              service = props.getService(props.workspaceKey);
              if (service) break;
              await new Promise<void>((resolve) => setTimeout(resolve, 50));
            }
            if (completed) return;
            if (!service) throw new Error('file service unavailable');
            packed = await host.fetchIndex(service, props.workspacePath);
            if (completed) return;
            props.cacheRef.current = { workspaceKey: props.workspaceKey, packed };
          }
          if (completed) return;
          backend.setPacked(packed, props.workspacePath);
          setLoadingIndex(false);
          setLoaded(true);
        } catch (caught) {
          if (completed) return;
          setLoadingIndex(false);
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      };

      void initialize();
      inputRef.current?.focus();
      return () => {
        completed = true;
        seqRef.current += 1;
        backendRef.current?.dispose();
        backendRef.current = null;
        if (previousFocus?.isConnected) {
          try {
            previousFocus.focus({ preventScroll: true });
          } catch {
            // Focus restoration is best-effort when the previous row unmounted.
          }
        }
      };
    }, [props.workspaceKey, props.workspacePath]);

    React.useEffect(() => {
      if (!loaded) return;
      const backend = backendRef.current;
      if (!backend) return;
      const requestId = seqRef.current + 1;
      seqRef.current = requestId;
      const value = query;
      const requireQuery = value.trim().length > 0;
      void backend
        .filter(value, { limit: 1000, requireQuery })
        .then((entries) => {
          if (requestId !== seqRef.current || entries === null) return;
          setResults(filterFileEntries(entries, props.limit));
          setSelected(0);
        })
        .catch(() => {
          if (requestId === seqRef.current) setError(strings.loadFailed);
        });
    }, [loaded, query, props.limit]);

    const trimmedQuery = query.trim();
    const recentItems: QuickItem[] =
      trimmedQuery.length === 0
        ? props.recentPaths.map((path) => ({
            path,
            name: pathLeaf(path),
            relativePath: relativePathOf(props.workspacePath, path) ?? path,
          }))
        : [];
    const allItems: QuickItem[] = results.map((entry) => ({
      path: entry.path,
      name: entry.name,
      relativePath: entry.relativePath,
    }));
    const flatItems = [...recentItems, ...allItems];

    React.useEffect(() => {
      setSelected((current) => {
        if (flatItems.length === 0) return 0;
        return Math.max(0, Math.min(current, flatItems.length - 1));
      });
    }, [flatItems.length]);

    React.useEffect(() => {
      const list = listRef.current;
      if (!list) return;
      const selectedElement = list.querySelector<HTMLElement>(
        '[data-zp-fnb-quickopen-item][data-selected="true"]',
      );
      selectedElement?.scrollIntoView({ block: 'nearest' });
    }, [selected, query, loaded, results]);

    const onKeyDown = (event: KeyEventLike): void => {
      const composing = event.isComposing === true || event.nativeEvent?.isComposing === true;
      if (composing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
        return;
      }
      if (flatItems.length === 0) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        setSelected((current) => (current + delta + flatItems.length) % flatItems.length);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        const item = flatItems[selected] ?? flatItems[0];
        if (!item) return;
        props.onChoose(item.path, event.ctrlKey || event.metaKey);
      }
    };

    const renderItem = (item: QuickItem, index: number, section: string): Element =>
      create(
        'button',
        {
          type: 'button',
          role: 'option',
          'aria-selected': index === selected,
          'data-zp-fnb-quickopen-item': 'true',
          'data-selected': index === selected ? 'true' : 'false',
          title: item.path,
          onMouseMove: () => {
            if (index !== selected) setSelected(index);
          },
          onClick: (event: MouseEventLike) => {
            props.onChoose(item.path, event.ctrlKey === true || event.metaKey === true);
          },
          children: [
            renderFileIcon(item.path, 'file'),
            create('span', {
              'data-zp-fnb-item-name': 'true',
              children: item.name,
            }),
            create('span', {
              'data-zp-fnb-item-path': 'true',
              children: item.relativePath,
            }),
          ],
        },
        `${section}-${item.path}-${index}`,
      );

    const sectionChildren: Element[] = [];
    if (trimmedQuery.length === 0) {
      if (recentItems.length > 0) {
        sectionChildren.push(
          create('div', {
            'data-zp-fnb-section-label': 'true',
            children: strings.recent,
          }),
        );
        recentItems.forEach((item, index) => {
          sectionChildren.push(renderItem(item, index, 'recent'));
        });
      }
      sectionChildren.push(
        create('div', {
          'data-zp-fnb-section-label': 'true',
          children: strings.allFiles,
        }),
      );
      if (loadingIndex && !loaded) {
        sectionChildren.push(
          create('div', {
            'data-zp-fnb-quickopen-empty': 'true',
            children: strings.loadingFiles,
          }),
        );
      } else if (error) {
        sectionChildren.push(
          create('div', {
            'data-zp-fnb-quickopen-empty': 'true',
            children: `${strings.loadFailed}: ${error}`,
          }),
        );
      } else if (allItems.length === 0) {
        sectionChildren.push(
          create('div', {
            'data-zp-fnb-quickopen-empty': 'true',
            children: strings.noFiles,
          }),
        );
      } else {
        allItems.forEach((item, index) => {
          sectionChildren.push(renderItem(item, recentItems.length + index, 'all'));
        });
      }
    } else {
      sectionChildren.push(
        create('div', {
          'data-zp-fnb-section-label': 'true',
          children: strings.allFiles,
        }),
      );
      if (loadingIndex && !loaded) {
        sectionChildren.push(
          create('div', {
            'data-zp-fnb-quickopen-empty': 'true',
            children: strings.loadingFiles,
          }),
        );
      } else if (error) {
        sectionChildren.push(
          create('div', {
            'data-zp-fnb-quickopen-empty': 'true',
            children: `${strings.loadFailed}: ${error}`,
          }),
        );
      } else if (allItems.length === 0) {
        sectionChildren.push(
          create('div', {
            'data-zp-fnb-quickopen-empty': 'true',
            children: strings.noFiles,
          }),
        );
      } else {
        allItems.forEach((item, index) => {
          sectionChildren.push(renderItem(item, index, 'query'));
        });
      }
    }

    return create('div', {
      'data-zp-fnb-quickopen-backdrop': 'true',
      onKeyDown,
      onClick: (event: MouseEventLike) => {
        if (event.target === event.currentTarget) props.onClose();
      },
      children: create('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': strings.quickOpen,
        'data-zp-fnb-quickopen-dialog': 'true',
        children: [
          create('div', {
            'data-zp-fnb-quickopen-input-wrap': 'true',
            children: create('input', {
              ref: inputRef,
              type: 'text',
              value: query,
              placeholder: strings.quickOpenPlaceholder,
              'aria-label': strings.quickOpenPlaceholder,
              autoComplete: 'off',
              spellCheck: false,
              'data-zp-fnb-search-input': 'true',
              onChange: (event: ChangeEventLike) => setQuery(event.currentTarget.value),
            }),
          }),
          create('div', {
            ref: listRef,
            role: 'listbox',
            'data-zp-fnb-quickopen-list': 'true',
            children: sectionChildren,
          }),
          create('div', {
            'data-zp-fnb-quickopen-footer': 'true',
            children: strings.quickOpenHint,
          }),
        ],
      }),
    });
  };
}
