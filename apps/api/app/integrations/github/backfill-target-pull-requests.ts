import { ArtifactType, withDb } from "@repo/database";
import { branchOwnedPullRequestWhere } from "@/app/branches/branch-canonical-pull-request";
import {
  cloudBranchCanonicalPullRequestSelect,
  resolveCloudBranchCanonicalDetail,
} from "@/app/branches/branch-canonical-pull-request-cloud";
import { extractTrackedPullRequestNumbers } from "./tracked-pull-requests";
import { trackedRepositorySelector } from "./tracked-repository-selector";

/**
 * The PR numbers a repository's backfill sweep self-heals: each tracked
 * branch's canonical PR in that repository.
 */
export async function getBackfillTargetPullRequestNumbers(
  organizationId: string,
  repositoryId: string | null,
  repositoryFullName: string
): Promise<number[]> {
  const branches = await withDb((db) =>
    db.artifact.findMany({
      where: {
        organizationId,
        type: ArtifactType.BRANCH,
        // A bare `{ repositoryId }` returns zero rows for an installation-free
        // org even after the candidate list is widened, so the sweep would find
        // no self-heal targets and read as a clean pass.
        branch: trackedRepositorySelector({
          repositoryId,
          repositoryFullName,
        }),
      },
      select: {
        id: true,
        branch: {
          select: {
            currentPullRequestDetailId: true,
            repositoryId: true,
            repositoryFullName: true,
            repository: { select: { fullName: true } },
          },
        },
        // Scoped (PR #6453 review): the canonical population keys on
        // `branchArtifactId` alone, so an unscoped candidate list lets a live
        // PR row from another repository win the arbitration, and the branch's
        // real PR is silently never targeted. Scoped by OWNERSHIP, not by
        // `trackedRepositorySelector` (ISS-10173): that one drops an un-adopted
        // repo-less row an App-backed branch owns.
        pullRequestDetails: {
          where: branchOwnedPullRequestWhere({
            organizationId,
            repositoryId,
            repositoryFullName,
          }),
          select: cloudBranchCanonicalPullRequestSelect,
        },
      },
    })
  );
  // ISS-8522: the sweep targets the branch's CANONICAL PR, not whatever the
  // promotion pointer last named — a branch whose pointer is stale or still an
  // unpromoted stub would otherwise self-heal the wrong PR, or none at all.
  const htmlUrls = branches.flatMap((artifact) => {
    if (!artifact.branch) {
      return [];
    }
    const canonical = resolveCloudBranchCanonicalDetail({
      id: artifact.id,
      currentPullRequestDetailId: artifact.branch.currentPullRequestDetailId,
      branch: artifact.branch,
      pullRequestDetails: artifact.pullRequestDetails,
    });
    const htmlUrl = canonical.detail?.htmlUrl;
    return htmlUrl ? [htmlUrl] : [];
  });
  // The canonical extractor, not a second copy of it: it normalizes BOTH sides
  // before comparing. The verbatim compare this replaced silently dropped every
  // target whose stored `htmlUrl` casing disagreed with the repository row's —
  // an under-read that looked like a repository with nothing to self-heal.
  return extractTrackedPullRequestNumbers(repositoryFullName, htmlUrls);
}
