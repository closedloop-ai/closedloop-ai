import { describe, expect, it } from "vitest";
import {
  COST_KPI_SUB,
  comparableKpi,
  formatDeltaPct,
  InsightsPeriod,
  insightsPeriodDays,
  isDeltaCapped,
  KpiDeltaBasis,
  KpiFormat,
  kpi,
  lifespanHistogram,
  MAX_DELTA_PCT,
  NEAR_ZERO_DELTA_BASE,
  outcomeForEndsWithError,
  pctDelta,
  residualSeries,
  SizeCoveragePopulation,
  SpendOutcome,
  ttmHistogram,
  withSizeCoverage,
} from "./insights";

const HOUR = 3_600_000;
const DAY = 86_400_000;

describe("ttmHistogram / lifespanHistogram (FEA-2971 shared buckets)", () => {
  it("buckets time-to-merge latencies by the TTM boundaries", () => {
    const result = ttmHistogram([HOUR, 6 * HOUR, 2 * DAY, 10 * DAY]);
    expect(result.find((b) => b.key === "lt4h")?.value).toBe(1);
    expect(result.find((b) => b.key === "4to12h")?.value).toBe(1);
    expect(result.find((b) => b.key === "1to3d")?.value).toBe(1);
    expect(result.find((b) => b.key === "gt3d")?.value).toBe(1);
  });

  it("buckets branch lifespans on the coarser day/week boundaries", () => {
    const result = lifespanHistogram([HOUR, 3 * DAY, 30 * DAY]);
    expect(result.find((b) => b.key === "short")?.value).toBe(1);
    expect(result.find((b) => b.key === "med")?.value).toBe(1);
    expect(result.find((b) => b.key === "long")?.value).toBe(1);
  });

  it("renders identical merge-latency data into stable per-surface labels", () => {
    expect(ttmHistogram([3 * HOUR]).map((b) => [b.key, b.value])).toEqual([
      ["lt4h", 1],
      ["4to12h", 0],
      ["12to24h", 0],
      ["1to3d", 0],
      ["gt3d", 0],
    ]);
  });
});

describe("pctDelta (FEA-2895 reconciled contract)", () => {
  it("returns null when prior is zero — no baseline to compute a percentage", () => {
    expect(pctDelta(10, 0)).toBeNull();
    expect(pctDelta(0, 0)).toBeNull();
    expect(pctDelta(0.2, 0)).toBeNull();
  });

  it("computes signed percent change against a non-zero prior", () => {
    expect(pctDelta(12, 10)).toBe(20);
    expect(pctDelta(8, 10)).toBe(-20);
    expect(pctDelta(2, 1)).toBe(100);
  });

  it("rounds to a whole percent", () => {
    expect(pctDelta(21.53, 7)).toBe(208);
    expect(pctDelta(10.4, 10)).toBe(4);
  });

  it("returns 0 when current equals a non-zero prior", () => {
    expect(pctDelta(10, 10)).toBe(0);
  });

  it("returns null for NaN inputs", () => {
    expect(pctDelta(Number.NaN, 10)).toBeNull();
    expect(pctDelta(10, Number.NaN)).toBeNull();
    expect(pctDelta(Number.NaN, Number.NaN)).toBeNull();
  });

  it("returns null for Infinity inputs", () => {
    expect(pctDelta(Number.POSITIVE_INFINITY, 10)).toBeNull();
    expect(pctDelta(Number.NEGATIVE_INFINITY, 10)).toBeNull();
    expect(pctDelta(10, Number.POSITIVE_INFINITY)).toBeNull();
    expect(pctDelta(10, Number.NEGATIVE_INFINITY)).toBeNull();
  });

  it("returns -100 when current is zero and prior is non-zero", () => {
    expect(pctDelta(0, 5)).toBe(-100);
  });

  it("handles negative prior values", () => {
    expect(pctDelta(-20, -10)).toBe(100);
    expect(pctDelta(-5, -10)).toBe(-50);
  });
});

