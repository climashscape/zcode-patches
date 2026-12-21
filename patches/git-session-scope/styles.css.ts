/* Repository picker for the composer and task headers, built from host tokens. */
export default `/* Repository picker for the composer and task headers, built from host tokens. */
.zp-repo-picker {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  flex: 0 1 auto;
  -webkit-app-region: no-drag;
}

div:has(> .zp-repo-picker) {
  flex-wrap: nowrap;
}

.zp-repo-control {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  flex: 0 1 auto;
}

.zp-repo-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 200px;
  height: 28px;
  padding: 0 8px 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--color-foreground, inherit);
  font-family: inherit;
  font-size: var(--text-ui-base, 13px);
  line-height: 1.2;
  cursor: pointer;
  outline: none;
  flex: 0 1 auto;
  -webkit-app-region: no-drag;
}

.zp-repo-trigger:hover,
.zp-repo-control[data-open="true"] .zp-repo-trigger {
  background: var(--color-surface-hover, var(--color-hover, rgba(127, 127, 127, 0.12)));
}

.zp-repo-trigger:focus-visible {
  box-shadow: 0 0 0 2px var(--color-input-border-focused, var(--color-brand, #3b82f6));
}

.zp-repo-trigger-icon,
.zp-repo-trigger-lock,
.zp-repo-chevron {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  color: var(--color-foreground-subtle, #8a8f98);
}

.zp-repo-trigger-lock {
  width: 13px;
  height: 13px;
}

.zp-repo-chevron {
  width: 13px;
  height: 13px;
  transition: transform 120ms ease;
}

.zp-repo-control[data-open="true"] .zp-repo-chevron {
  transform: rotate(180deg);
}

.zp-repo-trigger-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}

.zp-repo-trigger-text[data-placeholder="true"] {
  color: var(--color-foreground-subtle, #8a8f98);
}

.zp-repo-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-foreground-subtle, #8a8f98);
  font-family: inherit;
  font-size: var(--text-ui-base, 13px);
  line-height: 1;
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.zp-repo-refresh-icon {
  width: 14px;
  height: 14px;
}

.zp-repo-refresh:hover:not(:disabled) {
  background: var(--color-surface-hover, var(--color-hover, rgba(127, 127, 127, 0.12)));
  color: var(--color-foreground, inherit);
}

.zp-repo-refresh:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-input-border-focused, var(--color-brand, #3b82f6));
}

.zp-repo-refresh:disabled {
  cursor: default;
  opacity: 0.5;
}

.zp-repo-menu {
  position: fixed;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 1px;
  box-sizing: border-box;
  padding: 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  border: 1px solid var(--color-popover-border, var(--color-border, rgba(127, 127, 127, 0.3)));
  border-radius: 10px;
  background: var(--color-menu, var(--color-popover, #1e1e1e));
  color: var(--color-foreground, inherit);
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.32),
    0 2px 8px rgba(0, 0, 0, 0.18);
}

.zp-repo-menu > * {
  flex-shrink: 0;
}

.zp-repo-menu-label {
  padding: 6px 8px 4px;
  font-size: var(--text-ui-sm, 12px);
  font-weight: 500;
  line-height: 1.2;
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle, #8a8f98));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-repo-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 30px;
  box-sizing: border-box;
  padding: 5px 6px 5px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-foreground, inherit);
  font-family: inherit;
  font-size: var(--text-ui-base, 13px);
  line-height: 1.35;
  text-align: left;
  cursor: default;
  outline: none;
}

.zp-repo-option:hover:not(:disabled),
.zp-repo-option[data-active="true"]:not(:disabled) {
  background: var(--color-menu-hover, var(--color-surface-hover, rgba(127, 127, 127, 0.12)));
}

.zp-repo-option:disabled,
.zp-repo-option[aria-disabled="true"] {
  color: var(--color-foreground-subtle, #8a8f98);
  opacity: 0.72;
}

.zp-repo-option-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-repo-option-meta {
  flex: 0 0 auto;
  font-size: var(--text-ui-sm, 12px);
  color: var(--color-foreground-subtle, #8a8f98);
  white-space: nowrap;
}

.zp-repo-option-check {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  color: var(--color-foreground, inherit);
  opacity: 0;
}

.zp-repo-option[aria-selected="true"] .zp-repo-option-check {
  opacity: 1;
}
`;
