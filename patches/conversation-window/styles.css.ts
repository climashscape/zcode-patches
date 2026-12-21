export default `
/* Detached conversation window feature. Colors follow the host's design tokens. */

/* ---- Main window detached placeholder tab -------------------------------- */
.zp-detach-running {
  display: inline-block;
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 9999px;
  background: var(--color-foreground-subtlest, #8a8f98);
  opacity: 0.45;
}

.zp-detach-running[data-zp-detach-running="true"] {
  background: var(--color-success, #3fb950);
  opacity: 1;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-success, #3fb950) 22%, transparent);
}

.zp-detach-recall {
  display: inline-flex;
  height: 24px;
  flex: none;
  align-items: center;
  justify-content: center;
  margin-left: 2px;
  padding: 0 8px;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.25));
  border-radius: 8px;
  background: transparent;
  color: var(--color-foreground-subtle, #8a8f98);
  font-size: var(--text-ui-xs, 12px);
  font-weight: var(--font-weight-medium, 500);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.zp-detach-recall:hover {
  background: var(--color-surface-hover, rgba(127, 127, 127, 0.12));
  color: var(--color-foreground, #e6e6e6);
}

/* ---- Task row context menu item ------------------------------------------ */
.zp-detach-menu-item {
  position: relative;
  display: flex;
  min-height: 28px;
  align-items: center;
  padding: 6px 8px;
  border-radius: 6px;
  color: var(--color-foreground, inherit);
  font-size: var(--text-ui-base, 13px);
  line-height: 1.25;
  cursor: default;
  outline: none;
  user-select: none;
}

.zp-detach-menu-item:hover,
.zp-detach-menu-item:focus-visible {
  background: var(--color-surface-hover, rgba(127, 127, 127, 0.14));
}

.zp-detach-dragging {
  opacity: 0.55;
}

/* ---- Small conversation window -------------------------------------------
   Mirror the main window's shell: a 16px-rounded gray window surface with a
   4px ring around the inset 12px titlebar/content panel. */
html[data-zp-conversation-window] #root {
  box-sizing: border-box;
  height: 100dvh;
  /* 4px outer ring + 40px titlebar; the frame fills the remaining area. */
  padding: 44px 4px 4px;
  overflow: hidden;
  border-radius: 16px;
  background: var(--color-background-win-alt, #2b2b2b) !important;
}

html[data-zp-conversation-window] #root > div.relative {
  /* The host nests a h-dvh shell wrapper; keep it inside the padded #root. */
  height: 100% !important;
  max-height: 100% !important;
}

html[data-zp-conversation-window].window-transforming:not(.window-maximized) #root {
  clip-path: inset(0 round 16px);
  -webkit-clip-path: inset(0 round 16px);
}

html[data-zp-conversation-window].window-maximized #root {
  border-radius: 0;
}

html[data-zp-conversation-window] [data-desktop-window-frame="true"] {
  /* The host frame (h-dvh) is the inset panel below the self-drawn titlebar. */
  box-sizing: border-box;
  width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.25)) !important;
  border-top: 0 !important;
  border-radius: 0 0 12px 12px !important;
  clip-path: inset(0 round 0 0 12px 12px) !important;
  -webkit-clip-path: inset(0 round 0 0 12px 12px) !important;
  background: var(--color-background, #161616) !important;
}

html[data-zp-conversation-window] [data-workspace-sidebar-panel],
html[data-zp-conversation-window] [data-testid="resizable-handle"],
html[data-zp-conversation-window] [data-sidebar-divider-extension],
html[data-zp-conversation-window] [class*="topoverlayer"],
html[data-zp-conversation-window] [data-testid="app-header"] {
  display: none !important;
}

html[data-zp-conversation-window] #content {
  min-width: 0 !important;
  width: 100% !important;
  padding: 0 !important;
}

/* The full-view panel tab strip belongs to the main window; the small window
   only shows the conversation hosted below it. */
html[data-zp-conversation-window] [data-workspace-side-frame] [data-slot="tabs-list"],
html[data-zp-conversation-window] [data-workspace-side-frame] [role="tablist"] {
  display: none !important;
}

html[data-zp-conversation-window] [data-workspace-side-frame] {
  border: 0 !important;
  box-shadow: none !important;
  visibility: hidden;
  pointer-events: none;
}

html[data-zp-conversation-window] [data-workspace-conversation-frame] {
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}

#zp-conversation-titlebar {
  position: fixed;
  top: 4px;
  right: 4px;
  left: 4px;
  z-index: 2147483646;
  display: flex;
  box-sizing: border-box;
  height: 40px;
  align-items: center;
  gap: 4px;
  padding: 0 8px 0 14px;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.25));
  border-radius: 12px 12px 0 0;
  clip-path: inset(0 round 12px 12px 0 0);
  -webkit-clip-path: inset(0 round 12px 12px 0 0);
  background: var(--color-background, var(--color-background-win-alt, #111));
  color: var(--color-foreground, #e6e6e6);
  -webkit-app-region: drag;
  user-select: none;
}

.zp-detached-title {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  color: var(--color-foreground, #e6e6e6);
  font-size: var(--text-ui-base, 13px);
  font-weight: var(--font-weight-medium, 500);
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zp-detached-btn {
  display: inline-flex;
  width: 28px;
  height: 28px;
  flex: none;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-foreground-subtle, #9aa0a6);
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.zp-detached-btn:hover {
  background: var(--color-surface-hover, rgba(127, 127, 127, 0.14));
  color: var(--color-foreground, #e6e6e6);
}

.zp-detached-btn[aria-pressed="true"] {
  background: var(--color-selected, rgba(127, 127, 127, 0.24));
  color: var(--color-foreground, #e6e6e6);
}

.zp-detached-close:hover {
  background: var(--color-destructive, #e5484d);
  color: #ffffff;
}
`;
