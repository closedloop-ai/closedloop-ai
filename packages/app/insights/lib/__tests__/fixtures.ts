import type { SharedDashboard } from "../dashboard-schema";

export const SHARED_DASHBOARD_FIXTURE: SharedDashboard = {
  tiles: ["kpi:merged", "chart:prTrend"],
  layout: {
    "kpi:merged": { x: 0, y: 0, w: 3, h: 2 },
    "chart:prTrend": { x: 3, y: 0, w: 6, h: 4 },
  },
  settings: { "chart:prTrend": { comparisonOverlay: true } },
};
