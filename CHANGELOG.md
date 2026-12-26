# Changelog

## [Unreleased]

### Added

- New experimental `study-memory` unit: selected-text questions are saved to a user-owned Markdown ledger with source, heading, quote and line anchors; the same source selection or file read recalls earlier answers and study progress, follow-up questions continue in the same source, “continue last time” resumes the latest source in a fresh session, the preview pane lists old Q&A inline, and an optional Socratic state machine advances ask → attempt → close and resolves open questions when it closes.
- New experimental `worktree-start-commit` unit: the new-worktree session start-ref picker lists recent commits of the source repository (short hash + subject) beside branches; selecting a commit creates the worktree detached at that commit.
- New experimental `env-kernel` unit: a separate utility process owning the environment root under `~/.zcode/env` (or `ZCODE_DATA_DIR`), a private Unix socket and token, and the app-instance, document, capability, binding and audit core.
- New experimental `env-browser` unit: a standalone browser window with tabs, bookmarks and history, an encrypted local password vault, Firefox bookmark/password/history/cookie import adapters and page capability management/injection; depends on `env-kernel`.
- `env-browser` settings page includes a shared login-state manager: one-click Firefox cookie import into `persist:zcode-embedded-browser`, per-site cookie counts and removal, Netscape cookie export, backup/list/restore/delete/rollback under `~/.zcode/browser-session/backups` (including restoring legacy SQLite `Cookies` backups; new backups use Electron safeStorage when available and the latest 20 are kept), clear-all, and automatic reload of ZCode's network service so imported logins apply without restart.
- `env-browser` capabilities support declarative `actions` that appear in the page menu; action scripts run in the active page with the capability `cap` bridge and the new permission-gated host channels `cap.page.fetch`, `cap.page.capture` and `cap.downloads.save`. Example capability source packages live under `patches/env-browser/capabilities/` (`save-single-html`, `long-screenshot`) and are installed separately through the environment kernel; they use these actions to save a self-contained single HTML file (inlining stylesheets, CSS assets and images; stripping scripts and CSP/refresh meta; UTF-8) and export a full-page PNG screenshot.
- `env-browser` capability runtime v2: `isolated` page scripts run in a dedicated isolated world (id 4242) with the host bridge exposed only there, `main`-world scripts keep the `main-world` permission gate, injections are idempotent per world, `allFrames` covers sub-frames, document-start CSS applies on navigation commit, and `cap.action` reports the triggering slot (`menu`, `toolbar` or `context-menu`) with sanitized page context. Capability manifests can declare an enumerated `permissions` list, `hosts`, `settings`, `secrets`, `toolbar` and `contextMenus`; the address bar gains a capability toolbar slot, the page gets a built-in plus capability context menu, the capability card renders settings forms and write-only secrets, and new channels cover `cap.settings.get`, `cap.secrets.isSet`, `cap.storage.onChanged`, `cap.theme.get/onChange`, `cap.events.on`, `cap.ui.setState`, `cap.net.request` (hosts allow-list, no cookies), `cap.ai.complete` (configured ZCode channels with plan endpoints excluded, plus local Ollama/llama.cpp presets), `cap.assets.url`/`cap.assets.load` (served over `zcode-cap://` in the standalone runtime) and real toasts for `cap.notify`; the browser theme preference is emulated into every guest page's `prefers-color-scheme`.
- `env-browser` bookmark manager supports multi-select (checkboxes, Ctrl/Cmd-click, select-all), drag-and-drop moving into folders, drag reordering within a folder and on the bookmarks bar with insertion indicators, and bulk move/delete; bookmarks in the manager, bookmarks bar and folder popover show each site's favicon with a generic fallback.
- `env-browser` password autofill: login pages with a visible password field get an in-page “自动填充密码” button that lists saved entries for the current origin from the unlocked vault and fills username/password on click; submitting a login form prompts to save new credentials or update a changed password, while unchanged entries stay silent. The unlocked state is remembered with Electron safeStorage when available (no plain-disk fallback), so autofill survives restarts until the user explicitly locks the vault. The button stays hidden until a login field receives focus and hides again on blur, window blur, or when the field is not interactable.
- New experimental `env-session` CLI unit: registers the built-in `env_kernel` MCP stdio server per session, exposing environment kernel app, document, capability, binding and audit operations as `mcp__env_kernel__*` tools.
- New experimental `git-workbench` unit: the Review side pane gains Changes and History modes with per-file and bulk stage/unstage, confirmed discard for tracked files, commit details with file diffs, history search and branch filtering, create-branch-from-commit and copy SHA; the branch menu and Quick Pick open History directly, and unpatched remote Hosts fall back to metadata-only history.

### Fixed

