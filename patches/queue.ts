import type { PatchUnit } from '../src/engine/unit.js';
import { conversationWindow } from './conversation-window/patch.js';
import { customCss } from './custom-css/patch.js';
import { dbWatch } from './db-watch/patch.js';
import { dialogLayer } from './dialog-layer/patch.js';
import { fileNavCollapsed } from './file-nav-collapsed/patch.js';
import { fileNavWorkbench } from './file-nav-workbench/patch.js';
import { gitSessionScope } from './git-session-scope/patch.js';
import { gitWorkbench } from './git-workbench/patch.js';
import { iconFill } from './icon-fill/patch.js';
import { idleParticles } from './idle-particles/patch.js';
import { linksInApp } from './links-in-app/patch.js';
import { longshot } from './longshot/patch.js';
import { markdownObsidian } from './markdown-obsidian/patch.js';
import { openProbe } from './open-probe/patch.js';
import { openWith } from './open-with/patch.js';
import { patchSettings } from './patch-settings/patch.js';
import { picker } from './picker/patch.js';
import { pinnedFirst } from './pinned-first/patch.js';
import { runtime } from './runtime/patch.js';
import { sessionCurator } from './session-curator/patch.js';
import { sidebarAppearance } from './sidebar-appearance/patch.js';
import { startupCache } from './startup-cache/patch.js';
import { steerRewindCut } from './steer-rewind-cut/patch.js';
import { toolGroupsExpanded } from './tool-groups-expanded/patch.js';
import { usage } from './usage/patch.js';
import { cliPrompt } from './cli-prompt/patch.js';
import { worktreeContext } from './worktree-context/patch.js';
import { worktreeFileTree } from './worktree-file-tree/patch.js';
import { worktreeNestedRepo } from './worktree-nested-repo/patch.js';
import { worktreeStartCommit } from './worktree-start-commit/patch.js';
import { studyMemory } from './study-memory/patch.js';
import { linuxCua } from './linux-cua/patch.js';
import { envKernel } from './env-kernel/patch.js';
import { envBrowser } from './env-browser/patch.js';
import { envSession } from './env-session/patch.js';
import { browserFloat } from './browser-float/patch.js';
import { eventTasks } from './event-tasks/patch.js';
import { queueSendNowSteer } from './queue-send-now-steer/patch.js';
import { composerSuggestion } from './composer-suggestion/patch.js';
import { uiPolish } from './ui-polish/patch.js';

/**
 * The patch queue. The order here is the order tail appends land in, so a unit
 * that another one must precede is simply listed first. `runtime` comes first
 * because every unit reads its switch and settings from it; the settings
 * section comes next so its renderer payload exists before the units that add
 * controls of their own.
 */
export const QUEUE: PatchUnit[] = [
  runtime,
  patchSettings,
  openWith,
  dbWatch,
  sessionCurator,
  startupCache,
  openProbe,
  sidebarAppearance,
  usage,
  longshot,
  toolGroupsExpanded,
  dialogLayer,
  fileNavCollapsed,
  pinnedFirst,
  linksInApp,
  idleParticles,
  picker,
  markdownObsidian,
  iconFill,
  conversationWindow,
  fileNavWorkbench,
  customCss,
  gitSessionScope,
  worktreeNestedRepo,
  worktreeContext,
  cliPrompt,
  worktreeFileTree,
  worktreeStartCommit,
  studyMemory,
  steerRewindCut,
  linuxCua,
  envKernel,
  envBrowser,
  envSession,
  browserFloat,
  gitWorkbench,
  eventTasks,
  queueSendNowSteer,
  composerSuggestion,
  uiPolish,
];
