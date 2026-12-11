import type { AgentSessionListItem } from "./agent-session.ts";
import type { BranchRow } from "./branch.ts";
import type { JsonObject } from "./common.ts";
import { DocumentStatusMutationErrorCode } from "./document-status-mutation.ts";
import { Status } from "./result.ts";

export const AgentSessionPatchField = {
  Name: "name",
  Status: "status",
  Priority: "priority",
  ProjectId: "projectId",
} as const;
export type AgentSessionPatchField =
  (typeof AgentSessionPatchField)[keyof typeof AgentSessionPatchField];

export const BranchPatchField = {
  Priority: "priority",
} as const;
export type BranchPatchField =
  (typeof BranchPatchField)[keyof typeof BranchPatchField];

export const ArtifactRowFieldEdit = {
  OwnRoute: "own_route",
  NotUserOwned: "not_user_owned",
  NotEditable: "not_editable",
} as const;
export type ArtifactRowFieldEdit =
  (typeof ArtifactRowFieldEdit)[keyof typeof ArtifactRowFieldEdit];

const { OwnRoute, NotUserOwned, NotEditable } = ArtifactRowFieldEdit;

type AgentSessionRowCompatAlias = Extract<
  keyof AgentSessionListItem,
  `klocPer${string}`
>;

export const AGENT_SESSION_ROW_FIELD_EDIT = {
  id: NotUserOwned,
  slug: NotUserOwned,
  externalSessionId: NotUserOwned,
  name: AgentSessionPatchField.Name,
  rawStatus: NotUserOwned,
  status: AgentSessionPatchField.Status,
  priority: AgentSessionPatchField.Priority,
  assignee: NotEditable,
  createdAt: NotUserOwned,
  createdBy: NotUserOwned,
  dueDate: NotEditable,
  origin: NotUserOwned,
  harness: NotUserOwned,
  cwd: NotUserOwned,
  repositoryFullName: NotUserOwned,
  repo: NotUserOwned,
  worktreePath: NotUserOwned,
  model: NotUserOwned,
  primaryModel: NotUserOwned,
  models: NotUserOwned,
  branch: NotUserOwned,
  branchArtifactId: NotUserOwned,
  prs: NotUserOwned,
  prsMerged: NotUserOwned,
  linkedArtifacts: NotUserOwned,
  linkedArtifactsTotal: NotUserOwned,
  commentCount: NotUserOwned,
  customFields: OwnRoute,
  tags: OwnRoute,
  tagAvailability: NotUserOwned,
  tagPermissions: NotUserOwned,
  cost: NotUserOwned,
  wallClock: NotUserOwned,
  activeAgent: NotUserOwned,
  waitingUser: NotUserOwned,
  linesAdded: NotUserOwned,
  linesRemoved: NotUserOwned,
  filesChanged: NotUserOwned,
  gitDiffStats: NotUserOwned,
  branchDiffStats: NotUserOwned,
  kloc: NotUserOwned,
  locPerDollar: NotUserOwned,
  mergedAuthoredPrLinesChanged: NotUserOwned,
  authoredPrLinesChanged: NotUserOwned,
  turns: NotUserOwned,
  toolCallsTotal: NotUserOwned,
  steeringEpisodes: NotUserOwned,
  autonomy: NotUserOwned,
  tokensIn: NotUserOwned,
  tokensOut: NotUserOwned,
  cache: NotUserOwned,
  cacheWrite: NotUserOwned,
  userColor: NotUserOwned,
  activityBuckets: NotUserOwned,
  span: NotUserOwned,
  markers: NotUserOwned,
  throttles: NotUserOwned,
  phases: NotUserOwned,
  phaseIterations: NotUserOwned,
  phaseLoopbacks: NotUserOwned,
  startedAt: NotUserOwned,
  updatedAt: NotUserOwned,
  recordUpdatedAt: NotUserOwned,
  lastActivityAt: NotUserOwned,
  endedAt: NotUserOwned,
  awaitingInputSince: NotUserOwned,
  lastSyncedAt: NotUserOwned,
  transcriptDisposition: NotUserOwned,
  transcriptDispositionReason: NotUserOwned,
  cloudSyncState: NotUserOwned,
  inputTokens: NotUserOwned,
  outputTokens: NotUserOwned,
  cacheReadTokens: NotUserOwned,
  cacheWriteTokens: NotUserOwned,
  estimatedCost: NotUserOwned,
  billingMode: NotUserOwned,
  agentCount: NotUserOwned,
  toolUseCount: NotUserOwned,
  componentInvocationCount: NotUserOwned,
  errorCount: NotUserOwned,
  baseBranch: NotUserOwned,
  sourceArtifactId: NotUserOwned,
  sourceLoopId: NotUserOwned,
  user: NotUserOwned,
  computeTarget: NotUserOwned,
  project: AgentSessionPatchField.ProjectId,
} as const satisfies Record<
  Exclude<keyof AgentSessionListItem, AgentSessionRowCompatAlias>,
  AgentSessionPatchField | ArtifactRowFieldEdit
