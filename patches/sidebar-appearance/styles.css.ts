export default `/* The three quick actions leave the navigation column and sit in the logo row, as squares like back/forward. */
html.platform-linux-desktop [data-testid="task-new-button"] {
  position: fixed !important;
  top: var(--zp-sidebar-top, 12px) !important;
  left: var(--zp-sidebar-new-left, 120px) !important;
  z-index: 50 !important;
  pointer-events: auto !important;
  -webkit-app-region: no-drag !important;
  width: var(--zp-sidebar-new-width, 64px) !important;
  height: 32px !important;
  font-size: 0 !important;
  gap: 0 !important;
  padding: 0 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  overflow: hidden !important;
  border-radius: 8px !important;
}

/* The new-task button shows its icon only; the label and the shortcut hint go. */
html.platform-linux-desktop [data-testid="task-new-button"] span,
html.platform-linux-desktop [data-testid="task-new-button"] kbd {
  display: none !important;
}

html.platform-linux-desktop [data-testid="automations-open"] {
  position: fixed !important;
  top: var(--zp-sidebar-top, 12px) !important;
  left: var(--zp-sidebar-automations-left, 188px) !important;
  z-index: 50 !important;
  pointer-events: auto !important;
  -webkit-app-region: no-drag !important;
  width: 32px !important;
  height: 32px !important;
  font-size: 0 !important;
  gap: 0 !important;
  padding: 0 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
}

html.platform-linux-desktop [data-testid="plugin-store-sidebar-open"] {
  position: fixed !important;
  top: var(--zp-sidebar-top, 12px) !important;
  left: var(--zp-sidebar-plugins-left, 224px) !important;
  z-index: 50 !important;
  pointer-events: auto !important;
  -webkit-app-region: no-drag !important;
  width: 32px !important;
  height: 32px !important;
  font-size: 0 !important;
  gap: 0 !important;
  padding: 0 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
}

html.platform-linux-desktop [data-testid="env-apps-sidebar-open"] {
  position: fixed !important;
  top: var(--zp-sidebar-top, 12px) !important;
  left: var(--zp-sidebar-env-apps-left, 260px) !important;
  z-index: 50 !important;
  pointer-events: auto !important;
  -webkit-app-region: no-drag !important;
  width: 32px !important;
  height: 32px !important;
  font-size: 0 !important;
  gap: 0 !important;
  padding: 0 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
}

/* No divider above the task list. */
html.platform-linux-desktop [data-testid="sidebar-task-list-region"] {
  border-top: 0 !important;
}

/* The quick actions are fixed now, so the padding that used to make room for them is empty space. */
html.platform-linux-desktop [data-testid="sidebar-primary-navigation"]:has(>[data-testid="task-new-button"]) {
  padding-top: 0 !important;
  padding-bottom: 0 !important;
}

html.platform-linux-desktop [data-project-sidebar-panel="navigation"]:has(>[data-testid="sidebar-primary-navigation"]>[data-testid="task-new-button"])>[data-testid="sidebar-task-list-region"] {
  padding-top: 0 !important;
}

/* Center the new-task icon: every wrapper inside the button becomes a centered flex box. */
html.platform-linux-desktop [data-testid="task-new-button"]>div>div {
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;
}

html.platform-linux-desktop .bg-sidebar button[data-size="icon"] svg:not([class*="size-"]),
html.platform-linux-desktop .bg-sidebar button[class*="size-icon"] svg:not([class*="size-"]),
html.platform-linux-desktop .bg-sidebar button[class*="icon"] svg:not([class*="size-"]),
html.platform-linux-desktop .bg-sidebar button svg.lucide-plus {
  margin-left: 2px !important;
}

html.platform-linux-desktop [data-testid="task-new-button"] div {
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  margin: 0 !important;
}
`;
