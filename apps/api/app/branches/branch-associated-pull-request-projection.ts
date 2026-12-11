import {
  BranchParticipationKind,
  type BranchReviewedParticipant,
} from "@repo/api/src/types/branch";
import {
  type BranchAssociatedPullRequestCandidate,
  BranchAssociatedPullRequestProvenance,
  type BranchAssociatedPullRequestSelection,
  BranchAssociatedPullRequestSelectionReason,
  type BranchSelectedPullRequestIdentity,
  isUnobservedPullRequest,
  selectBranchAssociatedPullRequests,
} from "@repo/api/src/types/branch-associated-pull-request";
import { ReviewDecision } from "@repo/api/src/types/branch-checks";
import { deriveBranchMergedState } from "@repo/api/src/types/branch-merged-state";
import { toBranchStatus } from "@repo/api/src/types/branch-status-derivation";
import { hasObservedPullRequestEvidence } from "@repo/api/src/types/pull-request-lifecycle-observation";
import { branchOwnsPullRequestDetail } from "./branch-canonical-pull-request";
import { BRANCH_REVIEWED_PARTICIPANTS_LIMIT } from "./branch-pull-request-summary-select";
import { selectedPullRequestRepositoryFullName } from "./selected-pull-request-repository-identity";

export function projectCloudBranchAssociatedPullRequests<
  Detail extends CloudPullRequestProjectionInput,
>(
  row: CloudBranchProjectionInput<Detail>
): BranchAssociatedPullRequestSelection<
  CloudAssociatedPullRequestCandidate<Detail>
> {
  return projectAssociatedPullRequests(row);
}

export function projectCloudOwnedBranchAssociatedPullRequests<
  Detail extends CloudPullRequestProjectionInput,
>(
  row: CloudBranchProjectionInput<Detail>
): BranchAssociatedPullRequestSelection<
  CloudAssociatedPullRequestCandidate<Detail>
> {
  const associated = projectAssociatedPullRequests(row);
  if (
    !associated.selected ||
    branchOwnsSelectedPullRequest(row, associated.selected)
  ) {
    return associated;
  }
  return {
    collection: {
      ...associated.collection,
      selectedId: null,
      selectionReason: BranchAssociatedPullRequestSelectionReason.None,
    },
    selected: null,
  };
}

function branchOwnsSelectedPullRequest<
  Detail extends CloudPullRequestProjectionInput,
>(
  row: CloudBranchProjectionInput<Detail>,
  selected: CloudAssociatedPullRequestCandidate<Detail>
): boolean {
  if (!row.branch) {
    return false;
  }
  return branchOwnsPullRequestDetail(row.branch, selected.source);
}

export function resolveCloudBranchAssociatedPullRequest<
  Detail extends CloudPullRequestProjectionInput,
>(
  row: CloudBranchProjectionInput<Detail>,
  selection: BranchAssociatedPullRequestSelection<
    CloudAssociatedPullRequestCandidate<Detail>
  >,
  requested?: BranchSelectedPullRequestIdentity
): BranchAssociatedPullRequestSelection<
  CloudAssociatedPullRequestCandidate<Detail>
> | null {
  if (!requested) {
    return selection;
  }
  const repositoryFullName = requested.repositoryFullName;
  const selected = selection.collection.items.find(
    (candidate) =>
      candidate.repositoryFullName === repositoryFullName &&
      candidate.number === requested.pullRequestNumber
  );
  if (!selected) {
    return null;
  }
  const persisted = projectAssociatedPullRequests({
    ...row,
    pullRequestDetails: row.pullRequestDetails.filter(
      (detail) =>
        detail.number === selected.number &&
        selectedPullRequestRepositoryFullName(row, detail) ===
          selected.repositoryFullName
    ),
  }).selected;
  if (!persisted) {
    return null;
  }
  return {
    collection: {
      ...selection.collection,
      selectedId: selected.id,
      selectionReason: BranchAssociatedPullRequestSelectionReason.Explicit,
    },
    selected: persisted,
  };
}

function projectAssociatedPullRequests<
  Detail extends CloudPullRequestProjectionInput,
>(
  row: CloudBranchProjectionInput<Detail>
): BranchAssociatedPullRequestSelection<
  CloudAssociatedPullRequestCandidate<Detail>
> {
  return selectBranchAssociatedPullRequests(
    cloudAssociatedPullRequestCandidates(row),
    BranchAssociatedPullRequestProvenance.PersistedCloud
  );
}

export type CloudAssociatedPullRequestCandidate<
  Detail extends
    CloudPullRequestProjectionInput = CloudPullRequestProjectionInput,
> = BranchAssociatedPullRequestCandidate & { source: Detail };