- `env-browser` bookmark favicons retry after transient failures instead of sticking to the generic icon: failed discoveries are no longer cached in the main process or the window, discovery fetches time out instead of hanging, and a bookmark re-runs discovery shortly after a miss.
- New experimental `steer-rewind-cut` CLI unit: editing a guide steer message inside a running turn now cuts the live conversation projection at the edited message row instead of the turn header, keeping the turn's earlier prompts, answers and tool work visible; persisted branch and cold resume behavior stay unchanged.
- The `file-nav-workbench` directory tree keeps its pixel width when the side pane width changes; only the preview pane absorbs the difference instead of the tree scaling proportionally.
- The `env-browser` standalone browser opens from a dedicated Independent Apps workspace view in the sidebar (replacing the top-bar and new-tab launcher entries), reopens after its window is closed, loads pages without the sync-bootstrap white screen, and stops rewriting webview `src` on SPA navigation.
- The `env-browser` Firefox import now discovers modern XDG config profiles (`~/.config/mozilla/firefox`), decrypts the new `logins.json` field layout with Firefox's bundled NSS libraries, and handles large bookmark libraries within the runner limits.
- The `env-browser` "start session here" action now lists ZCode workspaces and recent sessions, opening a new draft with the current page URL prefilled or an existing session; the handoff works with both running and cold-started ZCode instances.
- The `sidebar-appearance` unit now folds the `env-browser` independent apps entry into the logo row beside the three quick actions and widens the default and minimum expanded sidebar width from 264px to 300px so all four actions stay visible.
- The `env-browser` standalone window hides the native menu bar, vertically centers reload/stop icons, and gives the toolbar controls a uniform 30px height including the "start session here" button; the menu and bookmark folder popovers now dismiss when clicking anywhere outside, including page content.
- `env-browser` Firefox bookmark import merges in a single linear pass instead of repeated full-tree scans, so large libraries finish quickly, and shows a progress toast while importing.
- `env-browser` internal pages (bookmarks, history, passwords, capabilities, settings/about) open as `zcode://` tabs instead of replacing the active web page; guest `window.open`/popup requests open new tabs instead of new windows.
- The standalone browser now keeps its own Electron `sessionData` for Local Storage, IndexedDB, Service Worker and caches while symlinking only the shared `persist:zcode-embedded-browser` Cookies database from ZCode's `sessionData`, so cookies and logins still match the sidebar embedded browser without two Chromium processes locking the same storage databases.
- The standalone browser no longer leaves Bilibili's message center on “加载中” or makes comment publishing a no-op: giving it private session storage removes the LevelDB/IndexedDB lock conflict with ZCode's main process (second process previously failed with `Internal error opening backing store for indexedDB.open`).
- The `env-browser` tab strip and navigation toolbar are merged into one compact top row while keeping every control; dragging bookmarks on the bookmarks bar inserts at the intended position instead of jumping to the end, and right-clicking a bookmark opens it in a new tab.
- The `env-browser` top row now runs left to right as navigation, session stack and tabs, new-tab and address bar, with "start session here" and the menu trailing; the former Independent Apps view is a macOS Launchpad-style “启动台” page.
- The `env-browser` session button and side drawer are replaced by a small stacked session-tab pile at the very start of the tab strip: up to three favicon chips overlap into one stack (with a `+N` chip when there are more), the stack spreads and opens a grouped session menu on hover, and clicking an entry activates the session tab while user tabs stay closable.
- External launches and local HTML double-clicks now skip Chromium switches Electron inserts between `--zcode-env-browser` and the target URL and convert plain absolute file paths to percent-encoded `file://` URLs, so an already-running browser opens the file/link in a new tab; the standalone browser also presents a plain Chrome user agent without `zcode-env-browser`/`Electron` tokens, and guest load failures, console errors, renderer exits, unresponsive pages and failed or state-changing Bilibili requests are written to `browser.log` for diagnosis.
- External launches of the `env-browser` standalone browser now stay on the latest runtime: an existing `zcode-env-browser.desktop` entry is repointed at the freshly materialized runtime even when the default-browser switch is off, and changing the runtime key retires the previous browser process first, so windows opened from other apps keep the native menu hidden and open popup links as tabs.
- The standalone browser and ZCode now coordinate upgrades through a shared browser instance record: the runtime saves open tabs and exits cleanly on SIGTERM/SIGINT, only removes its own pid/instance files, the launcher stops a live runtime running another key and prunes stale runtime/runtime-userdata directories, and the deferred reinstall script waits for ZCode to exit and gracefully stops the standalone browser before swapping `app.asar`.
- The browser app is now named `ZCode Browser` across the window title, Launchpad, settings and about pages, with a custom window-plus-Z Launchpad icon and one 1.5px rounded-stroke language for toolbar, bookmark and menu glyphs; the Launchpad page keeps a restrained native-launcher layout with a top-left 22px "启动台" heading and a 72px icon grid centered on both axes (50px glyph filling the tile, 12px labels, no captions, counters or fake page dots), and a larger 20px rocket icon with a full-viewBox silhouette for the sidebar entry instead of the old grid glyph.
- The same custom window-plus-Z icon now backs the standalone window (taskbar) and the `zcode-env-browser.desktop` entry instead of the generic `web-browser` icon.
- The address bar can shrink to 64px and the tab strip can grow to 640px/52vw; overflowing tabs fade out at the right edge instead of being hard-clipped, and overflowing bookmarks collapse into a chevron menu pinned to the right edge and centered on the same column as the top-right menu button instead of scrolling horizontally.
- Bookmarks inside the collapsed more-bookmarks popover can be dragged to reorder or move onto bookmarks-bar targets, including into folders; clicking a folder in that popover now opens and lists its bookmarks instead of closing the popover.
- The browser menu popover is split into a top capability-actions group and a bottom built-in settings group, separated by a divider; each group uses a two-column grid whose odd last item spans the full row.
- Bookmark favicons load the site's `/favicon.ico`, then discover `<link rel="icon">` icons from the site page (or its apple-touch-icon / favicon root paths) before falling back to the generic bookmark glyph; no third-party icon service is queried.
- The `env-browser` window follows live Electron `nativeTheme` updates, offers a three-state theme switch (follow system / light / dark) in the page menu, and uses the ZCode light and dark color palette for its chrome.
- Capability `page.fetch` refuses loopback, private and link-local addresses unless the requesting page is itself local, so a public page cannot make the browser read the machine's own services or the local network.
- The `cli-prompt` unit keeps Start Plan requests working: requests sent to the Start Plan channel carry the official system prompt text again while the unit is on, so the gateway keeps accepting the client; every other provider still receives the rewritten prompt.
- The `session-curator` unit calls the model bound in its settings, or the model and thought level stored on the pending session task, instead of the app's current model, and skips the batch instead of calling any model when neither is available.

