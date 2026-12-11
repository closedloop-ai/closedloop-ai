import { pctDelta } from "@closedloop-ai/loops-api/insights";
import {
  AgentSessionComparisonMetric,
  type AgentSessionUsageComparison,
  type AgentSessionUsageComparisonDeltas,
} from "../types/agent-session-usage-comparison.ts";

export type UsageComparisonWindow = {
  startDate: string;
  endDate: string;
};

export type UsageComparisonCurrentFigures = {
  totalSessions: number;
  totalTokens: number;
  meteredEstimatedCost: number | null;
  apiEstimatedCost: number;
  totalEstimatedCost: number;
  mergedPrCount: number | null;
};

export function resolvePriorUsageWindow(
  startDate: string | undefined,
  endDate: string | undefined,
  now: Date = new Date()
): UsageComparisonWindow | null {
  if (!(startDate && endDate)) {
    return null;
  }
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  if (!(Number.isFinite(startMs) && Number.isFinite(endMs))) {
    return null;
  }
  if (endMs < startMs) {
    return null;
  }
  const nowMs = now.getTime();
  const elapsedEndMs = Number.isFinite(nowMs) ? Math.min(endMs, nowMs) : endMs;
  if (elapsedEndMs < startMs) {
    return null;
  }
  const priorStartMs = startMs - (endMs - startMs + 1);
  const priorEndMs = priorStartMs + (elapsedEndMs - startMs);
  if (
    !(isRepresentableEpoch(priorEndMs) && isRepresentableEpoch(priorStartMs))
  ) {
    return null;
  }
  return {
    endDate: new Date(priorEndMs).toISOString(),
    startDate: new Date(priorStartMs).toISOString(),
  };
}

export type PriorUsageFigures = {
  totalSessions: number;
  totalTokens: number;
  meteredEstimatedCost: number | null;
  apiEstimatedCost: number;
  totalEstimatedCost: number;
};

export function foldUsageComparison({
  priorWindow,
  current,
  prior,
  priorMergedPrCount,
}: {
  priorWindow: UsageComparisonWindow;
  current: UsageComparisonCurrentFigures;
  prior: PriorUsageFigures;
  priorMergedPrCount: number | null;
}): AgentSessionUsageComparison {
  const deltas: AgentSessionUsageComparisonDeltas = {};
  assignDelta(
    deltas,
    AgentSessionComparisonMetric.Sessions,
    current.totalSessions,
    prior.totalSessions
  );
  assignDelta(
    deltas,
    AgentSessionComparisonMetric.Tokens,
    current.totalTokens,
    prior.totalTokens
  );
  assignDelta(
    deltas,
    AgentSessionComparisonMetric.MeteredCost,
    current.meteredEstimatedCost,
    prior.meteredEstimatedCost
  );
  assignDelta(
    deltas,
    AgentSessionComparisonMetric.ApiCost,
    current.apiEstimatedCost,
    prior.apiEstimatedCost
  );
  assignDelta(
    deltas,
    AgentSessionComparisonMetric.TotalCost,
    current.totalEstimatedCost,
    prior.totalEstimatedCost
  );
  assignDelta(
    deltas,
    AgentSessionComparisonMetric.PrsShipped,
    current.mergedPrCount,
    priorMergedPrCount
  );

  return {
    priorStartDate: priorWindow.startDate,
    priorEndDate: priorWindow.endDate,
    deltas,
  };
}

function assignDelta(
  deltas: AgentSessionUsageComparisonDeltas,
  metric: AgentSessionComparisonMetric,
  current: number | null,
  prior: number | null
): void {
  if (typeof current !== "number" || typeof prior !== "number") {
    return;
  }
  if (!(Number.isFinite(current) && Number.isFinite(prior))) {
    return;
  }
  const delta = pctDelta(current, prior);
  if (delta === null) {
    return;
  }
  deltas[metric] = delta;
}

function isRepresentableEpoch(epochMs: number): boolean {
  return Number.isFinite(epochMs) && Math.abs(epochMs) <= MAX_EPOCH_MS;
}

const MAX_EPOCH_MS = 8_640_000_000_000_000;
