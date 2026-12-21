/* Host popovers are z-60 while modal dialogs are z-50; keep the status
 * capsule portals below an open dialog overlay. Radix puts the z-index on
 * the popper wrapper (inline style) as well as on the content element. */
export default `
body:has([data-slot="dialog-content"], [data-slot="alert-dialog-content"]) *:has(> [data-status-capsule-content]),
body:has([data-slot="dialog-content"], [data-slot="alert-dialog-content"]) *:has(> [data-testid="status-git-repository-menu"]),
body:has([data-slot="dialog-content"], [data-slot="alert-dialog-content"]) [data-status-capsule-content],
body:has([data-slot="dialog-content"], [data-slot="alert-dialog-content"]) [data-testid="status-git-repository-menu"] {
  z-index: 40 !important;
}
`;
