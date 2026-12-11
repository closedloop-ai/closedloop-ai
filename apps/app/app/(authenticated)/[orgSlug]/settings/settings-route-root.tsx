"use client";

import { OnboardingAnalyticsPageName } from "@repo/api/src/types/onboarding-analytics";
import {
  type SettingsDismissal,
  SettingsDismissMode,
} from "@repo/app/settings/v2/components/settings-dismissal";
import { usePageViewedEvent } from "@repo/app/shared/observability/use-page-viewed-event";
import {
  type SettingsSlotOverlay,
  useSettingsSlotOverlay,
} from "../settings-slot-overlay";
import { SettingsPage } from "./components/settings-page";
import { SettingsV2Root } from "./components/v2/settings-v2-root";
import {
  SettingsRoutePresentation,
  SettingsV2RouteKind,
  type SettingsV2RouteState,
} from "./settings-route-state";

export type SettingsRouteRootProps = {
  initialTab: string;
  isAdmin: boolean;
  presentation: SettingsRoutePresentation;
  v2: SettingsV2RouteState;
};

export function SettingsRouteRoot({
  initialTab,
  isAdmin,
  presentation,
  v2,
}: Readonly<SettingsRouteRootProps>) {
  const overlay = useSettingsSlotOverlay();
  usePageViewedEvent(OnboardingAnalyticsPageName.Settings);

  if (v2.kind === SettingsV2RouteKind.LegacyCallback) {
    return <SettingsPage initialTab={initialTab} isAdmin={isAdmin} />;
  }
  return (
    <SettingsV2Root
      dismissal={resolveDismissal(presentation, overlay)}
      routeParams={v2.routeParams}
    />
  );
}

function resolveDismissal(
  presentation: SettingsRoutePresentation,
  overlay: SettingsSlotOverlay | null
): SettingsDismissal {
  if (presentation === SettingsRoutePresentation.Intercepted && overlay) {
    return { mode: SettingsDismissMode.Overlay, onDismiss: overlay.onDismiss };
  }
  return { mode: SettingsDismissMode.Cold };
}
