import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsPageName,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import { useSurfaceAnalytics } from "@repo/app/shared/observability/surface-analytics-context";
import { useEffect, useRef } from "react";
import { useBlockingOnboardingModalOpen } from "../components/onboarding/blocking-onboarding-modal-store";
import { NavId } from "../navigation/route-table";

export function useDesktopPageViewedEvent(input: {
  detailOpen: boolean;
  navId: NavId;
  settingsOpen: boolean;
}): void {
  const { capture } = useSurfaceAnalytics();
  const takeoverOpen = useBlockingOnboardingModalOpen();
  const pageName = takeoverOpen ? null : resolveActivePageName(input);
  const previousRef = useRef<OnboardingAnalyticsPageName | null | undefined>(
    undefined
  );
  useEffect(() => {
    if (previousRef.current === pageName) {
      return;
    }
    previousRef.current = pageName;
    if (
      pageName !== null &&
      pageName !== OnboardingAnalyticsPageName.Dashboard
    ) {
      capture(OnboardingAnalyticsEvent.PageViewed, {
        [OnboardingAnalyticsProperty.PageName]: pageName,
      });
    }
  }, [capture, pageName]);
}

const PAGE_NAME_BY_NAV_ID: Partial<Record<NavId, OnboardingAnalyticsPageName>> =
  {
    [NavId.Dashboard]: OnboardingAnalyticsPageName.Dashboard,
    [NavId.Sessions]: OnboardingAnalyticsPageName.Sessions,
    [NavId.Branches]: OnboardingAnalyticsPageName.Branches,
  };

function resolveActivePageName(input: {
  detailOpen: boolean;
  navId: NavId;
  settingsOpen: boolean;
}): OnboardingAnalyticsPageName | null {
  if (input.settingsOpen) {
    return OnboardingAnalyticsPageName.Settings;
  }
  if (input.detailOpen) {
    return null;
  }
  return PAGE_NAME_BY_NAV_ID[input.navId] ?? null;
}
