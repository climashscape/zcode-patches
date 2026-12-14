import { localize } from '../../../src/payload-kit/i18n.js';
import { value } from '../../../src/payload-kit/flags.js';

import { WIKI_KEY } from '../keys.js';
import { wikiCandidates } from './expand.js';
import type { Component, Host, Services, WikiTarget } from './types.js';

const MISSING = { zh: '找不到这个文件', en: 'File not found' };

function message(text: { zh: string; en: string }): string {
  return localize(text);
}

/** A link the markdown pipeline produced from `[[note]]`; clicking resolves it through `fileService`. */
export function createWikiLink(host: Host): Component {
  return (props) => {
    const react = host.react;
    const [busy, setBusy] = react.useState(false);
    const [missing, setMissing] = react.useState(false);
    const services: Services | undefined = host.useServices();
    const target = typeof props.target === 'string' ? props.target : '';
    const label = typeof props.alias === 'string' && props.alias ? props.alias : target;
    const className = typeof props.className === 'string' ? props.className : '';
    const workspacePath = typeof props.workspacePath === 'string' ? props.workspacePath : undefined;
    const basePath = typeof props.markdownBasePath === 'string' ? props.markdownBasePath : undefined;

    const open = (path: string): void => {
      setMissing(false);
      const onOpen = props.onOpen;
      if (typeof onOpen === 'function') {
        onOpen({
          type: 'file',
          title: path.split('/').pop() || path,
          path,
          workspacePath: props.workspacePath,
          ...(props.workspaceIdentity ? { workspaceIdentity: props.workspaceIdentity } : {}),
          ...(props.workspaceRemoteSessionId
            ? { workspaceRemoteSessionId: props.workspaceRemoteSessionId }
            : {}),
        });
        return;
      }
      const onOpenFile = props.onOpenFile;
      if (typeof onOpenFile === 'function') {
        onOpenFile({ path, label, pathKind: 'file' });
      }
    };

    const click = (): void => {
      if (busy || !services?.fileService) return;
      if (value(WIKI_KEY, true) === false) return;
      const service = services.fileService;
      setBusy(true);
      setMissing(false);
      void (async () => {
        let opened = false;
        try {
          for (const path of wikiCandidates(target, basePath, workspacePath)) {
            try {
              const stat = await service.stat({ path });
              if (stat && stat.type === 'file') {
                open(path);
                opened = true;
                return;
              }
            } catch {
              // Try the next candidate.
            }
          }
          if (workspacePath && service.searchWorkspaceFiles) {
            try {
              const name = target.split('/').pop() || target;
              const query = name.replace(/\.md$/i, '');
              const want = name.toLowerCase();
              const found = await service.searchWorkspaceFiles({
                rootPath: workspacePath,
                query,
                limit: 20,
              });
              const hit =
                found.find(
                  (entry) =>
                    entry.type === 'file' &&
                    (entry.name?.toLowerCase() === want || entry.name?.toLowerCase() === `${want}.md`),
                ) ??
                found.find(
                  (entry) => entry.type === 'file' && (entry.name?.toLowerCase() ?? '').includes(want),
                );
              if (hit?.path) {
                open(hit.path);
                opened = true;
                return;
              }
            } catch {
              // A failed search falls through to the missing state.
            }
          }
        } finally {
          setBusy(false);
          if (!opened) setMissing(true);
        }
      })();
    };

    return host.jsx.jsx('a', {
      role: 'link',
      tabIndex: 0,
      title: missing ? message(MISSING) : target,
      'aria-disabled': busy || undefined,
      className:
        `${className} cursor-pointer wrap-anywhere font-medium text-icon-blue ` +
        'no-underline decoration-dotted underline-offset-4 hover:underline',
      style: { opacity: busy ? 0.6 : undefined },
      onClick: click,
      onKeyDown: (event: { key?: string; preventDefault?: () => void }) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault?.();
          click();
        }
      },
      children: props.children || label,
    });
  };
}

export type { WikiTarget };