describe("pctDelta near-zero base + ceiling guard (FEA-3959)", () => {
  it("suppresses the delta when the prior base is near-zero (not a real baseline)", () => {
    expect(pctDelta(55, 0.3)).toBeNull();
    expect(pctDelta(10, 0.5)).toBeNull();
    expect(pctDelta(10, NEAR_ZERO_DELTA_BASE / 2)).toBeNull();
    expect(pctDelta(-10, -0.4)).toBeNull();
  });

  it("still forms a comparison at a whole-unit prior of 1", () => {
    expect(pctDelta(2, 1)).toBe(100);
    expect(pctDelta(1, 1)).toBe(0);
  });

  it("declines to compare past the ceiling instead of asserting a capped ratio (ISS-5003)", () => {
    expect(pctDelta(4257, 1)).toBeNull();
    expect(pctDelta(55, 1)).toBeNull();
    expect(pctDelta(-2000, 100)).toBeNull();
  });

  it("declines a large-baseline multiple too — the ceiling is about the ratio, not the baseline", () => {
    expect(pctDelta(1379, 100)).toBeNull();
  });

  it("keeps every delta strictly inside the ceiling exact", () => {
    expect(pctDelta(120, 100)).toBe(20);
    expect(pctDelta(1098, 100)).toBe(998);
    expect(pctDelta(MAX_DELTA_PCT - 1 + 100, 100)).toBe(MAX_DELTA_PCT - 1);
  });

  it("declines AT the ceiling too, so no ±999 can be minted here (ISS-5003)", () => {
    expect(pctDelta(1099, 100)).toBeNull();
    expect(pctDelta(-899, 100)).toBeNull();
    expect(formatDeltaPct(pctDelta(1099, 100))).toBeNull();
  });

  it("isDeltaCapped survives as the version-skew reader for ceiling values", () => {
    expect(isDeltaCapped(MAX_DELTA_PCT)).toBe(true);
    expect(isDeltaCapped(-MAX_DELTA_PCT)).toBe(true);
    expect(isDeltaCapped(pctDelta(120, 100))).toBe(false);
    expect(isDeltaCapped(pctDelta(1, 200))).toBe(false);
    expect(isDeltaCapped(null)).toBe(false);
  });
});

describe("formatDeltaPct (shared delta-chip display SSOT, FEA-3959/3960)", () => {
  it("returns null when there is no comparison", () => {
    expect(formatDeltaPct(null)).toBeNull();
  });

  it("renders a plain signed percent for sub-ceiling deltas", () => {
    expect(formatDeltaPct(12)).toBe("+12%");
    expect(formatDeltaPct(-7)).toBe("-7%");
    expect(formatDeltaPct(0)).toBe("0%");
  });

  it("renders a ceiling-value delta with the comparison glyph, not '+999%+'", () => {
    expect(formatDeltaPct(MAX_DELTA_PCT)).toBe(`>${MAX_DELTA_PCT}%`);
    expect(formatDeltaPct(-MAX_DELTA_PCT)).toBe(`<-${MAX_DELTA_PCT}%`);
    expect(formatDeltaPct(MAX_DELTA_PCT - 1)).toBe(`+${MAX_DELTA_PCT - 1}%`);
  });

  it("never renders a '>999%' chip for a mega-multiple this build produced (ISS-5003)", () => {
    expect(pctDelta(4257, 1)).toBeNull();
    expect(formatDeltaPct(pctDelta(4257, 1))).toBeNull();
    expect(formatDeltaPct(pctDelta(55, 1))).toBeNull();
  });
});

const BILLED_MONEY_CLAIMS = ["spend", "spent", "billed", "charged", "paid"];

describe("Dashboard cost KPI caption (ISS-4994)", () => {
  it("does not claim the figure is money billed", () => {
    for (const claim of BILLED_MONEY_CLAIMS) {
      expect(COST_KPI_SUB.toLowerCase()).not.toContain(claim);
    }
  });

  it("names the basis, including that subscription-covered usage is in it", () => {
    expect(COST_KPI_SUB.toLowerCase()).toContain("cost");
    expect(COST_KPI_SUB.toLowerCase()).toContain("subscription");
  });

  it("stays scoped to the selected range", () => {
    expect(COST_KPI_SUB.toLowerCase()).toContain("in range");
  });

  it("uses the one settled name for this number, not a third synonym", () => {
    expect(COST_KPI_SUB).toContain("estimated cost");
    expect(COST_KPI_SUB.toLowerCase()).not.toContain("modelled");
    expect(COST_KPI_SUB.toLowerCase()).not.toContain("incl.");
  });
});

