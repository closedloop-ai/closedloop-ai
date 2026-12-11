import { normalizeDocumentType } from "@closedloop-ai/loops-api/document";
import type { ArtifactStatusEditSurface } from "./artifact-status-contract.js";
import type { SessionLinkAttributionEvidence } from "./attribution-evidence.ts";
import type { BatchMovePriorProjectIds } from "./batch-move-prior-project-ids.ts";
import type { BranchProductEligibility } from "./branch-product-eligibility.ts";
import type { ChecksStatus, ReviewDecision } from "./branch-view";
import type { JsonObject, Priority } from "./common";
import type { ArtifactRepositorySnapshot } from "./document";
import type { DocumentStatusMutationCapability } from "./document-status-mutation.ts";
import type { GitHubPRState } from "./github";
import type { SessionStatus } from "./session-status.ts";
import type { BasicUser } from "./user";

export const ArtifactType = {
  Document: "DOCUMENT",
  Branch: "BRANCH",
  Deployment: "DEPLOYMENT",
  Session: "SESSION",
  StorybookStory: "STORYBOOK_STORY",
} as const;
export type ArtifactType = (typeof ArtifactType)[keyof typeof ArtifactType];

export const BranchBaseBranchSource = {
  PullRequestBase: "pull_request_base",
  HarnessInput: "harness_input",
  DesktopPullRequestBase: "desktop_pull_request_base",
  McpInput: "mcp_input",
  MigrationPrBase: "migration_pr_base",
  RepositoryDefault: "repository_default",
} as const;
export type BranchBaseBranchSource =
  (typeof BranchBaseBranchSource)[keyof typeof BranchBaseBranchSource];

const clientAssertableBaseBranchSource: Record<
  BranchBaseBranchSource,
  boolean
> = {
  [BranchBaseBranchSource.PullRequestBase]: true,
  [BranchBaseBranchSource.HarnessInput]: true,
  [BranchBaseBranchSource.DesktopPullRequestBase]: false,
  [BranchBaseBranchSource.McpInput]: true,
  [BranchBaseBranchSource.MigrationPrBase]: true,
  [BranchBaseBranchSource.RepositoryDefault]: true,
};

export function isClientAssertableBaseBranchSource(
  source: BranchBaseBranchSource
): boolean {
  return clientAssertableBaseBranchSource[source];
}

export const CLIENT_ASSERTABLE_BASE_BRANCH_SOURCE_ERROR =
  "baseBranchSource is not client-assertable" as const;

export const BranchHeadShaSource = {
  PushWebhook: "push_webhook",
  PullRequestWebhook: "pull_request_webhook",
  HarnessInput: "harness_input",
  McpInput: "mcp_input",
  ExplicitSync: "explicit_sync",
  MigrationPrHead: "migration_pr_head",
} as const;
export type BranchHeadShaSource =
  (typeof BranchHeadShaSource)[keyof typeof BranchHeadShaSource];

export const BranchPushSource = {
  Session: "session",
  Webhook: "webhook",
} as const;
export type BranchPushSource =
  (typeof BranchPushSource)[keyof typeof BranchPushSource];

export const BranchFileCacheStatus = {
  Absent: "absent",
  Scheduled: "scheduled",
  Fresh: "fresh",
  Stale: "stale",
  Failed: "failed",
} as const;
export type BranchFileCacheStatus =
  (typeof BranchFileCacheStatus)[keyof typeof BranchFileCacheStatus];

export const BranchSyncStatus = {
  Idle: "idle",
  Syncing: "syncing",
  Fresh: "fresh",
  Stale: "stale",
  Failed: "failed",
} as const;
export type BranchSyncStatus =
  (typeof BranchSyncStatus)[keyof typeof BranchSyncStatus];

export const BRANCH_NAME_MAX_LENGTH = 256;

export const ArtifactSubtype = {
  Prd: "PRD",
  ImplementationPlan: "IMPLEMENTATION_PLAN",
  Template: "TEMPLATE",
  Feature: "FEATURE",
  Doc: "DOC",
} as const;
export type ArtifactSubtype =
  (typeof ArtifactSubtype)[keyof typeof ArtifactSubtype];

export const ArtifactSubtypeAlias = {
  Issue: "ISSUE",
} as const;
export type ArtifactSubtypeAlias =
  (typeof ArtifactSubtypeAlias)[keyof typeof ArtifactSubtypeAlias];

export const ArtifactSubtypeInput = {
  ...ArtifactSubtype,
  ...ArtifactSubtypeAlias,
} as const;
export type ArtifactSubtypeInput =
  (typeof ArtifactSubtypeInput)[keyof typeof ArtifactSubtypeInput];

