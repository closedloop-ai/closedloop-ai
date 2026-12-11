import { describe, expect, it } from "vitest";
import { isSummaryMetricsLoading } from "../summary-metrics-loading";

describe("isSummaryMetricsLoading", () => {
  it("is loading while no payload for this scope has arrived", () => {
    expect(
      isSummaryMetricsLoading({
        isPending: true,
        isServingPreviousScope: false,
      })
    ).toBe(true);
  });

  it("is loading while the payload in hand belongs to the previous scope", () => {
    expect(
      isSummaryMetricsLoading({
        isPending: false,
        isServingPreviousScope: true,
      })
    ).toBe(true);
  });

  it("is loading when both hold", () => {
    expect(
      isSummaryMetricsLoading({ isPending: true, isServingPreviousScope: true })
    ).toBe(true);
  });

  it("is settled only when neither holds", () => {
    expect(
      isSummaryMetricsLoading({
        isPending: false,
        isServingPreviousScope: false,
      })
    ).toBe(false);
  });
});
