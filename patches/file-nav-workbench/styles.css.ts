const styles = `
[data-zp-fnb-header-actions] {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 1px;
  padding-right: 2px;
}

[data-zp-fnb-history-wrap] {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 1px;
}

[data-zp-fnb-history-badge] {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: var(--radius-md);
  background: var(--color-selected);
  color: var(--color-foreground-subtle);
  font-family: var(--font-mono);
  font-size: var(--text-ui-xs);
  line-height: 16px;
  text-align: center;
  pointer-events: none;
}

[data-zp-fnb-history-popover] {
  position: fixed;
  z-index: 80;
  width: 320px;
  max-width: calc(100vw - 16px);
  max-height: 360px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid color-mix(in oklab, var(--color-border) 50%, transparent);
  border-radius: var(--radius-xl);
  background: var(--color-background);
  color: var(--color-foreground);
  box-shadow: 0 12px 32px color-mix(in oklab, var(--color-foreground) 16%, transparent);
  font-family: var(--font-sans);
}

[data-zp-fnb-history-title] {
  padding: 4px 6px;
  color: var(--color-foreground-subtlest);
  font-size: var(--text-ui-sm);
  line-height: 20px;
}

[data-zp-fnb-history-item] {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  width: 100%;
  min-width: 0;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-foreground-subtle);
  font-family: var(--font-sans);
  font-size: var(--text-ui-base);
  text-align: left;
  cursor: pointer;
}

[data-zp-fnb-history-item]:hover,
[data-zp-fnb-history-item][data-current="true"] {
  background: var(--color-selected);
  color: var(--color-foreground);
}

[data-zp-fnb-tabs] {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 6px;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid color-mix(in oklab, var(--color-border) 50%, transparent);
  background: color-mix(in oklab, var(--color-surface) 30%, transparent);
  font-family: var(--font-sans);
  scrollbar-width: none;
}

[data-zp-fnb-tabs]::-webkit-scrollbar {
  display: none;
}

[data-zp-fnb-tab] {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 4px;
  height: 28px;
  min-width: 60px;
  max-width: 156px;
  padding: 0 4px 0 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-lg);
  background: transparent;
  color: var(--color-foreground-subtle);
  font-family: var(--font-sans);
  font-size: var(--text-ui-base);
  line-height: 20px;
  cursor: default;
  outline: none;
}

[data-zp-fnb-tab]:hover {
  background: var(--color-hover);
  color: var(--color-foreground);
}

[data-zp-fnb-tab][data-active="true"] {
  background: var(--color-selected);
  color: var(--color-foreground);
  box-shadow: 0 1px 2px -1px color-mix(in oklab, var(--color-foreground) 10%, transparent);
}

[data-zp-fnb-tab]:focus-visible {
  border-color: var(--color-ring);
}

[data-zp-fnb-tab-title] {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

[data-zp-fnb-tab][data-preview="true"] [data-zp-fnb-tab-title] {
  font-style: italic;
}

[data-zp-fnb-pin-button] {
  opacity: 0;
}

[data-zp-fnb-tab]:hover [data-zp-fnb-pin-button],
[data-zp-fnb-tab][data-active="true"] [data-zp-fnb-pin-button],
[data-zp-fnb-tab][data-pinned="true"] [data-zp-fnb-pin-button],
[data-zp-fnb-pin-button]:focus-visible {
  opacity: 1;
}

[data-zp-fnb-pin-button]:hover {
  background: var(--color-hover);
  color: var(--color-foreground);
}

[data-zp-fnb-tab][data-pinned="true"] [data-zp-fnb-pin-button] {
  color: var(--color-foreground-subtle);
}

[data-zp-fnb-quickopen-backdrop] {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 12vh 16px 16px;
  background: color-mix(in oklab, var(--color-background) 65%, transparent);
  backdrop-filter: blur(2px);
}

[data-zp-fnb-quickopen-dialog] {
  display: flex;
  flex-direction: column;
  width: min(600px, calc(100vw - 32px));
  max-height: min(520px, calc(100vh - 24vh));
  overflow: hidden;
  border: 1px solid color-mix(in oklab, var(--color-border) 50%, transparent);
  border-radius: var(--radius-xl);
  background: var(--color-background);
  color: var(--color-foreground);
  box-shadow: 0 16px 48px color-mix(in oklab, var(--color-foreground) 18%, transparent);
  font-family: var(--font-sans);
}

[data-zp-fnb-quickopen-input-wrap] {
  padding: 8px;
  border-bottom: 1px solid color-mix(in oklab, var(--color-border) 50%, transparent);
}

[data-zp-fnb-search-input] {
  box-sizing: border-box;
  height: 28px;
  width: 100%;
  min-width: 0;
  padding: 0 8px;
  border: 1px solid var(--color-input-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-foreground);
  font-family: var(--font-sans);
  font-size: var(--text-ui-base);
  outline: none;
}

[data-zp-fnb-search-input]:focus-visible {
  border-color: var(--color-input-border-focused);
  background: var(--color-input-focused);
}

[data-testid="workspace-file-tree-panel"] input[type="text"] {
  height: 28px;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-foreground);
  font-family: var(--font-sans);
  font-size: var(--text-ui-base);
}

[data-testid="workspace-file-tree-panel"] input[type="text"]:focus-visible {
  background: var(--color-input-focused);
}

[data-zp-fnb-quickopen-list] {
  min-height: 0;
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 4px;
}

[data-zp-fnb-section-label] {
  padding: 4px 6px 2px;
  color: var(--color-foreground-subtlest);
  font-size: var(--text-ui-sm);
  line-height: 18px;
}

[data-zp-fnb-quickopen-item] {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  width: 100%;
  min-width: 0;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-foreground-subtle);
  font-family: var(--font-sans);
  font-size: var(--text-ui-base);
  text-align: left;
  cursor: pointer;
}

[data-zp-fnb-quickopen-item]:hover {
  background: var(--color-hover);
  color: var(--color-foreground);
}

[data-zp-fnb-quickopen-item][data-selected="true"] {
  border-color: var(--color-input-border-focused);
  background: var(--color-selected);
  color: var(--color-foreground);
}

[data-zp-fnb-item-name] {
  flex-shrink: 0;
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-foreground);
}

[data-zp-fnb-item-path] {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-foreground-subtlest);
  font-family: var(--font-mono);
}

[data-zp-fnb-quickopen-empty] {
  padding: 16px 8px;
  color: var(--color-foreground-subtlest);
  font-size: var(--text-ui-base);
  text-align: center;
}

[data-zp-fnb-quickopen-footer] {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding: 6px 8px;
  border-top: 1px solid color-mix(in oklab, var(--color-border) 50%, transparent);
  color: var(--color-foreground-subtlest);
  font-size: var(--text-ui-sm);
  line-height: 18px;
}

[data-zp-fnb-status] {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  height: 24px;
  padding: 0 8px;
  overflow: hidden;
  border-top: 1px solid color-mix(in oklab, var(--color-border) 50%, transparent);
  background: color-mix(in oklab, var(--color-surface) 30%, transparent);
  color: var(--color-foreground-subtle);
  font-family: var(--font-sans);
  font-size: var(--text-ui-sm);
  line-height: 18px;
}

[data-zp-fnb-status-name] {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-foreground);
}

[data-zp-fnb-status-part] {
  flex-shrink: 0;
  white-space: nowrap;
  color: var(--color-foreground-subtlest);
}

[data-zp-fnb-status-part][data-kind="readonly"] {
  padding: 0 5px;
  border: 1px solid color-mix(in oklab, var(--color-border) 60%, transparent);
  border-radius: var(--radius-md);
  font-size: var(--text-ui-xs);
  line-height: 16px;
}

[data-zp-fnb-status-spacer] {
  min-width: 0;
  flex: 1 1 auto;
}

[data-zp-fnb-breadcrumb-path] {
  cursor: pointer;
}

[data-zp-fnb-breadcrumb-path]:hover,
[data-zp-fnb-breadcrumb-path]:focus-visible {
  color: var(--color-foreground);
  text-decoration: underline;
  outline: none;
}

[data-file-manager-pane] [data-zp-fnb-active-line="true"] {
  background: var(--color-selected) !important;
  box-shadow: inset 2px 0 0 var(--color-input-border-focused);
}

[data-file-manager-pane] [role="treeitem"][data-zp-fnb-focus="true"] {
  border-color: var(--color-input-border-focused);
}

[data-file-manager-pane] [role="treeitem"][data-zp-fnb-reveal="true"] {
  border-color: var(--color-input-border-focused);
  background: color-mix(in oklab, var(--color-selected) 75%, transparent);
}

@container (max-width: 383px) {
  [data-zp-fnb-reveal-action] {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  [data-zp-fnb-tab],
  [data-zp-fnb-quickopen-item],
  [data-zp-fnb-history-item] {
    transition: none;
  }
}
`;

export default styles;
