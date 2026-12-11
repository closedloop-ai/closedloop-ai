// gardener-support: test and story data, not shipped

import { Priority } from "@closedloop-ai/loops-api/common";
import { DocumentStatus, IssueStatus } from "@closedloop-ai/loops-api/document";

export const mockDocumentStatusOptions = [
  DocumentStatus.Draft,
  DocumentStatus.InReview,
  DocumentStatus.ChangesRequested,
  DocumentStatus.Approved,
  DocumentStatus.Executed,
  DocumentStatus.Obsolete,
] as const;

export const mockIssueStatusOptions = [
  IssueStatus.Triage,
  IssueStatus.Backlog,
  IssueStatus.Todo,
  IssueStatus.InProgress,
  IssueStatus.InReview,
  IssueStatus.Blocked,
  IssueStatus.Done,
  IssueStatus.Canceled,
] as const;

export const mockIssuePriorityOptions = [
  Priority.Low,
  Priority.Medium,
  Priority.High,
  Priority.Urgent,
] as const;
