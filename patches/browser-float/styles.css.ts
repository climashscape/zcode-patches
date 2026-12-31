const styles = `
.zp-bf {
  position: fixed;
  z-index: 40;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xl, 12px);
  background: var(--color-background);
  box-shadow:
    0 16px 40px -12px rgba(0, 0, 0, 0.45),
    0 2px 8px rgba(0, 0, 0, 0.18);
  color: var(--color-foreground);
  font-family: var(--font-sans, inherit);
  font-size: var(--text-ui-sm, 12px);
}

.zp-bf[data-visible='false'] {
  display: none;
}

body:has([data-testid='settings-page']) .zp-bf {
  display: none;
}

.zp-bf[data-collapsed='true'] {
  min-height: 0;
}

.zp-bf[data-collapsed='true'] .zp-bf-tabs,
.zp-bf[data-collapsed='true'] .zp-bf-body {
  display: none;
}

.zp-bf-head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 6px 0 12px;
  border-bottom: 1px solid color-mix(in oklab, var(--color-border) 60%, transparent);
  background: color-mix(in oklab, var(--color-surface) 55%, var(--color-background));
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.zp-bf-head:active {
  cursor: grabbing;
}

.zp-bf-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-ui-base, 13px);
  font-weight: 600;
}

.zp-bf-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
}

.zp-bf-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-md, 6px);
  background: transparent;
  color: var(--color-foreground-subtle);
  font: inherit;
  cursor: pointer;
}

.zp-bf-btn:hover {
  background: var(--color-hover);
  color: var(--color-foreground);
}

.zp-bf-btn[data-active='true'] {
  background: var(--color-selected);
  color: var(--color-foreground);
}

.zp-bf-tabs {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 6px;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid color-mix(in oklab, var(--color-border) 60%, transparent);
  background: color-mix(in oklab, var(--color-surface) 30%, transparent);
  scrollbar-width: none;
}

.zp-bf-tabs::-webkit-scrollbar {
  display: none;
}

.zp-bf-tab {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 5px;
  min-width: 56px;
  max-width: 170px;
  height: 24px;
  padding: 0 3px 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-md, 6px);
  background: transparent;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm, 12px);
  cursor: default;
  user-select: none;
}

.zp-bf-tab:hover {
  background: var(--color-hover);
  color: var(--color-foreground);
}

.zp-bf-tab[data-active='true'] {
  background: var(--color-selected);
  color: var(--color-foreground);
}

.zp-bf-tab-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-bf-tab-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.55;
}

.zp-bf-tab-favicon {
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  border-radius: 3px;
  object-fit: contain;
}

.zp-bf-tab-close {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  opacity: 0.6;
}

.zp-bf-tab-close:hover {
  background: var(--color-hover);
  opacity: 1;
}

.zp-bf-body {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  background: var(--color-background);
}

.zp-bf-pane {
  display: none;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.zp-bf-pane[data-active='true'] {
  display: flex;
}

.zp-bf-pane[data-active='true'] > * {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.zp-bf-settings {
  position: absolute;
  inset: 0;
  overflow-y: auto;
  padding: 10px 12px 14px;
  background: var(--color-background);
}

.zp-bf-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.zp-bf-settings-title {
  font-size: var(--text-ui-base, 13px);
  font-weight: 600;
}

.zp-bf-settings-close {
  padding: 2px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-foreground-subtle);
  font: inherit;
  cursor: pointer;
}

.zp-bf-settings-close:hover {
  background: var(--color-hover);
  color: var(--color-foreground);
}

.zp-bf-resize {
  position: absolute;
  z-index: 30;
  touch-action: none;
}

.zp-bf-resize-n,
.zp-bf-resize-s {
  right: 10px;
  left: 10px;
  height: 6px;
  cursor: ns-resize;
}

.zp-bf-resize-n {
  top: 0;
}

.zp-bf-resize-s {
  bottom: 0;
}

.zp-bf-resize-e,
.zp-bf-resize-w {
  top: 10px;
  bottom: 10px;
  width: 6px;
  cursor: ew-resize;
}

.zp-bf-resize-e {
  right: 0;
}

.zp-bf-resize-w {
  left: 0;
}

.zp-bf-resize-ne,
.zp-bf-resize-nw,
.zp-bf-resize-se,
.zp-bf-resize-sw {
  width: 12px;
  height: 12px;
}

.zp-bf-resize-nw {
  top: 0;
  left: 0;
  cursor: nwse-resize;
}

.zp-bf-resize-ne {
  top: 0;
  right: 0;
  cursor: nesw-resize;
}

.zp-bf-resize-sw {
  bottom: 0;
  left: 0;
  cursor: nesw-resize;
}

.zp-bf-resize-se {
  right: 0;
  bottom: 0;
  cursor: nwse-resize;
}

.zp-bf-resize-se::after {
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 7px;
  height: 7px;
  border-right: 1.5px solid var(--color-foreground-subtle);
  border-bottom: 1.5px solid var(--color-foreground-subtle);
  content: '';
  opacity: 0.4;
  pointer-events: none;
}
`;

export default styles;
