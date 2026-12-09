import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";

type SessionIngestionStalenessMetric = {
  metric: typeof FilterToken.SessionIngestionStaleness;
  orgId: string;
  value: number;
};

type SessionIngestionStalledOrgsMetric = {
  metric: typeof FilterToken.SessionIngestionStalledOrgs;
  value: number;
  thresholdHours: number;
};

type SessionIngestionActiveOrgsMetric = {
  metric: typeof FilterToken.SessionIngestionActiveOrgs;
  value: number;
  windowHours: number;
  quietOrgCount: number;
};

export function emitSessionIngestionStaleness(
  orgId: string,
  stalenessMs: number
): void {
  emitTelemetryMetric<SessionIngestionStalenessMetric>({
    metric: FilterToken.SessionIngestionStaleness,
    orgId,
    value: stalenessMs,
  });
}

export function emitSessionIngestionStalledOrgs(
  stalledOrgCount: number,
  thresholdHours: number
): void {
  emitTelemetryMetric<SessionIngestionStalledOrgsMetric>({
    metric: FilterToken.SessionIngestionStalledOrgs,
    value: stalledOrgCount,
    thresholdHours,
  });
}

export function emitSessionIngestionActiveOrgs(
  activeOrgCount: number,
  windowHours: number,
  quietOrgCount: number
): void {
  emitTelemetryMetric<SessionIngestionActiveOrgsMetric>({
    metric: FilterToken.SessionIngestionActiveOrgs,
    value: activeOrgCount,
    windowHours,
    quietOrgCount,
  });
}
