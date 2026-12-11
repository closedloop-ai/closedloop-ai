import { z } from "zod";

export const DocumentType = {
  Prd: "PRD",
  ImplementationPlan: "IMPLEMENTATION_PLAN",
  Template: "TEMPLATE",
  Feature: "FEATURE",
  Doc: "DOC",
} as const;
export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];
export const DOCUMENT_TYPE_OPTIONS = Object.values(DocumentType);

export const DocumentTypeAlias = {
  Issue: "ISSUE",
} as const;
export type DocumentTypeAlias =
  (typeof DocumentTypeAlias)[keyof typeof DocumentTypeAlias];

export const DocumentTypeInput = {
  ...DocumentType,
  ...DocumentTypeAlias,
} as const;
export type DocumentTypeInput =
  (typeof DocumentTypeInput)[keyof typeof DocumentTypeInput];
export const DOCUMENT_TYPE_INPUT_OPTIONS = Object.values(DocumentTypeInput);

export const DOCUMENT_TYPE_INPUT_TO_CANONICAL: Record<
  DocumentTypeInput,
  DocumentType
> = {
  [DocumentType.Prd]: DocumentType.Prd,
  [DocumentType.ImplementationPlan]: DocumentType.ImplementationPlan,
  [DocumentType.Template]: DocumentType.Template,
  [DocumentType.Feature]: DocumentType.Feature,
  [DocumentType.Doc]: DocumentType.Doc,
  [DocumentTypeAlias.Issue]: DocumentType.Feature,
};

export function normalizeDocumentType(type: DocumentTypeInput): DocumentType {
  return DOCUMENT_TYPE_INPUT_TO_CANONICAL[type];
}

export const MAX_DOCUMENT_VERSION_INLINE_IMAGES = 5;
export const MAX_DOCUMENT_VERSION_INLINE_IMAGE_FILENAME_CHARS = 255;
export const MAX_DOCUMENT_VERSION_INLINE_IMAGE_PLACEHOLDER_CHARS = 200;
export const MAX_DOCUMENT_VERSION_INLINE_IMAGE_ALT_TEXT_CHARS = 500;
export const MAX_DOCUMENT_VERSION_INLINE_EXPANDED_CONTENT_CHARS = 1_048_576;
export const MAX_CREATE_DOCUMENT_VERSION_REQUEST_BODY_BYTES = 1_048_576;

export const DocumentStatus = {
  Draft: "DRAFT",
  InReview: "IN_REVIEW",
  ChangesRequested: "CHANGES_REQUESTED",
  Approved: "APPROVED",
  Executed: "EXECUTED",
  Obsolete: "OBSOLETE",
} as const;
export type DocumentStatus =
  (typeof DocumentStatus)[keyof typeof DocumentStatus];
export const DOCUMENT_STATUS_OPTIONS = Object.values(DocumentStatus);

export const IssueStatus = {
  Triage: "TRIAGE",
  Backlog: "BACKLOG",
  Todo: "TODO",
  InProgress: "IN_PROGRESS",
  InReview: "IN_REVIEW",
  Blocked: "BLOCKED",
  Done: "DONE",
  Canceled: "CANCELED",
} as const;
export type IssueStatus = (typeof IssueStatus)[keyof typeof IssueStatus];
export const ISSUE_STATUS_OPTIONS = Object.values(IssueStatus);

const DOCUMENT_STATUS_TERMINALITY: Record<DocumentStatus, boolean> = {
  [DocumentStatus.Draft]: false,
  [DocumentStatus.InReview]: false,
  [DocumentStatus.ChangesRequested]: false,
  [DocumentStatus.Approved]: true,
  [DocumentStatus.Executed]: true,
  [DocumentStatus.Obsolete]: true,
};

export const TERMINAL_DOCUMENT_STATUSES: ReadonlySet<string> = new Set<string>(
  DOCUMENT_STATUS_OPTIONS.filter(
    (status) => DOCUMENT_STATUS_TERMINALITY[status]
  )
);

const ISSUE_STATUS_TERMINALITY: Record<IssueStatus, boolean> = {
  [IssueStatus.Triage]: false,
  [IssueStatus.Backlog]: false,
  [IssueStatus.Todo]: false,
  [IssueStatus.InProgress]: false,
  [IssueStatus.InReview]: false,
  [IssueStatus.Blocked]: false,
  [IssueStatus.Done]: true,
  [IssueStatus.Canceled]: true,
};

export const TERMINAL_ISSUE_STATUSES: ReadonlySet<string> = new Set<string>(
  ISSUE_STATUS_OPTIONS.filter((status) => ISSUE_STATUS_TERMINALITY[status])
);

