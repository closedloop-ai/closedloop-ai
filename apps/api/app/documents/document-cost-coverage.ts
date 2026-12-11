import type { DocumentCostCoverage } from "@repo/api/src/types/document-costs";
import {
  DOCUMENT_METRIC_TREND_DAYS,
  documentMetricTrendStart,
} from "@repo/api/src/types/document-list-summary";
import { median } from "@repo/api/src/utils/math";
import { log } from "@repo/observability/log";
import { ForeignOrganizationSession } from "@/app/agent-sessions/service/attribution/session-allocation-copies";

export type DocumentCostPopulation = {
  artifactIds: string[];
  sessionsByArtifact: Map<string, Set<string>>;
};

export const InvalidCostEvidenceReason = {
  ForeignOrganizationWriter: ForeignOrganizationSession.Record,
  ForeignOrganizationCopyPointer: ForeignOrganizationSession.CopyPointer,
} as const;
export type InvalidCostEvidenceReason =
  (typeof InvalidCostEvidenceReason)[keyof typeof InvalidCostEvidenceReason];

type CostLookup = (id: string) => number | null | undefined;

export type DocumentCostCoverageSummary = {
  coverage: DocumentCostCoverage;
  total: number | null;
  median: number | null;
  measuredSubsetTotal: number | null;
  measuredSubsetMedian: number | null;
};

export function summarizeCostCoverage(
  population: DocumentCostPopulation,
  documentCost: CostLookup
): DocumentCostCoverageSummary {
  const measuredCosts: number[] = [];
  for (const artifactId of population.artifactIds) {
    const cost = documentCost(artifactId);
    if (cost !== null && cost !== undefined) {
      measuredCosts.push(cost);
    }
  }
  return costCoverageSummaryOf({
    documentCount: population.artifactIds.length,
    measuredDocumentCount: measuredCosts.length,
    measuredTotal: measuredCosts.reduce((sum, cost) => sum + cost, 0),
    measuredMedian: median(measuredCosts),
  });
}

export function foldDocumentCost(
  sessionIds: Iterable<string>,
  sessionShare: CostLookup
): number | undefined {
  let total: number | undefined;
  for (const sessionId of sessionIds) {
    const cost = sessionShare(sessionId);
    if (cost === null || cost === undefined) {
      return;
    }
    total = (total ?? 0) + cost;
  }
  return total;
}

export function foldDocumentTrendline(
  sessionIds: Iterable<string>,
  sessionShare: (sessionId: string, day: number) => number | null | undefined
): (number | null)[] {
  const sessions = [...sessionIds];
  return Array.from(
    { length: DOCUMENT_METRIC_TREND_DAYS },
    (_, day) =>
      foldDocumentCost(sessions, (sessionId) => sessionShare(sessionId, day)) ??
      null
  );
}

export function aggregateCostTrendlines(
  now: Date,
  population: DocumentCostPopulation,
  documentTrends: Map<string, (number | null)[]>
) {
  return costTrendlinesOf(
    now,
    Array.from({ length: DOCUMENT_METRIC_TREND_DAYS }, (_, day) =>
      summarizeCostCoverage(
        population,
        (artifactId) => documentTrends.get(artifactId)?.[day]
      )
    )
  );
}

export function costTrendlinesOf(
  now: Date,
  days: readonly DocumentCostCoverageSummary[]
) {
  return {
    startDate: documentMetricTrendStart(now).toISOString(),
    endDate: now.toISOString(),
    totalEstimatedCost: days.map((day) => day.total),
    medianEstimatedCost: days.map((day) => day.median),
    measuredSubsetTotalEstimatedCost: days.map(
      (day) => day.measuredSubsetTotal
    ),
    measuredSubsetMedianEstimatedCost: days.map(
      (day) => day.measuredSubsetMedian
    ),
    coverage: days.map((day) => day.coverage),
  };
}

export type CostCoverageCensus = {
  documentCount: number;
  measuredDocumentCount: number;
  measuredTotal: number;
  measuredMedian: number | null;
};

export function costCoverageSummaryOf(
  census: CostCoverageCensus
): DocumentCostCoverageSummary {
  const complete = census.measuredDocumentCount === census.documentCount;
  const partial = !complete && census.measuredDocumentCount > 0;
  return {
    coverage: {
      documentCount: census.documentCount,
      measuredDocumentCount: census.measuredDocumentCount,
      unknownDocumentCount: census.documentCount - census.measuredDocumentCount,
    },
    total: complete ? census.measuredTotal : null,
    median: complete ? census.measuredMedian : null,
    measuredSubsetTotal: partial ? census.measuredTotal : null,
    measuredSubsetMedian: partial ? census.measuredMedian : null,
  };
}

export function unknownTrendline(): (number | null)[] {
  return new Array(DOCUMENT_METRIC_TREND_DAYS).fill(null);
}

export function reportInvalidCostEvidence(
  organizationId: string,
  details: { reason: ForeignOrganizationSession; foreignRecordCount: number }
) {
  log.error("[document-cost] Invalid token-event cost", {
    organizationId,
    ...details,
  });
}

export type CopyShare = number | null | undefined;

export function foldLogicalSessionShare(
  copyShares: readonly CopyShare[]
): number | undefined {
  let total: number | undefined;
  for (const share of copyShares) {
    if (share === null) {
      return;
    }
    if (share !== undefined) {
      total = (total ?? 0) + share;
    }
  }
  return total;
}
