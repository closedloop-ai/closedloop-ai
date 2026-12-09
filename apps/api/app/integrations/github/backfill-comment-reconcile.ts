import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  GitHubCommentReconcileStatus,
  type PrefetchedReconcileLists,
  reconcilePullRequestComments,
} from "@/app/comments/service/github/github-comment-reconcile";

export type BackfillCommentLists = Omit<
  PrefetchedReconcileLists,
  "fetchProvenance"
>;

export async function reconcileProjectedComments(
  repositoryFullName: string,
  projected: readonly { number: number; pullRequestDetailId: string }[],
  commentListsByNumber: ReadonlyMap<number, BackfillCommentLists>,
  fetchProvenance: PrefetchedReconcileLists["fetchProvenance"]
): Promise<string[]> {
  const failures: string[] = [];
  for (const pullRequest of projected) {
    const lists = commentListsByNumber.get(pullRequest.number);
    if (!lists) {
      continue;
    }
    try {
      const result = await reconcilePullRequestComments({
        pullRequestDetailId: pullRequest.pullRequestDetailId,
        prefetched: { ...lists, fetchProvenance },
      });
      if (result.status === GitHubCommentReconcileStatus.Claimed) {
        log.info("[github-backfill] pull request comment reconcile skipped", {
          repositoryFullName,
          pullRequestNumber: pullRequest.number,
          pullRequestDetailId: pullRequest.pullRequestDetailId,
          status: result.status,
        });
      }
    } catch (error) {
      log.warn("[github-backfill] pull request comment reconcile failed", {
        repositoryFullName,
        pullRequestNumber: pullRequest.number,
        pullRequestDetailId: pullRequest.pullRequestDetailId,
        error: parseError(error),
      });
      failures.push(
        `${repositoryFullName}#${pullRequest.number}:comments:rejected`
      );
    }
  }
  return failures;
}
