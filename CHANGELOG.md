# Changelog

## [0.6.0] - 2026-12-31

### Added

- New experimental `composer-suggestion` unit: when the composer is empty and idle, shows one short next-line suggestion from a bounded slice of the session context and fills it on Tab or click without sending, falling back to the official placeholder on failure.
- `env-browser` gains a built-in software WebAuthn authenticator (passkeys): sites that require a security key, such as npm two-factor authentication, can register and sign in from ZCode Browser. A persistent passkey store under the browser state directory, an origin-bound `zp:env-browser:passkey` main-process handler, a document-start `navigator.credentials` shim, and two settings (`env-browser.passkey`, `env-browser.passkeyDomains`) back the feature. The same bridge and shim are also injected into the official in-app browser's guest preload, and the passkey IPC is registered in the ZCode main process for its webview guests.

### Changed

- The Patches settings section is split into six semantic sidebar pages under the Patches group (with an Other fallback for new units) instead of one long page.
- `git-workbench` review pane replaces the hidden source dropdown with one-click buttons for Unstaged, Staged, Last turn and All branch changes, keeping the stock selector as fallback.
- Event task cards and forms show the last source error and use the host screen header, save/cancel/history actions and form controls.
- npm releases publish through npm Trusted Publishing (GitHub Actions OIDC, workflow `release.yml`) instead of an `NPM_TOKEN` secret; provenance is generated automatically and the repository's `NPM_TOKEN` secret has been removed.

### Fixed

- The ZCode 4.2.3 branch menu's Git graph command opens the git-workbench review tab instead of a terminal, resolved from the `openReviewTab` command mapping.
- The in-app browser's passkey shim is prepended to the official guest preload: the preload's trailing main-world callback throws `ReferenceError` and aborts the rest of the file, so an appended shim never ran.
- `composer-suggestion` real-client build test asserts the off-by-default stylesheet guard (`data-zp-on`).

## [0.5.0] - 2026-12-29

### Added

- New experimental `event-tasks` unit: adds an Event tasks tab beside Scheduled tasks in the Automations page. Event sources are not preset: each task carries its own source module (inline ESM script or local module path) that decides what counts as an event; each fired event opens a new conversation with the configured prompt, workspace, model and permission mode, remembers seen events, supports debounce, busy merge/queue/drop and an hourly cap, records run history and counts, and exposes `event_tasks` MCP tools plus a source-module guide so tasks can be created or edited from chat.
- New experimental `queue-send-now-steer` CLI unit: pressing “send now” on a queued message (including messages with image or file attachments) converts that item in place into a guide steer input for the running turn with its attachment refs, so it is injected after the next tool call instead of stopping the executing turn; goal/compact items, highspeed items and idle queues keep the official send-now promotion path.
- New experimental `ui-polish` unit for ZCode `4.2.3`: raises the composer status capsule's todo list preview from the 9rem default (about four rows) to at most `min(60dvh, 32rem)`, and falls back to the user scope for plugin hooks without a recorded scope instead of showing the “Scope unknown” badge.
- ZCode Browser gains model-backed translation: select text and press `Alt+T` to reveal its translation with a particle scatter, then press again to reassemble the particles and restore the page; the address-bar button translates full pages, follows dynamically loaded content, skips code, form controls and password/payment forms, and restores originals when toggled off. The patch settings select the translation provider, model and target language from enabled ZCode models; the built-in prompt preserves claims, hedges and technical tokens while removing translationese. Translation handles models that spend output budget on reasoning, sizes budgets by text length, splits and retries truncated or invalid page batches, skips text already in the target language, and runs up to two page batches concurrently.
- `env-browser` gains a browser-owned download manager: a toolbar download button and popover, a `zcode://downloads` page, live progress with pause/resume/cancel/retry, duplicate-name handling, opening the file or its folder, searchable and clearable download history, and a configurable save location kept in the stable browser state directory. Incoming http(s) downloads first consult enabled capabilities holding the `downloads-handoff` permission and fall back to the browser downloader when none is enabled, matched, or successful.
- `env-browser` adds account profiles with isolated login state: the default profile keeps sharing login with ZCode's built-in browser while other profiles live only in the standalone browser; profiles can be created, renamed, recolored and deleted (deleting clears that profile's cookies, storage and backups); a centered profile picker opens from new-tab navigation when a site has multiple saved accounts, from the page-link and bookmark context menus, and from the address-bar profile chip, which shows the active profile.
- `env-browser` moves the login-state card out of Settings into a dedicated per-profile Cookie manager: single-cookie view/add/edit/delete, cookie file import and export (Netscape or JSON), automatic backup before every change with rollback, plus the existing per-site logout, clear-all, backup restore/delete, Firefox import and Netscape export.
- `env-browser` handles guest HTTP authentication challenges and TLS certificate errors instead of leaving pages without a way forward: a Basic or proxy authentication prompt asks for a username and password in the browser window (cancel cleanly aborts the request), and a certificate verification failure shows the URL, subject and error with an explicit “continue anyway” choice remembered for that origin and certificate for the current window session.
- Capability packages gain `services` descriptors naming a local JSON endpoint file (loopback host, port/token/pid fields) with background `cap.services.info`/`cap.services.request` bearer-token injection kept in the main process, background `cap.settings.get`, download handoff via `cap.downloads.onRequest`/`cap.downloads.handoff`, and an `open-external` permission with a protocol allowlist for `cap.openExternal`.

