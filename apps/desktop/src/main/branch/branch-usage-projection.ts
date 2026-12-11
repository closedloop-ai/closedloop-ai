import { BranchViewerScope } from "@repo/api/src/types/branch";
import {
  aggregateBranchCostCompleteness,
  type BranchCostEvidenceContribution,
  type BranchUsageActorBucket,
  type BranchUsageHourBucket,
  type BranchUsageSummary,
} from "@repo/api/src/types/branch-usage";
import {
  compareOwner,
  compareStrings,
} from "@repo/lib/branches/branch-actor-sort";
import {
  type BillingMode,
  isMeteredApi,
  isSubscription,
  normalizeBillingMode,
} from "../../shared/billing-mode.js";
import { estimateTokenCost } from "../../shared/token-cost.js";
import { reportTokenCostPricingMiss } from "../cost/token-cost-pricing-miss.js";
import { addStorageTokenCounts } from "../cost/token-counts.js";
import type { BranchUsageTokenRow } from "../database/branch-reads.js";

export type BranchUsageRow = {
  owner: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite5mTokens?: number | null;
  cacheWrite1hTokens?: number | null;
  billingMode: BillingMode;
  timestamp?: Date;
  storedCostUsd?: number | null;
};

type TokenSums = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens: number;
};

function sumTokens(rows: BranchUsageRow[]): TokenSums {
  return rows.reduce<TokenSums>(
    (acc, row) => {
      acc.inputTokens = addStorageTokenCounts(
        acc.inputTokens,
        row.inputTokens,
        "branch_usage.input_tokens"
      );
      acc.outputTokens = addStorageTokenCounts(
        acc.outputTokens,
        row.outputTokens,
        "branch_usage.output_tokens"
      );
      acc.cacheReadTokens = addStorageTokenCounts(
        acc.cacheReadTokens,
        row.cacheReadTokens,
        "branch_usage.cache_read_tokens"
      );
      acc.cacheWriteTokens = addStorageTokenCounts(
        acc.cacheWriteTokens,
        row.cacheWriteTokens,
        "branch_usage.cache_write_tokens"
      );
      if (row.cacheWrite1hTokens != null) {
        acc.cacheWrite1hTokens = addStorageTokenCounts(
          acc.cacheWrite1hTokens,
          row.cacheWrite1hTokens,
          "branch_usage.cache_write_1h_tokens"
        );
      }
      return acc;
    },
    {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
    }
  );
}

export function priceBranchRows(rows: BranchUsageRow[]): number | null {
  let total = 0;
  let anyPriced = false;
  for (const row of rows) {
    const costInput = {
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
      ...(row.cacheWrite1hTokens == null
        ? {}
        : { cacheWrite1hTokens: row.cacheWrite1hTokens }),
      observedAt: row.timestamp,
    };
    const estimate = estimateTokenCost(costInput);
    if (estimate) {
      total += estimate.costUsd;
      anyPriced = true;
    } else {
      reportTokenCostPricingMiss(costInput, "branch_projection");
    }
  }
  return anyPriced ? total : null;
}

export function sumStoredBranchCost(rows: BranchUsageRow[]): number | null {
  let total = 0;
  let anyPriced = false;
  for (const row of rows) {
    if (row.storedCostUsd == null) {
      continue;
    }
    total += row.storedCostUsd;
    anyPriced = true;
  }
  return anyPriced ? total : null;
}

function rollupActors(
  rows: BranchUsageRow[],
  costOf: (rows: BranchUsageRow[]) => number | null = sumStoredBranchCost
): BranchUsageActorBucket[] {
  const byOwner = new Map<string | null, BranchUsageRow[]>();
  for (const row of rows) {
    const list = byOwner.get(row.owner) ?? [];
    list.push(row);
    byOwner.set(row.owner, list);
  }
  return [...byOwner.entries()]
    .sort(([a], [b]) => compareOwner(a, b))
    .map(([owner, ownerRows]) => {
      const sums = sumTokens(ownerRows);
      return {
        owner,
        inputTokens: sums.inputTokens,
        outputTokens: sums.outputTokens,
        cacheReadTokens: sums.cacheReadTokens,
        cacheWriteTokens: sums.cacheWriteTokens,
        estimatedCostUsd: costOf(ownerRows) ?? 0,
      };
    });
}

function truncateToUtcHour(timestamp: Date): string {
  const hour = new Date(timestamp.getTime());
  hour.setUTCMinutes(0, 0, 0);
  return hour.toISOString();
}

function perHourBuckets(rows: BranchUsageRow[]): BranchUsageHourBucket[] {
  const byHour = new Map<string, BranchUsageRow[]>();
  for (const row of rows) {
    if (!row.timestamp) {
      continue;
    }
    const hourStart = truncateToUtcHour(row.timestamp);
    const list = byHour.get(hourStart) ?? [];
    list.push(row);
    byHour.set(hourStart, list);
  }
  return [...byHour.entries()]
    .sort(([a], [b]) => compareStrings(a, b))
    .map(([hourStart, hourRows]) => ({
      hourStart,
      byActor: rollupActors(hourRows),
    }));
}

export function projectBranchUsage(
  rows: BranchUsageRow[],
  branchCount: number,
  hourRows: BranchUsageRow[] = rows,
  costEvidence?: readonly BranchCostEvidenceContribution[]
): BranchUsageSummary {
  const totals = sumTokens(rows);
  const subscriptionRows = rows.filter((row) =>
    isSubscription(row.billingMode)
  );
  const apiRows = rows.filter((row) => isMeteredApi(row.billingMode));
  return {
    viewerScope: BranchViewerScope.Self,
    totalBranches: branchCount,
    totalInputTokens: totals.inputTokens,
    totalOutputTokens: totals.outputTokens,
    totalCacheReadTokens: totals.cacheReadTokens,
    totalCacheWriteTokens: totals.cacheWriteTokens,
    totalEstimatedCost: sumStoredBranchCost(rows) ?? 0,
    subscriptionEstimatedCost: sumStoredBranchCost(subscriptionRows) ?? 0,
    apiEstimatedCost: sumStoredBranchCost(apiRows) ?? 0,
    ...(costEvidence
      ? { costCompleteness: aggregateBranchCostCompleteness(costEvidence) }
      : {}),
    hourBuckets: perHourBuckets(hourRows),
    phaseStacks: [],
    byActor: rollupActors(rows),
  };
}

export function branchUsageRowFromTokenRow(
  row: BranchUsageTokenRow
): BranchUsageRow {
  return {
    owner: null,
    model: row.model,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    cacheWrite5mTokens: row.cacheWrite5mTokens,
    cacheWrite1hTokens: row.cacheWrite1hTokens,
    billingMode: normalizeBillingMode(row.billingMode),
    timestamp: row.createdAt ? new Date(row.createdAt) : undefined,
    storedCostUsd: row.costUsdEstimated,
  };
}
