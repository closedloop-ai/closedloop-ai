import type {
  PersistedSessionPrRef,
  SyncedPullRequestArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactRefRelation,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import {
  type BranchRefAggregate,
  branchRefAggregateFromPullRequestRef,
} from "./branch-ref-aggregate";

export function branchAggregateFromPrRef(
  ref: SyncedPullRequestArtifactRef & { branchName: string },
  repositoryFullName: string
): BranchRefAggregate {
  return branchRefAggregateFromPullRequestRef(ref, {
    ...persistedSessionPrRefFromPullRequestRef(ref, repositoryFullName),
    repositoryFullName,
  });
}

function persistedSessionPrRefFromPullRequestRef(
  ref: SyncedPullRequestArtifactRef,
  repositoryFullName: string
): PersistedSessionPrRef {
  return {
    repositoryFullName,
    prNumber: ref.prNumber,
    relationTypes: [sessionPrRelationTypeFromArtifactRelation(ref.relation)],
  };
}

function sessionPrRelationTypeFromArtifactRelation(
  relation: ArtifactRefRelation
): SessionPrRelationType {
  if (relation === ArtifactRefRelation.Created) {
    return SessionPrRelationType.Created;
  }
  if (relation === ArtifactRefRelation.Reviewed) {
    return SessionPrRelationType.Reviewed;
  }
  return SessionPrRelationType.Referenced;
}

export function pullRequestRefCarriesHeadBranchName(
  ref: SyncedPullRequestArtifactRef
): ref is SyncedPullRequestArtifactRef & { branchName: string } {
  return Boolean(ref.branchName);
}
