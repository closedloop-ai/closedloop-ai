import {
  DocumentStatus,
  IssueStatus,
  isIssueLifecycleSubtype,
} from "@closedloop-ai/loops-api/document";
import type { NormalizedArtifactStatus } from "./artifact-status.js";
import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
  UNKNOWN_ARTIFACT_STATUS,
} from "./artifact-status.ts";
import { BranchStatus } from "./branch.ts";
import { deriveBranchMergedState } from "./branch-merged-state.ts";
import { toBranchStatus } from "./branch-status-derivation.ts";
import type { GitHubPRState } from "./github-status.js";
import { ProjectStatus } from "./project.ts";
import type { DisplayedSessionStatus } from "./session-status.js";
import {
  DISPLAYED_SESSION_STATUS,
  LEGACY_WAITING_WIRE_STATUS,
} from "./session-status.ts";

export const DOCUMENT_STATUS_MAPPING = freezeTable<DocumentStatus>({
  [DocumentStatus.Draft]: {
    root: ARTIFACT_STATUS_ROOT.InProgress,
    detail: ARTIFACT_STATUS_DETAIL.DocumentDrafting,
  },
  [DocumentStatus.InReview]: { root: ARTIFACT_STATUS_ROOT.InReview },
  [DocumentStatus.ChangesRequested]: {
    root: ARTIFACT_STATUS_ROOT.InReview,
    detail: ARTIFACT_STATUS_DETAIL.DocumentChangesRequested,
  },
  [DocumentStatus.Approved]: {
    root: ARTIFACT_STATUS_ROOT.Done,
    detail: ARTIFACT_STATUS_DETAIL.DocumentApproved,
  },
  [DocumentStatus.Executed]: {
    root: ARTIFACT_STATUS_ROOT.Done,
    detail: ARTIFACT_STATUS_DETAIL.DocumentExecuted,
  },
  [DocumentStatus.Obsolete]: {
    root: ARTIFACT_STATUS_ROOT.Canceled,
    detail: ARTIFACT_STATUS_DETAIL.DocumentSuperseded,
  },
});

export const ISSUE_STATUS_MAPPING = freezeTable<IssueStatus>({
  [IssueStatus.Triage]: {
    root: ARTIFACT_STATUS_ROOT.Todo,
    detail: ARTIFACT_STATUS_DETAIL.IssueTriage,
  },
  [IssueStatus.Backlog]: {
    root: ARTIFACT_STATUS_ROOT.Todo,
    detail: ARTIFACT_STATUS_DETAIL.IssueBacklog,
  },
  [IssueStatus.Todo]: { root: ARTIFACT_STATUS_ROOT.Todo },
  [IssueStatus.InProgress]: { root: ARTIFACT_STATUS_ROOT.InProgress },
  [IssueStatus.InReview]: { root: ARTIFACT_STATUS_ROOT.InReview },
  [IssueStatus.Blocked]: {
    root: ARTIFACT_STATUS_ROOT.InProgress,
    detail: ARTIFACT_STATUS_DETAIL.IssueBlocked,
  },
  [IssueStatus.Done]: { root: ARTIFACT_STATUS_ROOT.Done },
  [IssueStatus.Canceled]: { root: ARTIFACT_STATUS_ROOT.Canceled },
});

export const BRANCH_STATUS_MAPPING = freezeTable<BranchStatus>({
  [BranchStatus.Draft]: {
    root: ARTIFACT_STATUS_ROOT.InProgress,
    detail: ARTIFACT_STATUS_DETAIL.BranchDraft,
  },
  [BranchStatus.Open]: {
    root: ARTIFACT_STATUS_ROOT.InReview,
    detail: ARTIFACT_STATUS_DETAIL.BranchPrOpen,
  },
  [BranchStatus.Review]: {
    root: ARTIFACT_STATUS_ROOT.InReview,
    detail: ARTIFACT_STATUS_DETAIL.BranchReview,
  },
  [BranchStatus.Blocked]: {
    root: ARTIFACT_STATUS_ROOT.InReview,
    detail: ARTIFACT_STATUS_DETAIL.BranchChangesRequested,
  },
  [BranchStatus.Merged]: {
    root: ARTIFACT_STATUS_ROOT.Done,
    detail: ARTIFACT_STATUS_DETAIL.BranchMerged,
  },
  [BranchStatus.Closed]: {
    root: ARTIFACT_STATUS_ROOT.Canceled,
    detail: ARTIFACT_STATUS_DETAIL.BranchClosedWithoutMerge,
  },
});

