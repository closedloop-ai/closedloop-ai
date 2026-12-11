"use client";

import type { DashboardTourAnchor } from "../../../insights/components/overview/dashboard-tour-anchors";
import { measureRect, spotlightHole } from "./dashboard-tour-geometry";
import {
  DASHBOARD_TOUR_STEPS,
  REDUCED_DASHBOARD_TOUR_STEPS_DESKTOP_DOWNLOAD,
} from "./dashboard-tour-steps";
import type { TourAnchoredStep, TourStep } from "./dashboard-tour-types";

export function isDashboardTourAnchorPresent(
  anchor: DashboardTourAnchor
): boolean {
  const element = globalThis.document.querySelector<HTMLElement>(
    `[data-tour="${anchor}"]`
  );
  if (!element) {
    return false;
  }
  return spotlightHole(measureRect(element)) !== null;
}

export function resolveDashboardTourSteps({
  isAnchorPresent = isDashboardTourAnchorPresent,
}: {
  isAnchorPresent?: (anchor: DashboardTourAnchor) => boolean;
} = {}): TourStep[] {
  return measureAnchoredSteps(DASHBOARD_TOUR_STEPS, isAnchorPresent);
}

export function resolveReducedDesktopDownloadDashboardTourSteps({
  isAnchorPresent = isDashboardTourAnchorPresent,
}: {
  isAnchorPresent?: (anchor: DashboardTourAnchor) => boolean;
} = {}): TourStep[] {
  return measureAnchoredSteps(
    REDUCED_DASHBOARD_TOUR_STEPS_DESKTOP_DOWNLOAD,
    isAnchorPresent
  );
}

function measureAnchoredSteps(
  steps: readonly TourAnchoredStep[],
  isAnchorPresent: (anchor: DashboardTourAnchor) => boolean
): TourStep[] {
  return steps.filter((step) => isAnchorPresent(step.sel));
}
