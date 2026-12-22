import { fail } from '../../src/engine/errors.js';
import { locateOne } from '../../src/engine/locate.js';
import { resolveTargets } from '../../src/engine/session.js';
import { RENDERER_JS, type PatchContext, type PatchUnit } from '../../src/engine/unit.js';

const ID = 'worktree-file-tree';

/**
 * A file-manager pane lists a directory tree whose root comes from its target.
 * In a managed-worktree task `taskCwd` differs from the project workspace
 * (`workspaceAbsPath`): code previews already resolve against `taskCwd`, but
 * code-viewer targets fall back to `source.workspacePath ?? workspaceAbsPath`
 * and file-manager tabs keep the target created for the project workspace, so
 * the tree lists the project root instead of the worktree. Outside worktrees
 * the session may have focused a nested repository through `git-session-scope`;
 * its workspace-rooted targets follow that repository the same way. Capture
 * the target branch, the session id and the matching `workspacePath` prop of
 * the same render call, then prefer the focused repository or `taskCwd` while
 * the corresponding feature is enabled. A file-manager target pointing at
 * another directory keeps its own root.
 */
const CODE_VIEWER_TARGET =
  /(?<tab>[\w$]+)\.type===`code-viewer`\|\|\k<tab>\.type===`file-manager`\?\(0,(?<jsx>[\w$]+)\.jsx\)\((?<pane>[\w$]+),\{[\s\S]{0,80}?markdownSelectionTarget:\{sessionId:(?<session>[\w$]+),[\s\S]{0,320}?source:\k<tab>\.source,target:\k<tab>\.type===`file-manager`\?\k<tab>\.target:\{workspacePath:\k<tab>\.source\.workspacePath\?\?(?<treeFallback>[\w$]+),workspaceIdentity:\k<tab>\.source\.workspacePath\?\k<tab>\.source\.workspaceIdentity:(?<identityFallback>[\w$]+),workspaceRemoteSessionId:\k<tab>\.source\.workspacePath\?\k<tab>\.source\.workspaceRemoteSessionId:(?<remoteFallback>[\w$]+)\},[\s\S]{0,500}?onClose:[\s\S]{0,120}?workspacePath:(?<cwd>[\w$]+)\?\?\k<treeFallback>,/;

export const worktreeFileTree: PatchUnit = {
  id: ID,
  title: { zh: 'worktree 与会话仓库文件树根目录', en: 'Worktree and session repository file tree root' },
  description: {
    zh: '受管 worktree 会话里，文件预览与文件管理器左侧的目录树跟随任务 cwd（worktree）；普通会话已聚焦仓库时只聚焦该仓库根。',
    en: 'In managed-worktree tasks the file tree in code previews and the file-manager pane follows the task cwd (the worktree); in focused non-worktree sessions it roots at the focused repository.',
  },
  targets: [RENDERER_JS],
  defaultEnabled: false,
  experimental: true,
  requires: ['runtime'],
  compat: ['4.2.1'],
  apply(ctx: PatchContext): void {
    const entry = resolveTargets(ctx.archive)[RENDERER_JS];
    if (!entry) return fail('target-missing', `${ID} needs the renderer bundle`);
    const text = ctx.text(entry);
    const match = locateOne(text, CODE_VIEWER_TARGET, 'code-viewer file tree target');
    const flag = ctx.flag();
    const tab = match.groups.tab;
    const treeFallback = match.groups.treeFallback;
    const cwd = match.groups.cwd;
    const session = match.groups.session;
    if (!tab || !treeFallback || !cwd || !session) {
      return fail(
        'anchor-shape',
        `${ID}: the code-viewer branch did not capture its tree, session and cwd identifiers`,
        { anchor: 'code-viewer file tree target' },
      );
    }
    const oldTarget = `target:${tab}.type===\`file-manager\`?${tab}.target:{workspacePath:${tab}.source.workspacePath??${treeFallback},`;
    const gitScope = 'globalThis.__zcodePatchesGitScope';
    const focusedRoot = `${gitScope}?.fileTreeRoot?.(${treeFallback},${session})`;
    const worktreeCwd = `(${flag}&&${cwd}&&${cwd}!==${treeFallback}?${cwd}:void 0)`;
    const newTarget =
      `target:${tab}.type===\`file-manager\`?(${flag}&&${cwd}&&${cwd}!==${treeFallback}` +
      `&&${tab}.target?.workspacePath===${treeFallback}` +
      `?{...${tab}.target,workspacePath:${cwd},workspaceRoot:${tab}.target?.workspaceRoot??${treeFallback}}` +
      `:(${gitScope}?.applyFileTreeRoot?.(${tab}.target,${treeFallback},${session})??${tab}.target))` +
      `:{workspacePath:${worktreeCwd}??${focusedRoot}??(${flag}?${cwd}:void 0)??` +
      `${tab}.source.workspacePath??${treeFallback},workspaceRoot:${tab}.source.workspacePath??${treeFallback},`;
    const at = match.text.indexOf(oldTarget);
    if (at < 0 || match.text.indexOf(oldTarget, at + oldTarget.length) >= 0) {
      return fail(
        'anchor-shape',
        `${ID}: the captured target does not carry the expected tree target branch exactly once`,
        { anchor: 'code-viewer file tree target' },
      );
    }
    let replacement = match.text.slice(0, at) + newTarget + match.text.slice(at + oldTarget.length);
    const oldPathProp = `workspacePath:${cwd}??${treeFallback},`;
    const newPathProp = `workspacePath:${worktreeCwd}??${focusedRoot}??${cwd}??${treeFallback},`;
    const pathAt = replacement.indexOf(oldPathProp);
    if (pathAt < 0 || replacement.indexOf(oldPathProp, pathAt + oldPathProp.length) >= 0) {
      return fail(
        'anchor-shape',
        `${ID}: the captured pane does not carry the expected workspacePath prop exactly once`,
        { anchor: 'code-viewer file tree target' },
      );
    }
    replacement = replacement.slice(0, pathAt) + newPathProp + replacement.slice(pathAt + oldPathProp.length);
    ctx.replace(entry, match, replacement, 'code-viewer file tree target');
  },
};
