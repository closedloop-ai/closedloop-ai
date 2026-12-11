import type { CategoryBucket } from "@repo/api/src/types/insights";
import { GitHubPRState, ReviewDecision, withDb } from "@repo/database";
import {
  artifactScope,
  type InsightsScopeContext,
} from "@/app/insights/service/scope";

export type ReviewQueueSnapshot = {
  buckets: CategoryBucket[];
  backlog: number;
};

const REVIEW_QUEUE_LABELS: Record<ReviewDecision | "PENDING", string> = {
  PENDING: "Awaiting review",
  [ReviewDecision.APPROVED]: "Approved, not merged",
  [ReviewDecision.CHANGES_REQUESTED]: "Changes requested",
  [ReviewDecision.COMMENTED]: "Commented",
  [ReviewDecision.DISMISSED]: "Dismissed",
};

export async function fetchReviewQueue(
  ctx: InsightsScopeContext
): Promise<ReviewQueueSnapshot> {
  const rows = await withDb((db) =>
    db.pullRequestDetail.groupBy({
      by: ["reviewDecision", "prState"],
      where: {
        organizationId: ctx.organizationId,
        branchArtifact: artifactScope(ctx),
        prState: { not: GitHubPRState.MERGED },
        mergedAt: null,
      },
      _count: { _all: true },
    })
  );
  const byDecision = new Map<ReviewDecision | "PENDING", number>();
  let backlog = 0;
  for (const row of rows) {
    const key = row.reviewDecision ?? "PENDING";
    byDecision.set(key, (byDecision.get(key) ?? 0) + row._count._all);
    if (row.reviewDecision === null && row.prState === GitHubPRState.OPEN) {
      backlog += row._count._all;
    }
  }
  const orderedDecisions = Object.keys(REVIEW_QUEUE_LABELS) as (
    | ReviewDecision
    | "PENDING"
  )[];
  return {
    backlog,
    buckets: orderedDecisions
      .filter((key) => byDecision.has(key))
      .map((key) => ({
        key,
        label: REVIEW_QUEUE_LABELS[key],
        value: byDecision.get(key) ?? 0,
      })),
  };
}
