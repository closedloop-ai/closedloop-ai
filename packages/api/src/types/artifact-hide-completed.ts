import { DocumentStatus, TERMINAL_ISSUE_STATUSES } from "./document.ts";
import { GitHubPRState } from "./github.ts";

export const HIDE_COMPLETED_DOCUMENT_STATUSES: readonly [
  DocumentStatus,
  ...DocumentStatus[],
] = Object.freeze([DocumentStatus.Executed, DocumentStatus.Obsolete] as const);

const [firstTerminalIssueStatus, ...remainingTerminalIssueStatuses] = [
  ...TERMINAL_ISSUE_STATUSES,
];
if (firstTerminalIssueStatus === undefined) {
  throw new Error(
    "TERMINAL_ISSUE_STATUSES is empty: hide-completed cannot build an IN list"
  );
}

export const HIDE_COMPLETED_ISSUE_STATUSES: readonly [string, ...string[]] =
  Object.freeze([firstTerminalIssueStatus, ...remainingTerminalIssueStatuses]);

export const HIDE_COMPLETED_BRANCH_STATUSES: readonly [
  GitHubPRState,
  ...GitHubPRState[],
] = Object.freeze([GitHubPRState.Merged, GitHubPRState.Closed] as const);
