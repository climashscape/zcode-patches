import { fail } from '../../src/engine/errors.js';
import { locate, type Located } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { MAIN, PRELOAD, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

/** The main bundle builds its own require beside the path helpers. */
const CREATE_REQUIRE =
  /import\{createRequire as (?<createRequire>[\w$]+)\}from"node:module";import\{dirname as [\w$]+,join as [\w$]+\}from"node:path"/;

function one(text: string, pattern: RegExp, label: string): Located {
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

/**
 * Environment kernel. The main process writes the compiled kernel payload to
 * `<envRoot>/kernel/runtime-<sha256前12位>.cjs` and forks it as a utility
 * process with a whitelisted environment; the child owns the Unix socket
 * server, the 0600 token and the env kernel library. The preload exposes a
 * minimal `window.zcodeEnvKernel` bridge over `zp:` IPC channels. Off by
 * default while experimental.
 */
export const envKernel: PatchUnit = {
  id: 'env-kernel',
  title: { zh: '环境内核', en: 'Environment kernel' },
  description: {
    zh: '把环境内核作为独立的 utilityProcess 运行，在环境目录下提供 Unix socket 服务与本地令牌；主进程通过 minimal 桥接暴露状态与重启，其他补丁单元可经主进程接口访问。默认关闭（实验性）。',
    en: 'Runs the environment kernel as a separate utility process with a Unix socket server and local token under the env directory, and exposes status/restart through a minimal preload bridge. Off by default (experimental).',
  },
  targets: [MAIN, PRELOAD],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  apply(ctx: PatchContext): void {
    const targets = resolveTargets(ctx.archive);
    const main = targets[MAIN];
    const preload = targets[PRELOAD];
    if (!main) return fail('target-missing', 'env-kernel needs the main bundle');
    if (!preload) return fail('target-missing', 'env-kernel needs the preload bundle');

    const anchor = one(ctx.text(main), CREATE_REQUIRE, 'env-kernel main createRequire import');
    const createRequire = anchor.groups.createRequire!;

    const kernelCode = ctx.payload('kernel') as string | undefined;
    if (!kernelCode) {
      return fail('payload-missing', 'env-kernel needs the compiled kernel payload', {
        payload: 'kernel',
      });
    }

    if (/\b(?:const|let|var|function)\s+require\b/.test(ctx.text(preload))) {
      return fail(
        'symbol-ambiguous',
        'the preload bundle shadows require; the env-kernel bridge cannot load electron',
      );
    }

    ctx.appendPayload(main, 'main', {
      host: { require: `${createRequire}(import.meta.url)` },
      data: { kernelCode, kernelVersion: ctx.inputs.clientVersion },
    });
    ctx.appendPayload(preload, 'preload', {
      host: { electron: 'require("electron")' },
    });
  },
};
