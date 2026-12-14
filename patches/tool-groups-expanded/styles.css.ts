// Expanded groups must not keep their own scroll box, or the wheel gets trapped
// inside the conversation scroll.
export default `
[data-consecutive-summary-group] [data-summary-group-scroll] {
  max-height: none !important;
  overflow: visible !important;
}
`;
