import type {
  BranchDataState,
  BranchLifecyclePhaseCostRollup,
  BranchParticipationKind,
  BranchPrCommentsResponse,
  BranchStatus,
  BranchTagAvailability,
  BranchTagPermissions,
} from "./branch.ts";
import type {
  BranchAssociatedPullRequest,
  BranchAssociatedPullRequestCollection,
} from "./branch-associated-pull-request.ts";
import type { ChecksStatus } from "./branch-checks.ts";
import type {
  BranchCollaborators,
  BranchOwnerIdentity,
} from "./branch-identity.ts";
import type {
  BranchDetailMetricBundle,
  BranchMetricResult,
} from "./branch-metrics.ts";
import type { BranchPhaseAttributionResult } from "./branch-phase-attribution.ts";
import type {
  BranchSelectedPullRequestFilesResponse,
  BranchSelectedPullRequestReadAvailability,
} from "./branch-selected-pull-request-files.ts";
import type {
  BranchTraceSessionIdentity,
  BranchTraceState,
} from "./branch-trace.ts";
import type { ReadSource } from "./read-source.ts";
import type { SelectedPullRequestChecksEvidenceResult } from "./selected-pull-request-checks-evidence.ts";
import type { SelectedPullRequestEvidenceAvailability } from "./selected-pull-request-evidence.ts";
import type { DisplayedSessionStatus } from "./session-status.ts";
import type { TagSummary } from "./tag.ts";

export const BranchProjectionVersion = {
  V1: "v1",
} as const;
export type BranchProjectionVersion =
  (typeof BranchProjectionVersion)[keyof typeof BranchProjectionVersion];

export const BranchProjectionEvidenceDelivery = {
  Lazy: "lazy",
} as const;
export type BranchProjectionEvidenceDelivery =
  (typeof BranchProjectionEvidenceDelivery)[keyof typeof BranchProjectionEvidenceDelivery];

export type BranchProjectionFilesSummary =
  BranchSelectedPullRequestFilesResponse extends infer Result
    ? Result extends {
        status: typeof BranchSelectedPullRequestReadAvailability.Available;
        value: infer Value;
      }
      ? Omit<Result, "value"> & { value: Omit<Value, "files"> }
      : Result
    : never;

export type BranchProjectionChecksSummary =
  SelectedPullRequestChecksEvidenceResult extends infer Result
    ? Result extends {
        status: typeof SelectedPullRequestEvidenceAvailability.Available;
        value: infer Value;
      }
      ? Omit<Result, "value"> & { value: Omit<Value, "checks"> }
      : Result
    : never;

export type BranchProjectionCommentsSummary = Omit<
  BranchPrCommentsResponse,
  "comments"
>;

export type BranchProjectionEvidenceChannel<Summary> = {
  delivery: typeof BranchProjectionEvidenceDelivery.Lazy;
  summary?: Summary;
};

export type BranchProjectionEvidenceSummary = {
  comments: BranchProjectionEvidenceChannel<BranchProjectionCommentsSummary>;
  checks: BranchProjectionEvidenceChannel<BranchProjectionChecksSummary>;
  files: BranchProjectionEvidenceChannel<BranchProjectionFilesSummary>;
  trace: BranchProjectionEvidenceChannel<BranchTraceState>;
};

export type BranchProjectionPullRequestsSummary = {
  associatedCount: number;
  selected: BranchAssociatedPullRequest | null;
  selectionReason: BranchAssociatedPullRequestCollection["selectionReason"];
  completeness: BranchAssociatedPullRequestCollection["completeness"];
};

export type CanonicalBranchProjectionCommonV1 = {
  identity: {
    artifactId: string;
    projectId: string | null;
    projectName: string | null;
    branchName: string;
    repositoryFullName: string | null;
  };
  membership: {
    sessionIds: readonly string[];
    qualifyingSessionCount: number;
    sessions?: readonly BranchMembershipSession[];
  };
  people: {
    owner?: BranchOwnerIdentity;
    collaborators?: BranchCollaborators;
  };
  tags: {
    items?: readonly TagSummary[];
    availability: BranchTagAvailability;
    permissions?: BranchTagPermissions;
  };
  pullRequests: BranchProjectionPullRequestsSummary;
  lastActiveAt: BranchMetricResult<string>;
  evidence: BranchProjectionEvidenceSummary;
  provenance: {
    source: typeof ReadSource.Cloud;
  };
};

export type CanonicalBranchProjectionListV1 = {
  status: BranchStatus;
  dataState: BranchDataState;
  selectedPullRequest: {
    id: string | null;
    checksStatus: ChecksStatus | null;
    checksPassed: number | null;
    checksTotal: number | null;
  };
  changes: {
    additions: number | null;
    deletions: number | null;
    filesChanged: number | null;
  };
  cost: {
    replicatedUsd: number | null;
    attributedUsd?: number | null;
  };
};

export type CanonicalBranchProjectionDetailV1 = {
  phaseAttribution?: BranchPhaseAttributionResult;
  metrics?: BranchDetailMetricBundle;
  lifecyclePhaseStacks?: readonly BranchLifecyclePhaseCostRollup[];
};

export type CanonicalBranchProjectionV1 = {
  version: typeof BranchProjectionVersion.V1;
  common: CanonicalBranchProjectionCommonV1;
  list: CanonicalBranchProjectionListV1;
  detail?: CanonicalBranchProjectionDetailV1;
};

export type BranchMembershipSession = BranchTraceSessionIdentity & {
  ownerName?: string | null;
  ownerUnavailable?: boolean;
  ownerAvatarUrl?: string;
  displayedStatus?: DisplayedSessionStatus;
  rawStatus?: string | null;
  participation?: BranchParticipationKind;
  lastInteractionAt?: string;
};

export function isSupportedBranchProjectionVersion(
  value: { version?: string } | null | undefined
): value is { version: typeof BranchProjectionVersion.V1 } {
  return value?.version === BranchProjectionVersion.V1;
}
