import {
  getTile,
  isKpiTile,
  REMOVED_DASHBOARD_TILE_IDS,
} from "@repo/app/insights/lib/tile-catalog";
import { describe, expect, it } from "vitest";
import {
  DASHBOARD_ROWS,
  DashboardRowTour,
  resolveRowTiles,
} from "../dashboard-tiles";

describe("DASHBOARD_ROWS tile ids", () => {
  const wiredIds = DASHBOARD_ROWS.flatMap((row) => row.tileIds);

  it.each(wiredIds)("'%s' resolves in the shared tile catalog", (id) => {
    expect(getTile(id)).toBeDefined();
  });

  it("resolveRowTiles drops nothing for any configured row", () => {
    for (const row of DASHBOARD_ROWS) {
      expect(resolveRowTiles(row)).toHaveLength(row.tileIds.length);
    }
  });

  it("wires only KPI tiles into the stats row", () => {
    const statsRow = DASHBOARD_ROWS.find(
      (row) => row.tour === DashboardRowTour.Stats
    );
    expect(statsRow).toBeDefined();
    const tiles = resolveRowTiles(
      statsRow ?? { tour: DashboardRowTour.Stats, tileIds: [] }
    );
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every(isKpiTile)).toBe(true);
  });

  it("removes session status distribution from the fixed overview dashboard", () => {
    expect(wiredIds).not.toContain(REMOVED_DASHBOARD_TILE_IDS.SessionsByStatus);
  });

  it("makes PR throughput full-width and pairs PR repository breakdown with model spend", () => {
    expect(DASHBOARD_ROWS.find((row) => row.tour === "prs")?.tileIds).toEqual([
      "chart:prTrend",
    ]);
    expect(
      DASHBOARD_ROWS.find((row) => row.tour === "distribution")?.tileIds
    ).toEqual(["chart:modelBreakdown", "chart:prByRepo"]);
  });
});
