import type {
  InsightsPeriod,
  InsightsScope,
  InsightsSection,
} from "@repo/api/src/types/insights";
import type { SessionAnalyticsSection } from "@repo/api/src/types/session-analytics";
import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { ORIGIN, type Origin } from "@repo/observability/telemetry/origin";

type InsightsSectionLatencyMetric = {
  metric: typeof FilterToken.InsightsDashboardSectionLatency;
  origin: Origin;
  section: InsightsSection | SessionAnalyticsSection;
  period: InsightsPeriod;
  scope: InsightsScope;
  teamScoped: boolean;
  value: number;
};

export function emitInsightsSectionLatency(sample: {
  section: InsightsSection | SessionAnalyticsSection;
  period: InsightsPeriod;
  scope: InsightsScope;
  teamScoped: boolean;
  durationMs: number;
}): void {
  try {
    emitTelemetryMetric<InsightsSectionLatencyMetric>({
      metric: FilterToken.InsightsDashboardSectionLatency,
      origin: ORIGIN,
      section: sample.section,
      period: sample.period,
      scope: sample.scope,
      teamScoped: sample.teamScoped,
      value: sample.durationMs,
    });
  } catch {}
}

type InsightsSectionLatencySuppressedMetric = {
  metric: typeof FilterToken.InsightsDashboardSectionLatencySuppressed;
  origin: Origin;
  section: InsightsSection | SessionAnalyticsSection;
  period: InsightsPeriod;
  scope: InsightsScope;
  count: number;
};

export function emitInsightsSectionLatencySuppressed(rollup: {
  section: InsightsSection | SessionAnalyticsSection;
  period: InsightsPeriod;
  scope: InsightsScope;
  suppressedCount: number;
}): void {
  if (rollup.suppressedCount <= 0) {
    return;
  }
  try {
    emitTelemetryMetric<InsightsSectionLatencySuppressedMetric>({
      metric: FilterToken.InsightsDashboardSectionLatencySuppressed,
      origin: ORIGIN,
      section: rollup.section,
      period: rollup.period,
      scope: rollup.scope,
      count: rollup.suppressedCount,
    });
  } catch {}
}
