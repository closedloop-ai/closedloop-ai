"use client";

import type {
  InsightsPeriod,
  InsightsScope,
} from "@repo/api/src/types/insights";
import { SESSION_MESH_V1_FEATURE_FLAG_KEY } from "@repo/api/src/types/session-mesh-flag";
import type { SessionMeshImpactSummary } from "@repo/api/src/types/session-mesh-impact";
import { Button } from "@repo/design-system/components/ui/button";
import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useFeatureFlagGateOptional } from "../../../shared/feature-flags/use-feature-flag-enabled";
import {
  formatUtcDateRange,
  formatUtcDateTime,
} from "../../../shared/lib/date-utils";
import { useSessionMeshImpact } from "../../hooks/use-session-mesh-impact";
import { formatNumber } from "../../lib/format";
import { DashboardCard } from "./dashboard-card";
import { OverviewMetric } from "./overview-metric";
import {
  meshImpactCoverageDescription,
  meshImpactMethodDescription,
  meshImpactMetrics,
} from "./session-mesh-impact-presentation";

export function SessionMeshImpactRow(props: {
  scope: InsightsScope;
  period: InsightsPeriod;
}) {
  const flag = useFeatureFlagGateOptional(SESSION_MESH_V1_FEATURE_FLAG_KEY);
  if (!(flag.enabled && flag.isResolved)) {
    return null;
  }
  return <SessionMeshImpactRead {...props} />;
}

function SessionMeshImpactRead({
  scope,
  period,
}: {
  scope: InsightsScope;
  period: InsightsPeriod;
}) {
  const query = useSessionMeshImpact(scope, period);
  return (
    <SessionMeshImpactCard
      data={query.data}
      isError={query.isError || !(query.available || query.pendingIdentity)}
      isLoading={query.pendingIdentity || (query.available && query.isPending)}
      onRetry={query.available ? () => query.refetch() : undefined}
    />
  );
}

export function SessionMeshImpactCard({
  data,
  isLoading,
  isError,
  onRetry,
}: {
  data?: SessionMeshImpactSummary;
  isLoading: boolean;
  isError: boolean;
  onRetry?: () => void;
}) {
  const buildOrgPath = useOrgPath();
  const metrics = meshImpactMetrics(data);
  return (
    <section aria-label="Session Mesh" className="mt-5">
      <DashboardCard
        description={
          data
            ? formatUtcDateRange(
                new Date(data.window.from),
                new Date(data.window.to),
                { includeTime: true }
              )
            : undefined
        }
        title="Session Mesh"
      >
        <div className="space-y-4">
          <div
            aria-busy={isLoading}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            {metrics.map((metric) =>
              isLoading ? (
                <div className="space-y-2" key={metric.label}>
                  <p className="whitespace-nowrap text-muted-foreground text-sm">
                    {metric.label}
                  </p>
                  <Skeleton className="h-8 w-20" />
                  <Skeleton className="h-5 w-32" />
                </div>
              ) : (
                <fieldset
                  aria-label={metric.label}
                  className="min-w-0"
                  key={metric.label}
                >
                  <OverviewMetric
                    className="[&>p:first-child]:whitespace-nowrap"
                    detail={metric.detail}
                    label={metric.label}
                    value={metric.value}
                    valueMuted={metric.value === METRIC_CARD_NO_DATA_LABEL}
                  />
                </fieldset>
              )
            )}
          </div>
          {isError ? (
            <div
              className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm"
              role="status"
            >
              <span>Session Mesh insights unavailable</span>
              {onRetry ? (
                <Button onClick={onRetry} size="sm" variant="ghost">
                  Retry
                </Button>
              ) : null}
            </div>
          ) : null}
          {data ? (
            <div className="space-y-1 text-muted-foreground text-sm">
              {data.stale || isError ? (
                <p role="status">Showing previously loaded data</p>
              ) : null}
              {data.updatedAt ? (
                <p>Updated {formatUtcDateTime(data.updatedAt)}</p>
              ) : null}
              <p>
                Mesh history is retained for 90 days; All time means all
                retained Mesh history, not a lifetime total.
              </p>
              <SessionMeshImpactEvidence data={data} />
            </div>
          ) : null}
          <Link
            className="text-sm underline underline-offset-4"
            href={buildOrgPath("/insights")}
          >
            Insights
          </Link>
        </div>
      </DashboardCard>
    </section>
  );
}

function SessionMeshImpactEvidence({
  data,
}: {
  data: SessionMeshImpactSummary;
}) {
  const metrics = meshImpactMetrics(data);
  return (
    <details>
      <summary className="cursor-pointer">
        Missing attribution is unknown, never zero.
      </summary>
      <p className="mt-2">
        Estimated cost is gross model cost, not measured labor savings.
      </p>
      <p>
        Reported conflict resolutions, estimated prevented conflicts, and
        observed PR-target conflict episodes are distinct measures.
      </p>
      <dl className="mt-2 space-y-3">
        {metrics.map((metric) => {
          const measurement = data.metrics[metric.key];
          return (
            <div key={metric.key}>
              <dt className="font-medium text-foreground">{metric.label}</dt>
              <dd className="space-y-1">
                <p>{meshImpactMethodDescription(measurement.method)}</p>
                <p>
                  Coverage:{" "}
                  {meshImpactCoverageDescription(measurement.coverage)}
                </p>
                <p>
                  Coverage from{" "}
                  {measurement.coverageFrom
                    ? formatUtcDateTime(measurement.coverageFrom)
                    : "Not measured yet"}
                </p>
                <p>
                  {formatNumber(measurement.completeObservations)} /{" "}
                  {formatNumber(measurement.observations)} complete observations
                </p>
              </dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}
