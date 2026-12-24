export default `
[data-zp-study-memory] {
  margin: 12px 16px 0;
  padding: 10px 12px;
  border: 1px solid var(--color-border, rgba(127, 127, 127, 0.3));
  border-radius: 10px;
  background: var(--color-surface, var(--color-background, transparent));
  color: var(--color-foreground, #d4d4d4);
  font-size: var(--text-ui-sm, 12px);
  line-height: 1.5;
}
[data-zp-study-memory]:empty {
  display: none;
}
[data-zp-study-memory] .zp-study-head {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
  margin-bottom: 6px;
  font-weight: 600;
}
[data-zp-study-memory] .zp-study-count {
  font-weight: 400;
  color: var(--color-foreground-subtle, #9aa0a6);
}
[data-zp-study-memory] .zp-study-item {
  padding: 6px 0;
  border-top: 1px solid var(--color-border, rgba(127, 127, 127, 0.2));
}
[data-zp-study-memory] .zp-study-item:first-of-type {
  border-top: 0;
}
[data-zp-study-memory] .zp-study-q {
  display: flex;
  gap: 6px;
  align-items: baseline;
  font-weight: 500;
}
[data-zp-study-memory] .zp-study-status {
  flex: none;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--color-surface-hover, rgba(127, 127, 127, 0.16));
  color: var(--color-foreground-subtle, #9aa0a6);
  font-size: 11px;
}
[data-zp-study-memory] .zp-study-status.is-open {
  background: var(--color-warning, rgba(245, 158, 11, 0.18));
  color: var(--color-warning-foreground, var(--color-foreground, #f5c26b));
}
[data-zp-study-memory] .zp-study-a {
  margin-top: 2px;
  color: var(--color-foreground, #d4d4d4);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
[data-zp-study-memory] .zp-study-meta {
  margin-top: 2px;
  color: var(--color-foreground-subtle, #9aa0a6);
  overflow-wrap: anywhere;
}
[data-zp-study-memory] .zp-study-more {
  margin-top: 4px;
  color: var(--color-foreground-subtle, #9aa0a6);
}
`;
