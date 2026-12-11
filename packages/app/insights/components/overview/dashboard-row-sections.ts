import type { InsightsSection } from "@repo/api/src/types/insights";
import { InsightsSection as InsightsSectionValues } from "@repo/api/src/types/insights";
import type { InsightsSectionData } from "../tile-content";
import {
  DASHBOARD_ROWS,
  type DashboardRow,
  DashboardRowTour,
} from "./dashboard-tiles";

export const ROW_SECTIONS: Record<
  DashboardRowTour,
  readonly InsightsSection[]
> = {
  stats: [InsightsSectionValues.Delivery, InsightsSectionValues.Utilization],
  activity: [InsightsSectionValues.Utilization],
  models: [InsightsSectionValues.Agents],
  autonomy: [InsightsSectionValues.Agents],
  frustration: [InsightsSectionValues.Agents],
  prs: [InsightsSectionValues.Delivery],
  distribution: [InsightsSectionValues.Delivery, InsightsSectionValues.Agents],
};

export function isRowLoading(
  row: DashboardRow,
  sectionLoading: Record<InsightsSection, boolean>
): boolean {
  const deps = ROW_SECTIONS[row.tour];
  if (!deps) {
    return true;
  }
  return deps.some((section) => sectionLoading[section] !== false);
}

export function visibleDashboardRows({
  sections,
  sectionLoading,
  sectionFailed,
}: {
  sections: InsightsSectionData;
  sectionLoading: Record<InsightsSection, boolean>;
  sectionFailed?: Record<InsightsSection, boolean>;
}): DashboardRow[] {
  return DASHBOARD_ROWS.filter((row) => {
    const hasData = ROW_HAS_DATA[row.tour];
    if (!hasData || hasData(sections)) {
      return true;
    }
    if (sectionFailed && isRowFailed(row, sectionFailed)) {
      return false;
    }
    return isRowLoading(row, sectionLoading);
  });
}

export function recentSessionsAnchorRow(
  rows: readonly DashboardRow[]
): DashboardRowTour {
  return rows.some((row) => row.tour === DashboardRowTour.Activity)
    ? DashboardRowTour.Activity
    : DashboardRowTour.Stats;
}

type RowDataCheck = (sections: InsightsSectionData) => boolean;

const ROW_HAS_DATA: Record<DashboardRowTour, RowDataCheck | null> = {
  stats: null,
  activity: (sections) =>
    Boolean(
      sections[InsightsSectionValues.Utilization]?.charts.activityHeatmap
    ),
  models: null,
  autonomy: (sections) =>
    Boolean(sections[InsightsSectionValues.Agents]?.charts.autonomyTrend),
  frustration: (sections) =>
    Boolean(sections[InsightsSectionValues.Agents]?.charts.frustrationTrend),
  prs: null,
  distribution: null,
};

export function isRowFailed(
  row: DashboardRow,
  sectionFailed: Record<InsightsSection, boolean>
): boolean {
  const deps = ROW_SECTIONS[row.tour];
  if (!deps) {
    return false;
  }
  return deps.some((section) => sectionFailed[section] === true);
}

export const DashboardRowState = {
  Failed: "failed",
  Loading: "loading",
  Ready: "ready",
} as const;
export type DashboardRowState =
  (typeof DashboardRowState)[keyof typeof DashboardRowState];

export function resolveDashboardRowState(
  row: DashboardRow,
  sectionLoading: Record<InsightsSection, boolean>,
  sectionFailed: Record<InsightsSection, boolean>
): DashboardRowState {
  const deps = ROW_SECTIONS[row.tour];
  if (!deps) {
    return DashboardRowState.Loading;
  }
  return resolveInsightsSectionsState(deps, sectionLoading, sectionFailed);
}

export function resolveInsightsSectionsState(
  deps: readonly InsightsSection[],
  sectionLoading: Record<InsightsSection, boolean>,
  sectionFailed: Record<InsightsSection, boolean>
): DashboardRowState {
  if (deps.some((section) => sectionFailed[section] === true)) {
    return DashboardRowState.Failed;
  }
  if (deps.some((section) => sectionLoading[section] !== false)) {
    return DashboardRowState.Loading;
  }
  return DashboardRowState.Ready;
}

export function isRowRetrying(
  row: DashboardRow,
  sectionFetching: Record<InsightsSection, boolean>
): boolean {
  const deps = ROW_SECTIONS[row.tour];
  if (!deps) {
    return false;
  }
  return deps.some((section) => sectionFetching[section] === true);
}

export function isRowStale(
  row: DashboardRow,
  sectionStale: Record<InsightsSection, boolean>
): boolean {
  const deps = ROW_SECTIONS[row.tour];
  if (!deps) {
    return false;
  }
  return deps.some((section) => sectionStale[section] === true);
}
