import { InsightsSection } from "@repo/api/src/types/insights";
import type { InsightsSectionData } from "../../tile-content";
import { visibleDashboardRows } from "../dashboard-row-sections";
import { DashboardRowTour } from "../dashboard-tiles";

export type RowDataPayloads = {
  delivery: object;
  utilization: object;
  agents: object;
};

const EMPTY_SERIES = { series: [], points: [] };

export const NO_ROW_DATA: RowDataPayloads = {
  delivery: { kpis: [], charts: {} },
  utilization: { kpis: [], charts: {} },
  agents: { kpis: [], charts: { modelBreakdown: [] } },
};

export const ALL_ROW_DATA: RowDataPayloads = {
  delivery: { kpis: [], charts: {} },
  utilization: {
    kpis: [],
    charts: { activityHeatmap: { days: [], cells: [] } },
  },
  agents: {
    kpis: [],
    charts: {
      modelBreakdown: [],
      autonomyTrend: EMPTY_SERIES,
      frustrationTrend: EMPTY_SERIES,
    },
  },
};

export function expectedRowTours(payloads: RowDataPayloads): string[] {
  const sections = {
    [InsightsSection.Delivery]: payloads.delivery,
    [InsightsSection.Utilization]: payloads.utilization,
    [InsightsSection.Agents]: payloads.agents,
  } as InsightsSectionData;
  return visibleDashboardRows({
    sections,
    sectionLoading: {
      [InsightsSection.Delivery]: false,
      [InsightsSection.Utilization]: false,
      [InsightsSection.Agents]: false,
    },
  }).map((row) => row.tour);
}

export function renderedRowTours(root: ParentNode): string[] {
  return [...root.querySelectorAll("[data-tour]")]
    .map((element) => element.getAttribute("data-tour") ?? "")
    .filter((tour) => ROW_TOURS.has(tour));
}

const ROW_TOURS: ReadonlySet<string> = new Set(Object.values(DashboardRowTour));