>;

export const AGENT_SESSION_RETIRED_PATCH_KEYS = {
  ownerUserId: NotEditable,
  expectedOwnerUserId: NotEditable,
} as const;

export type AgentSessionRowField = keyof typeof AGENT_SESSION_ROW_FIELD_EDIT;

export const BRANCH_ROW_FIELD_EDIT = {
  id: NotUserOwned,
  artifactId: NotUserOwned,
  projectId: OwnRoute,
  projectName: NotUserOwned,
  tags: OwnRoute,
  tagAvailability: NotUserOwned,
  tagPermissions: NotUserOwned,
  branchName: NotUserOwned,
  baseBranch: NotUserOwned,
  repoFullName: NotUserOwned,
  owner: NotUserOwned,
  ownerIdentity: NotUserOwned,
  collaborators: NotUserOwned,
  status: NotUserOwned,
  priority: BranchPatchField.Priority,
  prNumber: NotUserOwned,
  prTitle: NotUserOwned,
  prState: NotUserOwned,
  prUrl: NotUserOwned,
  mergedAt: NotUserOwned,
  multiPrWarning: NotUserOwned,
  checksStatus: NotUserOwned,
  checksPassed: NotUserOwned,
  checksTotal: NotUserOwned,
  reviewDecision: NotUserOwned,
  ahead: NotUserOwned,
  behind: NotUserOwned,
  additions: NotUserOwned,
  deletions: NotUserOwned,
  filesChanged: NotUserOwned,
  analyticsAdditions: NotUserOwned,
  analyticsDeletions: NotUserOwned,
  lastActivityAt: NotUserOwned,
  canonicalLastActiveAt: NotUserOwned,
  canonicalActivityEvidence: NotUserOwned,
  sessionIds: NotUserOwned,
  dataState: NotUserOwned,
  canonicalProjection: NotUserOwned,
  estimatedCostUsd: NotUserOwned,
  attributedCostUsd: NotUserOwned,
  customFields: OwnRoute,
} as const satisfies Record<
  keyof BranchRow,
  BranchPatchField | ArtifactRowFieldEdit
>;

export const ArtifactRowFieldMutationErrorCode = {
  ArtifactsNotFound: DocumentStatusMutationErrorCode.ArtifactsNotFound,
  UnsupportedField: "unsupported_field",
  FieldForbidden: "field_forbidden",
} as const;
export type ArtifactRowFieldMutationErrorCode =
  (typeof ArtifactRowFieldMutationErrorCode)[keyof typeof ArtifactRowFieldMutationErrorCode];

export type ArtifactRowFieldMutationErrorDetails = JsonObject & {
  unsupportedFields?: string[];
  writableFields?: string[];
  useFields?: Record<string, string>;
  forbiddenFields?: string[];
};

export type ArtifactRowFieldMutationError = {
  status: typeof Status.BadRequest;
  code: ArtifactRowFieldMutationErrorCode;
  message: string;
  details?: ArtifactRowFieldMutationErrorDetails;
};

export function unsupportedRowFieldRefusal(
  message: string,
  details: ArtifactRowFieldMutationErrorDetails
): ArtifactRowFieldMutationError {
  return {
    status: Status.BadRequest,
    code: ArtifactRowFieldMutationErrorCode.UnsupportedField,
    message,
    details,
  };
}
