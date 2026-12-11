"use client";

import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import type { FindDocumentsOptions } from "@repo/api/src/types/document";
import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import type { DocumentsCosts } from "@repo/app/documents/hooks/use-documents-costs";
import { DOCUMENTS_SUMMARY_PROVENANCE_ABSENT_DETAIL } from "@repo/app/documents/lib/documents-summary-cards";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { getStartIsoForDays } from "@repo/app/shared/lib/format-utils";
import {
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  matchingTotalCardFields,
  resolveMatchingTotal,
} from "@repo/app/shared/lib/matching-total";
import { sessionCostPerArtifact } from "@repo/app/shared/lib/session-cost";
import { useMemo } from "react";
import { ArtifactBar } from "./artifact-bar";
import {
  ArtifactCostCardKey,
  artifactCostCards,
  artifactCostReadPhase,
  artifactCostWindowLine,
  artifactSessionCost,
  artifactSessionCostCard,
} from "./artifact-cost-cards";
import {
  ARTIFACT_COST_PER_ARTIFACT_KEY,
  artifactMetricDefinitions,
} from "./artifact-list-model";
import { artifactSummaryScope } from "./artifact-summary-scope";
import { useArtifactSummaryReads } from "./use-artifact-summary-reads";

export function ArtifactSummary({
  artifactKind = ArtifactKind.Document,
  controller,
  currentUserId,
  customFields,
  readLoading,
  readError,
  isUnsettled,
  listTotal,
  listQueryRequest,
  searchParams,
}: {
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  controller: Pick<
    ArtifactListShellController,
    | "filters"
    | "dateDimension"
    | "customFieldFilters"
    | "extensionFilters"
    | "extensionColumns"
    | "visibleMetricKeys"
  >;
  currentUserId: string;
  customFields?: readonly CustomFieldWithOptions[];
  readLoading: boolean;
  readError: boolean;
  isUnsettled: boolean;
  listTotal?: number | null;
  listQueryRequest?: {
    scope: FindDocumentsOptions;
    expression: ListQueryExpression;
  };
  searchParams: FindDocumentsOptions;
}) {
  const { window, lookbackDays } = useCostWindow(controller.dateDimension);
  const requested = listQueryRequest
    ? {
        params: {
          ...listQueryRequest.scope,
          listQuery: listQueryRequest.expression,
        },
        canSummarize: true,
      }
    : artifactSummaryScope(
        controller,
        currentUserId,
        searchParams,
        artifactKind,
        customFields
      );
  const { scope, summary, costs } = useArtifactSummaryReads({
    scope: requested,
    window,
    summaryEnabled:
      requested.canSummarize &&
      !isUnsettled &&
      !readLoading &&
      (listQueryRequest === undefined || !readError),
    costsEnabled:
      requested.canSummarize && !isUnsettled && !readLoading && !readError,
  });
  const withheld = isUnsettled || readLoading || readError;
  const values: Record<string, number | null> = {
    "metric-four": null,
    "metric-five": null,
  };
  const costPhase = artifactCostReadPhase({
    isUnsettled,
    readLoading,
    readError,
    costs,
  });
  const costCards = artifactCostCards(costPhase, costs.data);
  const costWindowLine = artifactCostWindowLine(lookbackDays);
  if (
    !withheld &&
    scope.canSummarize &&
    summary.data &&
    !summary.isError &&
    !summary.isLoading
  ) {
    values["metric-four"] = summary.data.producedByAgentSessions;
    values["metric-five"] = summary.data.updatedInWindow;
  }
  const matchingTotal = artifactMatchingTotal({
    canSummarize: scope.canSummarize,
    isUnsettled,
    listTotal,
    readError,
    readLoading,
    summary,
  });
  // ISS-14621: the same view's attributed cost over its matching total.
  const costPerArtifact = sessionCostPerArtifact(
    artifactSessionCost(costPhase, costs.data),
    matchingTotal
  );
  const trends = artifactMetricTrendlines(
    settledMetricRead(withheld, scope.canSummarize, summary),
    settledMetricRead(withheld, true, costs)
  );
  const metrics = artifactMetricDefinitions(artifactKind);
  return (
    <ArtifactBar
      metrics={metrics.map((metric) => {
        const base = {
          ...metric,
          // ISS-14493 IL-19: only a read that can deliver a trend holds its row.
          reserveLoadingTrend: requested.canSummarize,
          sparkline: trends[metric.key],
        };
        if (isMatchingTotalKey(metric.key)) {
          return { ...base, ...matchingTotalCardFields(matchingTotal) };
        }
        if (metric.key === ARTIFACT_COST_PER_ARTIFACT_KEY) {
          return { ...base, ...artifactSessionCostCard(costPerArtifact) };
        }
        if (isCostCardKey(metric.key)) {
          return {
            ...base,
            ...costCards[metric.key],
            info: {
              what: metric.info.what,
              how: [metric.info.how, costWindowLine].filter(Boolean).join(" "),
            },
          };
        }
        return {
          ...base,
          detail:
            metric.key === "metric-four" && !scope.canSummarize
              ? DOCUMENTS_SUMMARY_PROVENANCE_ABSENT_DETAIL
              : undefined,
          loading:
            values[metric.key] == null &&
            !readError &&
            (isUnsettled ||
              readLoading ||
              (scope.canSummarize && summary.isLoading)),
          value: values[metric.key] ?? null,
        };
      })}
      visibleMetricKeys={controller.visibleMetricKeys}
    />
  );
}

