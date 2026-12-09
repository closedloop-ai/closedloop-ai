export const PullRequestLabelSyncStatus = {
  Applied: "applied",
  NoOp: "no_op",
  Failed: "failed",
  SourceRejected: "source_rejected",
} as const;
export type PullRequestLabelSyncStatus =
  (typeof PullRequestLabelSyncStatus)[keyof typeof PullRequestLabelSyncStatus];

export type PullRequestLabelSyncResult = {
  status: PullRequestLabelSyncStatus;
  knownAppliedLabels?: string[];
  createdLabels: string[];
  addedLabels: string[];
  droppedLabels: string[];
};

export function emptyPullRequestLabelSyncResult(
  status: PullRequestLabelSyncStatus
): PullRequestLabelSyncResult {
  return { status, createdLabels: [], addedLabels: [], droppedLabels: [] };
}
