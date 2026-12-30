// Written against the client's own design tokens (color, radius, type scale),
// so the section follows the theme and the UI scale without copying values.
export default `
/* The section and the host content share one grid cell; show exactly one. */
[data-zp-settings-panel] {
  display: none;
}

/* The panel is a sibling of the host's <main>, which is the host scroll box
   and gets display:none while this section is open. Take over that viewport:
   fill the content frame and scroll internally, or the long unit list has
   nowhere to scroll once <main> is hidden. min-height:0 lets the flex child
   shrink below its content height so overflow-y actually engages; the
   max-height/overflow pair covers a plain block content wrapper too. */
[data-zp-settings="open"] [data-zp-settings-panel] {
  display: block;
  flex: 1 1 auto;
  min-height: 0;
  max-height: 100%;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}

[data-zp-settings="open"] [data-zp-native] {
  display: none;
}

.zp-panel {
  display: flex;
  flex-direction: column;
  gap: 2rem;
}

.zp-page {
  display: flex;
  flex-direction: column;
  gap: 2rem;
  min-width: 0;
}

.zp-page[hidden] {
  display: none;
}

.zp-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.zp-head h2 {
  margin: 0;
  color: var(--color-foreground);
  font-size: var(--text-ui-settings-title);
  font-weight: var(--font-weight-semibold);
  line-height: calc(4 / 3);
  letter-spacing: -0.025em;
  text-wrap: balance;
}

.zp-badge {
  display: inline-flex;
  align-items: center;
  height: 1.5rem;
  padding: 0 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-foreground);
  font-size: var(--text-ui-xs);
  font-weight: var(--font-weight-semibold);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.zp-tag {
  border-color: transparent;
  background: var(--color-surface-hover);
  color: var(--color-foreground-subtle);
}

.zp-problems {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem 1rem;
  border-radius: var(--radius-lg);
  background: var(--color-warning-surface);
  color: var(--color-warning-surface-foreground);
  font-size: var(--text-ui-sm);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.zp-problems p,
.zp-problems ul {
  margin: 0;
}

.zp-unit {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding-bottom: 2rem;
  border-bottom: 1px solid var(--color-border);
}

.zp-unit:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.zp-action {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.125rem;
}

.zp-unit-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1.5rem;
}

.zp-unit-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  color: var(--color-foreground);
  font-size: var(--text-ui-lg);
  font-weight: var(--font-weight-semibold);
  line-height: 1.4;
  text-wrap: balance;
}

.zp-unit-desc {
  max-width: 65ch;
  margin: 0.25rem 0 0;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-base);
  line-height: 1.6;
  text-wrap: pretty;
  overflow-wrap: anywhere;
}

.zp-fields {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.zp-field {
  display: grid;
  grid-template-columns: minmax(0, 18rem) minmax(0, 1fr);
  gap: 0.25rem 2rem;
  align-items: start;
}

.zp-field-label {
  display: flex;
  align-items: center;
  gap: 0.375rem;
}

.zp-field-text label {
  display: block;
  color: var(--color-foreground);
  font-size: var(--text-ui-base);
  font-weight: var(--font-weight-medium);
  line-height: 1.5rem;
}

.zp-field-desc {
  margin: 0;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-sm);
  line-height: 1.5;
  text-wrap: pretty;
  overflow-wrap: anywhere;
}

.zp-control {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.zp-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.zp-input,
.zp-select,
.zp-textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 2rem;
  margin: 0;
  padding: 0.375rem 0.625rem;
  border: 1px solid var(--color-input-border);
  border-radius: var(--radius-md);
  background: var(--color-input);
  color: var(--color-foreground);
  font: inherit;
  font-size: var(--text-ui-base);
  line-height: 1.5;
  caret-color: var(--color-primary);
  transition: border-color 150ms ease-out;
}

.zp-textarea {
  min-height: 5.5rem;
  resize: vertical;
}

.zp-input:hover,
.zp-select:hover,
.zp-textarea:hover {
  border-color: var(--color-input-border-hover);
}

.zp-input:focus,
.zp-select:focus,
.zp-textarea:focus {
  border-color: var(--color-input-border-focused);
  outline: 2px solid var(--color-input-border-focused);
  outline-offset: 1px;
}

.zp-input::placeholder,
.zp-textarea::placeholder {
  color: var(--color-foreground-subtle);
  opacity: 1;
}

.zp-select {
  appearance: none;
  padding-right: 2rem;
  cursor: pointer;
}

.zp-select-wrap {
  position: relative;
  min-width: 0;
}

.zp-select-wrap::after {
  content: "";
  position: absolute;
  top: 50%;
  right: 0.8rem;
  width: 0.4rem;
  height: 0.4rem;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  color: var(--color-foreground-subtle);
  pointer-events: none;
  transform: translateY(-70%) rotate(45deg);
}

.zp-switch {
  position: relative;
  flex: none;
  width: 3.5rem;
  height: 2.5rem;
  margin: -0.25rem -0.5rem -0.25rem 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.zp-switch::before {
  content: "";
  position: absolute;
  top: 0.625rem;
  left: 0.5rem;
  width: 2.25rem;
  height: 1.25rem;
  border-radius: 999px;
  background: var(--color-border);
  transition: background-color 150ms ease-out;
}

.zp-switch::after {
  content: "";
  position: absolute;
  top: 0.75rem;
  left: 0.625rem;
  width: 1rem;
  height: 1rem;
  border-radius: 999px;
  background: var(--color-background);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.2);
  transition: transform 150ms cubic-bezier(0.2, 0, 0, 1);
}

.zp-switch[aria-checked='true']::before {
  background: var(--color-primary);
}

.zp-switch[aria-checked='true']::after {
  transform: translateX(1rem);
}

.zp-switch:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
  border-radius: var(--radius-sm);
}

.zp-button {
  flex: none;
  height: 2rem;
  padding: 0 0.75rem;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-surface-hover);
  color: var(--color-foreground);
  font: inherit;
  font-size: var(--text-ui-sm);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  cursor: pointer;
  transition: scale 100ms ease-out, background-color 150ms ease-out;
}

.zp-button:hover {
  background: var(--color-hover);
}

.zp-button:active {
  scale: 0.96;
}

.zp-button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.zp-button:disabled {
  opacity: 0.5;
  cursor: default;
}

.zp-button-ghost {
  height: 1.5rem;
  padding: 0 0.375rem;
  background: transparent;
  color: var(--color-foreground-subtle);
  font-weight: var(--font-weight-normal);
}

.zp-button-ghost:hover {
  background: transparent;
  color: var(--color-foreground);
}

.zp-feedback {
  min-height: 1.125rem;
  margin: 0;
  color: var(--color-foreground-subtle);
  font-size: var(--text-ui-xs);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.zp-feedback[data-state='error'] {
  color: var(--color-destructive);
}

.zp-feedback[data-state='saved'] {
  color: var(--color-foreground);
}

::selection {
  background: var(--color-selected);
}
`;