## [0.3.0] - 2026-12-22

### Changed

- `worktree-file-tree` now roots file tabs at the session's focused repository or worktree, falling back to the task worktree directory when no focused repository applies; the original workspace root is kept on the target so persisted tabs and pins remain addressable.
- `git-session-scope` exposes the focused repository root and the workspace root to the file tree, and notifies subscribers when the focused repository changes.
- `file-nav-workbench` tracks tree controllers per panel instead of per workspace, so multiple file tabs in the same workspace route Reveal and collapse-all to their own tree.
- Removed `file-nav-workbench` navigation history and custom directory width handling: the back/forward history controls, `Alt+Left`/`Alt+Right` shortcuts, Quick Open recent-files group, `file-nav-workbench.historyLimit` and `file-nav-workbench.sidePaneDefaultPercent` settings are gone; the directory tree uses ZCode's built-in minimum width (`160px`). Previous history and width fields in localStorage are ignored and cleared on the next write.

### Fixed

- The usage panel re-injects its session cookies on every refresh, so usage requests recover after the Electron network service restarts or loses its cookie jar.

## [0.2.0] - 2026-12-21

### Added

- Build-generated `dist/compat.json` compatibility matrix (per ZCode client: available default units, missing default units, optional units) shipped with the npm package; `zcode-patches list --json` exposes the same matrix.
- Explicit `schemaVersion` on settings, secrets, build manifests and install records, with in-memory schema migrations, `0600` `.v<old>.bak` backups before the first write, and fail-closed handling of newer schemas.
- `doctor` compares the installed record's tool version, client version and schema version with the live environment and reports mismatches as failed checks.
- Release workflow triggered by `vX.Y.Z` tags: Node 22/24 verification, tarball pack smoke, draft GitHub Release with tarball and SHA-256, and npm publish when the release is published.
- Local `smoke:pack` and `release-check` scripts used by CI and the release workflow.
- Patch units added since 0.1.0: `session-curator`, `dialog-layer`, `conversation-window`, `file-nav-workbench`, `git-session-scope`, `worktree-nested-repo`, `worktree-context`, `cli-prompt`, `worktree-file-tree`.

### Changed

- `package.json` is the only source of the tool version; the build injects it into `dist/src/version.js` and the published CLI instead of a hand-maintained `src/version.ts` constant.
- README compatibility declarations are checked against the generated matrix by tests and the release check.
- Supported ZCode client: `4.2.1` for the default-enabled unit set (see `dist/compat.json` for per-unit detail).

### Fixed

- npm `0.1.0` declared support only for ZCode `4.2.0`; `0.2.0` ships anchors and compatibility declarations for ZCode `4.2.1` (27 payloads, 28 queued units).

## [0.1.0] - 2026-12-14

- Initial npm release, published from commit `3cb1ac6`; 19 queued units, verified against ZCode `4.2.0`.
- Historical compatibility metadata was maintained only in README text and per-unit `compat` arrays; this entry is backfilled with the release record.
