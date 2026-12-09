import { DocumentStatus, IssueStatus } from "./document.ts";

export const STATUS_DISPLAY_ORDER: string[] = [
  DocumentStatus.Draft,
  IssueStatus.Triage,
  IssueStatus.Backlog,
  IssueStatus.Todo,
  IssueStatus.InProgress,
  DocumentStatus.InReview,
  DocumentStatus.ChangesRequested,
  IssueStatus.Blocked,
  DocumentStatus.Approved,
  DocumentStatus.Executed,
  IssueStatus.Done,
  IssueStatus.Canceled,
  DocumentStatus.Obsolete,
];

const STATUS_DISPLAY_RANKS = new Map<string, number>(
  STATUS_DISPLAY_ORDER.map((status, index) => [status, index])
);

export function statusDisplayRank(status: string | null | undefined): number {
  if (!status) {
    return STATUS_DISPLAY_ORDER.length;
  }
  return STATUS_DISPLAY_RANKS.get(status) ?? STATUS_DISPLAY_ORDER.length;
}