describe("kpi / comparableKpi delta basis (ISS-4995)", () => {
  it("marks a plain kpi() as one this producer never compares", () => {
    expect(
      kpi("kloc", "KLOC merged", 863.5, KpiFormat.Number, "thousand lines")
        .deltaBasis
    ).toBe(KpiDeltaBasis.NotComputed);
  });

  it("marks comparableKpi() as compared even when the delta came back null", () => {
    const stat = comparableKpi(
      "merged",
      "Merged PRs",
      422,
      KpiFormat.Number,
      "PRs merged in range",
      null
    );
    expect(stat.deltaPct).toBeNull();
    expect(stat.deltaBasis).toBe(KpiDeltaBasis.Computed);
  });

  it("carries the basis alongside a real delta and the internal flag", () => {
    const stat = comparableKpi(
      "mergedCount",
      "Merged PRs",
      422,
      KpiFormat.Number,
      "PRs merged in range",
      -29,
      true
    );
    expect(stat).toMatchObject({
      deltaBasis: KpiDeltaBasis.Computed,
      deltaPct: -29,
      internal: true,
    });
  });

  it("cannot pair a not-computed basis with a delta figure", () => {
    const stat = kpi(
      "mergedKloc",
      "KLOC merged",
      863.5,
      KpiFormat.Number,
      "thousand lines landed",
      true
    );
    expect(stat).toMatchObject({
      deltaBasis: KpiDeltaBasis.NotComputed,
      deltaPct: null,
      internal: true,
    });
  });

  it("keeps `internal` off the wire for the common tile-backing KPI", () => {
    expect("internal" in kpi("ttm", "TTM", 0, KpiFormat.Duration, "sub")).toBe(
      false
    );
  });
});

describe("withSizeCoverage (ISS-5414)", () => {
  it("quotes the sized share of the scanned population", () => {
    expect(
      withSizeCoverage(
        "thousand lines landed",
        19,
        7,
        SizeCoveragePopulation.Merged
      )
    ).toBe("thousand lines landed · sized 12 of 19 deduped merged PRs scanned");
  });

  it("still states the coverage when every scanned PR is sized", () => {
    expect(
      withSizeCoverage("lines changed", 19, 0, SizeCoveragePopulation.Merged)
    ).toBe("lines changed · sized 19 of 19 deduped merged PRs scanned");
  });

  it("names the population it was actually taken of", () => {
    expect(
      withSizeCoverage(
        "median lines changed per captured PR",
        4,
        1,
        SizeCoveragePopulation.Captured
      )
    ).toBe(
      "median lines changed per captured PR · sized 3 of 4 captured PRs scanned"
    );
  });

  it("leaves the caption untouched when nothing was scanned", () => {
    expect(
      withSizeCoverage("lines changed", 0, 0, SizeCoveragePopulation.Merged)
    ).toBe("lines changed");
  });

  it("clamps a sized count a skewed producer would drive negative", () => {
    expect(
      withSizeCoverage("lines changed", 2, 5, SizeCoveragePopulation.Merged)
    ).toBe("lines changed · sized 0 of 2 deduped merged PRs scanned");
  });
});

describe("histogram drops values that match no bucket", () => {
  it("counts NaN in no bucket, since NaN is not less than any max", () => {
    const result = ttmHistogram([Number.NaN, HOUR]);
    expect(result.reduce((sum, b) => sum + b.value, 0)).toBe(1);
    expect(result.find((b) => b.key === "lt4h")?.value).toBe(1);
  });

  it("places a value equal to a bucket max in the next bucket", () => {
    const result = ttmHistogram([4 * HOUR]);
    expect(result.find((b) => b.key === "lt4h")?.value).toBe(0);
    expect(result.find((b) => b.key === "4to12h")?.value).toBe(1);
  });
});

describe("outcomeForEndsWithError", () => {
  it("maps true to Errored, false to Clean, and null to Unknown", () => {
    expect(outcomeForEndsWithError(true)).toBe(SpendOutcome.Errored);
    expect(outcomeForEndsWithError(false)).toBe(SpendOutcome.Clean);
    expect(outcomeForEndsWithError(null)).toBe(SpendOutcome.Unknown);
  });
});

describe("residualSeries", () => {
  it("returns the bare sentinel when no emitted key collides", () => {
    expect(residualSeries(["claude-opus-4-7"])).toEqual({
      key: "other",
      label: "Other",
    });
  });

  it("switches to the namespaced key when a model is literally named other", () => {
    expect(residualSeries(["other"])).toEqual({
      key: "__otherModels",
      label: "Other models",
    });
  });

  it("suffixes the namespaced key until it is free", () => {
    expect(
      residualSeries(["other", "__otherModels", "__otherModels2"])
    ).toEqual({ key: "__otherModels3", label: "Other models" });
  });
});

describe("insightsPeriodDays", () => {
  it("is the period's day count for a bounded period", () => {
    expect(insightsPeriodDays(InsightsPeriod.Week)).toBe(7);
    expect(insightsPeriodDays(InsightsPeriod.Month)).toBe(30);
    expect(insightsPeriodDays(InsightsPeriod.Quarter)).toBe(90);
  });

  it("is null for all time", () => {
    expect(insightsPeriodDays(InsightsPeriod.All)).toBeNull();
  });
});
