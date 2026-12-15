export default `
.zc-picker-cards [role="listbox"] {
  display: flex !important;
  flex-direction: row !important;
  align-items: stretch !important;
  height: var(--zc-picker-rail-h, 200px) !important;
  max-height: var(--zc-picker-rail-h, 200px) !important;
  overflow-x: auto !important;
  overflow-y: hidden !important;
  padding: 8px !important;
  scrollbar-width: none !important;
}
.zc-picker-cards [role="listbox"]::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}
.zc-picker-cards [role="listbox"] > div {
  flex: 0 0 auto !important;
}
.zc-picker-cards [role="listbox"] > div > div {
  box-sizing: border-box !important;
  height: 100% !important;
  padding-right: 8px !important;
}
.zc-picker-cards [role="listbox"] > div > div > div {
  height: var(--zc-picker-card-h, 184px) !important;
  width: 100% !important;
  padding: 0 !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-option"] {
  height: 100% !important;
  width: 100% !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: flex-start !important;
  justify-content: center !important;
  gap: 8px !important;
  padding: 12px 14px !important;
  border: 1px solid var(--color-border) !important;
  border-radius: 14px !important;
  background: var(--color-menu) !important;
  overflow: hidden !important;
  text-align: left !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-option"]:hover:not([data-selected="true"]) {
  background: var(--color-menu-hover) !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-option"][data-selected="true"] {
  background: var(--color-selected) !important;
  border-color: var(--color-border-hover) !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-option"] > span {
  display: flex !important;
  flex: 1 1 auto !important;
  flex-wrap: wrap !important;
  align-items: flex-start !important;
  align-content: flex-start !important;
  gap: 6px !important;
  width: 100% !important;
  min-width: 0 !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-option"] [class~="text-foreground"] {
  max-width: 100% !important;
  flex: 0 1 auto !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-option"] [class*="text-foreground-subtlest"]:not([class~="text-foreground"]) {
  display: -webkit-box !important;
  flex: 0 0 100% !important;
  width: 100% !important;
  max-width: 100% !important;
  white-space: normal !important;
  overflow: hidden !important;
  -webkit-box-orient: vertical !important;
  -webkit-line-clamp: var(--zc-picker-desc-lines, 6) !important;
  word-break: break-word !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-section"] {
  height: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 8px !important;
  color: var(--color-foreground-subtle) !important;
  text-align: center !important;
  font-size: 11px !important;
  letter-spacing: 0.08em !important;
  border: 1px dashed var(--color-border) !important;
  border-radius: 14px !important;
  overflow: hidden !important;
}
.zc-picker-cards [data-testid^="prompt-suggestion-status"] {
  height: 100% !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 6px !important;
  padding: 10px 12px !important;
  border: 1px solid var(--color-border) !important;
  border-radius: 14px !important;
  background: var(--color-menu) !important;
  overflow: hidden !important;
  color: var(--color-foreground-subtle) !important;
}
.zc-picker-boards-on .zc-picker-boards {
  display: flex !important;
  gap: 6px !important;
  padding: 8px 8px 0 !important;
  overflow-x: auto !important;
  scrollbar-width: none !important;
}
.zc-picker-boards-on .zc-picker-boards::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}
.zc-picker-boards-on .zc-picker-board {
  flex: 0 0 auto !important;
  height: var(--zc-picker-board-h, 28px) !important;
  padding: 0 10px !important;
  display: inline-flex !important;
  align-items: center !important;
  border: 1px solid var(--color-border) !important;
  border-radius: 999px !important;
  background: transparent !important;
  color: var(--color-foreground-subtle) !important;
  font-size: 12px !important;
  white-space: nowrap !important;
  cursor: pointer;
}
.zc-picker-boards-on .zc-picker-board:hover {
  background: var(--color-menu-hover) !important;
}
.zc-picker-boards-on .zc-picker-board[data-active="true"] {
  background: var(--color-selected) !important;
  color: var(--color-foreground) !important;
  border-color: var(--color-border-hover) !important;
}
.zc-picker-boards-on .zc-picker-multi-count {
  margin-left: auto !important;
  flex: 0 0 auto !important;
  display: inline-flex !important;
  align-items: center !important;
  height: var(--zc-picker-board-h, 28px) !important;
  padding: 0 10px !important;
  border-radius: 999px !important;
  background: var(--color-selected) !important;
  color: var(--color-foreground) !important;
  font-size: 12px !important;
  font-variant-numeric: tabular-nums !important;
  white-space: nowrap !important;
}
.zc-picker-multi [data-testid^="prompt-suggestion-option"] {
  position: relative !important;
}
.zc-picker-multi [data-testid^="prompt-suggestion-option"][data-zc-picked="true"] {
  background: var(--color-selected) !important;
  box-shadow: inset 0 0 0 1px var(--color-border-hover) !important;
}
.zc-picker-multi:not(.zc-picker-cards) [data-testid^="prompt-suggestion-option"][data-zc-picked="true"] {
  padding-right: 24px !important;
}
.zc-picker-multi [data-testid^="prompt-suggestion-option"][data-zc-picked="true"]::after {
  content: "✓";
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 12px;
  line-height: 1;
  color: var(--color-foreground);
  pointer-events: none;
}
.zc-picker-cards.zc-picker-multi [data-testid^="prompt-suggestion-option"][data-zc-picked="true"]::after {
  top: 10px;
  transform: none;
}
.zc-picker-cards.zc-picker-compact [role="listbox"] > div > div > div.zc-picker-stack {
  height: 100% !important;
  width: 100% !important;
  padding: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 6px !important;
}
.zc-picker-cards.zc-picker-compact .zc-picker-stack > div {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  height: auto !important;
  padding: 0 !important;
}
.zc-picker-cards.zc-picker-compact .zc-picker-stack [data-testid^="prompt-suggestion-option"] {
  height: 100% !important;
  width: 100% !important;
  padding: 6px 10px !important;
  gap: 2px !important;
  border-radius: 10px !important;
  justify-content: center !important;
}
.zc-picker-cards.zc-picker-compact .zc-picker-stack [data-testid^="prompt-suggestion-option"][data-zc-picked="true"] {
  padding-right: 22px !important;
}
.zc-picker-cards.zc-picker-compact .zc-picker-stack [data-testid^="prompt-suggestion-option"] > span {
  gap: 1px !important;
}
.zc-picker-cards.zc-picker-compact .zc-picker-stack [data-testid^="prompt-suggestion-option"] [class*="text-foreground-subtlest"]:not([class~="text-foreground"]) {
  display: block !important;
  margin-top: 0 !important;
  -webkit-line-clamp: unset !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  flex: 0 0 auto !important;
  width: 100% !important;
  max-width: 100% !important;
}
.zc-picker-cards.zc-picker-compact .zc-picker-stack [data-testid^="prompt-suggestion-option"][data-zc-picked="true"]::after {
  top: 50%;
  right: 8px;
  transform: translateY(-50%);
}
`;
