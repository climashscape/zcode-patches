# Changelog

## [Unreleased]

### Added

- New experimental `study-memory` unit: selected-text questions are saved to a user-owned Markdown ledger with source, heading, quote and line anchors; the same source selection or file read recalls earlier answers and study progress, follow-up questions continue in the same source, “continue last time” resumes the latest source in a fresh session, the preview pane lists old Q&A inline, and an optional Socratic state machine advances ask → attempt → close and resolves open questions when it closes.
- New experimental `worktree-start-commit` unit: the new-worktree session start-ref picker lists recent commits of the source repository (short hash + subject) beside branches; selecting a commit creates the worktree detached at that commit.
- New experimental `env-kernel` unit: a separate utility process owning the environment root under `~/.zcode/env` (or `ZCODE_DATA_DIR`), a private Unix socket and token, and the app-instance, document, capability, binding and audit core.
- New experimental `env-browser` unit: a standalone browser window with tabs, bookmarks and history, an encrypted local password vault, Firefox bookmark/password/history import adapters and page capability management/injection; depends on `env-kernel`.
- New experimental `env-session` CLI unit: registers the built-in `env_kernel` MCP stdio server per session, exposing environment kernel app, document, capability, binding and audit operations as `mcp__env_kernel__*` tools.
- New experimental `git-workbench` unit: the Review side pane gains Changes and History modes with per-file and bulk stage/unstage, confirmed discard for tracked files, commit details with file diffs, history search and branch filtering, create-branch-from-commit and copy SHA; the branch menu and Quick Pick open History directly, and unpatched remote Hosts fall back to metadata-only history.

### Fixed

- New experimental `steer-rewind-cut` CLI unit: editing a guide steer message inside a running turn now cuts the live conversation projection at the edited message row instead of the turn header, keeping the turn's earlier prompts, answers and tool work visible; persisted branch and cold resume behavior stay unchanged.
- The `file-nav-workbench` directory tree keeps its pixel width when the side pane width changes; only the preview pane absorbs the difference instead of the tree scaling proportionally.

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
