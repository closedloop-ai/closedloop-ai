import { MATCHING_TOTAL_UNAVAILABLE } from "@repo/app/shared/lib/matching-total";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { summaryBandRankProbe } from "../../../../shared/testing/summary-band-rank-probe";
import { renderSummaryMetricBand } from "../sessions-list-summary-band";

function renderBand() {
  const band = renderSummaryMetricBand({
    allHidden: false,
    hiddenSummaryCards: undefined,
    isLoading: false,
    matchingTotal: MATCHING_TOTAL_UNAVAILABLE,
    summaryCards: {},
    usage: undefined,
  });
  return render(<AppCoreStoryProviders>{band}</AppCoreStoryProviders>);
}

describe("Sessions v2 metric band starvation (ISS-10314)", () => {
  it("keeps the cards on one horizontally scrollable line instead of stacking", () => {
    const { container } = renderBand();
    const strip = container.querySelector(".overflow-x-auto");
    expect(strip).not.toBeNull();
    expect(strip?.className).toContain("max-w-full");
    expect(strip?.className).toContain("min-w-0");
  });

  it("still drops the band entirely when every card is hidden", () => {
    expect(
      renderSummaryMetricBand({
        allHidden: true,
        hiddenSummaryCards: undefined,
        isLoading: false,
        matchingTotal: MATCHING_TOTAL_UNAVAILABLE,
        summaryCards: {},
        usage: undefined,
      })
    ).toBeUndefined();
  });

  it("renders the cards themselves, so the strip is not an empty wrapper", () => {
    const { container } = renderBand();
    const strip = container.querySelector(".overflow-x-auto");
    expect(screen.getByText("Total tokens")).toBeDefined();
    expect(strip?.contains(screen.getByText("Total tokens"))).toBe(true);
  });

  it("lays ONE strip whose every card spans the band (ISS-11472)", () => {
    const { container } = renderBand();
    const probe = summaryBandRankProbe(container);

    expect(probe.strips).toBe(1);
    expect(probe.cards).toBeGreaterThan(0);
    expect(probe.stretchingCards).toBe(probe.cards);
  });
});
