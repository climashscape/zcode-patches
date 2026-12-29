import { locate, type Located } from '../../src/engine/locate.js';
import { CLI, CLI_ENTRY, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'queue-send-now-steer';

const HANDLER_ANCHOR =
  'if(o.app.runtime.getPendingInputEditLock?.(n.queueItemId))throw new J$(n.queueItemId);if(a&&k("idle-only"),!await o.app.reserveQueueItem(n.queueItemId,i,l))';

const STEER_GUARD =
  'if(!n.steerable)return await this.rejectTurnSteer("turn_not_steerable",{activeTurn:n,expectedTurnId:t.expectedTurnId,inputPreview:i,inputSize:o,traceContext:t.traceContext});';

const PUSH_ANCHOR =
  'n.pendingInputs.push(k),Phi(t)&&this.workflowBlockedReminder?.userSpoke();let T=n.pendingInputs.length,E=_f(He.TurnSteerQueued,';

const INSERTED_BRANCH =
  'if(!a&&globalThis.__zcodePatchesQueueSendNowSteer?.enabled?.()===!0&&b.kind==="sendText"&&b.highspeed===void 0&&!$y(b.modelSelection?.providerId)&&o.app.runtime.getActiveTurnInfo?.()){' +
  'if(!await o.app.reserveQueueItem(n.queueItemId,i,l))throw new XGe(n.queueItemId);' +
  'p=!0;' +
  'let __zpIntent=z8t(b,b.text);' +
  '__zpIntent.requestedDelivery="guide";' +
  'delete __zpIntent.admittedDelivery;' +
  'delete __zpIntent.fallbackReasonCode;' +
  'let __zpSteer=await o.app.steerTurn(b.text,{delivery:"guide",inputId:b.sourceCommandId,intent:__zpIntent,...(b.attachments?.length?{attachments:b.attachments}:{}),...(b.toolDisallowlist?{toolDisallowlist:b.toolDisallowlist}:{})});' +
  'if(__zpSteer&&__zpSteer.kind==="queued")return;' +
  'p=!1,await o.app.releaseQueueItemReservation(n.queueItemId,i,l)}';

const STEER_GUARD_NEW =
  'if(!n.steerable&&!(globalThis.__zcodePatchesQueueSendNowSteer?.enabled?.()===!0&&(t.pendingInputId??t.intent?.queueItemId)!==void 0&&n.pendingInputs.some(__zp=>__zp.id===(t.pendingInputId??t.intent?.queueItemId))))return await this.rejectTurnSteer("turn_not_steerable",{activeTurn:n,expectedTurnId:t.expectedTurnId,inputPreview:i,inputSize:o,traceContext:t.traceContext});';

const PUSH_REPLACEMENT =
  '{let __zpOld=globalThis.__zcodePatchesQueueSendNowSteer?.enabled?.()===!0?n.pendingInputs.find(__zp=>__zp.id===k.id):void 0;' +
  'if(__zpOld){let __zpIdx=n.pendingInputs.indexOf(__zpOld);if(b)b.queuePosition=__zpIdx;' +
  '__zpOld.input=k.input;__zpOld.queryId=k.queryId;__zpOld.delivery=k.delivery;__zpOld.intent=k.intent;__zpOld.traceId=k.traceId;__zpOld.turnId=k.turnId;' +
  'if(k.commandKind)__zpOld.commandKind=k.commandKind;if(k.source)__zpOld.source=k.source;if(k.inputPresentation)__zpOld.inputPresentation=k.inputPresentation;if(k.attachments)__zpOld.attachments=k.attachments;if(k.automationId)__zpOld.automationId=k.automationId;if(k.toolDisallowlist)__zpOld.toolDisallowlist=k.toolDisallowlist;' +
  'k=__zpOld}else n.pendingInputs.push(k)}Phi(t)&&this.workflowBlockedReminder?.userSpoke();let T=n.pendingInputs.length,E=_f(He.TurnSteerQueued,';

function replaceLiteral(ctx: PatchContext, old: string, next: string, label: string): void {
  const located = locate(ctx.text(CLI_ENTRY), new RegExp(escapeRegExp(old)), label, 1)[0] as Located;
  ctx.replace(CLI_ENTRY, located, next, label);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Queue mode's "send now" action preempts the active turn: it stops the
 * running execution and starts the queued item as a new turn. With this unit
 * enabled, pressing "send now" on a queue item instead converts that item in
 * place into a guide (steer) pending input for the active turn, carrying any
 * attachment refs; the CLI's normal guide drain then injects it after the
 * next tool call without interrupting the turn. goal/compact items, highspeed
 * items and idle queues keep the official promotion path.
 */
export const queueSendNowSteer: PatchUnit = {
  id: ID,
  title: { zh: '队列立即改为引导', en: 'Queue send-now as steer' },
  description: {
    zh: 'CLI 补丁：点击队列项的「立即」时，把文本项（含带图片等附件的消息）原地变成当前轮的引导（steer）输入，保留附件引用，在下一轮工具调用后生效，不再强停当前轮；goal/compact、加速项与无运行中轮时保持官方提升行为。默认关闭，实验性。',
    en: 'CLI patch: clicking a queue item send-now converts a text item (including messages with image or file attachments) in place into a guide steer input for the active turn, keeping its attachment refs, delivered after the next tool call without stopping the turn; goal/compact items, highspeed items and idle queues keep the official promotion path. Off by default, experimental.',
  },
  targets: [CLI],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.3'],
  apply(ctx: PatchContext): void {
    replaceLiteral(
      ctx,
      HANDLER_ANCHOR,
      HANDLER_ANCHOR.replace(
        'if(a&&k("idle-only"),!await o.app.reserveQueueItem(n.queueItemId,i,l))',
        `${INSERTED_BRANCH}if(a&&k("idle-only"),!await o.app.reserveQueueItem(n.queueItemId,i,l))`,
      ),
      'sendQueuedNow steer branch',
    );
    replaceLiteral(ctx, STEER_GUARD, STEER_GUARD_NEW, 'steerTurn allows converting queued input');
    replaceLiteral(ctx, PUSH_ANCHOR, PUSH_REPLACEMENT, 'steerTurn updates pending input in place');
    // The CLI bundle is a Node script outside app.asar, so the gate is read
    // from the shared settings file before the queue/steer code runs.
    ctx.prependPayload(CLI_ENTRY, 'gate', { host: { fs: 'require("node:fs")' } });
  },
};
