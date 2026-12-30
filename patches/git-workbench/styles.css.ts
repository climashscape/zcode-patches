const styles = `
section[data-testid="git-pane"] [data-zp-git-modebar] {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--color-border);
  background: color-mix(in oklab, var(--color-surface) 35%, transparent);
  font-family: var(--font-sans);
  min-height: 38px;
  box-sizing: border-box;
}

.zp-gw-segmented {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: color-mix(in oklab, var(--color-background) 70%, var(--color-surface));
}

.zp-gw-segment {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-foreground-subtle);
  font-family: var(--font-sans);
  font-size: var(--text-ui-sm);
  line-height: 24px;
  cursor: default;
  outline: none;
  white-space: nowrap;
}

.zp-gw-segment:hover {
  color: var(--color-foreground);
  background: var(--color-hover);
}

.zp-gw-segment:focus-visible {
  box-shadow: 0 0 0 1px var(--color-ring);
}

.zp-gw-segment-active,
.zp-gw-segment-active:hover {
  background: var(--color-selected);
  color: var(--color-foreground);
  box-shadow: 0 1px 2px -1px color-mix(in oklab, var(--color-foreground) 18%, transparent);
}

.zp-gw-sources {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: color-mix(in oklab, var(--color-background) 70%, var(--color-surface));
  overflow-x: auto;
  scrollbar-width: none;
  box-sizing: border-box;
}

.zp-gw-sources::-webkit-scrollbar {
  display: none;
}

.zp-gw-source {
  flex: 0 0 auto;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-foreground-subtle);
  font-family: var(--font-sans);
  font-size: var(--text-ui-sm);
  line-height: 26px;
  cursor: default;
  outline: none;
  white-space: nowrap;
}

.zp-gw-source:hover:not([disabled]):not(.zp-gw-source-active) {
  color: var(--color-foreground);
  background: var(--color-hover);
}

.zp-gw-source:focus-visible {
  box-shadow: 0 0 0 1px var(--color-ring);
}

.zp-gw-source-active,
.zp-gw-source-active:hover {
  background: var(--color-selected);
  color: var(--color-foreground);
  box-shadow: 0 1px 2px -1px color-mix(in oklab, var(--color-foreground) 18%, transparent);
}

.zp-gw-source[disabled] {
  opacity: 0.48;
}

.zp-gw-bulk {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-left: auto;
}

.zp-gw-selected-count,
.zp-gw-readonly {
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  white-space: nowrap;
}

.zp-gw-status {
  max-width: 40%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-ui-sm);
  color: var(--color-foreground-subtle);
}

.zp-gw-status-error {
  color: var(--color-destructive);
}

.zp-gw-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: color-mix(in oklab, var(--color-surface) 55%, transparent);
  color: var(--color-foreground);
  font-family: var(--font-sans);
  font-size: var(--text-ui-sm);
  line-height: 24px;
  white-space: nowrap;
  cursor: default;
  outline: none;
}

.zp-gw-button:hover:not([disabled]) {
  background: var(--color-hover);
}

.zp-gw-button:focus-visible {
  box-shadow: 0 0 0 1px var(--color-ring);
}

.zp-gw-button[disabled] {
  opacity: 0.48;
}

.zp-gw-button-primary {
  border-color: transparent;
  background: var(--color-primary);
  color: var(--color-primary-foreground);
}

.zp-gw-button-primary:hover:not([disabled]) {
  background: color-mix(in oklab, var(--color-primary) 88%, var(--color-foreground));
}

.zp-gw-button-danger {
  border-color: color-mix(in oklab, var(--color-destructive) 55%, var(--color-border));
  color: var(--color-destructive);
}

.zp-gw-button-quiet {
  border-color: transparent;
  background: transparent;
  color: var(--color-foreground-subtle);
}

.zp-gw-row-controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.zp-gw-row-controls-busy {
  opacity: 0.55;
}

.zp-gw-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: var(--color-background);
  box-sizing: border-box;
  cursor: default;
  outline: none;
}

.zp-gw-check:hover {
  border-color: var(--color-foreground-subtle);
}

.zp-gw-check:focus-visible {
  box-shadow: 0 0 0 1px var(--color-ring);
}

.zp-gw-check-checked {
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.zp-gw-check-dot {
  width: 7px;
  height: 4px;
  border-left: 1.5px solid var(--color-primary-foreground);
  border-bottom: 1.5px solid var(--color-primary-foreground);
  transform: rotate(-45deg) translate(0.5px, -1px);
}

.zp-gw-row-action {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  color: var(--color-foreground-subtle);
  font-family: var(--font-sans);
  font-size: var(--text-ui-sm);
  white-space: nowrap;
  cursor: default;
  outline: none;
}

.zp-gw-row-action:hover {
  background: var(--color-hover);
  color: var(--color-foreground);
}

.zp-gw-row-action:focus-visible {
  border-color: var(--color-ring);
}

section[data-testid="git-pane"][data-zp-git-mode="history"] > *:not([data-testid="git-repository-actions"]):not([data-zp-git-modebar]):not([data-zp-git-history]):not([data-zp-gw-overlay]) {
  display: none !important;
}

section[data-testid="git-pane"][data-zp-git-mode="history"] > [data-testid="git-repository-actions"] {
  display: flex !important;
}

.zp-gw-history {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  flex-direction: column;
  background: var(--color-background);
  color: var(--color-foreground);
  font-family: var(--font-sans);
}

.zp-gw-history[data-active="false"] {
  display: none !important;
}

.zp-gw-history-toolbar {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--color-border);
  background: color-mix(in oklab, var(--color-surface) 28%, transparent);
}

.zp-gw-history-title {
  font-size: var(--text-ui-sm);
  font-weight: 500;
  color: var(--color-foreground-subtle);
  white-space: nowrap;
}

.zp-gw-history-controls {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.zp-gw-input,
.zp-gw-select {
  height: 26px;
  min-width: 0;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: color-mix(in oklab, var(--color-background) 80%, var(--color-surface));
  color: var(--color-foreground);
  font-family: var(--font-sans);
  font-size: var(--text-ui-sm);
  outline: none;
  box-sizing: border-box;
}

.zp-gw-input {
  flex: 1 1 150px;
  max-width: 230px;
}

.zp-gw-select {
  flex: 0 1 auto;
  max-width: 170px;
}

.zp-gw-input:focus,
.zp-gw-select:focus {
  border-color: var(--color-ring);
}

.zp-gw-input::placeholder {
  color: var(--color-foreground-subtlest);
}

.zp-gw-history-status {
  flex-shrink: 0;
  max-width: 100%;
  overflow: hidden;
  padding: 3px 10px;
  border-bottom: 1px solid color-mix(in oklab, var(--color-border) 60%, transparent);
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-gw-history-main {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  flex-direction: column;
}

.zp-gw-history-list {
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}

.zp-gw-graph {
  position: relative;
  width: 100%;
  min-width: 0;
}

.zp-gw-graph-content {
  position: relative;
  width: 100%;
  min-width: 0;
}

.zp-gw-graph-svg {
  position: absolute;
  top: 0;
  left: 0;
  overflow: visible;
  pointer-events: none;
}

.zp-gw-commit-row {
  display: flex;
  width: 100%;
  min-width: 0;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 1px;
  padding-right: 10px;
  border: 0;
  border-bottom: 1px solid transparent;
  background: transparent;
  color: var(--color-foreground);
  font-family: var(--font-sans);
  text-align: left;
  box-sizing: border-box;
  cursor: default;
  outline: none;
}

.zp-gw-commit-row:hover {
  background: var(--color-hover);
}

.zp-gw-commit-row:focus-visible {
  box-shadow: inset 0 0 0 1px var(--color-ring);
}

.zp-gw-commit-selected,
.zp-gw-commit-selected:hover {
  background: var(--color-selected);
}

.zp-gw-commit-line {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.zp-gw-refs {
  display: inline-flex;
  min-width: 0;
  flex-shrink: 0;
  align-items: center;
  gap: 3px;
}

.zp-gw-ref {
  display: inline-flex;
  max-width: 108px;
  height: 18px;
  align-items: center;
  overflow: hidden;
  padding: 0 5px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  background: var(--color-surface);
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-gw-ref[data-kind="head"] {
  border-color: color-mix(in oklab, var(--color-primary) 45%, var(--color-border));
  color: var(--color-foreground);
  background: var(--color-selected);
}

.zp-gw-ref[data-kind="tag"] {
  border-color: color-mix(in oklab, var(--color-success) 45%, var(--color-border));
}

.zp-gw-commit-subject {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  color: var(--color-foreground);
  font-size: var(--text-ui-base);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-gw-merge-tag {
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: 4px;
  background: color-mix(in oklab, var(--color-warning) 18%, transparent);
  color: var(--color-warning);
  font-size: var(--text-ui-sm);
  line-height: 16px;
}

.zp-gw-commit-meta {
  display: block;
  overflow: hidden;
  padding-left: 2px;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-gw-load-more {
  display: flex;
  justify-content: center;
  padding: 8px;
}

.zp-gw-state,
.zp-gw-state-error {
  display: flex;
  min-height: 96px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 16px;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  text-align: center;
}

.zp-gw-state-error {
  align-items: flex-start;
  color: var(--color-destructive);
  text-align: left;
}

.zp-gw-state-title {
  margin: 0;
  color: var(--color-foreground);
  font-size: var(--text-ui-base);
  font-weight: 500;
}

.zp-gw-state-desc {
  margin: 0;
}

.zp-gw-detail {
  flex-shrink: 0;
  max-height: 52%;
  overflow: auto;
  border-top: 1px solid var(--color-border);
  background: color-mix(in oklab, var(--color-surface) 45%, transparent);
}

.zp-gw-detail-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border-bottom: 1px solid color-mix(in oklab, var(--color-border) 65%, transparent);
}

.zp-gw-detail-title-row {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.zp-gw-detail-subject {
  min-width: 0;
  flex: 1 1 auto;
  overflow-wrap: anywhere;
  color: var(--color-foreground);
  font-size: var(--text-ui-base);
  font-weight: 500;
}

.zp-gw-detail-meta {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 3px 10px;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
}

.zp-gw-detail-hash {
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

.zp-gw-detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 1px;
}

.zp-gw-branch-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
}

.zp-gw-branch-form .zp-gw-input {
  max-width: none;
  flex: 1 1 140px;
}

.zp-gw-form-error {
  flex-basis: 100%;
  color: var(--color-destructive);
  font-size: var(--text-ui-sm);
  overflow-wrap: anywhere;
}

.zp-gw-files {
  display: flex;
  flex-direction: column;
}

.zp-gw-files-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px 4px;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  font-weight: 500;
}

.zp-gw-warning {
  color: var(--color-warning);
  font-weight: 400;
}

.zp-gw-file {
  min-width: 0;
  border-top: 1px solid color-mix(in oklab, var(--color-border) 45%, transparent);
}

.zp-gw-file-row {
  display: flex;
  width: 100%;
  min-width: 0;
  align-items: center;
  gap: 7px;
  padding: 5px 10px;
  border: 0;
  background: transparent;
  color: var(--color-foreground);
  font-family: var(--font-sans);
  font-size: var(--text-ui-sm);
  text-align: left;
  box-sizing: border-box;
  cursor: default;
  outline: none;
}

.zp-gw-file-row:hover {
  background: var(--color-hover);
}

.zp-gw-file-row:focus-visible {
  box-shadow: inset 0 0 0 1px var(--color-ring);
}

.zp-gw-kind {
  flex-shrink: 0;
  min-width: 28px;
  padding: 0 3px;
  border-radius: 4px;
  background: color-mix(in oklab, var(--color-surface) 70%, var(--color-border));
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  line-height: 17px;
  text-align: center;
}

.zp-gw-kind[data-kind="added"] {
  color: var(--color-diff-added);
}

.zp-gw-kind[data-kind="deleted"] {
  color: var(--color-diff-removed);
}

.zp-gw-kind[data-kind="renamed"] {
  color: var(--color-warning);
}

.zp-gw-file-path {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-gw-file-stats {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: var(--text-ui-sm);
  color: var(--color-foreground-subtle);
}

.zp-gw-file-diff {
  max-height: 360px;
  overflow: auto;
  border-top: 1px solid color-mix(in oklab, var(--color-border) 45%, transparent);
  background: var(--color-background);
}

.zp-gw-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: color-mix(in oklab, var(--color-background) 55%, transparent);
  backdrop-filter: blur(2px);
}

.zp-gw-modal {
  width: min(360px, 90vw);
  padding: 14px 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-popover, var(--color-card, var(--color-background)));
  color: var(--color-foreground);
  box-shadow: 0 18px 40px -18px color-mix(in oklab, var(--color-foreground) 45%, transparent);
  font-family: var(--font-sans);
}

.zp-gw-modal-title {
  margin: 0 0 6px;
  font-size: var(--text-ui-base);
  font-weight: 600;
}

.zp-gw-modal-body {
  margin: 0;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.zp-gw-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 12px;
}
`;

export default styles;
