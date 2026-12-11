import type { BranchPageDetail } from "@repo/api/src/types/branch";

type BranchSessionCostUsage = {
  estimatedCostUsd: number;
  hasPricedCost: boolean;
  sessionIds: string[];
  sessions: BranchPageDetail["sessions"];
};

function sessionBranchCount(
  branchCounts: ReadonlyMap<string, number>,
  sessionId: string
): number | null {
  const count = branchCounts.get(sessionId);
  return count && Number.isSafeInteger(count) && count > 0 ? count : null;
}

function distinctSessionCosts(
  sessions: Iterable<BranchPageDetail["sessions"][number]>
): Map<string, number> {
  const costBySession = new Map<string, number>();
  for (const session of sessions) {
    if (
      !costBySession.has(session.sessionId) ||
      session.estimatedCostUsd !== null
    ) {
      costBySession.set(session.sessionId, session.estimatedCostUsd ?? 0);
    }
  }
  return costBySession;
}

function evenSplitBranchCost(
  usage: BranchSessionCostUsage,
  branchCounts: Map<string, number>
): number | null {
  const costBySession = distinctSessionCosts(usage.sessions);
  let total = 0;
  for (const [sessionId, cost] of costBySession) {
    const branchCount = sessionBranchCount(branchCounts, sessionId);
    if (branchCount === null) {
      return null;
    }
    total += cost / branchCount;
  }
  return usage.hasPricedCost ? total : null;
}

function rawBranchCost(usage: BranchSessionCostUsage): number | null {
  return usage.hasPricedCost ? usage.estimatedCostUsd : null;
}

function evenSplitBranchCostByBranch(
  usageByBranch: Map<string, BranchSessionCostUsage>,
  branchCounts: Map<string, number>
): Map<string, number | null> {
  const costByBranch = new Map<string, number | null>();
  for (const [branchId, usage] of usageByBranch) {
    costByBranch.set(branchId, evenSplitBranchCost(usage, branchCounts));
  }
  return costByBranch;
}

function collectDistinctSessionIds(
  usageByBranch: Map<string, BranchSessionCostUsage>
): string[] {
  const sessionIds = new Set<string>();
  for (const usage of usageByBranch.values()) {
    for (const sessionId of usage.sessionIds) {
      sessionIds.add(sessionId);
    }
  }
  return [...sessionIds];
}

function attachSessionEvenSplitCosts(
  detail: BranchPageDetail,
  branchCounts: Map<string, number>
): void {
  for (const session of detail.sessions) {
    if (session.estimatedCostUsd == null) {
      session.evenSplitCostUsd = null;
      continue;
    }
    const branchCount = sessionBranchCount(branchCounts, session.sessionId);
    if (branchCount === null) {
      session.evenSplitCostUsd = null;
      continue;
    }
    session.evenSplitCostUsd = session.estimatedCostUsd / branchCount;
  }
}

type BranchLocEnrichmentMetrics = {
  id: string;
  additions: number | null;
  deletions: number | null;
};

export {
  attachSessionEvenSplitCosts,
  type BranchLocEnrichmentMetrics,
  type BranchSessionCostUsage,
  collectDistinctSessionIds,
  distinctSessionCosts,
  evenSplitBranchCost,
  evenSplitBranchCostByBranch,
  rawBranchCost,
  sessionBranchCount,
};
