import { locPerDollarCostMeasured } from "@repo/api/src/utils/loc-per-dollar";
import type { SessionLocEntry } from "@repo/api/src/utils/session-loc";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import {
  type SessionTotals,
  totalsCostMeasured,
} from "./session-usage-totals.js";

export type SharedAgentSessionLocCost = SessionLocEntry & {
  cost: number;
  costMeasured: boolean;
};

export function sessionLocalGitLoc(session: SyncedAgentSession): number {
  const git = session.gitDiffStats;
  const added = git?.linesAdded ?? session.linesAdded ?? 0;
  const removed = git?.linesRemoved ?? session.linesRemoved ?? 0;
  return added + removed;
}

export function sessionLocCost(
  session: SyncedAgentSession,
  totals: SessionTotals
): SharedAgentSessionLocCost {
  const { cost, costMeasured } = resolveSessionCost(session, totals);
  return {
    loc: sessionLocalGitLoc(session),
    cost,
    costMeasured,
    locSource: session.gitDiffStats?.source ?? null,
    repositoryFullName: session.attribution?.repositoryFullName ?? null,
    branch: session.branch ?? null,
  };
}

function resolveSessionCost(
  session: SyncedAgentSession,
  totals: SessionTotals
): { cost: number; costMeasured: boolean } {
  const analyticsCost = session.sessionAnalytics?.estimatedCostUsd;
  if (analyticsCost === undefined) {
    return {
      cost: totals.estimatedCost,
      costMeasured: totalsCostMeasured(totals),
    };
  }
  if (!locPerDollarCostMeasured(analyticsCost)) {
    return { cost: totals.estimatedCost, costMeasured: false };
  }
  return { cost: analyticsCost, costMeasured: true };
}
