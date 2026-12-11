export const ARTIFACT_STATUS_ROOT = {
  Todo: "todo",
  InProgress: "in_progress",
  InReview: "in_review",
  Done: "done",
  Canceled: "canceled",
} as const;
export type ArtifactStatusRoot =
  (typeof ARTIFACT_STATUS_ROOT)[keyof typeof ARTIFACT_STATUS_ROOT];

export const DISPLAYED_ARTIFACT_STATUS = {
  ...ARTIFACT_STATUS_ROOT,
  Unknown: "unknown",
} as const;
export type DisplayedArtifactStatus =
  (typeof DISPLAYED_ARTIFACT_STATUS)[keyof typeof DISPLAYED_ARTIFACT_STATUS];

export const ARTIFACT_STATUS_DETAIL = {
  DocumentDrafting: "document.drafting",
  DocumentChangesRequested: "document.changes_requested",
  DocumentApproved: "document.approved",
  DocumentExecuted: "document.executed",
  DocumentSuperseded: "document.superseded",
  IssueTriage: "issue.triage",
  IssueBacklog: "issue.backlog",
  IssueBlocked: "issue.blocked",
  BranchDraft: "branch.draft",
  BranchPrOpen: "branch.pr_open",
  BranchReview: "branch.review",
  BranchChangesRequested: "branch.changes_requested",
  BranchMerged: "branch.merged",
  BranchClosedWithoutMerge: "branch.closed_without_merge",
  ProjectArchived: "project.archived",
  SessionRunning: "session.running",
  SessionCompleted: "session.completed",
  SessionFailed: "session.failed",
} as const;
export type ArtifactStatusDetail =
  (typeof ARTIFACT_STATUS_DETAIL)[keyof typeof ARTIFACT_STATUS_DETAIL];

export type NormalizedArtifactStatus = Readonly<{
  root: DisplayedArtifactStatus;
  detail?: ArtifactStatusDetail;
}>;

export const UNKNOWN_ARTIFACT_STATUS: NormalizedArtifactStatus = Object.freeze({
  root: DISPLAYED_ARTIFACT_STATUS.Unknown,
});

const ARTIFACT_STATUS_ROOT_VALUES: ReadonlySet<string> = new Set(
  Object.values(ARTIFACT_STATUS_ROOT)
);

export function isArtifactStatusRoot(
  value: string | null | undefined
): value is ArtifactStatusRoot {
  return value != null && ARTIFACT_STATUS_ROOT_VALUES.has(value);
}