export function projectCloudReviewedParticipants(
  pullRequest: CloudReviewedPullRequest | null
): {
  participants: BranchReviewedParticipant[];
  truncated: boolean;
} {
  if (!pullRequest) {
    return { participants: [], truncated: false };
  }
  const participants: BranchReviewedParticipant[] = [];
  for (const review of pullRequest.reviews.slice(
    0,
    BRANCH_REVIEWED_PARTICIPANTS_LIMIT
  )) {
    if (!(review.authorLogin && review.state !== ReviewDecision.Dismissed)) {
      continue;
    }
    participants.push({
      login: review.authorLogin,
      avatarUrl: review.authorAvatarUrl,
      participation: BranchParticipationKind.Reviewed,
      state: review.state,
      submittedAt: review.submittedAt.toISOString(),
      providerReviewId: review.githubReviewId,
      providerUrl: review.htmlUrl,
      prNumber: pullRequest.number,
    });
  }
  return {
    participants,
    truncated: pullRequest.reviews.length > BRANCH_REVIEWED_PARTICIPANTS_LIMIT,
  };
}

export function statusForSelectedCloudPullRequest(
  artifactStatus: string,
  selected: SelectedCloudPullRequestCandidate | null
) {
  const observedPrState = observedPrStateForSelectedCloudPullRequest(selected);
  const hasObservedPr = observedPrState !== null;
  const mergedState = deriveBranchMergedState({
    connectedPrState: observedPrState,
    connectedMergedAt: hasObservedPr
      ? (selected?.source.mergedAt ?? null)
      : null,
    hasConnectedPrEvidence: hasObservedPr,
    localArtifactStatus: artifactStatus,
  });
  return toBranchStatus(
    artifactStatus,
    observedPrState,
    hasObservedPr ? (selected?.source.isDraft ?? false) : false,
    mergedState
  );
}

export function observedPrStateForSelectedCloudPullRequest(
  selected: SelectedCloudPullRequestCandidate | null
): CloudPullRequestProjectionInput["prState"] {
  if (!selected) {
    return null;
  }
  return isUnobservedPullRequest(selected) ? null : selected.source.prState;
}

function toIso(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

export type CloudBranchProjectionInput<
  Detail extends CloudPullRequestProjectionInput,
> = {
  id: string;
  branch: {
    repositoryId: string | null;
    repositoryFullName: string | null;
    repository: {
      fullName: string;
      githubRepoId?: string | null;
    } | null;
  } | null;
  pullRequestDetails: readonly Detail[];
};

export type CloudPullRequestProjectionInput = {
  branchArtifactId: string;
  repositoryId: string | null;
  repositoryFullName?: string | null;
  repository?: {
    fullName: string;
    githubRepoId?: string | null;
  } | null;
  number: number;
  title: string | null;
  htmlUrl: string | null;
  prState: BranchAssociatedPullRequestCandidate["state"];
  isDraft: boolean;
  reviewDecision: BranchAssociatedPullRequestCandidate["reviewDecision"];
  githubCreatedAt: Date | null;
  closedAt: Date | null;
  mergedAt: Date | null;
  lastVerifiedAt: Date | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
};

type SelectedCloudPullRequestCandidate = {
  lifecycleObserved?: boolean;
  source: Pick<
    CloudPullRequestProjectionInput,
    "isDraft" | "mergedAt" | "prState"
  >;
};

type CloudReviewedPullRequest = {
  number: number;
  reviews: readonly {
    authorLogin: string | null;
    authorAvatarUrl: string | null;
    state: ReviewDecision;
    submittedAt: Date;
    githubReviewId: string;
    htmlUrl: string | null;
  }[];
};

export function cloudAssociatedPullRequestCandidates<
  Detail extends CloudPullRequestProjectionInput,
>(
  row: CloudBranchProjectionInput<Detail>
): CloudAssociatedPullRequestCandidate<Detail>[] {
  return row.pullRequestDetails
    .filter((detail) => detail.branchArtifactId === row.id)
    .map((detail) => ({
      source: detail,
      repositoryFullName: selectedPullRequestRepositoryFullName(row, detail),
      number: detail.number,
      title: detail.title,
      url: detail.htmlUrl,
      state: detail.prState,
      isDraft: detail.isDraft,
      reviewDecision: detail.reviewDecision,
      openedAt: toIso(detail.githubCreatedAt),
      closedAt: toIso(detail.closedAt),
      mergedAt: toIso(detail.mergedAt),
      observedAt: toIso(detail.lastVerifiedAt),
      lifecycleObserved: hasObservedPullRequestEvidence({
        prState: detail.prState,
        isDraft: detail.isDraft,
        title: detail.title,
        reviewDecision: detail.reviewDecision,
        additions: detail.additions,
        deletions: detail.deletions,
        changedFiles: detail.changedFiles,
        mergedAt: detail.mergedAt,
        closedAt: detail.closedAt,
        githubCreatedAt: detail.githubCreatedAt,
      }),
    }));
}
