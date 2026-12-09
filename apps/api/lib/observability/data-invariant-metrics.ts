import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import type { IntegrationTokenOwnerBacklog } from "@/app/cron/audit-data-invariants/integration-token-encryption";

const LABEL_MAX_CHARS = 64;
const UNSAFE_LABEL_CHARS_RE = /[^a-zA-Z0-9._:@/-]/g;
const UNKNOWN_LABEL = "unknown";

type DataInvariantSampleMetric = {
  metric: FilterToken;
  value: number;
  sampleIds: string[];
};

type DataInvariantGaugeMetric = {
  metric: FilterToken;
  value: number;
};

type DataInvariantModelBreakdownMetric = {
  metric: FilterToken;
  value: number;
  models: Array<{ model: string; sessionCount: number }>;
};

type DataInvariantArtifactStatusBreakdownMetric = {
  metric: FilterToken;
  value: number;
  statuses: Array<{
    type: string;
    subtype: string | null;
    status: string;
    artifactCount: number;
  }>;
};

export function emitZeroCostSessions(count: number, sampleIds: string[]): void {
  emitTelemetryMetric<DataInvariantSampleMetric>({
    metric: FilterToken.DataInvariantZeroCostSessions,
    value: count,
    sampleIds,
  });
}

export function emitZeroCostBranches(count: number, sampleIds: string[]): void {
  emitTelemetryMetric<DataInvariantSampleMetric>({
    metric: FilterToken.DataInvariantZeroCostBranches,
    value: count,
    sampleIds,
  });
}

export function emitUnbranchedPrs(count: number, sampleIds: string[]): void {
  emitTelemetryMetric<DataInvariantSampleMetric>({
    metric: FilterToken.DataInvariantUnbranchedPrs,
    value: count,
    sampleIds,
  });
}

export function emitLinesFilesMismatch(
  count: number,
  sampleIds: string[]
): void {
  emitTelemetryMetric<DataInvariantSampleMetric>({
    metric: FilterToken.DataInvariantLinesFilesMismatch,
    value: count,
    sampleIds,
  });
}

export function emitZeroEstimateWithReportedCost(
  count: number,
  sampleIds: string[]
): void {
  emitTelemetryMetric<DataInvariantSampleMetric>({
    metric: FilterToken.DataInvariantZeroEstimateWithReportedCost,
    value: count,
    sampleIds,
  });
}

export function emitDualLedgerBranches(count: number): void {
  emitTelemetryMetric<DataInvariantGaugeMetric>({
    metric: FilterToken.DataInvariantDualLedgerBranches,
    value: count,
  });
}

export function emitEnrichmentPendingSessions(count: number): void {
  emitTelemetryMetric<DataInvariantGaugeMetric>({
    metric: FilterToken.DataInvariantEnrichmentPendingSessions,
    value: count,
  });
}

export function emitEnrichmentPendingPrs(count: number): void {
  emitTelemetryMetric<DataInvariantGaugeMetric>({
    metric: FilterToken.DataInvariantEnrichmentPendingPrs,
    value: count,
  });
}

export function emitCostEstimateDivergence(count: number): void {
  emitTelemetryMetric<DataInvariantGaugeMetric>({
    metric: FilterToken.DataInvariantCostEstimateDivergence,
    value: count,
  });
}

export function emitUnpricedTokenSessions(
  count: number,
  models: Array<{ model: string; sessionCount: number }>
): void {
  emitTelemetryMetric<DataInvariantModelBreakdownMetric>({
    metric: FilterToken.DataInvariantUnpricedTokenSessions,
    value: count,
    models: models.map((entry) => ({
      model: boundTelemetryLabel(entry.model),
      sessionCount: entry.sessionCount,
    })),
  });
}

export function emitOffVocabularyArtifactStatuses(
  count: number,
  statuses: Array<{
    type: string;
    subtype: string | null;
    status: string;
    artifactCount: number;
  }>
): void {
  emitTelemetryMetric<DataInvariantArtifactStatusBreakdownMetric>({
    metric: FilterToken.DataInvariantOffVocabularyArtifactStatuses,
    value: count,
    statuses: statuses.map((entry) => ({
      type: entry.type,
      subtype: entry.subtype,
      status: boundTelemetryLabel(entry.status),
      artifactCount: entry.artifactCount,
    })),
  });
}

function boundTelemetryLabel(value: string): string {
  const normalized = value
    .trim()
    .slice(0, LABEL_MAX_CHARS)
    .replace(UNSAFE_LABEL_CHARS_RE, "_");
  return normalized.length > 0 ? normalized : UNKNOWN_LABEL;
}

type DataInvariantIntegrationTokenMetric = {
  metric: FilterToken;
  value: number;
  owners: IntegrationTokenOwnerBacklog[];
};

export function emitIntegrationTokensUnencrypted(
  count: number,
  owners: IntegrationTokenOwnerBacklog[]
): void {
  emitTelemetryMetric<DataInvariantIntegrationTokenMetric>({
    metric: FilterToken.DataInvariantIntegrationTokensUnencrypted,
    value: count,
    owners,
  });
}

export function emitCrossOrgProjectAssignees(
  count: number,
  sampleIds: string[]
): void {
  emitTelemetryMetric<DataInvariantSampleMetric>({
    metric: FilterToken.DataInvariantCrossOrgProjectAssignees,
    value: count,
    sampleIds,
  });
}
