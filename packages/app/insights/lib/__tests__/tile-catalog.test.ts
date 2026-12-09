import { INSIGHTS_SECTION_OPTIONS } from "@repo/api/src/types/insights";
import { describe, expect, it } from "vitest";
import type { MetricInfo } from "../metric-info";
import {
  getMetricInfo,
  LOC_TERMINOLOGY_METRIC_INFO,
  METRIC_INFO,
} from "../metric-info";
import {
  DEFAULT_DASHBOARD_TILE_IDS,
  getSectionTiles,
  getTile,
  INSIGHTS_TILES,
  REMOVED_DASHBOARD_TILE_IDS,
  TileKind,
} from "../tile-catalog";

describe("tile catalog", () => {
  it("has unique tile ids", () => {
    const ids = INSIGHTS_TILES.map((tile) => tile.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("assigns every tile to a known section", () => {
    for (const tile of INSIGHTS_TILES) {
      expect(INSIGHTS_SECTION_OPTIONS).toContain(tile.section);
    }
  });

  it("partitions tiles across sections with getSectionTiles", () => {
    const total = INSIGHTS_SECTION_OPTIONS.reduce(
      (sum, section) => sum + getSectionTiles(section).length,
      0
    );
    expect(total).toBe(INSIGHTS_TILES.length);
  });

  it("resolves tiles by id and returns undefined for unknown ids", () => {
    expect(getTile("kpi:merged")?.title).toBe("Merged PRs");
    expect(getTile("nope")).toBeUndefined();
  });

  it("has metric-info copy for every tile", () => {
    for (const tile of INSIGHTS_TILES) {
      expect(getMetricInfo(tile.id)).toBeDefined();
    }
  });

  it("branch-population donut copy no longer claims a broader-than-list population (ISS-11915)", () => {
    expect(getMetricInfo("chart:checkStatus")?.how).toBe(
      "The range picks which branches are counted by their last activity; each is grouped by its checks status right now."
    );
    expect(getMetricInfo("chart:branchesWithoutPr")?.how).toBe(
      "The range picks which branches are counted by their last activity; each is split by whether it has a PR right now."
    );
    for (const tileId of ["chart:checkStatus", "chart:branchesWithoutPr"]) {
      const info = getMetricInfo(tileId);
      expect(info?.what).toContain("every branch we observed active");
      expect(info?.what).not.toBe(
        "Whether branches active in the selected period have a pull request."
      );
    }
  });

  it("credits the PR/branch record, not a session, for chart provenance (ISS-6845)", () => {
    for (const [tileId, removedClaim] of Object.entries(
      RECORD_SOURCED_CHARTS
    )) {
      const { sessions } = metricInfoOf(tileId);
      expect(sessions).not.toContain(removedClaim);
      expect(sessions).toContain("own record");
    }
  });

  it("gives branch lifespan the time-to-merge chart's provenance (ISS-6845)", () => {
    expect(metricInfoOf("chart:branchLifespan").sessions).toBe(
      metricInfoOf("chart:meanTimeToMerge").sessions
    );
  });

  it("still distinguishes the lifespan bands from the time-to-merge bands (ISS-6845)", () => {
    const lifespan = metricInfoOf("chart:branchLifespan");
    expect(lifespan.how).not.toBe(metricInfoOf("chart:meanTimeToMerge").how);
    expect(`${lifespan.what} ${lifespan.how}`).toContain("day-scale");
  });

  it("keeps every population-claim entry on a real tile (ISS-5506)", () => {
    for (const { tileId } of CLOUD_POPULATION_METRIC_INFO) {
      expect(getTile(tileId)).toBeDefined();
      expect(getMetricInfo(tileId)).toBeDefined();
    }
  });

  it("states the cloud population in each entry that makes one (ISS-5506)", () => {
    for (const { tileId, cloud } of CLOUD_POPULATION_METRIC_INFO) {
      expect(infoCopy(tileId).join(" ")).toContain(cloud);
    }
  });

  it("names no Desktop producer in either metric-info registry (ISS-12638)", () => {
    expect(entriesMatching(DESKTOP_SURFACE)).toEqual([]);
  });

  it("leaves no two-surface wording in either metric-info registry (ISS-12638)", () => {
    expect(entriesMatching(TWO_SURFACE_WORDING)).toEqual([]);
  });

  it("attributes cloud KLOC to the per-PR projection, not the branch (ISS-5503)", () => {
    const info = getMetricInfo("kpi:kloc");
    expect(info?.how).toContain("Cloud sums merged PRs only");
    expect(info?.sessions).toContain("each merged PR's own additions");
    expect(info?.how).not.toContain("merged branches");
    expect(info?.sessions).not.toContain("merged branch");
    expect(info?.sessions).toContain("as GitHub reported them");
    expect(info?.sessions).not.toContain("Desktop");
    expect(info?.sessions).not.toContain("cloud hydration");
  });

  it("gives the KLOC trend the same per-PR provenance as the KPI (ISS-5503)", () => {
    const info = getMetricInfo("chart:klocTrend");
    expect(info?.sessions).toContain("each merged PR's own additions");
    expect(info?.sessions).not.toContain("branch file changes");
    expect(info?.sessions).toContain("Cloud reads");
    expect(info?.sessions).toContain("collapsed to one contribution");
    expect(info?.sessions).not.toContain("Desktop");
    expect(info?.sessions).toContain("as GitHub reported them");
  });

  it("states the cloud retained-population edge on every capped-scan entry (ISS-5506, ISS-6849)", () => {
    for (const tileId of CAPPED_MERGED_PR_SCAN_TILE_IDS) {
      expect(getMetricInfo(tileId)?.how).toMatch(CLOUD_SCAN_CAP);
    }
  });

  it("does not claim the scan cap on the uncapped merged-PR count (ISS-6849)", () => {
    for (const field of METRIC_INFO_FIELDS) {
      expect(metricInfoOf("kpi:merged")[field]).not.toMatch(CLOUD_SCAN_CAP);
    }
  });

  it("merged-PR KPI copy states the merged population only (ISS-5505)", () => {
    const info = getMetricInfo("kpi:merged");

    expect(info?.what).toContain("Merged PRs");
    expect(info?.what).not.toContain("Captured PRs");
  });

  it("merged-PR KPI copy pins the cloud derivation verbatim (ISS-5505)", () => {
    const info = getMetricInfo("kpi:merged");

    expect(info?.how).toContain(MERGED_KPI_CLOUD_HOW);
  });

  it("merged-PR KPI copy does not claim cloud session provenance (ISS-5505)", () => {
    const info = getMetricInfo("kpi:merged");

    expect(info?.sessions).toContain(MERGED_KPI_CLOUD_NO_SESSION_LINK);
    expect(info?.sessions).not.toContain(MERGED_KPI_RETIRED_SESSION_CLAIM);
  });

  it("median-PR-size copy names the cloud population (ISS-5502)", () => {
    const info = getMetricInfo("kpi:pr-size");
    expect(info?.what).toContain("merged PRs");
    expect(info?.what).not.toContain("captured PRs");
    for (const field of [info?.what, info?.how, info?.sessions]) {
      expect(field).not.toMatch(BRANCH_PROVENANCE);
    }
  });

  it("median-PR-size dash is attributed to what was read (ISS-5502)", () => {
    const info = getMetricInfo("kpi:pr-size");
    expect(info?.how).toMatch(DASH_SCOPED_TO_WHAT_WAS_READ);
    expect(info?.how).not.toMatch(DESKTOP_REVIEWED_ONLY);
    expect(info?.how).not.toMatch(DESKTOP_PROSE_ONLY);
  });

  it("median-PR-size source copy names the cloud origin, not session logs (ISS-5502)", () => {
    const info = getMetricInfo("kpi:pr-size");
    expect(info?.sessions).toMatch(NOT_FROM_SESSION_LOG);
    expect(info?.sessions).toMatch(CLOUD_READS_PR_RECORD);
    expect(info?.sessions).not.toMatch(DESKTOP_READS_SYNCED_CLOUD);
  });

  it("states the decided denominator for merge rate (ISS-5501)", () => {
    const info = getMetricInfo("kpi:merge-rate");
    expect(info?.what).toContain("decided PRs");
    expect(info?.how).toContain("decided PRs (merged + closed)");
    expect(info?.what).not.toContain("opened");
    expect(info?.how).not.toContain("opened");
  });

  it("only defaults to tiles that exist", () => {
    for (const id of DEFAULT_DASHBOARD_TILE_IDS) {
      expect(getTile(id)).toBeDefined();
    }
  });

  it("does not expose retired sessions-by-status dashboard tiles", () => {
    for (const id of Object.values(REMOVED_DASHBOARD_TILE_IDS)) {
      expect(DEFAULT_DASHBOARD_TILE_IDS).not.toContain(id);
      expect(getTile(id)).toBeUndefined();
    }
  });

  it("exposes unit labels for line-based KPI tiles", () => {
    expect(getTile("kpi:pr-size")?.unitLabel).toBe("lines");
    expect(getTile("kpi:kloc")?.unitLabel).toBe("KLOC");
  });

  it("keeps runtime availability out of the static catalog", () => {
    for (const tile of INSIGHTS_TILES) {
      expect(tile).not.toHaveProperty("availability");
      expect(tile).not.toHaveProperty("state");
    }
  });

  it("exposes multiple visualizations for data-backed metric choices", () => {
    expect(kindsForMetric("kloc", "date")).toEqual([
      TileKind.TimeSeries,
      TileKind.TimeSeriesBar,
      TileKind.Heatmap,
    ]);
    expect(kindsForMetric("models", "model")).toEqual([
      TileKind.CategoryBar,
      TileKind.Donut,
    ]);
    expect(kindsForMetric("tool-runs", "date")).toEqual([
      TileKind.TimeSeries,
      TileKind.TimeSeriesBar,
      TileKind.Heatmap,
    ]);
  });
});

const MERGED_KPI_CLOUD_HOW =
  "On the cloud dashboard, counts PRs whose merge date falls in the range.";
const MERGED_KPI_CLOUD_NO_SESSION_LINK =
  "no authoring-session link is required";
const MERGED_KPI_RETIRED_SESSION_CLAIM =
  "linked to the authoring agent session";

const BRANCH_PROVENANCE = /branch/i;
const CLOUD_SCAN_CAP = /newest 25,000 merged-PR rows/;
const CAPPED_MERGED_PR_SCAN_TILE_IDS = [
  "kpi:ttm",
  "chart:prTrend",
  "kpi:kloc",
  "chart:prByRepo",
  "chart:klocTrend",
  "chart:meanTimeToMerge",
  "chart:branchLifespan",
] as const;
const DESKTOP_REVIEWED_ONLY = /only ever saw reviewed/;
const DESKTOP_PROSE_ONLY = /only ever saw mentioned in prose/;
const DASH_SCOPED_TO_WHAT_WAS_READ = /no PR it read has a known size/;
const NOT_FROM_SESSION_LOG = /Neither figure is read from a session log/;
const RECORD_SOURCED_CHARTS: Record<string, string> = {
  "chart:prByRepo": "comes from the session that opened",
  "chart:prByState": "PR state on each session's proposal",
  "chart:checkStatus": "captured from CI events",
  "chart:branchesWithoutPr": "taken from session metadata",
};

const CLOUD_READS_PR_RECORD = /each merged PR's own record/;
const DESKTOP_READS_SYNCED_CLOUD = /synced down from the cloud/;

function kindsForMetric(metricKey: string, groupBy: string): string[] {
  return INSIGHTS_TILES.filter(
    (tile) => tile.metricKey === metricKey && tile.groupBy?.key === groupBy
  ).map((tile) => tile.kind);
}

const CLOUD_POPULATION_METRIC_INFO: { tileId: string; cloud: string }[] = [
  {
    tileId: "kpi:merged",
    cloud: "The cloud dashboard counts PRs merged in the period",
  },
  { tileId: "kpi:ttm", cloud: "across merged PRs only" },
  {
    tileId: "kpi:kloc",
    cloud: "The cloud dashboard sums merged PRs",
  },
  { tileId: "kpi:pr-size", cloud: "The cloud dashboard medians merged PRs" },
  { tileId: "chart:prTrend", cloud: "merged PRs are bucketed by merge day" },
  {
    tileId: "chart:klocTrend",
    cloud: "The cloud dashboard buckets merged PRs",
  },
  {
    tileId: "chart:meanTimeToMerge",
    cloud: "one branch-creation → merge duration per merged PR is bucketed",
  },
  {
    tileId: "chart:prByRepo",
    cloud: "merged PRs are counted per source repository",
  },
  {
    tileId: "chart:branchLifespan",
    cloud: "one branch-creation → merge duration per merged PR is bucketed",
  },
];

const METRIC_INFO_FIELD_SET: Record<keyof MetricInfo, true> = {
  what: true,
  how: true,
  sessions: true,
};
const METRIC_INFO_FIELDS = Object.keys(
  METRIC_INFO_FIELD_SET
) as (keyof MetricInfo)[];

const DESKTOP_SURFACE = /\bdesktop\b/i;
const TWO_SURFACE_WORDING = /\b(both|two|either) surfaces?\b/i;

function metricInfoOf(tileId: string): MetricInfo {
  const info = getMetricInfo(tileId);
  if (!info) {
    throw new Error(`No metric info for tile ${tileId}`);
  }
  return info;
}

function infoCopy(tileId: string): string[] {
  const info = metricInfoOf(tileId);
  return METRIC_INFO_FIELDS.map((field) => info[field]);
}

function entriesMatching(pattern: RegExp): string[] {
  const matches = [METRIC_INFO, LOC_TERMINOLOGY_METRIC_INFO].flatMap(
    (registry) =>
      Object.entries(registry)
        .filter(([, info]) =>
          pattern.test(METRIC_INFO_FIELDS.map((field) => info[field]).join(" "))
        )
        .map(([tileId]) => tileId)
  );
  return [...new Set(matches)].sort();
}
