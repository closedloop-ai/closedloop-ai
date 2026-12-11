import {
  pullRequestRaisedObservedAt,
  type SessionLinkedBranchCandidate,
  selectSessionLinkedBranch,
} from "@repo/api/src/session-linked-branch";
import { BRANCH_NAME_MAX_LENGTH } from "@repo/api/src/types/artifact";
import {
  ArtifactRefTargetKind,
  deriveSessionPrPurposeFromRelationTypes,
  REPOSITORY_FULL_NAME_MAX_LENGTH,
  SessionPrPurpose,
  SYNCED_PR_HEAD_BRANCH_MAX_LENGTH,
} from "@repo/api/src/types/session-artifact-link";
import {
  persistedBranchLinkSyncEvidence,
  persistedPullRequestLinkSyncEvidence,
} from "./branch-link-sync-evidence.js";
import type { SqliteArtifactLinkRow } from "./db-row-types.js";
import { buildSyncedSessionPrRef } from "./synced-pull-request-ref.js";

type DesktopLinkedBranchCandidate = SessionLinkedBranchCandidate & {
  cloudEligible: boolean;
};

export function resolveArtifactLinkBranch(
  linkRows: SqliteArtifactLinkRow[]
): string | null {
  const candidates = linkRows.flatMap(toLinkedBranchCandidate);
  return (
    selectSessionLinkedBranch(
      candidates.filter((candidate) => candidate.cloudEligible)
    ).headBranch ?? selectSessionLinkedBranch(candidates).headBranch
  );
}

function toLinkedBranchCandidate(
  link: SqliteArtifactLinkRow
): DesktopLinkedBranchCandidate[] {
  if (!link.branch_name) {
    return [];
  }
  const identity = {
    branchName: link.branch_name,
    createdAt: link.link_created_at,
    linkId: link.link_id,
    cloudEligible: isCloudEligibleBranch(link, link.branch_name),
  };
  if (link.target_kind === ArtifactRefTargetKind.Branch) {
    const evidence = persistedBranchLinkSyncEvidence(link);
    return [
      {
        ...identity,
        authoredPullRequest: false,
        participation: evidence.branchParticipation,
        participationObservedAt: evidence.observedAt,
      },
    ];
  }
  if (link.target_kind === ArtifactRefTargetKind.PullRequest) {
    const evidence = persistedPullRequestLinkSyncEvidence(link);
    return [
      {
        ...identity,
        authoredPullRequest: isAuthoredPullRequestLink(link),
        authoredPullRequestObservedAt: pullRequestRaisedObservedAt(
          evidence.branchLifecycleEvents
        ),
        participation: evidence.branchParticipation,
        participationObservedAt: evidence.observedAt,
      },
    ];
  }
  return [];
}

function isCloudEligibleBranch(
  link: SqliteArtifactLinkRow,
  branchName: string
): boolean {
  if (
    link.repo_full_name == null ||
    link.repo_full_name.length > REPOSITORY_FULL_NAME_MAX_LENGTH ||
    link.branch_is_repo_default
  ) {
    return false;
  }
  if (link.target_kind === ArtifactRefTargetKind.PullRequest) {
    return (
      link.pr_number != null &&
      branchName.length <= SYNCED_PR_HEAD_BRANCH_MAX_LENGTH
    );
  }
  return (
    branchName.length <= BRANCH_NAME_MAX_LENGTH &&
    Boolean(link.branch_published)
  );
}

function isAuthoredPullRequestLink(link: SqliteArtifactLinkRow): boolean {
  const prRef = buildSyncedSessionPrRef(link);
  return (
    prRef !== null &&
    deriveSessionPrPurposeFromRelationTypes([prRef.relationType]) ===
      SessionPrPurpose.Authored
  );
}
