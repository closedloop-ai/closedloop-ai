export type RebuildOutstanding = {
  parserOutputFallbackIds: Set<string>;
  repairPendingIds: Set<string>;
  retryableIds: Set<string>;
};

export function createRebuildOutstanding(): RebuildOutstanding {
  return {
    parserOutputFallbackIds: new Set<string>(),
    repairPendingIds: new Set<string>(),
    retryableIds: new Set<string>(),
  };
}

export function outstandingRemaining(
  outstanding: RebuildOutstanding,
  repairTailComplete: boolean
): number {
  const repairCohort = repairTailComplete
    ? 0
    : outstanding.repairPendingIds.size +
      outstanding.parserOutputFallbackIds.size;
  return repairCohort + outstanding.retryableIds.size;
}

export function markRetryable(
  outstanding: RebuildOutstanding,
  sessionId: string
): void {
  outstanding.retryableIds.add(sessionId);
}