export type Artifact = {
  id: string;
  organizationId: string;
  projectId: string | null;
  type: ArtifactType;
  subtype: ArtifactSubtype | null;
  name: string;
  slug: string | null;
  status: string;
  statusMutation?: DocumentStatusMutationCapability;
  priority: Priority | null;
  assigneeId: string | null;
  assignee: BasicUser | null;
  dueDate: Date | null;
  externalUrl: string | null;
  sortOrder: number | null;
  createdAt: Date;
  createdById: string | null;
  updatedAt: Date;
  displayedSessionStatus?: SessionStatus;
  productEligibility?: BranchProductEligibility;
  hasCompatibilityProviderFallback?: boolean;
};

export type DocumentDetail = {
  fileName: string | null;
  approverId: string | null;
  approver: BasicUser | null;
  templateForType: ArtifactSubtype | null;
  latestVersion: number;
  repositorySnapshot: ArtifactRepositorySnapshot;
};

export type PullRequestDetail = {
  id?: string | null;
  branchArtifactId?: string | null;
  repositoryId: string | null;
  repositoryFullName?: string | null;
  githubId: string | null;
  number: number;
  title?: string | null;
  htmlUrl?: string | null;
  body: string | null;
  prState: GitHubPRState;
  headBranch: string;
  baseBranch: string;
  headSha: string | null;
  isDraft: boolean;
  checksStatus: ChecksStatus | null;
  reviewDecision: ReviewDecision | null;
  closedAt: Date | null;
  mergedAt: Date | null;
  mergeCommitSha: string | null;
  lastVerifiedAt: Date | null;
  lastRefreshAttemptAt: Date | null;
  isCurrent?: boolean;
};

export type BranchDetail = {
  repositoryId: string;
  branchName: string;
  baseBranch: string | null;
  baseBranchSource: BranchBaseBranchSource | null;
  headSha: string | null;
  headShaSource: BranchHeadShaSource | null;
  headShaObservedAt: Date | null;
  lastPushBeforeSha: string | null;
  currentPullRequestDetailId: string | null;
  deletedAt: Date | null;
  checksStatus: string | null;
  fileCacheStatus: BranchFileCacheStatus;
  fileCacheHeadSha: string | null;
  fileCacheFileCount: number;
  fileCachePatchBytes: number;
  fileCacheUpdatedAt: Date | null;
  syncStatus: BranchSyncStatus;
  lastSyncStartedAt: Date | null;
  lastSyncCompletedAt: Date | null;
  lastSyncErrorCode: string | null;
  lastSyncErrorMessage: string | null;
  currentPullRequest: PullRequestDetail | null;
};

export type DeploymentDetail = {
  environment: string | null;
  ref: string | null;
  sha: string | null;
  githubStatusUrl: string | null;
  githubDeploymentUrl: string | null;
  transient: boolean | null;
  production: boolean | null;
  branchArtifactId: string | null;
};

export type SessionDetail = {
  externalSessionId: string;
  harness: string;
  model: string | null;
  computeTargetId: string;
  repositoryFullName: string | null;
  sessionStartedAt: Date;
  sessionUpdatedAt: Date;
  sessionEndedAt: Date | null;
};

export type DocumentArtifact = Omit<Artifact, "type" | "subtype"> & {
  type: typeof ArtifactType.Document;
  subtype: ArtifactSubtype | null;
  document: DocumentDetail;
};

export type BranchArtifact = Omit<Artifact, "type" | "subtype"> & {
  type: typeof ArtifactType.Branch;
  subtype: null;
  branch: BranchDetail;
};

export type DeploymentArtifact = Omit<Artifact, "type" | "subtype"> & {
  type: typeof ArtifactType.Deployment;
  subtype: null;
  deployment: DeploymentDetail;
};

export type SessionArtifact = Omit<Artifact, "type" | "subtype"> & {
  type: typeof ArtifactType.Session;
  subtype: null;
  session: SessionDetail;
};

export type ArtifactWithDetail =
  | DocumentArtifact
  | BranchArtifact
  | DeploymentArtifact
  | SessionArtifact;

export function isDocumentArtifact(
  artifact: ArtifactWithDetail
): artifact is DocumentArtifact {
  return artifact.type === ArtifactType.Document;
}

export function isBranchArtifact(
  artifact: ArtifactWithDetail
): artifact is BranchArtifact {
  return artifact.type === ArtifactType.Branch;
}

export function isDeploymentArtifact(
  artifact: ArtifactWithDetail
): artifact is DeploymentArtifact {
  return artifact.type === ArtifactType.Deployment;
}

export const LinkType = {
  Produces: "PRODUCES",
  Blocks: "BLOCKS",
  RelatesTo: "RELATES_TO",
} as const;
export type LinkType = (typeof LinkType)[keyof typeof LinkType];

export const LinkDirection = {
  Source: "source",
  Target: "target",
  Both: "both",
} as const;
export type LinkDirection = (typeof LinkDirection)[keyof typeof LinkDirection];