### Changed

- Support ZCode `4.2.3`: compatibility declarations, anchors and tests updated for the new client; older clients are no longer targeted.
- Removed the `diff-wrap` unit: ZCode `4.2.3` makes the full diff viewer follow the code preview "wrap long lines" setting natively.
- `session-curator` now uses only the provider, model and optional reasoning level explicitly selected in the patch settings; the task-metadata and thought-level fallbacks were removed, and the settings page fills those three fields as dependent dropdowns from the configured model catalog (only enabled providers and enabled models appear; changing a provider or model clears the dependent choices). An unset model skips the batch without calling any model.

### Fixed

- `env-browser` keeps its three-state theme preference across restarts, swaps a site's server-rendered light/dark theme stylesheet link on the first page load (for example Bilibili's `bili-theme/light.css` to `dark.css`), and treats Bilibili Live's `lab-style` root attribute as a site theme marker, so pages follow the browser theme immediately instead of staying light until a manual refresh or splitting header, gift bar and chat panel themes.
- The standalone ZCode Browser and ZCode's built-in browser now synchronize cookie changes both ways live, so a login or logout made in one appears in the other instead of waiting for a network-service restart; Bilibili Live pages also disable WebRTC to stop UDP flooding.
- `git-session-scope` syncs each session's bound repository to the host, and the host adds it to the session's resolved directories, so the unpatched mobile Web remote-control page (and other remote clients) shows the same session Git state and commit actions as the desktop app.
- `git-workbench` commit history shows every ref badge on a commit instead of folding refs beyond three into a `+N` counter.
- ZCode Browser session-stack tabs now open their live page instead of a blank new tab.

## [0.4.1] - 2026-12-27

### Added

- New experimental `study-memory` unit: a question asked about a selected passage is saved to a user-owned Markdown ledger with its source, heading, quote and line anchor; asking about the same source again, or reading it later, recalls the earlier answers and study progress, follow-up questions stay in the same source, “continue last time” resumes the latest source in a fresh session, the preview pane lists saved Q&A inline, and an optional Socratic mode advances ask → attempt → close and resolves open questions when it closes.
- New experimental `worktree-start-commit` unit: the new-worktree start-ref picker lists recent commits of the source repository beside branches; choosing a commit creates the worktree detached at that commit.
- New experimental `steer-rewind-cut` CLI unit: editing a guide steer message inside a running turn cuts the live conversation projection at the edited message row instead of the turn header, keeping the turn's earlier prompts, answers and tool work visible.
- New experimental `linux-cua` unit: enables ZCode's official Computer Use on Linux X11 desktops with an AT-SPI accessibility tree and synthetic keyboard and mouse input; when off, behaviour returns to the official unsupported state. Off by default, experimental.
- New experimental `env-kernel` unit: a separate utility process owning the environment root under `~/.zcode/env` (or `ZCODE_DATA_DIR`), a private Unix socket and token, and the app-instance, document, capability, binding and audit core.
- New experimental `env-browser` unit (ZCode Browser): a standalone browser window with tabs, bookmarks and history, an encrypted local password vault, Firefox bookmark/password/history/cookie import, a shared login-state manager, password autofill on login pages, multi-select bookmarks with cascading folders, an address bar that searches the web as well as navigating, a three-state theme switch whose light/dark setting is followed by pages that provide their own appearance modes (falling back to light where dark CSS is unreadable), a capability system with manifest-declared permissions, settings, secrets, toolbar and context-menu entries, and example capability packages for saving a single-file HTML page or a full-page screenshot; depends on `env-kernel`.
- New experimental `env-session` CLI unit: registers the built-in `env_kernel` MCP stdio server for each session, exposing environment kernel app, document, capability, binding and audit operations as tools.
- New experimental `git-workbench` unit: the Review side pane gains Changes and History modes with per-file and bulk stage/unstage, confirmed discard for tracked files, commit details with file diffs, history search and branch filtering, create-branch-from-commit and copy SHA; the branch menu and Quick Pick open History directly.

### Changed

- New-worktree sessions can continue in an existing managed worktree: the start-ref picker lists the project's managed worktrees, and choosing one starts the new task directly inside it; choosing a branch or commit still creates a new worktree.
- The fork menu's “include uncommitted changes” option is now an explicit checkbox, off by default, instead of being forced for every fork.
- The `sidebar-appearance` unit folds the `env-browser` entry into the logo row beside the three quick actions and widens the expanded sidebar default and minimum width from 264px to 300px so all four actions stay visible.

### Fixed

- The `file-nav-workbench` directory tree keeps its pixel width when the side pane width changes; only the preview pane absorbs the difference.
- The `cli-prompt` unit keeps Start Plan requests working: requests sent to the Start Plan channel carry the official system prompt text again while the unit is on, while every other provider still receives the rewritten prompt.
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