export const PROJECT_STATUS_MAPPING = freezeTable<ProjectStatus>({
  [ProjectStatus.NotStarted]: { root: ARTIFACT_STATUS_ROOT.Todo },
  [ProjectStatus.InProgress]: { root: ARTIFACT_STATUS_ROOT.InProgress },
  [ProjectStatus.Completed]: { root: ARTIFACT_STATUS_ROOT.Done },
  [ProjectStatus.Archived]: {
    root: ARTIFACT_STATUS_ROOT.Done,
    detail: ARTIFACT_STATUS_DETAIL.ProjectArchived,
  },
});

export const SESSION_STATUS_MAPPING = freezeTable<DisplayedSessionStatus>({
  [DISPLAYED_SESSION_STATUS.ACTIVE]: {
    root: ARTIFACT_STATUS_ROOT.InProgress,
    detail: ARTIFACT_STATUS_DETAIL.SessionRunning,
  },
  [DISPLAYED_SESSION_STATUS.INACTIVE]: {
    root: ARTIFACT_STATUS_ROOT.Done,
    detail: ARTIFACT_STATUS_DETAIL.SessionCompleted,
  },
  [DISPLAYED_SESSION_STATUS.ERROR]: {
    root: ARTIFACT_STATUS_ROOT.Canceled,
    detail: ARTIFACT_STATUS_DETAIL.SessionFailed,
  },
});

export function toArtifactStatusFromDocument(
  raw: string | null | undefined
): NormalizedArtifactStatus {
  return lookup(DOCUMENT_STATUS_MAPPING, raw);
}

export function toArtifactStatusFromIssue(
  raw: string | null | undefined
): NormalizedArtifactStatus {
  return lookup(ISSUE_STATUS_MAPPING, raw);
}

export function toArtifactStatusFromBranch(
  raw: string | null | undefined
): NormalizedArtifactStatus {
  return lookup(BRANCH_STATUS_MAPPING, raw);
}

export function toArtifactStatusFromProject(
  raw: string | null | undefined
): NormalizedArtifactStatus {
  return lookup(PROJECT_STATUS_MAPPING, raw);
}

export function toArtifactStatusFromSession(
  raw: string | null | undefined
): NormalizedArtifactStatus {
  if (raw === LEGACY_WAITING_WIRE_STATUS) {
    return SESSION_STATUS_MAPPING[DISPLAYED_SESSION_STATUS.ACTIVE];
  }
  return lookup(SESSION_STATUS_MAPPING, raw);
}

export function toDisplayedArtifactStatus(
  subtype: string | null | undefined,
  raw: string | null | undefined
): NormalizedArtifactStatus {
  if (isIssueLifecycleSubtype(subtype)) {
    return lookup(ISSUE_STATUS_MAPPING, raw);
  }
  return lookup(DOCUMENT_STATUS_MAPPING, raw);
}

export function toArtifactStatusFromPullRequestState(
  prState: GitHubPRState | null | undefined
): NormalizedArtifactStatus {
  if (prState == null) {
    return UNKNOWN_ARTIFACT_STATUS;
  }
  const branchStatus = toBranchStatus(
    null,
    prState,
    false,
    deriveBranchMergedState({ localArtifactStatus: prState })
  );
  return BRANCH_STATUS_MAPPING[branchStatus];
}

function freezeTable<K extends string>(
  table: Record<K, NormalizedArtifactStatus>
): Readonly<Record<K, NormalizedArtifactStatus>> {
  for (const value of Object.values<NormalizedArtifactStatus>(table)) {
    Object.freeze(value);
  }
  return Object.freeze(table);
}

function lookup<K extends string>(
  table: Readonly<Record<K, NormalizedArtifactStatus>>,
  raw: string | null | undefined
): NormalizedArtifactStatus {
  if (raw != null && Object.hasOwn(table, raw)) {
    return table[raw as K];
  }
  return UNKNOWN_ARTIFACT_STATUS;
}
