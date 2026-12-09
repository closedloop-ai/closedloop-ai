import type {
  ArtifactStatusDetail,
  DisplayedArtifactStatus,
} from "./artifact-status.js";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "./artifact-status.ts";

export const ARTIFACT_STATUS_DISPLAY_LABELS: Readonly<
  Record<DisplayedArtifactStatus, string>
> = Object.freeze({
  [DISPLAYED_ARTIFACT_STATUS.Todo]: "Todo",
  [DISPLAYED_ARTIFACT_STATUS.InProgress]: "In progress",
  [DISPLAYED_ARTIFACT_STATUS.InReview]: "In review",
  [DISPLAYED_ARTIFACT_STATUS.Done]: "Done",
  [DISPLAYED_ARTIFACT_STATUS.Canceled]: "Canceled",
  [DISPLAYED_ARTIFACT_STATUS.Unknown]: "Unknown",
});

export const ARTIFACT_STATUS_DETAIL_LABELS: Readonly<
  Record<ArtifactStatusDetail, string>
> = Object.freeze({
  [ARTIFACT_STATUS_DETAIL.DocumentDrafting]: "Drafting",
  [ARTIFACT_STATUS_DETAIL.DocumentChangesRequested]: "Changes requested",
  [ARTIFACT_STATUS_DETAIL.DocumentApproved]: "Approved",
  [ARTIFACT_STATUS_DETAIL.DocumentExecuted]: "Executed",
  [ARTIFACT_STATUS_DETAIL.DocumentSuperseded]: "Superseded",
  [ARTIFACT_STATUS_DETAIL.IssueTriage]: "Triage",
  [ARTIFACT_STATUS_DETAIL.IssueBacklog]: "Backlog",
  [ARTIFACT_STATUS_DETAIL.IssueBlocked]: "Blocked",
  [ARTIFACT_STATUS_DETAIL.BranchDraft]: "Draft",
  [ARTIFACT_STATUS_DETAIL.BranchPrOpen]: "Open",
  [ARTIFACT_STATUS_DETAIL.BranchReview]: "Review",
  [ARTIFACT_STATUS_DETAIL.BranchChangesRequested]: "Changes requested",
  [ARTIFACT_STATUS_DETAIL.BranchMerged]: "Merged",
  [ARTIFACT_STATUS_DETAIL.BranchClosedWithoutMerge]: "Closed without merge",
  [ARTIFACT_STATUS_DETAIL.ProjectArchived]: "Archived",
  [ARTIFACT_STATUS_DETAIL.SessionRunning]: "Running",
  [ARTIFACT_STATUS_DETAIL.SessionCompleted]: "Completed",
  [ARTIFACT_STATUS_DETAIL.SessionFailed]: "Failed",
});

export const ARTIFACT_STATUS_UNKNOWN_TOOLTIP =
  "This app version does not recognize this artifact's status. The work may still be in progress.";

export const ARTIFACT_STATUS_UNKNOWN_LABEL =
  ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Unknown];

export type ArtifactStatusDisplay = {
  label: string;
  tooltip: string;
  accessibleName: string;
};

export const UNKNOWN_ARTIFACT_STATUS_DISPLAY: ArtifactStatusDisplay =
  Object.freeze({
    label: ARTIFACT_STATUS_UNKNOWN_LABEL,
    tooltip: ARTIFACT_STATUS_UNKNOWN_TOOLTIP,
    accessibleName: `${ARTIFACT_STATUS_UNKNOWN_LABEL}, ${ARTIFACT_STATUS_UNKNOWN_TOOLTIP}`,
  });

export const LEGACY_UNKNOWN_STATUS_ICON_LABEL = "Status";

export function lookupStatusLabel(
  labels: Readonly<Record<string, string>>,
  status: string | null | undefined
): string | undefined {
  if (!status) {
    return undefined;
  }
  return Object.hasOwn(labels, status) ? labels[status] : undefined;
}

export function resolveStatusLabel(
  labels: Readonly<Record<string, string>>,
  status: string,
  unknownStatus: ArtifactStatusDisplay | null
): string {
  return lookupStatusLabel(labels, status) ?? unknownStatus?.label ?? status;
}
