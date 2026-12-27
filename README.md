# zcode-patches

[![CI](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml/badge.svg)](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/zcode-patches)](https://www.npmjs.com/package/zcode-patches)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

A patch queue for the ZCode desktop app on Linux. It builds a patched `app.asar` from the official archive, verifies the result, installs it with one command, and keeps the official archive beside it for a clean rollback.

Every patch is a separate unit with its own runtime switch and settings. The switches and settings live in a **Patches** section added to the app's own settings page; no other configuration file has to be edited by hand.

> Status: experimental. Default-enabled units support ZCode `4.2.1`; see `zcode-patches list --json` for the per-unit compatibility matrix. A client update normally needs new anchors before a build succeeds.

Source: <https://github.com/climashscape/zcode-patches>

Package: <https://www.npmjs.com/package/zcode-patches>

## Requirements

- Linux desktop with ZCode installed (the tool detects the installation's `resources` directory, or takes `--resources <dir>`).
- Node.js 22 or newer.

## Quick start

```bash
# Install the CLI. From a checkout, build it once instead:
#   npm ci && npm run build
npm install -g zcode-patches

# See what the queue contains.
zcode-patches list

# Build and install. --defer waits in the terminal until ZCode quits.
zcode-patches install --defer

# Restart ZCode. Settings → Patches has a switch for every unit.
```

From a checkout, replace `zcode-patches` with `node dist/src/cli.js` in the commands below.

After an app update, install the update first, then run `zcode-patches install` again. To replace this tool's current build (not an official update), run `zcode-patches reinstall --defer`. If the official update left a stale `app.asar.orig`, `reinstall` adopts the new live archive instead of downgrading and archives the old copy as `app.asar.orig.pre-upgrade-<version>-<time>`. To go back to the official archive:

```bash
zcode-patches rollback
```

## Commands

| Command                            | What it does                                                                                                                                                           |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list`                             | Show every unit with its default state, targets and dependencies.                                                                                                      |
| `inspect targets / entries / show` | Read the installed archive without changing it: target entries, file list, code around a pattern.                                                                      |
| `build`                            | Apply the selected units to the official archive, verify the result, keep it in the cache.                                                                             |
| `verify`                           | Check an archive against its build record: structure, hashes, syntax, markers, changed entries.                                                                        |
| `install`                          | Build, then put the result in place. `--defer` waits for the app to quit; `--only` / `--skip` choose units.                                                            |
| `reinstall`                        | Restore this tool's official copy first, then install the current queue; after an official update it adopts the new live archive. `--defer` waits for the app to quit. |
| `rollback`                         | Restore the official archive kept at `app.asar.orig`.                                                                                                                  |
| `doctor`                           | Report the client, the official copy, the installed build and permissions.                                                                                             |
| `config`                           | Read and write the same settings file the settings page uses; secrets are read from standard input.                                                                    |
| `notify`                           | Nudge a running client to re-read the session databases after another program edited them.                                                                             |

Every command accepts `--json`, and `--help` explains its options.

`install`, `reinstall` and `rollback` share a single-instance lock: while one `--defer` waits, any other install-writing command fails with `install-busy` instead of racing for the live archive and install record.

## What the queue contains

| Unit                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime`               | Per-unit switches, the settings store, and the channel between the settings page and the processes.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `patch-settings`        | The **Patches** section inside the app's own settings page.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `open-with`             | "Open with another application", from applications detected on this machine at runtime.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `db-watch`              | Re-read the session list within milliseconds after another program writes the database.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `session-curator`       | Watch idle sessions, write Chinese titles and assign existing groups, then refresh the sidebar. Uses the model bound in its settings, or the model and thought level stored on the pending session task when unbound; with neither, no model call. Off by default, experimental.                                                                                                                                                                                                                                     |
| `startup-cache`         | Serve the first workspace presentation and client scenes from a local copy once per process.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `open-probe`            | Start a conversation before the account-provider barrier and log where the time goes.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `sidebar-appearance`    | Sidebar alignment and spacing, with pixel offsets as settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `usage`                 | A usage panel for the configured channels; Start Plan and local usage read local credentials, OpenCode Go and CommandCode are entered in the settings page.                                                                                                                                                                                                                                                                                                                                                          |
| `longshot`              | Export a conversation as one long screenshot, to a file or the clipboard.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `tool-groups-expanded`  | Consecutive tool calls start expanded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `file-nav-collapsed`    | Only workspaces without a saved preference start with the file tree collapsed; saved open/closed states persist.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `file-nav-workbench`    | File-manager workbench: WAI-ARIA directory tree, fuzzy filter shortcuts, Quick Open, temporary/pinned file tabs, clickable breadcrumb, collapse-all action, preview status bar and per-workspace persistence without directory expansion state. The directory tree keeps its pixel width when the side pane is resized. Off by default, experimental.                                                                                                                                                                |
| `pinned-first`          | Pinned sessions form their own group at the top.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `links-in-app`          | Left-clicked links open in the app instead of the system browser.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `idle-particles`        | Pause the particle animation while the window is hidden.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `diff-wrap`             | Follow the built-in "wrap long lines" setting in the full diff view.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `picker`                | Card rail, board bar, multi-select, frequency ordering and triggers anywhere in the input for the `@` / `/` / `#` pickers.                                                                                                                                                                                                                                                                                                                                                                                           |
| `markdown-obsidian`     | Obsidian-style embeds and media in rendered markdown: raw `<img>`, inline badge images, local media and note-relative links.                                                                                                                                                                                                                                                                                                                                                                                         |
| `icon-fill`             | A full-frame window and tray icon, generated at build time from the official one.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `conversation-window`   | Drag a local conversation out of the task list (or use its row menu) to keep it in a small top-level window while the main window keeps its task list and a detached full-view placeholder; recall or close to restore.                                                                                                                                                                                                                                                                                              |
| `custom-css`            | A small stylesheet from the settings page, applied live. Off by default, experimental.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `dialog-layer`          | Keep status-capsule git popovers behind an open modal overlay so dialogs such as the Git graph are not covered by them. Off by default, experimental.                                                                                                                                                                                                                                                                                                                                                                |
| `git-session-scope`     | Per-session repository binding in a non-repository container workspace: nested-repo discovery, draft/session repo pickers, auto-follow and manual lock from native tool operations, git request remapping, rooting the file tree at the focused repository, an opt-in fork carry-changes checkbox, and existing managed worktrees in the new-worktree picker. Off by default, experimental.                                                                                                                          |
| `git-workbench`         | Turns the Review side pane into Changes and History modes: per-file and bulk stage/unstage, confirmed discard for tracked files, commit details with file diffs, history search and branch filtering, create-branch-from-commit and copy SHA, plus direct History entry from the branch menu and Quick Pick. Off by default, experimental.                                                                                                                                                                           |
| `worktree-nested-repo`  | Worktree creation, fork-to-worktree and start-ref listing consume the renderer's nested `repoRoot` while keeping the primary-root fallback; a new task can also start directly inside a selected existing managed worktree and a fork can opt out of carrying uncommitted changes. Off by default, experimental.                                                                                                                                                                                                     |
| `worktree-context`      | CLI bundle patch: worktree sessions load only the global and home workspace AGENTS.md and get a short worktree-copy reminder in the environment context. Off by default, experimental.                                                                                                                                                                                                                                                                                                                               |
| `worktree-file-tree`    | In managed-worktree tasks the file tree beside a code preview follows the task cwd (the worktree) instead of falling back to the project workspace; in focused sessions it also roots at the focused repository. Off by default, experimental.                                                                                                                                                                                                                                                                       |
| `worktree-start-commit` | When starting a worktree session, the start-ref picker lists recent commits of the source repository (short hash + subject) beside the branches; picking one creates the worktree at that commit while branch selection and the default HEAD behaviour stay unchanged. Off by default, experimental.                                                                                                                                                                                                                 |
| `cli-prompt`            | CLI bundle patch: align the built-in system prompt with request-boundary injection, clear product branding from built-in prompt templates and unify language guidance; the official text stays while the switch is off. Off by default, experimental.                                                                                                                                                                                                                                                                |
| `study-memory`          | Source-anchored study memory: a question carrying a source selection is saved to a user-owned Markdown ledger with source, heading, quote and line anchors; the same source selection or file read recalls old Q&A plus study progress, follow-up questions stay in the same book, “continue last time” restores the latest source in a fresh session, the preview pane lists old Q&A and unresolved questions inline, and the Socratic state machine closes open questions on finish. Off by default, experimental. |
| `steer-rewind-cut`      | CLI bundle patch: editing a guide steer message inside a running turn cuts the live conversation rows from the edited message row instead of the turn header, so the turn's earlier prompts, answers and tool work stay visible. Off by default, experimental.                                                                                                                                                                                                                                                       |
| `linux-cua`             | Linux Computer Use: enables ZCode's official Computer Use on X11 desktops with an AT-SPI accessibility tree, a private XInput2 input seat and Linux UI support, and routes the node_repl plugin host through the patched plugin root; when off, behaviour returns to the official unsupported state. Off by default, experimental.                                                                                                                                                                                   |
| `env-kernel`            | Environment kernel: runs as a separate utility process and provides a Unix socket, a local token and the app-instance, document, capability, binding and audit core under `~/.zcode/env` (or `ZCODE_DATA_DIR`); off by default, experimental.                                                                                                                                                                                                                                                                        |
| `env-browser`           | ZCode Browser: an independent BrowserWindow with tabs, bookmarks and history, an encrypted local password vault with Firefox import support, page capability management/injection, and sites with light/dark modes follow the browser theme (falling back to light when dark CSS is unreadable); requires `env-kernel`; off by default, experimental.                                                                                                                                                                |
| `env-session`           | CLI bundle patch: registers the built-in `env_kernel` MCP stdio server for each session, exposing environment kernel app, document, capability, binding and audit operations as tools; off by default, experimental.                                                                                                                                                                                                                                                                                                 |

Example capability source packages `save-single-html` and `long-screenshot` live under `patches/env-browser/capabilities/`. They are not bundled into the patch build; after enabling `env-kernel` and `env-browser`, install one from its absolute directory with the `env_install_capability` tool (`appId: "browser"`).

`zcode-patches list` shows the same information from the installed version, plus each unit's targets and dependencies.

## How it works

- **Build from the official archive.** The tool finds the pristine archive (`app.asar.orig` when this tool installed before, else `app.asar`), refuses anything already patched, and applies the queue in memory.
- **Anchors, not byte offsets.** Each unit locates code by shape and captures the minified identifiers it needs, so a rebuild does not depend on offsets. A count that differs from the declared one aborts the build.
- **Verification before writing.** The build checks that the patched entries parse, introduce no undefined globals, carry the expected markers, and differ from the official archive only where the queue says. A failed check leaves nothing behind.
- **One file swap.** Install copies the verified archive next to `app.asar` and renames it over; the official archive is kept once as `app.asar.orig`. Rollback swaps it back.
- **Runtime switches.** Each unit reads its switch from `globalThis.__zcodePatches` in the process it runs in; the settings section writes the same store the main process watches.
- **Credentials stay local.** OpenCode Go and CommandCode secrets are entered in the settings page, stored under the user's data directory with owner-only permissions, and only the app's main process reads them back; Start Plan and local usage credentials are read by the main process from the existing local configs.

## Versioning and compatibility

- Tool releases follow SemVer and are tagged `vX.Y.Z` on `main`. `package.json` is the single source of truth; the build injects the version into the CLI and payload data.
- Every patch unit declares the exact ZCode versions it was verified against. The build generates `dist/compat.json`, shipped in the npm package, with the per-client matrix: default-enabled units (and their dependencies) make a client supported, while optional experimental units are listed per client. `zcode-patches list --json` exposes the same matrix.
- Upgrading the tool or the ZCode client is followed by `zcode-patches reinstall --defer`. `zcode-patches doctor` compares the installed record's tool version, client version and schema version with the live environment and reports mismatches as failed checks. `doctor` is read-only.
- `settings.json`, `secrets.json`, build manifests and install records carry `schemaVersion`. Older files are upgraded in memory and backed up once as `<file>.v<old>.bak` (mode `0600`) before the first write; a newer schema is refused with an explicit error.
- A tagged release runs the checks on Node 22 and 24, opens a draft GitHub Release with the tarball and SHA-256, and publishes the npm package when that release is published. There is no prerelease channel.

## Repository layout

```text
src/engine/      archive reading, anchoring, editing, pipeline, verification
src/payload-kit/ helpers compiled into the injected code
src/commands/    the CLI commands
patches/<id>/    one patch unit: patch.ts, payload/*, tests, a real-client test
patches/queue.ts the queue: order and dependencies
```

## Development

```bash
npm ci
npm run check        # typecheck, lint, tests
npm run build        # dist/, dist/compat.json and the compiled payload table
npm run smoke:pack   # pack, install and smoke-test the tarball in a temp directory
node scripts/release-check.mjs --tag vX.Y.Z   # validate a release checkout/tag
```

Tests run against synthetic archives. The `*.real.test.ts` files build against an installed client and are skipped unless `ZCODE_PATCHES_REAL=1` is set.

## License

Apache-2.0.
