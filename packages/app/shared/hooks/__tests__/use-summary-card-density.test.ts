import { resolveSummaryCardDensity } from "@repo/app/shared/hooks/use-summary-card-density";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import { describe, expect, it } from "vitest";

const SESSIONS_STRIP = {
  cardCount: 5,
  columnGap: 16,
  comfortableMinWidth: 260,
  compactMinWidth: 192,
};

const COMFORTABLE_ONE_RANK_WIDTH = 1364;
const COMPACT_ONE_RANK_WIDTH = 1024;

function densityAt(trackWidth: number) {
  return resolveSummaryCardDensity({ ...SESSIONS_STRIP, trackWidth });
}

describe("resolveSummaryCardDensity (ISS-5149)", () => {
  it("is comfortable exactly AT the width five cards fit at the roomy floor", () => {
    expect(densityAt(COMFORTABLE_ONE_RANK_WIDTH)).toBe(CardDensity.Comfortable);
  });

  it("is compact ONE PIXEL below that width", () => {
    expect(densityAt(COMFORTABLE_ONE_RANK_WIDTH - 1)).toBe(CardDensity.Compact);
  });

  it("is compact at the 1079px track the defect was REPORTED at", () => {
    expect(densityAt(1079)).toBe(CardDensity.Compact);
    expect(densityAt(1099)).toBe(CardDensity.Compact);
  });

  it("is compact exactly AT the width five cards fit at the tight floor", () => {
    expect(densityAt(COMPACT_ONE_RANK_WIDTH)).toBe(CardDensity.Compact);
  });

  it("degrades BACK to comfortable one pixel below the tight floor's rank", () => {
    expect(densityAt(COMPACT_ONE_RANK_WIDTH - 1)).toBe(CardDensity.Comfortable);
  });

  it("moves the crossovers with the card COUNT, not a viewport breakpoint", () => {
    expect(densityAt(1100)).toBe(CardDensity.Compact);
    expect(
      resolveSummaryCardDensity({
        ...SESSIONS_STRIP,
        cardCount: 4,
        trackWidth: 1100,
      })
    ).toBe(CardDensity.Comfortable);
  });

  it("returns null — not a guess — when the inputs cannot describe a layout", () => {
    for (const trackWidth of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(densityAt(trackWidth)).toBeNull();
    }
    expect(
      resolveSummaryCardDensity({
        ...SESSIONS_STRIP,
        cardCount: 0,
        trackWidth: 1200,
      })
    ).toBeNull();
    expect(
      resolveSummaryCardDensity({
        ...SESSIONS_STRIP,
        columnGap: -1,
        trackWidth: 1200,
      })
    ).toBeNull();
  });

  it("counts the gutters, not just the cards", () => {
    expect(densityAt(1300)).toBe(CardDensity.Compact);
    expect(
      resolveSummaryCardDensity({
        ...SESSIONS_STRIP,
        columnGap: 0,
        trackWidth: 1300,
      })
    ).toBe(CardDensity.Comfortable);
  });
});
