import {
  DELTA_PILL_GEOMETRY_CLASS,
  DELTA_SENTIMENT_PILL_CLASS,
  DELTA_SENTIMENT_TEXT_CLASS,
  DELTA_SENTIMENT_UNIFIED_PILL_CLASS,
  DeltaSentiment,
  deltaPillClass,
  deltaPillGeometryClass,
  deltaSentiment,
  deltaVerdictCaption,
  isComparableDelta,
  MetricDeltaTreatment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { describe, expect, it } from "vitest";
import { InsightsKpiKey, KPI_METRIC_POLARITY } from "../kpi-polarity";
import { INSIGHTS_TILES, isKpiTile } from "../tile-catalog";

const PILL_FILL_RE = /^bg-/;

const TEXT_UTILITY_RE = /^text-/;

describe("deltaSentiment", () => {
  it("reads a rise as an improvement for a higher-is-better metric", () => {
    expect(deltaSentiment(38, MetricPolarity.HigherIsBetter)).toBe(
      DeltaSentiment.Improvement
    );
  });

  it("reads a rise as a REGRESSION for a lower-is-better metric", () => {
    expect(deltaSentiment(38, MetricPolarity.LowerIsBetter)).toBe(
      DeltaSentiment.Regression
    );
  });

  it("reads a drop as a regression for a higher-is-better metric", () => {
    expect(deltaSentiment(-12, MetricPolarity.HigherIsBetter)).toBe(
      DeltaSentiment.Regression
    );
  });

  it("reads a drop as an IMPROVEMENT for a lower-is-better metric", () => {
    expect(deltaSentiment(-12, MetricPolarity.LowerIsBetter)).toBe(
      DeltaSentiment.Improvement
    );
  });

  it("treats a flat 0% as holding steady — neither a win nor a loss", () => {
    expect(deltaSentiment(0, MetricPolarity.HigherIsBetter)).toBe(
      DeltaSentiment.Neutral
    );
    expect(deltaSentiment(0, MetricPolarity.LowerIsBetter)).toBe(
      DeltaSentiment.Neutral
    );
  });

  it("passes no verdict on a metric with no good direction, at any size", () => {
    expect(deltaSentiment(38, MetricPolarity.Neutral)).toBe(
      DeltaSentiment.Neutral
    );
    expect(deltaSentiment(-38, MetricPolarity.Neutral)).toBe(
      DeltaSentiment.Neutral
    );
  });

  it("rejects non-finite deltas as not comparable (davetho review on #4148)", () => {
    expect(isComparableDelta(Number.NaN)).toBe(false);
    expect(isComparableDelta(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isComparableDelta(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isComparableDelta(0)).toBe(true);
    expect(isComparableDelta(-38)).toBe(true);
    expect(isComparableDelta(38)).toBe(true);
  });

  it("gives every sentiment a colour class in both chip variants", () => {
    for (const sentiment of Object.values(DeltaSentiment)) {
      expect(textTokens(DELTA_SENTIMENT_PILL_CLASS[sentiment])).toEqual([
        EXPECTED_PILL_TONE[sentiment],
      ]);
      expect(textTokens(DELTA_SENTIMENT_TEXT_CLASS[sentiment])).toEqual([
        EXPECTED_TEXT_TONE[sentiment],
      ]);
    }
  });

  it("gives every sentiment the same pill geometry under the unified treatment, differing only in colour (ISS-5842)", () => {
    expect(
      DELTA_SENTIMENT_UNIFIED_PILL_CLASS[DeltaSentiment.Neutral]
    ).toContain("bg-foreground/5");
    expect(
      DELTA_SENTIMENT_UNIFIED_PILL_CLASS[DeltaSentiment.Neutral]
    ).not.toContain("bg-muted");
    for (const sentiment of Object.values(DeltaSentiment)) {
      expect(DELTA_SENTIMENT_UNIFIED_PILL_CLASS[sentiment]).toMatch(
        PILL_FILL_RE
      );
      expect(
        deltaPillGeometryClass(sentiment, MetricDeltaTreatment.UnifiedPill)
      ).toBe(DELTA_PILL_GEOMETRY_CLASS);
      expect(
        deltaVerdictCaption(sentiment, MetricDeltaTreatment.UnifiedPill)
      ).toBeNull();
    }
  });

  it("pills every tone under the neutral-pill treatment while keeping the verdict word (ISS-6493)", () => {
    for (const sentiment of Object.values(DeltaSentiment)) {
      expect(
        deltaPillGeometryClass(sentiment, MetricDeltaTreatment.NeutralPill)
      ).toBe(DELTA_PILL_GEOMETRY_CLASS);
      expect(
        deltaPillClass(sentiment, MetricDeltaTreatment.NeutralPill)
      ).toMatch(PILL_FILL_RE);
    }
    for (const sentiment of [
      DeltaSentiment.Improvement,
      DeltaSentiment.Regression,
    ]) {
      expect(deltaPillClass(sentiment, MetricDeltaTreatment.NeutralPill)).toBe(
        deltaPillClass(sentiment, MetricDeltaTreatment.Legacy)
      );
    }
    expect(
      deltaPillClass(DeltaSentiment.Neutral, MetricDeltaTreatment.NeutralPill)
    ).toContain("bg-foreground/5");
    expect(
      deltaPillClass(DeltaSentiment.Neutral, MetricDeltaTreatment.NeutralPill)
    ).not.toContain("bg-muted");
  });

  it("keeps the pre-ISS-5842 geometry and verdict words under the legacy treatment", () => {
    expect(
      deltaPillGeometryClass(
        DeltaSentiment.Neutral,
        MetricDeltaTreatment.Legacy
      )
    ).toBe("");
    expect(
      deltaVerdictCaption(DeltaSentiment.Neutral, MetricDeltaTreatment.Legacy)
    ).toBeNull();
    for (const sentiment of [
      DeltaSentiment.Improvement,
      DeltaSentiment.Regression,
    ]) {
      expect(
        deltaPillGeometryClass(sentiment, MetricDeltaTreatment.Legacy)
      ).toBe(DELTA_PILL_GEOMETRY_CLASS);
      expect(
        deltaVerdictCaption(sentiment, MetricDeltaTreatment.Legacy)
      ).toBeTruthy();
    }
  });
});

const EXPECTED_VERDICT_CAPTION: Record<
  MetricDeltaTreatment,
  Record<DeltaSentiment, string | null>
> = {
  [MetricDeltaTreatment.Legacy]: {
    [DeltaSentiment.Improvement]: "better",
    [DeltaSentiment.Regression]: "worse",
    [DeltaSentiment.Neutral]: null,
  },
  [MetricDeltaTreatment.NeutralPill]: {
    [DeltaSentiment.Improvement]: "better",
    [DeltaSentiment.Regression]: "worse",
    [DeltaSentiment.Neutral]: null,
  },
  [MetricDeltaTreatment.UnifiedPill]: {
    [DeltaSentiment.Improvement]: null,
    [DeltaSentiment.Regression]: null,
    [DeltaSentiment.Neutral]: null,
  },
};

describe("deltaVerdictCaption is unchanged by the neutral pill (ISS-6493 AC3)", () => {
  for (const treatment of Object.values(MetricDeltaTreatment)) {
    for (const sentiment of Object.values(DeltaSentiment)) {
      it(`renders ${String(
        EXPECTED_VERDICT_CAPTION[treatment][sentiment]
      )} for a ${sentiment} delta under ${treatment}`, () => {
        expect(deltaVerdictCaption(sentiment, treatment)).toBe(
          EXPECTED_VERDICT_CAPTION[treatment][sentiment]
        );
      });
    }
  }
});

describe("KPI metric polarity registry", () => {
  it("marks the spend/latency/backlog metrics lower-is-better", () => {
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.Cost]).toBe(
      MetricPolarity.LowerIsBetter
    );
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.Ttm]).toBe(
      MetricPolarity.LowerIsBetter
    );
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.Backlog]).toBe(
      MetricPolarity.LowerIsBetter
    );
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.PrSize]).toBe(
      MetricPolarity.LowerIsBetter
    );
  });

  it("keeps delivery-outcome metrics higher-is-better", () => {
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.Merged]).toBe(
      MetricPolarity.HigherIsBetter
    );
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.Kloc]).toBe(
      MetricPolarity.HigherIsBetter
    );
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.MergeRate]).toBe(
      MetricPolarity.HigherIsBetter
    );
  });

  it("passes no verdict on the spend inputs, so they can't contradict the Cost tile beside them", () => {
    for (const key of [
      InsightsKpiKey.Tokens,
      InsightsKpiKey.InputTokens,
      InsightsKpiKey.OutputTokens,
      InsightsKpiKey.Runtime,
      InsightsKpiKey.Models,
    ]) {
      expect(KPI_METRIC_POLARITY[key]).toBe(MetricPolarity.Neutral);
    }
    expect(KPI_METRIC_POLARITY[InsightsKpiKey.CacheTokens]).toBe(
      MetricPolarity.HigherIsBetter
    );
  });

  it("passes no verdict on raw activity counts (review on #4148)", () => {
    for (const key of [
      InsightsKpiKey.Sessions,
      InsightsKpiKey.Events,
      InsightsKpiKey.ToolRuns,
    ]) {
      expect(KPI_METRIC_POLARITY[key]).toBe(MetricPolarity.Neutral);
    }
  });

  it("gives every KPI tile the polarity its key declares", () => {
    const kpiTiles = INSIGHTS_TILES.filter(isKpiTile);
    expect(kpiTiles.length).toBeGreaterThan(0);
    for (const tile of kpiTiles) {
      expect(tile.polarity).toBe(KPI_METRIC_POLARITY[tile.metricKey]);
    }
  });

  it("covers every KPI tile key in the registry", () => {
    const registryKeys = new Set<string>(Object.keys(KPI_METRIC_POLARITY));
    for (const tile of INSIGHTS_TILES.filter(isKpiTile)) {
      expect(registryKeys.has(tile.metricKey)).toBe(true);
    }
  });
});

const EXPECTED_PILL_TONE: Record<DeltaSentiment, string> = {
  [DeltaSentiment.Improvement]: "text-success",
  [DeltaSentiment.Regression]: "text-destructive",
  [DeltaSentiment.Neutral]: "text-muted-foreground",
};

const EXPECTED_TEXT_TONE: Record<DeltaSentiment, string> = {
  [DeltaSentiment.Improvement]: "text-success",
  [DeltaSentiment.Regression]: "text-destructive",
  [DeltaSentiment.Neutral]: "text-muted-foreground",
};

function textTokens(className: string): string[] {
  return className.split(" ").filter((token) => TEXT_UTILITY_RE.test(token));
}
