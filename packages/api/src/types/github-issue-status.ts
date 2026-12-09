import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "./artifact-status-display.ts";
import { toArtifactStatusFromIssue } from "./artifact-status-mapping.ts";
import { type ArtifactStatus, IssueStatus } from "./document.ts";

export const GitHubNativeIssueStatus = {
  Backlog: "Backlog",
  Todo: "Todo",
  InProgress: "In progress",
  InReview: "In review",
  Done: "Done",
  NotPlanned: "Not planned",
  Duplicate: "Duplicate",
} as const;
export type GitHubNativeIssueStatus =
  (typeof GitHubNativeIssueStatus)[keyof typeof GitHubNativeIssueStatus];

export function statusFromGitHubIssue(
  source: { state: string; stateReason?: string | null; status?: unknown },
  prior?: ArtifactStatus,
  previous?: { state: string; status?: unknown }
): ArtifactStatus {
  const mapped =
    typeof source.status === "string" &&
    Object.hasOwn(providerStatusMap, source.status)
      ? providerStatusMap[source.status as GitHubNativeIssueStatus]
      : undefined;
  if (
    source.state === "open" &&
    prior &&
    previous?.state === source.state &&
    previous.status === source.status
  ) {
    return prior;
  }
  if (mapped) {
    return mapped;
  }
  if (source.state === "closed") {
    if (
      source.stateReason === "not_planned" ||
      source.stateReason === "duplicate"
    ) {
      return IssueStatus.Canceled;
    }
    if (source.stateReason && source.stateReason !== "completed") {
      return prior ?? IssueStatus.Backlog;
    }
    return IssueStatus.Done;
  }
  if (prior && prior !== IssueStatus.Done && prior !== IssueStatus.Canceled) {
    return prior;
  }
  return IssueStatus.Backlog;
}

export function statusToGitHubIssue(
  status: string
): GitHubNativeIssueStatus | undefined {
  return Object.hasOwn(nativeStatusMap, status)
    ? nativeStatusMap[status as IssueStatus]
    : undefined;
}

const providerStatusMap: Record<GitHubNativeIssueStatus, IssueStatus> = {
  [GitHubNativeIssueStatus.Backlog]: IssueStatus.Backlog,
  [GitHubNativeIssueStatus.Todo]: IssueStatus.Todo,
  [GitHubNativeIssueStatus.InProgress]: IssueStatus.InProgress,
  [GitHubNativeIssueStatus.InReview]: IssueStatus.InReview,
  [GitHubNativeIssueStatus.Done]: IssueStatus.Done,
  [GitHubNativeIssueStatus.NotPlanned]: IssueStatus.Canceled,
  [GitHubNativeIssueStatus.Duplicate]: IssueStatus.Canceled,
};
const nativeStatusMap: Partial<Record<IssueStatus, GitHubNativeIssueStatus>> = {
  [IssueStatus.Backlog]: GitHubNativeIssueStatus.Backlog,
  [IssueStatus.Todo]: GitHubNativeIssueStatus.Todo,
  [IssueStatus.InProgress]: GitHubNativeIssueStatus.InProgress,
  [IssueStatus.InReview]: GitHubNativeIssueStatus.InReview,
  [IssueStatus.Done]: GitHubNativeIssueStatus.Done,
  [IssueStatus.Canceled]: GitHubNativeIssueStatus.NotPlanned,
};

export function githubIssueStatusTransition(
  before: string,
  after: string
): string {
  const label = (status: string) => {
    const normalized = toArtifactStatusFromIssue(status);
    return normalized.detail
      ? ARTIFACT_STATUS_DETAIL_LABELS[normalized.detail]
      : ARTIFACT_STATUS_DISPLAY_LABELS[normalized.root];
  };
  return `${label(before)} → ${label(after)}`;
}
