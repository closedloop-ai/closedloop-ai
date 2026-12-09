import { KpiDeltaBasis } from "@closedloop-ai/loops-api/insights";
import { describe, expect, it } from "vitest";
import {
  NO_COMPARISON_CHIP_LABEL,
  NO_COMPARISON_LABEL,
} from "../../components/kpi-delta-placeholder";
import {
  KPI_NO_COMPARISON_REASON,
  KPI_NOT_COMPUTED_REASON,
  kpiNoComparisonReason,
} from "../kpi-no-comparison-copy";

describe("kpiNoComparisonReason (ISS-4995)", () => {
  it("names our own gap when the producer computes no comparison", () => {
    expect(kpiNoComparisonReason(KpiDeltaBasis.NotComputed)).toBe(
      KPI_NOT_COMPUTED_REASON
    );
  });

  it("defers to the placeholder default for a metric we do compare", () => {
    expect(kpiNoComparisonReason(KpiDeltaBasis.Computed)).toBeUndefined();
  });

  it("defers to the placeholder default when the producer sends no basis", () => {
    expect(kpiNoComparisonReason(undefined)).toBeUndefined();
  });

  it("returns no override for an inherited property name", () => {
    for (const inherited of ["__proto__", "constructor", "toString"]) {
      expect(kpiNoComparisonReason(inherited as KpiDeltaBasis)).toBeUndefined();
    }
  });

  it("returns no override for a basis this build does not know", () => {
    expect(
      kpiNoComparisonReason("declined_over_ceiling" as KpiDeltaBasis)
    ).toBeUndefined();
  });

  it("covers every basis, so a new one cannot ship without copy", () => {
    expect(Object.keys(KPI_NO_COMPARISON_REASON).sort()).toEqual(
      Object.values(KpiDeltaBasis).sort()
    );
  });
});

describe("KPI_NOT_COMPUTED_REASON copy", () => {
  it("does not reuse the range sentence it exists to replace", () => {
    expect(KPI_NOT_COMPUTED_REASON).not.toBe(NO_COMPARISON_LABEL);
  });

  it("makes a different claim than the range sentence, not just different words", () => {
    const copy = KPI_NOT_COMPUTED_REASON.toLowerCase();
    expect(copy).not.toContain("prior");
    expect(copy).not.toContain("available");
    expect(copy).toContain("we don't calculate");
  });

  it("uses the chip's noun, so one control does not name one thing two ways", () => {
    const copy = KPI_NOT_COMPUTED_REASON.toLowerCase();
    expect(NO_COMPARISON_CHIP_LABEL.toLowerCase()).toContain("comparison");
    expect(copy).toContain("comparison");
    expect(copy).not.toContain("trend");
  });

  it("does not hedge the claim with our word for the response behind the tile", () => {
    const copy = KPI_NOT_COMPUTED_REASON.toLowerCase();
    expect(copy).not.toContain("this data");
    expect(copy).toContain("for this metric");
  });

  it("blames neither the range nor the reader's history", () => {
    const copy = KPI_NOT_COMPUTED_REASON.toLowerCase();
    expect(copy).not.toContain("range");
    expect(copy).not.toContain("activity");
    expect(copy).not.toContain("enough");
    expect(copy).toContain("yet");
  });
});
