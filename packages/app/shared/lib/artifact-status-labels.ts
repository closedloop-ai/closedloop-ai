import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  [DocumentStatus.Draft]: "Draft",
  [DocumentStatus.InReview]: "In Review",
  [DocumentStatus.ChangesRequested]: "Changes Requested",
  [DocumentStatus.Approved]: "Approved",
  [DocumentStatus.Executed]: "Executed",
  [DocumentStatus.Obsolete]: "Obsolete",
};

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  [IssueStatus.Triage]: "Triage",
  [IssueStatus.Backlog]: "Backlog",
  [IssueStatus.Todo]: "Todo",
  [IssueStatus.InProgress]: "In Progress",
  [IssueStatus.InReview]: "In Review",
  [IssueStatus.Blocked]: "Blocked",
  [IssueStatus.Done]: "Done",
  [IssueStatus.Canceled]: "Canceled",
};
