import {
  InsightsScope,
  type UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import {
  bucketSessionVolume,
  type SessionVolumeBucket,
} from "@repo/api/src/types/onboarding-analytics";

export type DashboardSessionVolumeReport = {
  orgSessionCount: number | null;
  userSessionCounts: readonly { count: number; userId: string }[] | null;
};

const SESSIONS_KPI_KEY = "sessions";

export function deriveDashboardSessionVolumeReport(
  utilization: UtilizationInsightsResponse | undefined,
  scope: InsightsScope
): DashboardSessionVolumeReport {
  if (!utilization || scope !== InsightsScope.Org) {
    return { orgSessionCount: null, userSessionCounts: null };
  }
  const sessionsKpi = utilization.kpis.find(
    (kpi) => kpi.key === SESSIONS_KPI_KEY
  );
  return {
    orgSessionCount: sessionsKpi?.value ?? null,
    userSessionCounts:
      utilization.charts.userBreakdown?.map((bucket) => ({
        count: bucket.value,
        userId: bucket.key,
      })) ?? null,
  };
}

export function deriveDashboardSessionVolumeBuckets(input: {
  orgAllTimeZeroEstablished: boolean;
  report: DashboardSessionVolumeReport;
  viewerUserId: string | null;
}): {
  orgAnalyzedSessionsVolume: SessionVolumeBucket | null;
  ownAnalyzedSessionsVolume: SessionVolumeBucket | null;
} {
  const { orgAllTimeZeroEstablished, report, viewerUserId } = input;
  if (orgAllTimeZeroEstablished) {
    return {
      orgAnalyzedSessionsVolume: bucketSessionVolume(0),
      ownAnalyzedSessionsVolume: bucketSessionVolume(0),
    };
  }
  const orgAnalyzedSessionsVolume =
    report.orgSessionCount === null || report.orgSessionCount === 0
      ? null
      : bucketSessionVolume(report.orgSessionCount);

  if (viewerUserId === null || report.userSessionCounts === null) {
    return { orgAnalyzedSessionsVolume, ownAnalyzedSessionsVolume: null };
  }
  const viewerRow = report.userSessionCounts.find(
    (row) => row.userId === viewerUserId
  );
  if (!viewerRow || viewerRow.count === 0) {
    return { orgAnalyzedSessionsVolume, ownAnalyzedSessionsVolume: null };
  }
  return {
    orgAnalyzedSessionsVolume,
    ownAnalyzedSessionsVolume: bucketSessionVolume(viewerRow.count),
  };
}