export const LinkQueryMode = {
  Direct: "direct",
  Tree: "tree",
} as const;
export type LinkQueryMode = (typeof LinkQueryMode)[keyof typeof LinkQueryMode];

export type ArtifactLink = {
  id: string;
  organizationId: string;
  sourceId: string;
  targetId: string;
  linkType: LinkType;
  metadata: JsonObject | null;
  createdAt: Date;
};

export type CreateArtifactLinkInput = {
  sourceId: string;
  targetId: string;
  linkType: LinkType;
  metadata?: JsonObject | null;
};

export type ArtifactLinkEndpoint = Omit<Artifact, "assignee"> & {
  assignee?: BasicUser | null;
  branch?: {
    branchName: string;
    currentPullRequest: PullRequestDetail | null;
    measurements?: ArtifactLinkBranchMeasurements;
  } | null;
};

export type ArtifactLinkBranchMeasurements = {
  pullRequest: ArtifactLinkMeasuredPullRequest | null;
  checksStatus: ChecksStatus | null;
  checksPassed: number | null;
  checksTotal: number | null;
  additions: number | null;
  deletions: number | null;
};

export type ArtifactLinkMeasuredPullRequest = {
  number: number;
  title: string | null;
  prState: GitHubPRState | null;
  htmlUrl: string | null;
  repositoryFullName: string | null;
};

export type ArtifactLinkWithEndpoints = ArtifactLink & {
  source: ArtifactLinkEndpoint;
  target: ArtifactLinkEndpoint;
  sessionEvidence?: SessionLinkAttributionEvidence;
};

export type ArtifactParentProjection = {
  targetId: string;
  linkId: string | null;
  linkType: LinkType | null;
  linkCreatedAt: Date | null;
  parentArtifact: ArtifactLinkEndpoint | null;
};

export type BatchMoveArtifactsInput = {
  artifactId: string;
  additionalArtifactIds?: string[];
  targetProjectId: string | null;
  includeDownstream: boolean;
  expectedProjectId?: string | null;
  expectedProjectIdById?: Record<string, string | null>;
  surface?: ArtifactStatusEditSurface;
};

export type BatchMoveArtifactsResult = {
  movedArtifacts: { id: string; type: ArtifactType }[];
  priorProjectIds?: BatchMovePriorProjectIds;
  movedRootIds?: string[];
  notFoundArtifactIds?: string[];
};

export function normalizeArtifactSubtype(
  subtype: ArtifactSubtypeInput
): ArtifactSubtype {
  return normalizeDocumentType(subtype);
}

export type ArtifactLinkPage = {
  items: ArtifactLinkWithEndpoints[];
  nextCursor?: string;
  snapshotId?: string;
};

export const ARTIFACT_LINK_CONTINUATION_HEADERS = {
  HasMore: "x-artifact-link-has-more",
  NextCursor: "x-artifact-link-next-cursor",
  SnapshotId: "x-artifact-link-snapshot-id",
} as const;

export function buildArtifactLinkContinuationHeaders(
  nextCursor?: string,
  snapshotId?: string
): Record<string, string> {
  if (nextCursor === undefined) {
    return { [ARTIFACT_LINK_CONTINUATION_HEADERS.HasMore]: "false" };
  }
  return {
    [ARTIFACT_LINK_CONTINUATION_HEADERS.HasMore]: "true",
    [ARTIFACT_LINK_CONTINUATION_HEADERS.NextCursor]: nextCursor,
    ...(snapshotId
      ? { [ARTIFACT_LINK_CONTINUATION_HEADERS.SnapshotId]: snapshotId }
      : {}),
  };
}

export const ArtifactLinkOrigin = {
  Manual: "manual",
  GithubBranchLineage: "github_branch_lineage",
  GithubPullRequestReference: "github_pull_request_reference",
  GithubDeployment: "github_deployment",
} as const;
export type ArtifactLinkOrigin =
  (typeof ArtifactLinkOrigin)[keyof typeof ArtifactLinkOrigin];

export const ARTIFACT_LINK_ORIGIN_METADATA_KEY = "origin" as const;

const ARTIFACT_LINK_ORIGIN_IS_SYNC_OWNED: Record<ArtifactLinkOrigin, boolean> =
  {
    [ArtifactLinkOrigin.Manual]: false,
    [ArtifactLinkOrigin.GithubBranchLineage]: true,
    [ArtifactLinkOrigin.GithubPullRequestReference]: true,
    [ArtifactLinkOrigin.GithubDeployment]: true,
  };

export const SYNC_OWNED_ARTIFACT_LINK_ORIGINS: readonly ArtifactLinkOrigin[] =
  Object.values(ArtifactLinkOrigin).filter(
    (origin) => ARTIFACT_LINK_ORIGIN_IS_SYNC_OWNED[origin]
  );
