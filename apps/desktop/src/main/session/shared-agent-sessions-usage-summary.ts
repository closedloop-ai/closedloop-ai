import { buildModelFilterOptionsFromCounts } from "@repo/api/src/agent-session-model-facet";
import {
  type BillingLedger,
  billingLedger,
  normalizeBillingMode,
} from "../../shared/billing-mode.js";
import {
  type SharedAgentSessionHarnessBreakdown,
  type SharedAgentSessionRepositoryBreakdown,
  type SharedAgentSessionUsageByModel,
  type SharedAgentSessionUsageSummary,
  UNKNOWN_HARNESS_BUCKET,
} from "../../shared/shared-agent-sessions-contract.js";
import type { AgentSessionUsageAggregate } from "../agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import {
  billingModeAt,
  resolveBillingModesNonBlocking,
} from "../cost/billing-mode-detector.js";
import {
  accumulateOwnerTotals,
  buildByUserFromCounts,
  buildByUserRollupFromTotals,
  createOwnerTotalsAccumulator,
  getOrgDirectorySnapshot,
  type OwnerTotalsAccumulator,
} from "./org-directory-cache.js";
import {
  accumulateUsageRepositoryTotals,
  mapAggregateRepoCountsToBreakdowns,
} from "./session-repository-facet.js";
import {
  addSessionToHarnessBreakdown,
  addTotals,
  getOrCreateModelSummary,
  getSessionLedger,
  type SessionTotals,
  sumTokenUsage,
  zeroTotals,
} from "./session-usage-totals.js";

export function buildUsageSummary(
  sessions: readonly SyncedAgentSession[]
): SharedAgentSessionUsageSummary {
  const fold = createUsageSummaryFold();
  for (const session of sessions) {
    addSessionToUsageSummaryFold(fold, session);
  }
  return finishUsageSummaryFold(fold);
}

export type UsageSummaryFold = {
  byModel: Map<string, SharedAgentSessionUsageByModel>;
  byHarness: Map<string, SharedAgentSessionHarnessBreakdown>;
  totals: SessionTotals;
  ledgerTotals: Record<BillingLedger, number>;
  byUser: OwnerTotalsAccumulator;
  primaryModelSessionCounts: Map<string, number>;
  byRepository: Map<string, SharedAgentSessionRepositoryBreakdown>;
  sessionCount: number;
  earliestStartMs: number | null;
  latestStartMs: number | null;
};

export function createUsageSummaryFold(): UsageSummaryFold {
  return {
    byModel: new Map(),
    byHarness: new Map(),
    totals: zeroTotals(),
    ledgerTotals: { metered: 0, subscription: 0, unknown: 0 },
    byUser: createOwnerTotalsAccumulator(),
    primaryModelSessionCounts: new Map(),
    byRepository: new Map(),
    sessionCount: 0,
    earliestStartMs: null,
    latestStartMs: null,
  };
}

export function addSessionToUsageSummaryFold(
  fold: UsageSummaryFold,
  session: SyncedAgentSession
): void {
  fold.sessionCount += 1;
  const startMs = parseBoundsStartMs(session.startedAt);
  if (startMs !== null) {
    if (fold.earliestStartMs === null || startMs < fold.earliestStartMs) {
      fold.earliestStartMs = startMs;
    }
    if (fold.latestStartMs === null || startMs > fold.latestStartMs) {
      fold.latestStartMs = startMs;
    }
  }
  const sessionTotals = sumTokenUsage(session);
  addTotals(fold.totals, sessionTotals);
  fold.ledgerTotals[getSessionLedger(session)] += sessionTotals.estimatedCost;
  addSessionToHarnessBreakdown(fold.byHarness, session, sessionTotals);
  accumulateOwnerTotals(fold.byUser, session.userId ?? null, sessionTotals);
  accumulateUsageRepositoryTotals(fold.byRepository, session, sessionTotals);

  tallyPrimaryModel(fold.primaryModelSessionCounts, session.model ?? null);

  const countedModels = new Set<string>();
  for (const usage of session.tokenUsageByModel) {
    const model = usage.model || "unknown";
    const modelSummary = getOrCreateModelSummary(fold.byModel, model);
    if (!countedModels.has(model)) {
      countedModels.add(model);
      modelSummary.sessionCount += 1;
    }
    modelSummary.inputTokens += usage.inputTokens;
    modelSummary.outputTokens += usage.outputTokens;
    modelSummary.cacheReadTokens += usage.cacheReadTokens;
    modelSummary.cacheWriteTokens += usage.cacheWriteTokens;
    modelSummary.estimatedCost += usage.estimatedCostUsd ?? 0;
  }
}

export function finishUsageSummaryFold(
  fold: UsageSummaryFold
): SharedAgentSessionUsageSummary {
  const { ledgerTotals, totals } = fold;
  return {
    viewerScope: "self",
    totalSessions: fold.sessionCount,
    earliestSessionAt:
      fold.earliestStartMs === null
        ? null
        : new Date(fold.earliestStartMs).toISOString(),
    latestSessionAt:
      fold.latestStartMs === null
        ? null
        : new Date(fold.latestStartMs).toISOString(),
    totalInputTokens: totals.inputTokens,
    totalOutputTokens: totals.outputTokens,
    totalCacheReadTokens: totals.cacheReadTokens,
    totalCacheWriteTokens: totals.cacheWriteTokens,
    totalEstimatedCost:
      ledgerTotals.metered + ledgerTotals.unknown + ledgerTotals.subscription,
    subscriptionEstimatedCost: ledgerTotals.subscription,
    apiEstimatedCost: ledgerTotals.metered + ledgerTotals.unknown,
    meteredEstimatedCost: ledgerTotals.metered,
    unknownEstimatedCost: ledgerTotals.unknown,
    byUser: buildByUserRollupFromTotals(fold.byUser, getOrgDirectorySnapshot()),
    byModel: [...fold.byModel.values()],
    modelFilterOptions: buildModelFilterOptionsFromCounts(
      [...fold.primaryModelSessionCounts.entries()].map(
        ([model, sessionCount]) => ({
          model,
          sessionCount,
        })
      )
    ),
    byHarness: [...fold.byHarness.values()],
    byRepository: [...fold.byRepository.values()],
    lastSyncTargets: [],
  };
}

