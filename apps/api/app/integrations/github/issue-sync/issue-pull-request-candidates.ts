import {
  type BranchAssociatedPullRequestCollection,
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
  selectBranchAssociatedPullRequests,
} from "@repo/api/src/types/branch-associated-pull-request";
import { hasObservedPullRequestEvidence } from "@repo/api/src/types/pull-request-lifecycle-observation";
import { withDb } from "@repo/database";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { readGitHubSourcePullRequestCandidates } from "@/lib/github/source-pull-request-identity";

export const githubIssuePullRequestCandidates = {
  read(organizationId: string, artifactId: string, cursor?: string) {
    return withDb(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: {
          organizationId,
          artifactId,
          AND: [sourceVisibleIssueMirrorWhere(organizationId)],
        },
        include: { repository: { select: { fullName: true } } },
      });
      if (!mirror) {
        return null;
      }
      const candidatePage = await readGitHubSourcePullRequestCandidates(
        db,
        organizationId,
        { id: mirror.repositoryId, fullName: mirror.repository.fullName },
        cursor
      );
      const { hasMore, rows: page } = candidatePage;
      const nativeIds: Record<string, string> = {};
      const items: BranchAssociatedPullRequestCollection["items"][number][] =
        [];
      for (const row of page) {
        const selected = selectBranchAssociatedPullRequests(
          [
            {
              repositoryFullName:
                row.repositoryFullName ?? mirror.repository.fullName,
              number: row.number,
              title: row.title,
              url: row.htmlUrl,
              state: row.prState,
              isDraft: row.isDraft,
              reviewDecision: row.reviewDecision,
              openedAt: row.githubCreatedAt?.toISOString() ?? null,
              closedAt: row.closedAt?.toISOString() ?? null,
              mergedAt: row.mergedAt?.toISOString() ?? null,
              observedAt: row.lastVerifiedAt?.toISOString() ?? null,
              lifecycleObserved: hasObservedPullRequestEvidence(row),
            },
          ],
          BranchAssociatedPullRequestProvenance.PersistedCloud
        );
        const item = selected.collection.items[0];
        if (item && !Object.hasOwn(nativeIds, item.id)) {
          nativeIds[item.id] = row.id;
          items.push(item);
        }
      }
      const collection: BranchAssociatedPullRequestCollection = {
        items,
        selectedId: null,
        selectionReason: BranchAssociatedPullRequestSelectionReason.None,
        completeness: {
          state: hasMore
            ? BranchAssociatedPullRequestCompletenessState.Incomplete
            : BranchAssociatedPullRequestCompletenessState.Complete,
          reasons: [],
          provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
        },
      };
      return {
        collection,
        nativeIds,
        hasMore,
        ...(candidatePage.nextCursor
          ? { nextCursor: candidatePage.nextCursor }
          : {}),
      };
    });
  },
};
