export const ForksOnlyReason = {
  // The test observes `window.location.reload()` by replacing
  // `globalThis.location`; in the VM realm the global is jsdom's window, whose
  // `location` cannot be redefined.
  UnforgeableLocation: "unforgeable-location",
  ProcessTimeZone: "process-time-zone",
  KhromaLink: "khroma-link",
} as const;
export type ForksOnlyReason =
  (typeof ForksOnlyReason)[keyof typeof ForksOnlyReason];

export const FORKS_ONLY_FILES: Record<string, ForksOnlyReason> = {
  "src/renderer/__tests__/root-error-boundary.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "src/renderer/components/branches/__tests__/branch-timeline-peak-incomplete.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "src/renderer/components/diagnostics/__tests__/logs-panel.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "src/renderer/realtime/__tests__/desktop-document-sessions-fanout.test.tsx":
    ForksOnlyReason.KhromaLink,
};
