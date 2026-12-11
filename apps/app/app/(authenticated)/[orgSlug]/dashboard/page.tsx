"use client";

import {
  OnboardingAnalyticsPageName,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import { OnboardingHost } from "@repo/api/src/types/onboarding-phase";
import { WebInsightsDataSourceProvider } from "@repo/app/insights/components/insights-data-source-provider";
import { DashboardContentState } from "@repo/app/insights/components/overview/dashboard-content-state";
import { InsightsOverviewDashboard } from "@repo/app/insights/components/overview/insights-overview-dashboard";
import {
  DASHBOARD_PAGE_DESCRIPTION,
  DASHBOARD_PAGE_TITLE,
} from "@repo/app/insights/lib/dashboard-header-copy";
import {
  DASHBOARD_DATE_RANGES,
  rumPeriodForRange,
  WEB_DASHBOARD_RANGE_SURFACE,
} from "@repo/app/insights/lib/dashboard-range";
import {
  type DashboardSessionVolumeReport,
  deriveDashboardSessionVolumeBuckets,
} from "@repo/app/insights/lib/dashboard-session-volumes";
import { DesktopDownloadEmptyStateAction } from "@repo/app/onboarding/components/desktop-download-empty-state-action";
import { useGuidedDashboardTour } from "@repo/app/onboarding/hooks/use-guided-dashboard-tour";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "@repo/app/onboarding/lib/desktop-download-copy";
import { useSharedDateRange } from "@repo/app/shared/hooks/use-shared-date-range";
import { usePageViewedEvent } from "@repo/app/shared/observability/use-page-viewed-event";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { useState } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import { useGitHubAuthorizeHref } from "@/hooks/use-github-authorize-href";
import { useOrgSlug } from "@/hooks/use-org-slug";
import { useRumViewRange } from "@/lib/datadog-rum/view-range";
import { DashboardTourHost, useDashboardTourRun } from "./dashboard-tour-host";

export default function DashboardPage() {
  const orgSlug = useOrgSlug();
  const { dateRange } = useSharedDateRange(
    WEB_DASHBOARD_RANGE_SURFACE,
    undefined,
    DASHBOARD_DATE_RANGES
  );
  useRumViewRange(rumPeriodForRange(dateRange));
  const githubAuthorizeHref = useGitHubAuthorizeHref({
    returnTo: `/${orgSlug}/dashboard`,
  });
  const { deferTour, finishTour, tourRequested } = useGuidedDashboardTour({
    analysisStarted: false,
    host: OnboardingHost.Web,
    localSeen: false,
  });
  const [dashboardContentState, setDashboardContentState] =
    useState<DashboardContentState>(DashboardContentState.Loading);
  const tourRun = useDashboardTourRun({
    dashboardContentState,
    onDeferTour: deferTour,
    onFinishTour: finishTour,
    tourRequested,
  });
  const [sessionVolumeReport, setSessionVolumeReport] =
    useState<DashboardSessionVolumeReport | null>(null);
  const currentUser = useCurrentUser();
  const viewerSettled = currentUser.isSuccess || currentUser.isError;
  const volumeBuckets = sessionVolumeReport
    ? deriveDashboardSessionVolumeBuckets({
        orgAllTimeZeroEstablished:
          dashboardContentState === DashboardContentState.Empty,
        report: sessionVolumeReport,
        viewerUserId: currentUser.data?.id ?? null,
      })
    : null;
  usePageViewedEvent(OnboardingAnalyticsPageName.Dashboard, {
    properties: {
      ...(volumeBuckets?.ownAnalyzedSessionsVolume == null
        ? {}
        : {
            [OnboardingAnalyticsProperty.OwnAnalyzedSessionsVolume]:
              volumeBuckets.ownAnalyzedSessionsVolume,
          }),
      ...(volumeBuckets?.orgAnalyzedSessionsVolume == null
        ? {}
        : {
            [OnboardingAnalyticsProperty.OrgAnalyzedSessionsVolume]:
              volumeBuckets.orgAnalyzedSessionsVolume,
          }),
    },
    ready:
      sessionVolumeReport !== null &&
      viewerSettled &&
      dashboardContentState !== DashboardContentState.Loading,
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header breadcrumbs={[{ label: "Dashboard" }]} suppressPageHeading />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto p-6">
        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            {DASHBOARD_PAGE_TITLE}
          </h1>
          <p className="text-muted-foreground">{DASHBOARD_PAGE_DESCRIPTION}</p>
        </div>
        <WebInsightsDataSourceProvider
          githubAuthorizeHref={githubAuthorizeHref}
        >
          <InsightsOverviewDashboard
            emptyStateAction={<DesktopDownloadEmptyStateAction />}
            emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
            getSessionHref={(session) => `/${orgSlug}/sessions/${session.id}`}
            onContentStateChange={setDashboardContentState}
            onSessionVolumeReport={setSessionVolumeReport}
          />
        </WebInsightsDataSourceProvider>
      </div>
      <DashboardTourHost run={tourRun} />
    </div>
  );
}
