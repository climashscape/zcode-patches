import { fail } from '../../src/engine/errors.js';
import { locate } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { HOST, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import { DB_WATCH_SETTINGS } from './settings.js';

/**
 * `refreshSource` as the host bundle defines it: one source, one force flag and
 * (since 4.2.0) an optional completion callback. The lookahead pins the body
 * check so a look-alike function cannot be mistaken for it.
 */
const REFRESH_SOURCE =
  /async function (?<refresh>[\w$]+)\((?<source>[\w$]+),(?<force>[\w$]+)=!1(?:,[\w$]+)?\)\{(?=if\([\w$]+\(\k<source>\),!\k<source>\.taskService\|\|\k<source>\.sourceAvailability!=="online"\)return;)/;

/** `resolveSource({workspacePath: scope.workspacePath, …})`: the live source for one scope. */
const RESOLVE_SOURCE =
  /function (?<resolve>[\w$]+)\((?<scope>[\w$]+)\)\{return [\w$]+\.resolveSource\(\{workspacePath:\k<scope>\.workspacePath,/;

/** The one three-argument wrapper that forwards to `emitWorkspaceTaskListChanged`. */
const NOTIFY =
  /function (?<notify>[\w$]+)\((?<scope>[\w$]+),(?<meta>[\w$]+),(?<reason>[\w$]+)\)\{[\w$]+\.emitWorkspaceTaskListChanged\(\k<scope>,\k<meta>,\k<reason>\)\}/;

/** The task store the host creates for its source manager. */
const TASK_STORE = /let (?<store>[\w$]+)=(?<factory>[\w$]+)\(\{createId:(?<id>[\w$]+)\.createId\}\)/;

/**
 * Automatic refresh after an external program writes the session database.
 * The watcher registers every source the host refreshes, compares the task
 * index and the CLI database by mtime and size, and asks the official source
 * object to re-read; it never opens the database or builds its own list.
 */
export const dbWatch: PatchUnit = {
  id: 'db-watch',
  title: { zh: '外部改库自动刷新', en: 'Refresh after external database changes' },
  description: {
    zh: '外部程序改动 ZCode 的会话数据库后，界面会在几十毫秒内自动重新读取并刷新任务列表，不用重启客户端。',
    en: 'After an external program changes ZCode’s session database, the task list re-reads and refreshes within tens of milliseconds; no restart needed.',
  },
  targets: [HOST],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: DB_WATCH_SETTINGS,
  apply(ctx: PatchContext): void {
    const host = resolveTargets(ctx.archive)[HOST];
    if (!host) return fail('target-missing', 'db-watch needs the host bundle');
    const text = ctx.text(host);

    const refresh = locate(text, REFRESH_SOURCE, 'refreshSource definition', 1)[0]!;
    const resolve = locate(text, RESOLVE_SOURCE, 'resolveSource definition', 1)[0]!;
    const notify = locate(text, NOTIFY, 'task list notification wrapper', 1)[0]!;
    const store = locate(text, TASK_STORE, 'task store creation', 1)[0]!;

    const storeName = store.groups.store!;
    if (!text.includes(`${storeName}.getTasks(`)) {
      return fail('anchor-mismatch', `the resolved task store ${storeName} has no getTasks method`);
    }

    const source = refresh.groups.source!;
    // This body runs inside the closure that owns refreshSource, resolveSource and the
    // task store, so the three names are visible here; the payload at the tail is not.
    ctx.insertAfter(
      host,
      refresh,
      `;try{if(${ctx.flag()}){const __zp=globalThis.__zcodePatchesDbWatch||(globalThis.__zcodePatchesDbWatch={});__zp.refresh=${refresh.groups.refresh};__zp.resolve=${resolve.groups.resolve};__zp.getTasks=()=>${storeName}.getTasks();globalThis.__zcodePatchesDbWatchScope?.(${source}.scope)}}catch(error){}`,
      'publish the source bridge and register the scope',
    );
    // The notification wrapper lives in another closure; it joins the same global object.
    ctx.insertAfter(
      host,
      notify,
      `;try{if(${ctx.flag()})(globalThis.__zcodePatchesDbWatch??={}).notify=${notify.groups.notify}}catch(error){}`,
      'task list notification bridge',
    );
    ctx.appendPayload(host, 'watch');
  },
};
