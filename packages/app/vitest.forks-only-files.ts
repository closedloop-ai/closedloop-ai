export const ForksOnlyReason = {
  KhromaLink: "khroma-link",
  NoReadableStream: "no-readable-stream",
  ProcessTimeZone: "process-time-zone",
  VmDynamicImport: "vm-dynamic-import",
  UnforgeableLocation: "unforgeable-location",
} as const;
export type ForksOnlyReason =
  (typeof ForksOnlyReason)[keyof typeof ForksOnlyReason];

export const FORKS_ONLY_FILES: Record<string, ForksOnlyReason> = {
  "agents/components/detail/__tests__/agent-session-detail-view.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "agents/components/detail/__tests__/session-activity-markers-row-index.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "agents/components/detail/__tests__/session-shell-details.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "agents/components/detail/__tests__/session-timeline-peak-bucket.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "agents/components/detail/__tests__/session-timeline-subsession-scroll.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "agents/components/detail/__tests__/session-transcript-panel.test.tsx":
    ForksOnlyReason.NoReadableStream,
  "agents/hooks/__tests__/use-session-timeline-scale.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "agents/hooks/__tests__/use-session-transcript.test.tsx":
    ForksOnlyReason.NoReadableStream,
  "agents/lib/__tests__/parse-transcript-validation-boundaries.test.ts":
    ForksOnlyReason.NoReadableStream,
  "agents/lib/__tests__/parse-transcript.test.ts":
    ForksOnlyReason.NoReadableStream,
  "agents/lib/__tests__/session-timeline-dst.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "agents/lib/__tests__/session-timeline-peak.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "agents/lib/__tests__/session-timeline-projection.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "agents/lib/__tests__/session-timeline-window-contract.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "branches/components/__tests__/branch-shell-details.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "branches/components/__tests__/branches-linked-sessions-chips.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "branches/lib/__tests__/branch-sort-group.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "custom-fields/components/__tests__/custom-field-date-calendar-day.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "documents/components/__tests__/document-due-date-calendar-day.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "documents/components/__tests__/document-editor-lean-doc-configuration.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/document-editor-scaffold-artifact-toolbar.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/document-editor-scaffold-components-tab.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/document-editor-scaffold-delete-redirect.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/document-editor-scaffold-details-tab.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/document-editor-scaffold-doc-sync.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/document-editor-scaffold-header.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/document-editor-scaffold-loading-region.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/__tests__/documents-prototype-related-sessions.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "documents/components/__tests__/rich-text-editor-host-inline-image-render.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/comments/__tests__/document-comments-pane-capabilities.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/comments/__tests__/document-comments-pane.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/comments/__tests__/document-sessions-comments-fanout.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/comments/__tests__/document-sessions-comments-tab-change.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/components/feed-sidebar/__tests__/sources/activity-formatting.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "documents/components/table/__tests__/document-row.due-date-value.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "documents/editors/issues/detail/__tests__/issue-editor.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/hooks/__tests__/document-data-hooks-coverage.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/hooks/__tests__/use-document-content.test.tsx":
    ForksOnlyReason.KhromaLink,
  "documents/hooks/__tests__/use-table-filters.date-filters.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "issues/components/status-strip/__tests__/issue-status-strip.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "onboarding/components/__tests__/guided-onboarding-download-step.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "projects/components/__tests__/project-artifact-due-date-column.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "shared/api/__tests__/use-api-client-stale-token-retry.test.tsx":
    ForksOnlyReason.NoReadableStream,
  "shared/components/generic-artifact-surface/__tests__/related-sessions-table-cell.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "shared/components/generic-artifact-surface/artifact-board/__tests__/artifact-board-card-date.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "shared/components/generic-artifact-surface/preview/components/__tests__/artifact-creation-dialog-project.test.tsx":
    ForksOnlyReason.KhromaLink,
  "shared/components/generic-artifact-surface/preview/details-design/__tests__/details-sections-values.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "shared/components/sessions-timeline/__tests__/event-dot-rail.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "shared/components/sessions-timeline/__tests__/pr-activity-timeline-peak-bucket.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "shared/lib/__tests__/date-utils-utc.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "shared/lib/__tests__/date-utils.test.ts": ForksOnlyReason.ProcessTimeZone,
  "shared/lib/__tests__/date-window-timezone-mode.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "shared/lib/__tests__/timeline-scale.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "shared/lib/sessions-timeline/__tests__/timeline-canonical-window.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "shared/observability/__tests__/trusted-label-transform.test.tsx":
    ForksOnlyReason.VmDynamicImport,
  "users/components/__tests__/milestone-display.test.ts":
    ForksOnlyReason.ProcessTimeZone,
};
