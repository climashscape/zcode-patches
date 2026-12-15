export default `
#zp-usage-capsule {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border: 0.5px solid var(--color-input-border, var(--color-border));
  border-radius: 999px;
  background: var(--color-input, var(--color-surface));
  color: var(--color-foreground);
  font: inherit;
  font-size: var(--text-ui-base);
  line-height: 1;
  cursor: pointer;
  transition: background-color .12s ease, border-color .12s ease, transform .08s ease;
}
#zp-usage-capsule:hover {
  border-color: var(--color-input-border-hover, var(--color-border));
  background: color-mix(in srgb, var(--color-input, var(--color-surface)) 70%, var(--color-surface));
}
#zp-usage-capsule:active { transform: scale(.96); }
#zp-usage-capsule:focus-visible {
  outline: 2px solid var(--color-input-border-focused, var(--color-accent));
  outline-offset: 2px;
}
#zp-usage-capsule[data-open="1"] {
  border-color: var(--color-input-border-hover, var(--color-border));
  background: var(--color-selected, var(--color-surface));
}
#zp-usage-capsule .zp-usage-capsule-label {
  max-width: 8rem;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
#zp-usage-capsule .zp-usage-capsule-pct {
  color: var(--color-foreground-subtle);
  font-variant-numeric: tabular-nums;
}
#zp-usage-capsule[data-warn="1"] .zp-usage-capsule-pct { color: var(--color-warning); }
#zp-usage-capsule.zp-usage-floating {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 70;
  height: 36px;
  padding: 0 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, .28);
}
#zp-usage-panel {
  box-sizing: border-box;
  position: fixed;
  z-index: 69;
  display: none;
  flex-direction: column;
  gap: 8px;
  max-width: calc(100vw - 24px);
  padding: 10px 12px;
  border: 1px solid var(--color-card-border, var(--color-border));
  border-radius: 12px;
  background: var(--color-popover, var(--color-card));
  color: var(--color-popover-foreground, var(--color-foreground));
  font-size: 12px;
  line-height: 1.5;
  box-shadow: var(--shadow-status-panel, 0 8px 24px rgba(0, 0, 0, .32));
  overflow-y: auto;
  overscroll-behavior: contain;
}
#zp-usage-panel[data-open="1"] { display: flex; }
#zp-usage-panel::-webkit-scrollbar { width: 10px; }
#zp-usage-panel .zp-usage-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 2px;
}
#zp-usage-panel .zp-usage-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-foreground);
}
#zp-usage-panel .zp-usage-updated {
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle));
  font-variant-numeric: tabular-nums;
}
#zp-usage-panel .zp-usage-chan {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
#zp-usage-panel .zp-usage-chan + .zp-usage-chan {
  border-top: 1px solid var(--color-border);
  padding-top: 8px;
}
#zp-usage-panel .zp-usage-chan-hd {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  margin: 0;
  padding: 3px 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
#zp-usage-panel .zp-usage-chan-hd:hover { background: var(--color-menu-hover, var(--color-surface-hover)); }
#zp-usage-panel .zp-usage-chan-hd.zp-usage-chan-static { cursor: default; }
#zp-usage-panel .zp-usage-chan-hd.zp-usage-chan-static:hover { background: none; }
#zp-usage-panel .zp-usage-chan-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  width: 100%;
}
#zp-usage-panel .zp-usage-chan-name {
  flex: none;
  color: var(--color-foreground);
  font-weight: 600;
}
#zp-usage-panel .zp-usage-spacer { flex: 1 1 auto; }
#zp-usage-panel .zp-usage-headline {
  flex: none;
  color: var(--color-foreground-subtle);
  font-variant-numeric: tabular-nums;
}
#zp-usage-panel .zp-usage-headline.zp-usage-warn { color: var(--color-warning); }
#zp-usage-panel .zp-usage-headline.zp-usage-muted {
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle));
  font-weight: 400;
}
#zp-usage-panel .zp-usage-tail {
  flex: none;
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle));
  font-size: 11px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
#zp-usage-panel .zp-usage-chevron {
  display: inline-flex;
  flex: none;
  color: var(--color-foreground-subtle);
  transition: transform .15s ease;
}
#zp-usage-panel .zp-usage-chan-open .zp-usage-chevron { transform: rotate(90deg); }
#zp-usage-panel .zp-usage-mini {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
#zp-usage-panel .zp-usage-mini-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle));
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
#zp-usage-panel .zp-usage-mini-bar {
  display: flex;
  flex: none;
  gap: 2px;
  width: 72px;
  height: 6px;
}
#zp-usage-panel .zp-usage-bar {
  display: flex;
  gap: 2px;
  width: 100%;
  height: 13px;
  margin: 2px 0 1px;
}
#zp-usage-panel .zp-usage-mini-bar span,
#zp-usage-panel .zp-usage-bar span {
  flex: 1 1 0;
  border-radius: 2px;
  background: rgba(127, 127, 127, .28);
}
#zp-usage-panel .zp-usage-mini-bar span.zp-usage-seg-on { background: #5fe0a8; }
#zp-usage-panel .zp-usage-bar span.zp-usage-seg-on { background: #5fe0a8; }
#zp-usage-panel .zp-usage-mini-bar.zp-usage-warn span.zp-usage-seg-on,
#zp-usage-panel .zp-usage-bar.zp-usage-warn span.zp-usage-seg-on { background: #ef9047; }
#zp-usage-panel .zp-usage-body {
  display: none;
  flex-direction: column;
  gap: 6px;
}
#zp-usage-panel .zp-usage-chan-open .zp-usage-body { display: flex; }
#zp-usage-panel .zp-usage-chan-open .zp-usage-mini { display: none; }
#zp-usage-panel .zp-usage-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
#zp-usage-panel .zp-usage-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}
#zp-usage-panel .zp-usage-name {
  flex: 0 0 auto;
  max-width: 55%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--color-foreground);
}
#zp-usage-panel .zp-usage-val {
  flex: 0 1 auto;
  min-width: 0;
  text-align: right;
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--color-foreground-subtle);
  font-variant-numeric: tabular-nums;
}
#zp-usage-panel .zp-usage-val.zp-usage-nowrap {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
#zp-usage-panel .zp-usage-sub,
#zp-usage-panel .zp-usage-foot,
#zp-usage-panel .zp-usage-note {
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle));
  font-size: 11px;
}
#zp-usage-panel .zp-usage-error {
  color: var(--color-warning);
  font-size: 11px;
  word-break: break-word;
}
#zp-usage-panel .zp-usage-empty {
  padding: 4px 0;
  color: var(--color-foreground-subtle);
}
#zp-usage-panel .zp-usage-trend {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 36px;
  margin: 6px 0 1px;
  border-bottom: 1px solid var(--color-border);
}
#zp-usage-panel .zp-usage-tcol {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  justify-content: flex-end;
  height: 100%;
  min-width: 0;
}
#zp-usage-panel .zp-usage-tlabel {
  height: 11px;
  overflow: hidden;
  color: var(--color-foreground-subtlest, var(--color-foreground-subtle));
  font-size: 10px;
  line-height: 11px;
  text-align: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
#zp-usage-panel .zp-usage-tfill {
  width: 60%;
  margin: 0 auto;
  border-radius: 2px;
  background: #5fe0a8;
  opacity: .55;
}
#zp-usage-panel .zp-usage-tfill.zp-usage-now { opacity: 1; }
`;
