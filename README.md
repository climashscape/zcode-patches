# zcode-patches

[![CI](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml/badge.svg)](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/zcode-patches)](https://www.npmjs.com/package/zcode-patches)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

A patch queue for the ZCode desktop app on Linux. It builds a patched `app.asar` from the official archive, verifies the result, installs it with one command, and keeps the official archive beside it for a clean rollback.

Every patch is a separate unit with its own runtime switch and settings. The switches and settings live in a **Patches** section added to the app's own settings page; no other configuration file has to be edited by hand.

> Status: experimental. The units are verified against ZCode `4.2.1`; a client update normally needs new anchors before a build succeeds.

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

## What the queue contains

| Unit                   | What it does                                                                                                                                                                                                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime`              | Per-unit switches, the settings store, and the channel between the settings page and the processes.                                                                                                                                                                                                         |
| `patch-settings`       | The **Patches** section inside the app's own settings page.                                                                                                                                                                                                                                                 |
| `open-with`            | "Open with another application", from applications detected on this machine at runtime.                                                                                                                                                                                                                     |
| `db-watch`             | Re-read the session list within milliseconds after another program writes the database.                                                                                                                                                                                                                     |
| `session-curator`      | Watch idle sessions, use the app's current model to write Chinese titles and assign existing groups, then refresh the sidebar. Replaces the external rename automation. Off by default, experimental.                                                                                                       |
| `startup-cache`        | Serve the first workspace presentation and client scenes from a local copy once per process.                                                                                                                                                                                                                |
| `open-probe`           | Start a conversation before the account-provider barrier and log where the time goes.                                                                                                                                                                                                                       |
| `sidebar-appearance`   | Sidebar alignment and spacing, with pixel offsets as settings.                                                                                                                                                                                                                                              |
| `usage`                | A usage panel for the configured channels; Start Plan and local usage read local credentials, OpenCode Go and CommandCode are entered in the settings page.                                                                                                                                                 |
| `longshot`             | Export a conversation as one long screenshot, to a file or the clipboard.                                                                                                                                                                                                                                   |
| `tool-groups-expanded` | Consecutive tool calls start expanded.                                                                                                                                                                                                                                                                      |
| `file-nav-collapsed`   | Only workspaces without a saved preference start with the file tree collapsed; saved open/closed states persist.                                                                                                                                                                                            |
| `file-nav-workbench`   | File-manager workbench: WAI-ARIA directory tree, fuzzy filter shortcuts, Quick Open, temporary/pinned file tabs, bounded Back/Forward history, clickable breadcrumb, collapse-all action, preview status bar and per-workspace persistence without directory expansion state. Off by default, experimental. |
| `pinned-first`         | Pinned sessions form their own group at the top.                                                                                                                                                                                                                                                            |
| `links-in-app`         | Left-clicked links open in the app instead of the system browser.                                                                                                                                                                                                                                           |
| `idle-particles`       | Pause the particle animation while the window is hidden.                                                                                                                                                                                                                                                    |
| `diff-wrap`            | Follow the built-in "wrap long lines" setting in the full diff view.                                                                                                                                                                                                                                        |
| `picker`               | Card rail, board bar, multi-select, frequency ordering and triggers anywhere in the input for the `@` / `/` / `#` pickers.                                                                                                                                                                                  |
| `markdown-obsidian`    | Obsidian-style embeds and media in rendered markdown: raw `<img>`, inline badge images, local media and note-relative links.                                                                                                                                                                                |
| `icon-fill`            | A full-frame window and tray icon, generated at build time from the official one.                                                                                                                                                                                                                           |
| `conversation-window`  | Drag a local conversation out of the task list (or use its row menu) to keep it in a small top-level window while the main window keeps its task list and a detached full-view placeholder; recall or close to restore.                                                                                     |
| `custom-css`           | A small stylesheet from the settings page, applied live. Off by default, experimental.                                                                                                                                                                                                                      |
| `git-session-scope`    | Per-session repository binding in a non-repository container workspace: nested-repo discovery, draft/session repo pickers, auto-follow and manual lock from native tool operations, git request remapping. Off by default, experimental.                                                                    |
| `worktree-nested-repo` | Worktree creation, fork-to-worktree and start-ref listing consume the renderer's nested `repoRoot` while keeping the primary-root fallback. Off by default, experimental.                                                                                                                                   |
| `worktree-context`     | CLI bundle patch: worktree sessions load only the global and home workspace AGENTS.md and get a short worktree-copy reminder in the environment context. Off by default, experimental.                                                                                                                      |
| `cli-prompt`           | CLI bundle patch: align the built-in system prompt with request-boundary injection, clear product branding from built-in prompt templates and unify language guidance; the official text stays while the switch is off. Off by default, experimental.                                                       |

`zcode-patches list` shows the same information from the installed version, plus each unit's targets and dependencies.

## How it works

- **Build from the official archive.** The tool finds the pristine archive (`app.asar.orig` when this tool installed before, else `app.asar`), refuses anything already patched, and applies the queue in memory.
- **Anchors, not byte offsets.** Each unit locates code by shape and captures the minified identifiers it needs, so a rebuild does not depend on offsets. A count that differs from the declared one aborts the build.
- **Verification before writing.** The build checks that the patched entries parse, introduce no undefined globals, carry the expected markers, and differ from the official archive only where the queue says. A failed check leaves nothing behind.
- **One file swap.** Install copies the verified archive next to `app.asar` and renames it over; the official archive is kept once as `app.asar.orig`. Rollback swaps it back.
- **Runtime switches.** Each unit reads its switch from `globalThis.__zcodePatches` in the process it runs in; the settings section writes the same store the main process watches.
- **Credentials stay local.** OpenCode Go and CommandCode secrets are entered in the settings page, stored under the user's data directory with owner-only permissions, and only the app's main process reads them back; Start Plan and local usage credentials are read by the main process from the existing local configs.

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
npm run build        # dist/ and the compiled payload table
```

Tests run against synthetic archives. The `*.real.test.ts` files build against an installed client and are skipped unless `ZCODE_PATCHES_REAL=1` is set.

## License

Apache-2.0.
