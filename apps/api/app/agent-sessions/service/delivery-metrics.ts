import type {
  DeliveryWindow,
  NormalizedPr,
} from "@repo/api/src/insights/delivery-kpis/normalized-rows";
import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { legacyKlocPerDollarFromLoc } from "@repo/api/src/utils/loc-per-dollar";
import type { UsageComparisonWindow } from "@repo/api/src/utils/session-usage-comparison";
import type { LimitFunction } from "p-limit";
import {
  type AgentSessionDeliveryMetrics,
  collectMergedPrsForScope,
  computeDeliveryMetricsFromPrs,
  resolveDeliveryMergeWindow,
} from "@/lib/agent-session-delivery-metrics";
import type { SessionPopulation } from "@/lib/session-pr-links-sql";
import {
  type LocPerDollarCostBasis,
  toMergedLocPerDollarBasis,
} from "./loc-per-dollar-basis";
import {
  type LocPerDollarCoverageCounts,
  readLocPerDollarCoverageCounts,
  resolveNumeratorBranchCohort,
} from "./loc-per-dollar-coverage";
import type { SessionUsageInput } from "./records";
import {
  compileSessionSummaryCohorts,
  sessionSummaryCohortRecords,
} from "./session-summary-cohort";

export type DeliveryPrScope = {
  prs: NormalizedPr[];
  mergeWindow: DeliveryWindow | null;
  coverageProbed: boolean;
  coverageCounts: LocPerDollarCoverageCounts | null;
};

/**
 * Collects the merged-PR set the Sessions delivery cards summarize — the whole
 * DB half of the read (one probe, one keyset pass).
 *
 * Builds the delivery scope (facet filters preserved, session-activity date window
 * stripped) so an older session's in-window merge is counted, and resolves the
 * selected range as the delivery `DeliveryWindow`. ISS-13034: the scope is the
 * records of the Sessions list's compiled cohort for those filters
 * (`sessionSummaryCohortRecords`), and `denominator` is the records of the
 * windowed cohort the divisor is summed over.
 *
 * The prior-period count is FREE because the scope deliberately strips the
 * session-activity date window (see the module header): the scope is identical for
 * both periods, so the one collected set is evaluated against two `DeliveryWindow`s
 * in memory by {@link foldDeliverySummaryMetricsWithPrior}.
 *
 * @param limiter The caller's request-wide fan-out budget. The merged-PR read
 *   and the coverage probe share one snapshot transaction (ISS-7694), which runs
 *   as ONE call of this budget, so neither opens a budget of its own beside it.
 */
export async function collectDeliveryPrScope(
  input: SessionUsageInput,
  denominator: SessionPopulation,
  priorWindow: UsageComparisonWindow | null,
  limiter?: LimitFunction
): Promise<DeliveryPrScope> {
  const mergeWindow = resolveDeliveryMergeWindow(
    input.filters.startDate,
    input.filters.endDate
  );
  const { cohort } = await compileSessionSummaryCohorts(stripDateWindow(input));
  const delivery = sessionSummaryCohortRecords(cohort);
  const { prs, continued } = await collectMergedPrsForScope(
    input.organizationId,
    delivery,
    spanMergeWindows(mergeWindow, priorWindow),
    limiter,
    async (mergedBranches, oneAtATime) => {
      const numeratorCohort = resolveNumeratorBranchCohort(
        mergedBranches,
        mergeWindow
      );
      if (numeratorCohort.size === 0) {
        return NOT_PROBED;
      }
      return {
        coverageProbed: true,
        coverageCounts: await readLocPerDollarCoverageCounts(
          input.organizationId,
          numeratorCohort,
          delivery,
          denominator,
          oneAtATime
        ),
      };
    }
  );
  return { prs, mergeWindow, ...(continued ?? NOT_PROBED) };
}

export function foldDeliverySummaryMetricsWithPrior(
  scope: DeliveryPrScope,
  priorWindow: UsageComparisonWindow | null,
  windowedCostUsd: number | null
): {
  metrics: AgentSessionDeliveryMetrics;
  priorMergedPrCount: number | null;
} {
  const metrics = computeDeliveryMetricsFromPrs(
    scope.prs,
    windowedCostUsd,
    scope.mergeWindow
  );
  if (priorWindow === null) {
    return { metrics, priorMergedPrCount: null };
  }
  const priorMetrics = computeDeliveryMetricsFromPrs(
    scope.prs,
    null,
    resolveDeliveryMergeWindow(priorWindow.startDate, priorWindow.endDate)
  );
  return { metrics, priorMergedPrCount: priorMetrics.mergedPrCount };
}

function stripDateWindow(input: SessionUsageInput): SessionUsageInput {
  return {
    ...input,
    filters: { ...input.filters, startDate: undefined, endDate: undefined },
  };
}

export function toDeliverySummaryFields(
  metrics: AgentSessionDeliveryMetrics,
  costBasis: LocPerDollarCostBasis
): Pick<
  AgentSessionUsageSummary,
  | "medianPrSize"
  | "mergedKlocPerDollar"
  | "mergedLocPerDollar"
  | "mergedLocPerDollarBasis"
  | "mergedPrCount"
> {
  return {
    mergedPrCount: metrics.mergedPrCount,
    medianPrSize: metrics.medianPrSize,
    mergedLocPerDollar: metrics.mergedLocPerDollar,
    mergedLocPerDollarBasis: toMergedLocPerDollarBasis(costBasis.basis),
    mergedKlocPerDollar: legacyKlocPerDollarFromLoc(metrics.mergedLocPerDollar),
  };
}

function spanMergeWindows(
  mergeWindow: DeliveryWindow | null,
  priorWindow: UsageComparisonWindow | null
): DeliveryWindow | null {
  if (mergeWindow === null || priorWindow === null) {
    return mergeWindow;
  }
  const prior = resolveDeliveryMergeWindow(
    priorWindow.startDate,
    priorWindow.endDate
  );
  if (prior === null) {
    return null;
  }
  return {
    start: Math.min(mergeWindow.start, prior.start),
    end: Math.max(mergeWindow.end, prior.end),
  };
}

const NOT_PROBED: Pick<DeliveryPrScope, "coverageCounts" | "coverageProbed"> = {
  coverageProbed: false,
  coverageCounts: null,
};
