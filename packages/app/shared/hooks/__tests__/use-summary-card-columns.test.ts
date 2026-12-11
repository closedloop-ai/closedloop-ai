import { resolveSummaryCardColumns } from "@repo/app/shared/hooks/use-summary-card-columns";
import { describe, expect, it } from "vitest";

const CARD_MIN_WIDTH = 260;
const COLUMN_GAP = 16;
const FIVE_CARD_STRIP = 5;

const DEFAULT_DESKTOP_CONTENT_WIDTH = 1112;

const FIVE_ACROSS_CONTENT_WIDTH = 1364;

const SMALLEST_COVERED_WIDTH = 240;
const WIDEST_SAMPLED_WIDTH = 2400;

const NARROW_PANE_CONTENT_WIDTH = 512;

function columnsAt(availableWidth: number, cardCount = FIVE_CARD_STRIP) {
  return resolveSummaryCardColumns({
    availableWidth,
    cardCount,
    cardMinWidth: CARD_MIN_WIDTH,
    columnGap: COLUMN_GAP,
  });
}

function trailingEmptyCells(columns: number, cardCount: number) {
  return (columns - (cardCount % columns)) % columns;
}

describe("resolveSummaryCardColumns (ISS-4966)", () => {
  it("ranks the five-card strip 3 + 2 at the default desktop window", () => {
    expect(columnsAt(DEFAULT_DESKTOP_CONTENT_WIDTH)).toBe(3);
  });

  it("goes five-across only once five cards genuinely fit at the floor", () => {
    expect(columnsAt(FIVE_ACROSS_CONTENT_WIDTH - 1)).toBe(3);
    expect(columnsAt(FIVE_ACROSS_CONTENT_WIDTH)).toBe(5);
    expect(columnsAt(WIDEST_SAMPLED_WIDTH)).toBe(5);
  });

  it("never leaves more than one empty cell in the final row, at any width", () => {
    const orphanedAt: { columns: number; emptyCells: number; width: number }[] =
      [];
    for (
      let width = SMALLEST_COVERED_WIDTH;
      width <= WIDEST_SAMPLED_WIDTH;
      width++
    ) {
      const columns = columnsAt(width) ?? 0;
      const emptyCells = trailingEmptyCells(columns, FIVE_CARD_STRIP);
      if (emptyCells > 1) {
        orphanedAt.push({ columns, emptyCells, width });
      }
    }
    expect(orphanedAt).toEqual([]);
  });

  it("never squeezes a card under the floor at any width it is handed", () => {
    const squeezedAt: { cardWidth: number; columns: number; width: number }[] =
      [];
    for (
      let width = SMALLEST_COVERED_WIDTH;
      width <= WIDEST_SAMPLED_WIDTH;
      width++
    ) {
      const columns = columnsAt(width) ?? 0;
      if (columns < 2) {
        continue;
      }
      const cardWidth = (width - COLUMN_GAP * (columns - 1)) / columns;
      if (cardWidth < CARD_MIN_WIDTH) {
        squeezedAt.push({ cardWidth, columns, width });
      }
    }
    expect(squeezedAt).toEqual([]);
  });

  it("falls to ONE column when only one card fits, never a squeezed two-up", () => {
    expect(columnsAt(NARROW_PANE_CONTENT_WIDTH)).toBe(1);
    expect(columnsAt(320)).toBe(1);
    expect(columnsAt(1)).toBe(1);
  });

  it("closes the final row for other cardinalities too", () => {
    expect(columnsAt(DEFAULT_DESKTOP_CONTENT_WIDTH, 4)).toBe(4);
    expect(columnsAt(DEFAULT_DESKTOP_CONTENT_WIDTH, 6)).toBe(3);
    expect(columnsAt(DEFAULT_DESKTOP_CONTENT_WIDTH, 7)).toBe(4);
    expect(columnsAt(DEFAULT_DESKTOP_CONTENT_WIDTH, 1)).toBe(1);
  });

  it("reports UNKNOWN rather than guessing when the row cannot be measured", () => {
    expect(columnsAt(0)).toBeNull();
    expect(columnsAt(Number.NaN)).toBeNull();
    expect(columnsAt(-100)).toBeNull();
    expect(columnsAt(DEFAULT_DESKTOP_CONTENT_WIDTH, 0)).toBeNull();
    expect(
      resolveSummaryCardColumns({
        availableWidth: DEFAULT_DESKTOP_CONTENT_WIDTH,
        cardCount: FIVE_CARD_STRIP,
        cardMinWidth: Number.NaN,
        columnGap: COLUMN_GAP,
      })
    ).toBeNull();
    expect(
      resolveSummaryCardColumns({
        availableWidth: DEFAULT_DESKTOP_CONTENT_WIDTH,
        cardCount: FIVE_CARD_STRIP,
        cardMinWidth: CARD_MIN_WIDTH,
        columnGap: Number.NaN,
      })
    ).toBeNull();
  });
});
