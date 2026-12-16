// The unit's stylesheet. The engine prefixes every selector with the unit's runtime guard.
export default `
[data-zp-longshot-button] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-foreground, #d4d4d4);
  cursor: pointer;
  padding: 0;
  margin-left: 2px;
  flex: none;
  -webkit-app-region: no-drag;
}
[data-zp-longshot-button]:hover {
  background: var(--color-hover, rgba(255, 255, 255, 0.08));
  color: var(--color-foreground, #fff);
}
[data-zp-longshot-button]:disabled {
  opacity: 0.45;
  cursor: default;
}

/* Detached conversation window: the workspace header is hidden there, so the
   button lives in the small window's own titlebar. The toolbar sits below that
   titlebar; the toast stays inside the titlebar band, above the area the
   export captures (the conversation frame below it). */
html[data-zp-conversation-window] #zp-conversation-titlebar [data-zp-longshot-button] {
  width: 28px;
  height: 28px;
  margin-left: 0;
  color: var(--color-foreground-subtle, #9aa0a6);
}
html[data-zp-conversation-window] #zp-conversation-titlebar [data-zp-longshot-button]:hover {
  background: var(--color-surface-hover, rgba(127, 127, 127, 0.14));
  color: var(--color-foreground, #e6e6e6);
}
html[data-zp-conversation-window] #zp-longshot-bar {
  top: 48px;
}
html[data-zp-conversation-window] #zp-longshot-toast {
  top: 4px;
  z-index: 2147483647;
}

#zp-longshot-bar {
  position: fixed;
  z-index: 2147483000;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 8px;
  border: 1px solid var(--color-border, rgba(128, 128, 128, 0.35));
  background: var(--color-popover, #1f1f1f);
  color: var(--color-foreground, #e5e5e5);
  font: 12px/1 system-ui, sans-serif;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  -webkit-app-region: no-drag;
  white-space: nowrap;
}
#zp-longshot-bar button {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-foreground, #e5e5e5);
  cursor: pointer;
  font: inherit;
  padding: 7px 9px;
}
#zp-longshot-bar button:hover {
  background: var(--color-hover, rgba(255, 255, 255, 0.08));
}
#zp-longshot-bar button[data-act='start'].is-set,
#zp-longshot-bar button[data-act='end'].is-set {
  background: var(--color-selected, rgba(76, 141, 255, 0.22));
  color: var(--color-foreground, #fff);
}
#zp-longshot-bar button[data-act='export'],
#zp-longshot-bar button[data-act='export-clip'] {
  color: #fff;
  font-weight: 600;
}
#zp-longshot-bar button:disabled {
  opacity: 0.4;
  cursor: default;
}

#zp-longshot-sel-layer {
  position: fixed;
  inset: 0;
  z-index: 2147482990;
  pointer-events: none;
}
#zp-longshot-sel-layer .zp-ls-shade {
  position: fixed;
  background: rgba(0, 0, 0, 0.28);
  pointer-events: none;
}
#zp-longshot-sel-layer .zp-ls-line {
  position: fixed;
  height: 2px;
  background: var(--color-accent, #4c8dff);
  pointer-events: none;
}
#zp-longshot-sel-layer .zp-ls-line > span {
  position: absolute;
  top: -20px;
  left: 6px;
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--color-accent, #4c8dff);
  color: #fff;
  font: 11px/1.2 system-ui, sans-serif;
}

#zp-longshot-toast {
  position: fixed;
  z-index: 2147483000;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--color-border, rgba(128, 128, 128, 0.35));
  background: var(--color-popover, #1f1f1f);
  color: var(--color-foreground, #e5e5e5);
  font: 12px/1 system-ui, sans-serif;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  max-width: 70vw;
  white-space: nowrap;
  overflow: hidden;
  -webkit-app-region: no-drag;
}
#zp-longshot-toast[data-state='error'] {
  border-color: var(--color-danger, #e5484d);
}
#zp-longshot-toast .zp-ls-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
#zp-longshot-toast .zp-ls-bar {
  width: 80px;
  height: 3px;
  border-radius: 2px;
  background: rgba(128, 128, 128, 0.3);
  overflow: hidden;
  flex: none;
}
#zp-longshot-toast .zp-ls-bar > i {
  display: block;
  height: 100%;
  width: 0;
  background: var(--color-accent, #4c8dff);
  transition: width 0.2s;
}
#zp-longshot-toast .zp-ls-cancel {
  border: 0;
  background: transparent;
  color: var(--color-foreground-subtle, #a3a3a3);
  cursor: pointer;
  font: inherit;
  padding: 2px 4px;
  flex: none;
}
#zp-longshot-toast .zp-ls-spin {
  width: 10px;
  height: 10px;
  border: 2px solid rgba(128, 128, 128, 0.4);
  border-top-color: var(--color-foreground, #ddd);
  border-radius: 50%;
  animation: zp-ls-spin 0.8s linear infinite;
  flex: none;
}
@keyframes zp-ls-spin {
  to {
    transform: rotate(360deg);
  }
}

/* Capture state: set on <body> while frames are taken, so that nothing that is
   not conversation content shows up in the image. Other units may key off the
   same attribute to hide their own overlays. */
body[data-zp-capture] #zp-longshot-bar,
body[data-zp-capture] #zp-longshot-sel-layer {
  display: none !important;
}
body[data-zp-capture] [data-v4-composer-dock] {
  visibility: hidden !important;
}
body[data-zp-capture] [data-testid='v4-turn-navigator'] {
  visibility: hidden !important;
}
body[data-zp-capture] [data-testid='v4-timeline'] {
  scrollbar-width: none !important;
}
body[data-zp-capture] [data-testid='v4-timeline']::-webkit-scrollbar {
  width: 0 !important;
  height: 0 !important;
}
`;
