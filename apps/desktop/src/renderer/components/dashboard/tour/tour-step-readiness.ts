import type { InsightsSection } from "@repo/api/src/types/insights";
import { resolveAiImpactState } from "@repo/app/insights/components/overview/ai-impact-slot";
import {
  DashboardRowState,
  ROW_SECTIONS,
  resolveInsightsSectionsState,
} from "@repo/app/insights/components/overview/dashboard-row-sections";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors";

export function isDashboardTourStepReady(
  anchor: DashboardTourAnchor,
  {
    sectionLoading,
    sectionFailed,
    sessionsLoading,
  }: {
    sectionLoading: Record<InsightsSection, boolean>;
    sectionFailed: Record<InsightsSection, boolean>;
    sessionsLoading: boolean;
  }
): boolean {
  switch (anchor) {
    case DashboardTourAnchor.Sessions:
      return !sessionsLoading;
    case DashboardTourAnchor.Impact:
      return (
        resolveAiImpactState(sectionLoading, sectionFailed) !==
        DashboardRowState.Loading
      );
    case DashboardTourAnchor.GettingStarted:
      return true;
    default:
      return (
        resolveInsightsSectionsState(
          ROW_SECTIONS[anchor],
          sectionLoading,
          sectionFailed
        ) !== DashboardRowState.Loading
      );
  }
}
