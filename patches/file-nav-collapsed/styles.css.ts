// A panel group that mounts in a background tab can draw itself with the layout
// it restored from storage before its collapse effect runs; this hides the seam.
const CLOSED = '[data-file-manager-pane][data-zp-file-nav="closed"] ';

export default `
${CLOSED}[data-panel][id="directory"] {
  visibility: hidden !important;
  flex-basis: 0 !important;
  flex-grow: 0 !important;
  width: 0 !important;
  min-width: 0 !important;
  max-width: 0 !important;
  overflow: hidden !important;
  border: 0 !important;
}
${CLOSED}[data-panel][id="preview"] {
  flex-basis: 100% !important;
  flex-grow: 1 !important;
}
${CLOSED}[role="separator"] {
  display: none !important;
}
`;
