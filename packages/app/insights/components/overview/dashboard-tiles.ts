import {
  getTile,
  type TileDescriptor,
} from "@repo/app/insights/lib/tile-catalog";

export const DashboardRowTour = {
  Stats: "stats",
  Activity: "activity",
  Models: "models",
  Autonomy: "autonomy",
  Frustration: "frustration",
  Prs: "prs",
  Distribution: "distribution",
} as const;
export type DashboardRowTour =
  (typeof DashboardRowTour)[keyof typeof DashboardRowTour];

export type DashboardRow = {
  tour: DashboardRowTour;
  tileIds: string[];
};

export const DASHBOARD_ROWS: DashboardRow[] = [
  {
    tour: "stats",
    tileIds: [
      "kpi:sessions",
      "kpi:cost",
      "kpi:merged",
      "kpi:pr-size",
      "kpi:kloc",
    ],
  },
  { tour: "activity", tileIds: [] },
  { tour: "models", tileIds: [] },
  { tour: "autonomy", tileIds: [] },
  { tour: "frustration", tileIds: [] },
  { tour: "prs", tileIds: ["chart:prTrend"] },
  {
    tour: "distribution",
    tileIds: ["chart:modelBreakdown", "chart:prByRepo"],
  },
];

export function resolveRowTiles(row: DashboardRow): TileDescriptor[] {
  return row.tileIds
    .map((id) => getTile(id))
    .filter((tile): tile is TileDescriptor => tile !== undefined);
}

export const DASHBOARD_ROW_LABELS: Record<DashboardRowTour, string> = {
  stats: "Headline metrics",
  activity: "Event Activity",
  models: "Model cost over time",
  autonomy: "Autonomy Over Time",
  frustration: "Frustration Trend",
  prs: "PR throughput",
  distribution: "Distributions",
};
