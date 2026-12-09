import { describe, expect, it } from "vitest";
import { getMetricInfo, LOC_TERMINOLOGY_METRIC_INFO } from "../metric-info";
import { getTile, resolveTileVocabulary } from "../tile-catalog";

function tile(id: string) {
  const found = getTile(id);
  if (found === undefined) {
    throw new Error(`no catalog tile ${id}`);
  }
  return found;
}

describe("resolveTileVocabulary", () => {
  it("swaps the volume KPI onto the raw-line label AND the raw-line operand", () => {
    const kpi = resolveTileVocabulary(tile("kpi:kloc"));

    expect(kpi.title).toBe("Merged LOC");
    expect(kpi.metricLabel).toBe("Merged LOC");
    expect(kpi.dataKey).toBe("loc");
    expect(kpi.metricKey).toBe("loc");
    expect(kpi.unitLabel).toBeUndefined();
  });

  it("keeps the tile id, so a pinned dashboard keeps its tile", () => {
    expect(resolveTileVocabulary(tile("kpi:kloc")).id).toBe("kpi:kloc");
  });

  it.each([
    ["chart:klocTrend", "Merged LOC over time"],
    ["chart:klocTrend:bar", "Merged LOC by day"],
    ["chart:klocTrend:heatmap", "Merged LOC heatmap"],
  ])("resolves %s to %s on the raw-line operand", (id, title) => {
    const resolved = resolveTileVocabulary(tile(id));
    expect(resolved.title).toBe(title);
    expect(resolved.metricLabel).toBe("Merged LOC");
    expect(resolved.dataKey).toBe("locTrend");
  });

  it("does not touch a tile outside the volume vocabulary", () => {
    const cost = tile("kpi:cost");

    expect(resolveTileVocabulary(cost)).toBe(cost);
  });
});

describe("LOC terminology metric info", () => {
  it("drops the divide-by-1,000 sentence and quotes the new labels", () => {
    const flagged = getMetricInfo("kpi:kloc", LOC_TERMINOLOGY_METRIC_INFO);

    expect(flagged?.what).toContain("Merged LOC");
    expect(flagged?.what).not.toContain("Captured LOC");
    expect(flagged?.what).not.toContain("KLOC");
    expect(flagged?.how).not.toContain("divided by 1,000");
  });

  it("retains the raw registry for compatibility", () => {
    expect(getMetricInfo("kpi:kloc")?.what).toContain("KLOC merged");
  });

  it("carries every non-volume entry through unchanged", () => {
    expect(getMetricInfo("kpi:ttm", LOC_TERMINOLOGY_METRIC_INFO)).toEqual(
      getMetricInfo("kpi:ttm")
    );
  });
});
