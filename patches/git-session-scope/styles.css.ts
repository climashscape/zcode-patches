/* Git repository picker for draft and task headers in a multi-repo workspace. */
export default `/* Git repository picker for draft and task headers in a multi-repo workspace. */
.zp-repo-picker {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.zp-repo-picker-label {
  flex-shrink: 0;
  font-size: var(--text-ui-sm, 12px);
  color: var(--color-foreground-subtle, #8a8f98);
  white-space: nowrap;
}

.zp-repo-select {
  min-width: 84px;
  max-width: 220px;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.3));
  border-radius: var(--radius-md, 8px);
  background: var(--color-background, transparent);
  color: var(--color-foreground, inherit);
  font-size: var(--text-ui-base, 13px);
  line-height: 1.2;
  outline: none;
  -webkit-app-region: no-drag;
}

.zp-repo-select:hover {
  background: var(--color-surface-hover, rgba(127, 127, 127, 0.12));
}

.zp-repo-select:focus-visible {
  border-color: var(--color-input-border-focused, var(--color-brand, #3b82f6));
}

.zp-repo-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-md, 8px);
  background: transparent;
  color: var(--color-foreground-subtle, #8a8f98);
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.zp-repo-refresh:hover:not(:disabled) {
  background: var(--color-surface-hover, rgba(127, 127, 127, 0.12));
  color: var(--color-foreground, inherit);
}

.zp-repo-refresh:disabled {
  cursor: default;
  opacity: 0.5;
}
`;