export function isIssueLifecycleSubtype(
  subtype: string | null | undefined
): boolean {
  return (
    subtype === DocumentType.Feature || subtype === DocumentTypeAlias.Issue
  );
}

export function statusOptionsForSubtype(
  subtype: string | null | undefined
): readonly (DocumentStatus | IssueStatus)[] {
  return isIssueLifecycleSubtype(subtype)
    ? ISSUE_STATUS_OPTIONS
    : DOCUMENT_STATUS_OPTIONS;
}

export function isTerminalStatusForSubtype(
  subtype: string | null | undefined,
  status: string
): boolean {
  return isIssueLifecycleSubtype(subtype)
    ? TERMINAL_ISSUE_STATUSES.has(status)
    : TERMINAL_DOCUMENT_STATUSES.has(status);
}

export function fallbackStatusForSubtype(
  subtype: string | null | undefined
): DocumentStatus | IssueStatus {
  return isIssueLifecycleSubtype(subtype)
    ? IssueStatus.Backlog
    : DocumentStatus.Draft;
}

export const ChecksStatus = {
  Unknown: "UNKNOWN",
  Pending: "PENDING",
  Passing: "PASSING",
  Failing: "FAILING",
} as const;
export type ChecksStatus = (typeof ChecksStatus)[keyof typeof ChecksStatus];

export const SnapshotSource = {
  ProjectDefaults: "project_defaults",
  LoopSelection: "loop_selection",
  ParentArtifact: "parent_artifact",
  Legacy: "legacy",
  BranchLink: "branch_link",
  None: "none",
} as const;
export type SnapshotSource =
  (typeof SnapshotSource)[keyof typeof SnapshotSource];

export const RepositoryRole = {
  Primary: "primary",
  Additional: "additional",
} as const;
export type RepositoryRole =
  (typeof RepositoryRole)[keyof typeof RepositoryRole];

const repositoryRoleSchema = z.enum(RepositoryRole);
export const snapshotSourceSchema = z.enum(SnapshotSource);

export const artifactRepositoryEntrySchema = z.object({
  fullName: z.string().min(1),
  role: repositoryRoleSchema,
  position: z.number().int().nonnegative(),
  branch: z.string().nullable().optional(),
  ref: z.string().nullable().optional(),
});

export const artifactRepositorySnapshotSchema = z.object({
  repositories: z.array(artifactRepositoryEntrySchema),
  source: snapshotSourceSchema,
  createdAt: z.union([z.string(), z.date()]).optional(),
});

export type ArtifactRepositoryEntry = z.infer<
  typeof artifactRepositoryEntrySchema
>;
export type ArtifactRepositorySnapshot = z.infer<
  typeof artifactRepositorySnapshotSchema
>;

export const PullRequestState = {
  Open: "OPEN",
  Merged: "MERGED",
  Closed: "CLOSED",
} as const;
export type PullRequestState =
  (typeof PullRequestState)[keyof typeof PullRequestState];

export const ReviewDecision = {
  Approved: "APPROVED",
  ChangesRequested: "CHANGES_REQUESTED",
  Commented: "COMMENTED",
  Dismissed: "DISMISSED",
} as const;
export type ReviewDecision =
  (typeof ReviewDecision)[keyof typeof ReviewDecision];

export type PullRequestInfo = {
  id: string;
  number: number;
  title: string;
  htmlUrl: string;
  state: PullRequestState;
  isDraft: boolean;
  headBranch: string;
  baseBranch: string;
  createdAt: Date;
  checksStatus: ChecksStatus | null;
  reviewDecision: ReviewDecision | null;
  externalLinkId: string | null;
  repoFullName: string | null;
};

export function isPrimaryRepoObserved(source: SnapshotSource): boolean {
  return SNAPSHOT_SOURCE_PRIMARY_OBSERVED[source];
}

export function isSnapshotCorrectable(source: SnapshotSource): boolean {
  return SNAPSHOT_SOURCE_CORRECTABLE[source];
}

const SNAPSHOT_SOURCE_PRIMARY_OBSERVED: Record<SnapshotSource, boolean> = {
  [SnapshotSource.ProjectDefaults]: false,
  [SnapshotSource.LoopSelection]: true,
  [SnapshotSource.ParentArtifact]: false,
  [SnapshotSource.Legacy]: false,
  [SnapshotSource.BranchLink]: true,
  [SnapshotSource.None]: false,
};

const SNAPSHOT_SOURCE_CORRECTABLE: Record<SnapshotSource, boolean> = {
  [SnapshotSource.ProjectDefaults]: true,
  [SnapshotSource.LoopSelection]: false,
  [SnapshotSource.ParentArtifact]: false,
  [SnapshotSource.Legacy]: false,
  [SnapshotSource.BranchLink]: false,
  [SnapshotSource.None]: false,
};
