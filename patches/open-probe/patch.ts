import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { HOST, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

import { OPEN_PROBE_SETTINGS } from './settings.js';

/** Exactly one match: none is a missing anchor, several means the bundle's shape changed. */
function exactlyOne(text: string, pattern: RegExp, label: string): Located {
  const found = locate(text, pattern, label, 'one-or-more');
  if (found.length !== 1) {
    return fail('anchor-count', `anchor ${label} matched ${found.length} times, expected 1`, {
      label,
      count: found.length,
      expected: 1,
    });
  }
  return found[0]!;
}

/** The service logger, defined once at module level: `var st=Ne("zcode-agent-service")`. */
const LOGGER = /(?<![\w$.])(?<logger>[\w$]+)=[\w$]+\("zcode-agent-service"\)/;

/** `syncAccountProviderConfigToClient`: one promise chain per client, reading the account snapshot first. */
const ACCOUNT_SYNC =
  /async function (?<sync>[\w$]+)\((?<params>[\w$]+)\)\{if\(!(?<source>[\w$]+)\)return;let (?<chain>[\w$]+)=\((?<syncs>[\w$]+)\.get\(\k<params>\.client\)\?\?Promise\.resolve\(\)/;

/** The bundler's name tag of `ensureAccountProviderConfigSynced`, the entry point the subscribe path calls. */
const ACCOUNT_ENSURE = /[\w$]+\((?<ensure>[\w$]+),"ensureAccountProviderConfigSynced"\);/;

const ACCOUNT_READ = /\.then\(async\(\)=>\{let (?<snapshot>[\w$]+)=await (?<source>[\w$]+)\.read\(\);/;

/** The provider registry refresh at the end of that chain. */
const ACCOUNT_REFRESH =
  /(?<probe>[\w$]+)\.refreshRegistry&&await \k<probe>\.client\.request\((?<method>[\w$]+)\.providerRefreshRegistry,\{reason:\k<probe>\.reason\},(?<schema>[\w$]+)\)/;

/** Where a conversation subscribe syncs the account config before it asks the CLI for the conversation. */
const SUBSCRIBE_PREP =
  /await (?<ensure>[\w$]+)\(\{client:(?<client>[\w$]+),reason:"conversation_subscribe",workspace:(?<workspace>[\w$]+),refreshRegistry:!0\}\);/;

const SUBSCRIBE_HEAD =
  /async subscribeConversationV4\((?<params>[\w$]+)\)\{let (?<start>[\w$]+)=performance\.now\(\),/;

const SUBSCRIBE_TIMING =
  /(?<timing>[\w$]+)=\{\.\.\.(?<ack>[\w$]+)\.ack\.openTiming\?\k<ack>\.ack\.openTiming:\{\},version:1,hostPrepareMs:(?<host>[\w$]+),/;

/** The end of the openTiming object and the hand-off to the subscription bookkeeping. */
const SUBSCRIBE_RETURN = /,cliRequestMs:(?<cli>[\w$]+)\};return (?<bookkeeping>[\w$]+)\(/;

/** Where the inline guards look for the probe; the payload fills it in at run time. */
const HOOKS = 'globalThis.__zcodePatches?.hooks?.["open-probe"]';

/**
 * Conversation open probe. Writes the open timing breakdown the client only
 * sends to telemetry into the app log, skips provider registry refreshes that
 * just happened, and can start the account config sync after the subscription
 * is acknowledged instead of before it goes out (the previous tool's order).
 */
export const openProbe: PatchUnit = {
  id: 'open-probe',
  title: { zh: '会话打开观测', en: 'Conversation open probe' },
  description: {
    zh: '记录打开会话的耗时分解（账号快照读取、注册表同步、任务提示、目录读取、CLI 请求），并跳过刚做过的注册表刷新。可选择把账号配置同步放到订阅之后，让会话更快打开。',
    en: 'Logs the conversation open breakdown (account snapshot read, registry sync, task hint, directory read, CLI request) and skips registry refreshes that just happened. Optionally starts the account config sync after the subscription, so a conversation opens sooner.',
  },
  targets: [HOST],
  defaultEnabled: true,
  requires: ['runtime'],
  compat: ['4.2.0', '4.2.1'],
  settings: OPEN_PROBE_SETTINGS,
  apply(ctx: PatchContext): void {
    const host = resolveTargets(ctx.archive)[HOST];
    if (!host) return fail('target-missing', 'open-probe needs the host bundle');
    const text = ctx.text(host);
    const logger = exactlyOne(text, LOGGER, 'host service logger').groups.logger!;
    const sync = exactlyOne(text, ACCOUNT_SYNC, 'account sync head');
    const ensureTag = exactlyOne(text, ACCOUNT_ENSURE, 'account sync name tag');
    const read = exactlyOne(text, ACCOUNT_READ, 'account snapshot read');
    if (read.groups.source !== sync.groups.source || read.start < sync.start) {
      return fail('anchor-mismatch', 'the account snapshot read does not belong to the sync chain', {
        syncSource: sync.groups.source,
        readSource: read.groups.source,
      });
    }
    const refresh = exactlyOne(text, ACCOUNT_REFRESH, 'provider registry refresh');
    if (refresh.groups.probe !== sync.groups.params) {
      return fail('anchor-mismatch', 'the registry refresh does not run for the sync parameter', {
        syncParams: sync.groups.params,
        refreshProbe: refresh.groups.probe,
      });
    }
    const prep = exactlyOne(text, SUBSCRIBE_PREP, 'conversation subscribe prep');
    if (prep.groups.ensure !== ensureTag.groups.ensure) {
      return fail('anchor-mismatch', 'the subscribe prep does not call the account sync', {
        tagged: ensureTag.groups.ensure,
        prep: prep.groups.ensure,
      });
    }
    const head = exactlyOne(text, SUBSCRIBE_HEAD, 'subscribeConversationV4 head');
    const timing = exactlyOne(text, SUBSCRIBE_TIMING, 'conversation open timing');
    const done = exactlyOne(text, SUBSCRIBE_RETURN, 'conversation open timing return');
    if (!(head.start < prep.start && prep.end < timing.start && timing.end < done.start)) {
      return fail('anchor-mismatch', 'the subscribe anchors are not in the order the call has them');
    }

    const { snapshot, source } = read.groups;
    ctx.replace(
      host,
      read,
      `.then(async()=>{let __zpReadAt=performance.now(),${snapshot}=await ${source}.read(),__zpReadMs=Math.round(performance.now()-__zpReadAt);${HOOKS}?.read?.(__zpReadMs,${sync.groups.params}.reason);`,
      'account snapshot read timing',
    );

    const { probe, method, schema } = refresh.groups;
    const send = `${probe}.client.request(${method}.providerRefreshRegistry,{reason:${probe}.reason},${schema})`;
    ctx.replace(
      host,
      refresh,
      `${probe}.refreshRegistry&&(await ${HOOKS}?.refresh?.(${probe}.client,()=>${send}))!==!0&&await ${send}`,
      'provider registry refresh dedup',
    );

    const ensure = `()=>${prep.groups.ensure}({client:${prep.groups.client},reason:"conversation_subscribe",workspace:${prep.groups.workspace},refreshRegistry:!0})`;
    ctx.replace(
      host,
      prep,
      `(await ${HOOKS}?.defer?.(${prep.groups.workspace}))!==!0&&${prep.text}`,
      'conversation subscribe prep order',
    );

    const { params } = head.groups;
    ctx.replace(
      host,
      done,
      `,cliRequestMs:${done.groups.cli}};${HOOKS}?.after?.({sessionId:${params}.sessionId,workspacePath:${params}.workspacePath,...${timing.groups.timing}},${params},${ensure});return ${done.groups.bookkeeping}(`,
      'conversation open timing log',
    );

    ctx.appendPayload(host, 'probe', { host: { logger } });
  },
};
