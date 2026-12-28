export default `
/* The event tasks panel lives beside the host Automations content. */
[data-zp-event-panel] {
  display: none;
}

[data-automations-content][data-zp-event-view="events"] > [data-zp-event-panel] {
  display: flex;
  flex-direction: column;
  gap: 20px;
  margin-top: 20px;
  min-width: 0;
}

/* Hide host content while our view is active, keeping the page header, the
   official tab row (if present), our standalone tab bar and our panel. */
[data-automations-content][data-zp-event-view="events"]
  > :not(:first-child):not([data-zp-event-panel]):not([data-zp-event-tabbar]):not(:has(> [data-testid="offpeak-tab"])) {
  display: none !important;
}

/* Keep the official tab row visible while our view is active, but hide its
   sibling actions (refresh/create for scheduled tasks) and keep our actions. */
[data-automations-content][data-zp-event-view="events"]
  > :has(> [data-testid="offpeak-tab"])
  > :not([data-testid="offpeak-tab"]):not([data-zp-event-actions]) {
  display: none !important;
}

/* The official selected tab keeps its React-managed active style; neutralize
   it visually while event tasks is the selected tab. */
[data-automations-content][data-zp-event-view="events"]
  [data-testid="offpeak-tab"]
  > button:not([data-testid="event-tasks-tab"]) {
  background-color: transparent !important;
  color: var(--color-foreground-subtle, #9aa0a6) !important;
}

[data-zp-event-panel] .zpe-muted {
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: var(--text-ui-base, 13px);
}

[data-zp-event-panel] .zpe-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

[data-zp-event-panel] .zpe-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 28px;
}

[data-zp-event-panel] .zpe-list-title {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  margin: 0;
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: var(--text-ui-base, 13px);
  font-weight: 500;
  line-height: 20px;
}

[data-zp-event-panel] .zpe-count {
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle, #9aa0a6));
  font-weight: 400;
}

[data-zp-event-panel] .zpe-screen-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
}

[data-zp-event-panel] .zpe-section-title {
  margin: 0;
  color: var(--color-foreground);
  font-size: var(--text-ui-lg, 15px);
  font-weight: var(--font-weight-semibold, 600);
}

[data-zp-event-actions] {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}

.zpe-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.3));
  border-radius: var(--radius-md, 8px);
  background: var(--color-background, transparent);
  color: var(--color-foreground);
  font-family: inherit;
  font-size: var(--text-ui-base, 13px);
  font-weight: 500;
  line-height: 20px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.zpe-btn:hover {
  background: var(--color-hover, var(--color-surface-hover, rgba(127, 127, 127, 0.12)));
}

.zpe-btn:focus-visible {
  outline: none;
  border-color: var(--color-ring, var(--color-border));
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--color-ring, #4f8cff) 30%, transparent);
}

.zpe-btn-sm {
  height: 28px;
  padding: 0 9px;
  font-size: var(--text-ui-sm, 12px);
}

.zpe-btn-primary {
  border-color: transparent;
  background: var(--color-foreground, #e6e6e6);
  color: var(--color-background, #111);
}

.zpe-btn-primary:hover {
  background: color-mix(in oklab, var(--color-foreground, #e6e6e6) 88%, transparent);
}

.zpe-btn-danger {
  border-color: var(--color-destructive, #e5484d);
  color: var(--color-destructive, #e5484d);
}

.zpe-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.3));
  border-radius: var(--radius-md, 8px);
  background: transparent;
  color: var(--color-foreground-subtle, #9aa0a6);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.zpe-icon-btn:hover {
  background: var(--color-hover, var(--color-surface-hover, rgba(127, 127, 127, 0.12)));
  color: var(--color-foreground);
}

.zpe-icon-btn:focus-visible {
  outline: none;
  border-color: var(--color-ring, var(--color-border));
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--color-ring, #4f8cff) 30%, transparent);
}

[data-zp-event-panel] .zpe-notice {
  padding: 8px 12px;
  border-radius: var(--radius-md, 8px);
  background: var(--color-success-surface, rgba(46, 160, 67, 0.16));
  color: var(--color-success-surface-foreground, var(--color-foreground));
  font-size: var(--text-ui-sm, 12px);
}

[data-zp-event-panel] .zpe-error {
  padding: 8px 12px;
  border-radius: var(--radius-md, 8px);
  background: var(--color-destructive-surface, rgba(229, 72, 77, 0.14));
  color: var(--color-destructive, #e5484d);
  font-size: var(--text-ui-sm, 12px);
  overflow-wrap: anywhere;
}

[data-zp-event-panel] .zpe-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  min-height: 226px;
  padding: 20px 16px;
  border: 1px solid var(--color-card-border, var(--color-border, rgba(127, 127, 127, 0.3)));
  border-radius: var(--radius-2xl, 16px);
  background: var(--color-background, transparent);
  text-align: center;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-base, 13px);
}

[data-zp-event-panel] .zpe-empty p {
  margin: 0;
}

[data-zp-event-panel] .zpe-empty-title {
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle, #9aa0a6));
  font-size: var(--text-ui-base, 13px);
  font-weight: 500;
  line-height: 20px;
}

[data-zp-event-panel] .zpe-empty-hint {
  max-width: 560px;
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle, #9aa0a6));
  font-size: var(--text-ui-base, 13px);
  line-height: 20px;
}

[data-zp-event-panel] .zpe-empty-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

[data-zp-event-panel] .zpe-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  grid-auto-rows: 132px;
  gap: 16px;
}

[data-zp-event-panel] .zpe-card {
  position: relative;
  display: flex;
  gap: 12px;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 12px;
  overflow: hidden;
  border: 1px solid var(--color-card-border, var(--color-border, rgba(127, 127, 127, 0.3)));
  border-radius: var(--radius-xl, 12px);
  background: var(--color-background, transparent);
  cursor: pointer;
  transition: background-color 0.15s ease;
}

[data-zp-event-panel] .zpe-card:hover {
  background: var(--color-hover, var(--color-surface-hover, rgba(127, 127, 127, 0.12)));
}

[data-zp-event-panel] .zpe-card:focus-visible {
  outline: none;
  border-color: var(--color-ring, var(--color-border));
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--color-ring, #4f8cff) 30%, transparent);
}

[data-zp-event-panel] .zpe-card-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-width: 0;
}

[data-zp-event-panel] .zpe-card-title {
  display: block;
  padding-right: 48px;
  overflow: hidden;
  color: var(--color-foreground);
  font-size: var(--text-ui-base, 13px);
  font-weight: 500;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

[data-zp-event-panel] .zpe-card-prompt {
  display: -webkit-box;
  height: 40px;
  margin: 0;
  overflow: hidden;
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: var(--text-ui-base, 13px);
  line-height: 20px;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

[data-zp-event-panel] .zpe-card-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 24px;
  min-width: 0;
  margin-top: auto;
  font-size: var(--text-ui-base, 13px);
  line-height: 20px;
}

[data-zp-event-panel] .zpe-card-footer-left {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

[data-zp-event-panel] .zpe-icon-box {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
}

[data-zp-event-panel] .zpe-card-status {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  font-size: var(--text-ui-base, 13px);
  font-weight: 400;
  line-height: 20px;
}

[data-zp-event-panel] .zpe-card-status.is-active {
  color: var(--color-success, #3fb950);
}

[data-zp-event-panel] .zpe-card-status.is-off {
  color: var(--color-foreground-subtle, #9aa0a6);
}

[data-zp-event-panel] .zpe-card-status.is-failed {
  color: var(--color-destructive, #e5484d);
}

[data-zp-event-panel] .zpe-card-status.is-running {
  color: var(--color-progress-surface-foreground, #6aa7ff);
}

[data-zp-event-panel] .zpe-source-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  padding: 2px 8px 2px 4px;
  border-radius: var(--radius-md, 8px);
  background: color-mix(in oklab, var(--color-success, #3fb950) 10%, transparent);
  color: var(--color-success, #3fb950);
  font-size: var(--text-ui-base, 13px);
  font-weight: 400;
  line-height: 20px;
}

[data-zp-event-panel] .zpe-source-chip-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

[data-zp-event-panel] .zpe-source-chip.is-dimmed,
[data-zp-event-panel] .zpe-run-count.is-dimmed {
  opacity: 0.4;
}

[data-zp-event-panel] .zpe-run-count {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--color-surface, rgba(127, 127, 127, 0.08));
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: var(--text-ui-base, 13px);
  font-weight: 400;
  line-height: 20px;
  white-space: nowrap;
}

[data-zp-event-panel] .zpe-card-menu-wrap {
  position: absolute;
  top: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  gap: 4px;
}

[data-zp-event-panel] .zpe-card-menu-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-foreground-subtle, #9aa0a6);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease, background-color 0.15s ease;
}

[data-zp-event-panel] .zpe-card:hover .zpe-card-menu-btn,
[data-zp-event-panel] .zpe-card:focus-within .zpe-card-menu-btn,
[data-zp-event-panel] .zpe-card-menu-btn[aria-expanded="true"] {
  opacity: 1;
}

[data-zp-event-panel] .zpe-card-menu-btn[aria-expanded="true"],
[data-zp-event-panel] .zpe-card-menu-btn:hover {
  background: var(--color-hover, rgba(127, 127, 127, 0.12));
}

[data-zp-event-panel] .zpe-status {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-surface, rgba(127, 127, 127, 0.14));
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}

[data-zp-event-panel] .zpe-status[data-status="succeeded"] {
  background: var(--color-success-surface, rgba(46, 160, 67, 0.16));
  color: var(--color-success, #3fb950);
}

[data-zp-event-panel] .zpe-status[data-status="running"],
[data-zp-event-panel] .zpe-status[data-status="starting"] {
  background: var(--color-progress-surface, rgba(79, 140, 255, 0.16));
  color: var(--color-progress-surface-foreground, #6aa7ff);
}

[data-zp-event-panel] .zpe-status[data-status="failed"] {
  background: var(--color-destructive-surface, rgba(229, 72, 77, 0.14));
  color: var(--color-destructive, #e5484d);
}

[data-zp-event-panel] .zpe-status[data-status="skipped"] {
  background: var(--color-warning-surface, rgba(245, 158, 11, 0.16));
  color: var(--color-warning-surface-foreground, #f5c26b);
}

[data-zp-event-panel] .zpe-meta-item {
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: var(--text-ui-sm, 12px);
  line-height: 18px;
  overflow-wrap: anywhere;
}

[data-zp-event-panel] .zpe-inline-error {
  color: var(--color-destructive, #e5484d);
  font-size: var(--text-ui-sm, 12px);
  line-height: 18px;
  overflow-wrap: anywhere;
}

[data-zp-event-panel] .zpe-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 860px;
  min-width: 0;
}

[data-zp-event-panel] .zpe-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  flex: 1 1 200px;
}

[data-zp-event-panel] .zpe-field-label {
  color: var(--color-foreground);
  font-size: var(--text-ui-sm, 12px);
  font-weight: 500;
  line-height: 18px;
}

[data-zp-event-panel] .zpe-field-hint {
  margin: 0;
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: 12px;
  line-height: 17px;
  overflow-wrap: anywhere;
}

[data-zp-event-panel] .zpe-input,
[data-zp-event-panel] .zpe-select {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 7px 10px;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.3));
  border-radius: var(--radius-md, 8px);
  background: var(--color-background, transparent);
  color: var(--color-foreground);
  font-family: var(--font-sans, inherit);
  font-size: var(--text-ui-base, 13px);
  line-height: 20px;
}

[data-zp-event-panel] .zpe-input:focus,
[data-zp-event-panel] .zpe-select:focus {
  outline: none;
  border-color: var(--color-ring, var(--color-border));
}

[data-zp-event-panel] .zpe-textarea {
  min-height: 84px;
  resize: vertical;
  font-family: inherit;
}

[data-zp-event-panel] textarea[data-testid="event-form-source-code"],
[data-zp-event-panel] textarea[data-testid="event-form-source-config"] {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  line-height: 18px;
  white-space: pre;
}

[data-zp-event-panel] .zpe-trigger-fields,
[data-zp-event-panel] .zpe-model-fields,
[data-zp-event-panel] .zpe-form-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

[data-zp-event-panel] .zpe-form-section {
  padding: 14px;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.3));
  border-radius: var(--radius-xl, 12px);
}

[data-zp-event-panel] .zpe-form-section-title {
  margin: 0;
  color: var(--color-foreground);
  font-size: var(--text-ui-base, 13px);
  font-weight: 600;
}

[data-zp-event-panel] .zpe-inline-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  min-width: 0;
}

[data-zp-event-panel] .zpe-checkbox-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

[data-zp-event-panel] .zpe-checkbox {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: var(--text-ui-base, 13px);
  cursor: pointer;
}

[data-zp-event-panel] .zpe-form-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

[data-zp-event-panel] .zpe-history-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

[data-zp-event-panel] .zpe-history-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 12px;
  border: 1px solid var(--color-card-border, var(--color-border, rgba(127, 127, 127, 0.3)));
  border-radius: var(--radius-lg, 10px);
  background: var(--color-background, transparent);
}

[data-zp-event-panel] .zpe-history-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

[data-zp-event-panel] .zpe-event-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding-left: 18px;
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: var(--text-ui-sm, 12px);
  line-height: 18px;
  overflow-wrap: anywhere;
}

.zpe-menu {
  position: fixed;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 190px;
  padding: 4px;
  border: 1px solid var(--color-popover-border, var(--color-border, rgba(127, 127, 127, 0.3)));
  border-radius: 10px;
  background: var(--color-menu, var(--color-popover, var(--color-background, #1b1b1b)));
  color: var(--color-popover-foreground, var(--color-foreground));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
}

.zpe-menu-item {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: var(--text-ui-base, 13px);
  line-height: 20px;
  text-align: left;
  cursor: pointer;
}

.zpe-menu-item:hover,
.zpe-menu-item:focus-visible {
  background: var(--color-menu-hover, var(--color-hover, rgba(127, 127, 127, 0.12)));
  outline: none;
}

.zpe-menu-item.is-danger {
  color: var(--color-destructive, #e5484d);
}

.zpe-menu-item.is-danger:hover,
.zpe-menu-item.is-danger:focus-visible {
  background: color-mix(in oklab, var(--color-destructive, #e5484d) 12%, transparent);
}

.zpe-menu-icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
}

.zpe-menu-sep {
  height: 1px;
  margin: 4px 0;
  background: var(--color-card-border, var(--color-border, rgba(127, 127, 127, 0.3)));
}

.zpe-tabbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 32px;
}

.zpe-tabbar-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
}

.zpe-tabbar .zpe-tab-btn,
.zpe-tab-btn {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-foreground-subtle, #9aa0a6);
  font-family: inherit;
  font-size: var(--text-ui-base, 13px);
  font-weight: 500;
  cursor: pointer;
}

.zpe-tab-btn:hover {
  background: var(--color-hover, rgba(127, 127, 127, 0.12));
  color: var(--color-foreground);
}

.zpe-tab-btn.is-active {
  background: var(--color-selected, rgba(127, 127, 127, 0.18));
  color: var(--color-foreground);
}
`;