export function artifactMetricTrendlines(
  summary?: DocumentListSummary,
  costs?: DocumentsCosts
): Record<string, readonly (number | null)[] | undefined> {
  return {
    documents: summary?.trendlines?.total,
    issues: summary?.trendlines?.total,
    [ArtifactCostCardKey.Total]: costSeries(
      costs?.trendlines?.totalEstimatedCost,
      costs?.trendlines?.measuredSubsetTotalEstimatedCost
    ),
    "metric-four": summary?.trendlines?.producedByAgentSessions,
    "metric-five": summary?.trendlines?.updatedInWindow,
  };
}

function settledMetricRead<T>(
  withheld: boolean,
  enabled: boolean,
  read: { data?: T; isError: boolean; isLoading: boolean }
): T | undefined {
  return !withheld && enabled && !read.isError && !read.isLoading
    ? read.data
    : undefined;
}

function useCostWindow(
  dateDimension: ArtifactListShellController["dateDimension"]
) {
  const costRange = dateDimension.present ? dateDimension.range : "all";
  const lookbackDays =
    costRange === "all" ? undefined : Number(costRange.slice(0, -1));
  const window = useMemo(() => {
    const startDate = getStartIsoForDays(lookbackDays);
    return startDate ? { startDate } : {};
  }, [lookbackDays]);
  return { window, lookbackDays };
}

function isCostCardKey(key: string): key is ArtifactCostCardKey {
  return COST_CARD_KEYS.has(key);
}

const COST_CARD_KEYS: ReadonlySet<string> = new Set(
  Object.values(ArtifactCostCardKey)
);

function costSeries(
  full?: readonly (number | null)[],
  measuredSubset?: readonly (number | null)[]
): readonly (number | null)[] | undefined {
  if (full?.some((day) => day !== null)) {
    return full;
  }
  return measuredSubset ?? full;
}

function isMatchingTotalKey(key: string): boolean {
  return key === "documents" || key === "issues";
}

function artifactMatchingTotal({
  canSummarize,
  isUnsettled,
  listTotal,
  readError,
  readLoading,
  summary,
}: {
  canSummarize: boolean;
  isUnsettled: boolean;
  listTotal: number | null | undefined;
  readError: boolean;
  readLoading: boolean;
  summary: { data?: DocumentListSummary; isError: boolean; isLoading: boolean };
}): MatchingTotal {
  if (isUnsettled || readLoading) {
    return MATCHING_TOTAL_PENDING;
  }
  if (typeof listTotal === "number") {
    return resolveMatchingTotal({ total: listTotal });
  }
  if (readError || !canSummarize) {
    return MATCHING_TOTAL_UNAVAILABLE;
  }
  return resolveMatchingTotal({
    failed: summary.isError,
    pending: summary.isLoading,
    total: summary.data?.total,
  });
}
