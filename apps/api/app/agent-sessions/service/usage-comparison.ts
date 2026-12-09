import { sumSessionTokenCounters } from "@repo/api/src/utils/session-token-total";
import type {
  PriorUsageFigures,
  UsageComparisonWindow,
} from "@repo/api/src/utils/session-usage-comparison";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { toNumber } from "@/lib/prisma-number";
import {
  addPopulationExtraToLedgers,
  addPopulationExtraToSums,
  readPopulationExtraUsage,
} from "./logical-session-summary-usage";
import { toViewerScope } from "./project-resolution";
import type { SessionUsageInput } from "./records";
import {
  SESSIONS_USAGE_COMPARISON_LATENCY_BUDGET_MS,
  SESSIONS_USAGE_COMPARISON_LATENCY_METRIC,
} from "./session-read-metrics";
import { compileSessionSummaryCohorts } from "./session-summary-cohort";
import {
  readSessionSummaryCostLedgers,
  readSessionSummaryTotals,
} from "./session-summary-sql";
import { splitSessionCost } from "./usage-cost-split";

export function withUsageWindow(
  input: SessionUsageInput,
  window: UsageComparisonWindow
): SessionUsageInput {
  return {
    ...input,
    filters: {
      ...input.filters,
      startDate: window.startDate,
      endDate: window.endDate,
    },
  };
}

export async function readPriorUsageFigures({
  input,
  priorWindow,
}: {
  input: SessionUsageInput;
  priorWindow: UsageComparisonWindow;
}): Promise<PriorUsageFigures> {
  const startedAtMs = Date.now();
  const priorInput = withUsageWindow(input, priorWindow);
  const { cohort } = await compileSessionSummaryCohorts(priorInput);
  const [aggregate, storedCostLedgers, populationExtra] = await Promise.all([
    readSessionSummaryTotals(cohort),
    readSessionSummaryCostLedgers(cohort),
    readPopulationExtraUsage(input.organizationId, cohort),
  ]);
  const sums = addPopulationExtraToSums(aggregate._sum, populationExtra);
  const priorCostSplit = splitSessionCost(
    addPopulationExtraToLedgers(storedCostLedgers, populationExtra)
  );
  const priorTokens = sumSessionTokenCounters({
    input: toNumber(sums.inputTokens),
    output: toNumber(sums.outputTokens),
    cacheRead: toNumber(sums.cacheReadTokens),
    cacheWrite: toNumber(sums.cacheWriteTokens),
  });

  reportComparisonLatency(
    {
      organizationId: input.organizationId,
      viewerScope: toViewerScope(input.filters),
    },
    Date.now() - startedAtMs
  );

  return {
    totalSessions: aggregate._count._all,
    totalTokens: priorTokens,
    meteredEstimatedCost: priorCostSplit.meteredEstimatedCost,
    apiEstimatedCost: priorCostSplit.apiEstimatedCost,
    totalEstimatedCost: priorCostSplit.totalEstimatedCost,
  };
}

type ComparisonLatencyScope = {
  organizationId: string;
  viewerScope: string;
};

export const usageComparisonLatencyThrottle =
  new FixedWindowEmissionThrottle<ComparisonLatencyScope>({
    onFlush: (scope, suppressedCount, cause) =>
      emitComparisonLatencyRollup(scope, suppressedCount, cause),
  });

function reportComparisonLatency(
  scope: ComparisonLatencyScope,
  durationMs: number
): void {
  try {
    const decision = usageComparisonLatencyThrottle.record(
      `${scope.organizationId}|${scope.viewerScope}`,
      scope,
      Date.now()
    );
    if (decision.flushedSuppressedCount > 0) {
      emitComparisonLatencyRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      emitTelemetryMetric({
        metric: SESSIONS_USAGE_COMPARISON_LATENCY_METRIC,
        ...scope,
        value: durationMs,
        budgetMs: SESSIONS_USAGE_COMPARISON_LATENCY_BUDGET_MS,
      });
    }
  } catch (error) {
    log.warn("[agent-sessions] Failed to report comparison latency", {
      event: SESSIONS_USAGE_COMPARISON_LATENCY_METRIC,
      organizationId: scope.organizationId,
      error: parseError(error),
    });
  }
}

function emitComparisonLatencyRollup(
  scope: ComparisonLatencyScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  emitTelemetryMetric({
    metric: SESSIONS_USAGE_COMPARISON_LATENCY_METRIC,
    ...scope,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