export async function foldUsageAggregate(
  aggregate: AgentSessionUsageAggregate
): Promise<SharedAgentSessionUsageSummary> {
  const groupModes = await resolveBillingModesNonBlocking(
    aggregate.tokenGroups.map((group) => ({
      billingMode: group.billingMode,
      harness: group.harness,
      model: null,
    }))
  );
  const totals = zeroTotals();
  const ledgerTotals: Record<BillingLedger, number> = {
    metered: 0,
    subscription: 0,
    unknown: 0,
  };
  const byModel = new Map<string, SharedAgentSessionUsageByModel>();
  const byHarnessTokens = new Map<string, SessionTotals>();

  for (const [index, group] of aggregate.tokenGroups.entries()) {
    const cost = group.estimatedCostUsd ?? 0;

    totals.inputTokens += group.inputTokens;
    totals.outputTokens += group.outputTokens;
    totals.cacheReadTokens += group.cacheReadTokens;
    totals.cacheWriteTokens += group.cacheWriteTokens;

    const ledger = billingLedger(
      normalizeBillingMode(billingModeAt(groupModes, index))
    );
    ledgerTotals[ledger] += cost;

    const modelKey = group.model || "unknown";
    const modelSummary = byModel.get(modelKey) ?? {
      model: modelKey,
      sessionCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: 0,
    };
    modelSummary.inputTokens += group.inputTokens;
    modelSummary.outputTokens += group.outputTokens;
    modelSummary.cacheReadTokens += group.cacheReadTokens;
    modelSummary.cacheWriteTokens += group.cacheWriteTokens;
    modelSummary.estimatedCost += cost;
    modelSummary.sessionCount += group.sessionCount;
    byModel.set(modelKey, modelSummary);

    const harnessKey = group.harness ?? UNKNOWN_HARNESS_BUCKET;
    const harnessTokens = byHarnessTokens.get(harnessKey) ?? zeroTotals();
    harnessTokens.inputTokens += group.inputTokens;
    harnessTokens.outputTokens += group.outputTokens;
    harnessTokens.cacheReadTokens += group.cacheReadTokens;
    harnessTokens.cacheWriteTokens += group.cacheWriteTokens;
    harnessTokens.estimatedCost += cost;
    byHarnessTokens.set(harnessKey, harnessTokens);
  }

  const harnessSessionCounts = new Map<string, number>();
  for (const entry of aggregate.harnessSessionCounts) {
    const harnessKey = entry.harness ?? UNKNOWN_HARNESS_BUCKET;
    harnessSessionCounts.set(
      harnessKey,
      (harnessSessionCounts.get(harnessKey) ?? 0) + entry.sessionCount
    );
  }
  const byHarness: SharedAgentSessionHarnessBreakdown[] = [
    ...harnessSessionCounts.entries(),
  ].map(([harnessKey, sessionCount]) => {
    const tokens = byHarnessTokens.get(harnessKey) ?? zeroTotals();
    return {
      harness: harnessKey,
      sessionCount,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cacheReadTokens: tokens.cacheReadTokens,
      cacheWriteTokens: tokens.cacheWriteTokens,
      estimatedCost: tokens.estimatedCost,
    };
  });

  return {
    viewerScope: "self",
    totalSessions: aggregate.totalSessions,
    earliestSessionAt: aggregate.earliestSessionAt,
    latestSessionAt: aggregate.latestSessionAt,
    totalInputTokens: totals.inputTokens,
    totalOutputTokens: totals.outputTokens,
    totalCacheReadTokens: totals.cacheReadTokens,
    totalCacheWriteTokens: totals.cacheWriteTokens,
    totalEstimatedCost:
      ledgerTotals.metered + ledgerTotals.unknown + ledgerTotals.subscription,
    subscriptionEstimatedCost: ledgerTotals.subscription,
    apiEstimatedCost: ledgerTotals.metered + ledgerTotals.unknown,
    meteredEstimatedCost: ledgerTotals.metered,
    unknownEstimatedCost: ledgerTotals.unknown,
    byUser: buildByUserFromCounts(
      aggregate.userSessionCounts ?? [],
      getOrgDirectorySnapshot()
    ),
    byModel: [...byModel.values()],
    modelFilterOptions: buildModelFilterOptionsFromCounts(
      aggregate.primaryModelSessionCounts
    ),
    byHarness,
    byRepository: mapAggregateRepoCountsToBreakdowns(
      aggregate.repoSessionCounts ?? []
    ),
    lastSyncTargets: [],
  };
}

function tallyPrimaryModel(
  counts: Map<string, number>,
  primaryModel: string | null
): void {
  if (primaryModel != null) {
    counts.set(primaryModel, (counts.get(primaryModel) ?? 0) + 1);
  }
}

const SESSION_STARTED_AT_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

function parseBoundsStartMs(value: string | null | undefined): number | null {
  if (!(value && SESSION_STARTED_AT_DATE_PREFIX.test(value))) {
    return null;
  }
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}
