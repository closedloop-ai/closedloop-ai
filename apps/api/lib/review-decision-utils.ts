import { ReviewDecision } from "@repo/api/src/types/document";
import type { TransactionClient } from "@repo/database";

const REVIEW_DECISION_PRIORITY = {
  [ReviewDecision.ChangesRequested]: 3,
  [ReviewDecision.Approved]: 2,
  [ReviewDecision.Commented]: 1,
  null: 0,
} as const;

export function computeAggregateReviewDecision(
  reviewStates: ReviewDecision[]
): ReviewDecision | null {
  const activeStates = reviewStates.filter(
    (s) => s !== ReviewDecision.Dismissed
  );

  if (activeStates.length === 0) {
    return null;
  }

  let highest: ReviewDecision = activeStates[0];
  for (const state of activeStates) {
    if (
      REVIEW_DECISION_PRIORITY[state as keyof typeof REVIEW_DECISION_PRIORITY] >
      REVIEW_DECISION_PRIORITY[highest as keyof typeof REVIEW_DECISION_PRIORITY]
    ) {
      highest = state;
    }
  }
  return highest;
}

export async function recomputeAndUpdateAggregate(
  tx: TransactionClient,
  pullRequestDetailId: string
): Promise<ReviewDecision | null> {
  const allReviews = await tx.gitHubPRReview.findMany({
    where: { pullRequestId: pullRequestDetailId },
    select: { state: true },
  });

  const aggregateDecision = computeAggregateReviewDecision(
    allReviews.map((r: { state: string }) => r.state as ReviewDecision)
  );

  await tx.pullRequestDetail.update({
    where: { id: pullRequestDetailId },
    data: { reviewDecision: aggregateDecision },
    select: { id: true },
  });

  return aggregateDecision;
}
