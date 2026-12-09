import type { DashboardRowTour } from "./dashboard-tiles";

export const DashboardTourAnchor = {
  Stats: "stats",
  Impact: "impact",
  Activity: "activity",
  Sessions: "sessions",
  Models: "models",
  Autonomy: "autonomy",
  Frustration: "frustration",
  Prs: "prs",
  Distribution: "distribution",
  GettingStarted: "getting-started",
} as const;
export type DashboardTourAnchor =
  (typeof DashboardTourAnchor)[keyof typeof DashboardTourAnchor];

export const ROW_TOUR_ANCHORS: { [Row in DashboardRowTour]: Row } = {
  stats: DashboardTourAnchor.Stats,
  activity: DashboardTourAnchor.Activity,
  models: DashboardTourAnchor.Models,
  autonomy: DashboardTourAnchor.Autonomy,
  frustration: DashboardTourAnchor.Frustration,
  prs: DashboardTourAnchor.Prs,
  distribution: DashboardTourAnchor.Distribution,
};
