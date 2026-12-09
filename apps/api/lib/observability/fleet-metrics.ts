import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";

type SessionFleetTotalSessionsMetric = {
  metric: typeof FilterToken.SessionFleetTotalSessions;
  value: number;
};

type SessionFleetTotalOrgsMetric = {
  metric: typeof FilterToken.SessionFleetTotalOrgs;
  value: number;
};

export function emitSessionFleetTotalSessions(totalSessions: number): void {
  emitTelemetryMetric<SessionFleetTotalSessionsMetric>({
    metric: FilterToken.SessionFleetTotalSessions,
    value: totalSessions,
  });
}

export function emitSessionFleetTotalOrgs(totalOrgs: number): void {
  emitTelemetryMetric<SessionFleetTotalOrgsMetric>({
    metric: FilterToken.SessionFleetTotalOrgs,
    value: totalOrgs,
  });
}
