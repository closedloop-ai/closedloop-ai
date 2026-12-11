import {
  formatTraceCostForDisplay,
  formatTraceCostPrecise,
} from "@repo/lib/sessions/trace-cost-format";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dateRangeToLookbackDays,
  formatCompact,
  formatCost,
  formatCostPrecise,
  formatCurrencyWhole,
  formatLocPerDollar,
  formatLocPerDollarColumn,
  formatNumber,
  formatTokenCount,
  formatTokensPerLoc,
  getDurationScaleMinutes,
  getStableUtcDateWindowForRange,
  getStartDateForRange,
  KPI_NO_VALUE,
  PRECISE_COST_ABOVE_NEGATIVE_FLOOR,
  PRECISE_COST_BELOW_FLOOR,
  WHOLE_CURRENCY_ABOVE_NEGATIVE_FLOOR,
  WHOLE_CURRENCY_BELOW_FLOOR,
} from "../format-utils";

const START = "2026-06-10T12:00:00.000Z";

function plus(seconds: number): string {
  return new Date(Date.parse(START) + seconds * 1000).toISOString();
}

describe("formatTokenCount", () => {
  describe("sub-thousand values", () => {
    it("returns zero as-is", () => {
      expect(formatTokenCount(0)).toBe("0");
    });

    it("returns single-digit values as-is", () => {
      expect(formatTokenCount(1)).toBe("1");
      expect(formatTokenCount(9)).toBe("9");
    });

    it("returns values below 1000 as plain numbers", () => {
      expect(formatTokenCount(999)).toBe("999");
      expect(formatTokenCount(500)).toBe("500");
    });
  });

  describe("kilo tier (1k–999k)", () => {
    it("formats exactly 1000 as 1.00k", () => {
      expect(formatTokenCount(1000)).toBe("1.00k");
    });

    it("formats values in the kilo range with 2 decimal places", () => {
      expect(formatTokenCount(1500)).toBe("1.50k");
      expect(formatTokenCount(9999)).toBe("10.00k");
    });

    it("formats the upper boundary before tier transition", () => {
      expect(formatTokenCount(999_000)).toBe("999.00k");
    });

    it("tiers up at exactly 1_000_000 (becomes 1.00M not 1000.00k)", () => {
      expect(formatTokenCount(1_000_000)).toBe("1.00M");
    });
  });

  describe("mega tier (1M–999M)", () => {
    it("formats values in the mega range with 2 decimal places", () => {
      expect(formatTokenCount(1_500_000)).toBe("1.50M");
      expect(formatTokenCount(9_999_999)).toBe("10.00M");
    });

    it("formats the upper boundary before tier transition", () => {
      expect(formatTokenCount(999_000_000)).toBe("999.00M");
    });

    it("tiers up at exactly 1_000_000_000 (becomes 1.00B not 1000.00M)", () => {
      expect(formatTokenCount(1_000_000_000)).toBe("1.00B");
    });
  });

  describe("giga tier (1B+)", () => {
    it("formats very large values in the giga range with 2 decimal places", () => {
      expect(formatTokenCount(1_500_000_000)).toBe("1.50B");
      expect(formatTokenCount(10_000_000_000)).toBe("10.00B");
    });

    it("handles very large (multi-billion) values", () => {
      expect(formatTokenCount(500_000_000_000)).toBe("500.00B");
    });
  });

  describe("negative values", () => {
    it("returns negative sub-thousand values as plain numbers", () => {
      expect(formatTokenCount(-1)).toBe("-1");
      expect(formatTokenCount(-999)).toBe("-999");
    });

    it("returns negative values in kilo range without abbreviation (falls to toString)", () => {
      expect(formatTokenCount(-1000)).toBe("-1000");
    });
  });

  describe("tier transition boundary values", () => {
    it("10000 is still in kilo tier", () => {
      expect(formatTokenCount(10_000)).toBe("10.00k");
    });

    it("999_994 stays in kilo tier (below rounding threshold)", () => {
      expect(formatTokenCount(999_994)).toBe("999.99k");
    });

    it("999_995 rounds up to 1.00M (boundary promotion)", () => {
      expect(formatTokenCount(999_995)).toBe("1.00M");
    });

    it("999_999 rounds up to 1.00M (tier promotion from 2dp rounding)", () => {
      expect(formatTokenCount(999_999)).toBe("1.00M");
    });

    it("999_999_999 rounds up to 1.00B (mega-to-giga promotion)", () => {
      expect(formatTokenCount(999_999_999)).toBe("1.00B");
    });
  });
});

describe("formatNumber", () => {
  describe("integer mode (isFractional = false, default)", () => {
    it("formats zero", () => {
      expect(formatNumber(0)).toBe("0");
    });

    it("formats positive whole numbers with comma separators", () => {
      expect(formatNumber(1000)).toBe("1,000");
      expect(formatNumber(13_523)).toBe("13,523");
      expect(formatNumber(1_000_000)).toBe("1,000,000");
    });

    it("rounds fractional inputs to nearest whole number", () => {
      expect(formatNumber(1.4)).toBe("1");
      expect(formatNumber(1.5)).toBe("2");
      expect(formatNumber(9.9)).toBe("10");
    });

    it("formats negative values", () => {
      expect(formatNumber(-1000)).toBe("-1,000");
      expect(formatNumber(-9999)).toBe("-9,999");
    });

    it("formats very large values", () => {
      expect(formatNumber(1_000_000_000)).toBe("1,000,000,000");
    });
  });

  describe("fractional mode (isFractional = true)", () => {
    describe("values with absolute value less than 10", () => {
      it("formats zero with 2 decimal places", () => {
        expect(formatNumber(0, true)).toBe("0.00");
      });

      it("formats values less than 1 with 2 decimal places", () => {
        expect(formatNumber(0.5, true)).toBe("0.50");
        expect(formatNumber(0.1, true)).toBe("0.10");
        expect(formatNumber(0.99, true)).toBe("0.99");
      });

      it("formats values just below 10 with 2 decimal places", () => {
        expect(formatNumber(9.5, true)).toBe("9.50");
        expect(formatNumber(9.99, true)).toBe("9.99");
      });

      it("formats negative values less than 10 in absolute value with 2 decimal places", () => {
        expect(formatNumber(-1, true)).toBe("-1.00");
        expect(formatNumber(-9.5, true)).toBe("-9.50");
      });
    });

    describe("values with absolute value 10 or greater", () => {
      it("formats value 10 as rounded whole number", () => {
        expect(formatNumber(10, true)).toBe("10");
      });

      it("formats larger values as rounded whole numbers with comma separators", () => {
        expect(formatNumber(1234, true)).toBe("1,234");
        expect(formatNumber(10_000, true)).toBe("10,000");
        expect(formatNumber(1_000_000, true)).toBe("1,000,000");
      });

      it("rounds fractional values at or above 10 to nearest whole number", () => {
        expect(formatNumber(10.4, true)).toBe("10");
        expect(formatNumber(10.5, true)).toBe("11");
        expect(formatNumber(99.9, true)).toBe("100");
      });

      it("formats negative values at or above 10 in absolute value as rounded whole numbers", () => {
        expect(formatNumber(-10, true)).toBe("-10");
        expect(formatNumber(-1000, true)).toBe("-1,000");
      });
    });

    describe("boundary at 10", () => {
      it("9.99 uses 2 decimal places (below threshold)", () => {
        expect(formatNumber(9.99, true)).toBe("9.99");
      });

      it("10.00 uses whole number (at threshold)", () => {
        expect(formatNumber(10.0, true)).toBe("10");
      });
    });

    describe("very large fractional values", () => {
      it("formats billion-scale fractional values as rounded integers", () => {
        expect(formatNumber(1_500_000_000.75, true)).toBe("1,500,000,001");
      });
    });
  });
});

describe("formatCost", () => {
  describe("defined values", () => {
    it("formats zero cost", () => {
      expect(formatCost(0)).toBe("$0.00");
    });

    it("formats a simple cost with 2 decimal places", () => {
      expect(formatCost(1.5)).toBe("$1.50");
      expect(formatCost(9.99)).toBe("$9.99");
    });

    it("formats large costs with comma separators", () => {
      expect(formatCost(1000)).toBe("$1,000.00");
      expect(formatCost(1_000_000)).toBe("$1,000,000.00");
    });

    it("formats fractional cent values rounded to 2 decimal places", () => {
      expect(formatCost(0.001)).toBe("$0.00");
      expect(formatCost(0.005)).toBe("$0.01");
      expect(formatCost(0.994)).toBe("$0.99");
      expect(formatCost(0.995)).toBe("$1.00");
    });

    it("formats values less than 1", () => {
      expect(formatCost(0.5)).toBe("$0.50");
      expect(formatCost(0.1)).toBe("$0.10");
    });

    it("formats negative costs", () => {
      expect(formatCost(-1)).toBe("$-1.00");
      expect(formatCost(-1000)).toBe("$-1,000.00");
    });

    it("formats very large costs", () => {
      expect(formatCost(1_000_000_000)).toBe("$1,000,000,000.00");
    });
  });

  describe("undefined value", () => {
    it("treats undefined as 0 and returns $0.00", () => {
      expect(formatCost(undefined)).toBe("$0.00");
    });
  });
});

describe("formatCostPrecise", () => {
  it("matches formatCost for a cent or more (no extra precision)", () => {
    expect(formatCostPrecise(0)).toBe("$0.00");
    expect(formatCostPrecise(0.01)).toBe("$0.01");
    expect(formatCostPrecise(1.5)).toBe("$1.50");
    expect(formatCostPrecise(1234.56)).toBe("$1,234.56");
  });

  it("treats exact zero and undefined as $0.00 (no false precision)", () => {
    expect(formatCostPrecise(0)).toBe("$0.00");
    expect(formatCostPrecise(undefined)).toBe("$0.00");
  });

  it("exposes a NONZERO figure for a sub-cent value instead of lying as $0.00", () => {
    expect(formatCostPrecise(0.003)).toBe("$0.003");
    expect(formatCostPrecise(0.0037)).toBe("$0.0037");
    expect(formatCostPrecise(0.009)).toBe("$0.009");
  });

  it("caps at 4 decimals for a truly negligible slice (rounds, still faithful)", () => {
    expect(formatCostPrecise(0.000_05)).toBe("$0.0001");
  });

  it("keeps the sign for a sub-cent negative", () => {
    expect(formatCostPrecise(-0.003)).toBe("$-0.003");
  });
});

describe("formatCurrencyWhole", () => {
  it("rounds a large aggregate spend to whole dollars, keeping the separator", () => {
    expect(formatCurrencyWhole(9060.84)).toBe("$9,061");
  });

  it("rounds up on a >= .5 fractional part", () => {
    expect(formatCurrencyWhole(1234.84)).toBe("$1,235");
    expect(formatCurrencyWhole(1234.5)).toBe("$1,235");
    expect(formatCurrencyWhole(0.5)).toBe("$1");
  });

  it("rounds down on a < .5 fractional part", () => {
    expect(formatCurrencyWhole(1234.49)).toBe("$1,234");
    expect(formatCurrencyWhole(9060.4)).toBe("$9,060");
  });

  it("never shows cents", () => {
    expect(formatCurrencyWhole(42)).toBe("$42");
    expect(formatCurrencyWhole(1_000_000)).toBe("$1,000,000");
  });

  it("treats undefined as 0", () => {
    expect(formatCurrencyWhole(undefined)).toBe("$0");
  });

  it("formats zero", () => {
    expect(formatCurrencyWhole(0)).toBe("$0");
  });

  describe("sub-dollar guard (nonzero totals that would round to $0)", () => {
    it("shows full cents instead of $0 for a nonzero total below the round boundary", () => {
      expect(formatCurrencyWhole(0.12)).toBe("$0.12");
      expect(formatCurrencyWhole(0.01)).toBe("$0.01");
      expect(formatCurrencyWhole(0.49)).toBe("$0.49");
    });

    it("still rounds to whole dollars at and above the $0.50 boundary", () => {
      expect(formatCurrencyWhole(0.5)).toBe("$1");
      expect(formatCurrencyWhole(0.99)).toBe("$1");
    });

    it("keeps exact zero as $0 (no cents, no marker)", () => {
      expect(formatCurrencyWhole(0)).toBe("$0");
      expect(formatCurrencyWhole(undefined)).toBe("$0");
    });

    it("shows a real sub-cent total as a nonzero figure, never $0.00", () => {
      expect(formatCurrencyWhole(0.004)).toBe("$0.004");
      expect(formatCurrencyWhole(0.004)).not.toBe("$0.00");
      expect(formatCurrencyWhole(0.0012)).toBe("$0.0012");
    });

    it("is unchanged between one cent and the round boundary", () => {
      expect(formatCurrencyWhole(0.01)).toBe("$0.01");
      expect(formatCurrencyWhole(0.005)).toBe("$0.005");
      expect(formatCurrencyWhole(0.49)).toBe("$0.49");
    });

    it("states a bound rather than a fabricated zero below the precision floor", () => {
      expect(formatCurrencyWhole(0.000_01)).toBe(WHOLE_CURRENCY_BELOW_FLOOR);
      expect(formatCurrencyWhole(0.000_01)).not.toBe("$0.00");
      expect(formatCurrencyWhole(0.000_000_1)).toBe(WHOLE_CURRENCY_BELOW_FLOOR);
    });

    it("bounds at the tile's own precision, not the 4dp formatter's floor", () => {
      expect(formatCurrencyWhole(0.000_01)).toBe("< $0.01");
      expect(formatCurrencyWhole(0.000_01)).not.toBe(PRECISE_COST_BELOW_FLOOR);
      expect(WHOLE_CURRENCY_BELOW_FLOOR).toBe("< $0.01");
    });

    it("mirrors the bound for a sub-floor credit rather than borrowing the positive form", () => {
      expect(formatCurrencyWhole(-0.000_01)).toBe(
        WHOLE_CURRENCY_ABOVE_NEGATIVE_FLOOR
      );
      expect(WHOLE_CURRENCY_ABOVE_NEGATIVE_FLOOR).toBe("> -$0.01");
    });

    it("keeps a true zero visually distinct from a rounded-down nonzero", () => {
      expect(formatCurrencyWhole(0)).toBe("$0");
      expect(formatCurrencyWhole(0)).not.toBe(WHOLE_CURRENCY_BELOW_FLOOR);
      expect(formatCurrencyWhole(0.000_01)).not.toBe(
        formatCurrencyWhole(0) as string
      );
    });
  });
});

describe("formatCostPrecise sub-floor bound (ISS-4919)", () => {
  it("renders every representable sub-cent figure exactly as before", () => {
    expect(formatCostPrecise(0.0037)).toBe("$0.0037");
    expect(formatCostPrecise(0.0001)).toBe("$0.0001");
  });

  it("switches to the bound only once 4dp rounding lands on zero", () => {
    expect(formatCostPrecise(0.000_05)).toBe("$0.0001");
    expect(formatCostPrecise(0.000_049)).toBe(PRECISE_COST_BELOW_FLOOR);
    expect(formatCostPrecise(0.000_000_5)).toBe(PRECISE_COST_BELOW_FLOOR);
  });

  it("mirrors the bound's direction for a negative magnitude", () => {
    expect(formatCostPrecise(-0.000_01)).toBe(
      PRECISE_COST_ABOVE_NEGATIVE_FLOOR
    );
  });

  it("follows the LOC/$ column's existing less-than convention, not a new one", () => {
    expect(PRECISE_COST_BELOW_FLOOR.startsWith("< ")).toBe(true);
    expect(formatLocPerDollarColumn(0.001).startsWith("< ")).toBe(true);
  });
});

describe("formatCompact", () => {
  describe("sub-thousand values", () => {
    it("returns zero as '0'", () => {
      expect(formatCompact(0)).toBe("0");
    });

    it("returns small values as rounded integers", () => {
      expect(formatCompact(42)).toBe("42");
      expect(formatCompact(999)).toBe("999");
    });

    it("rounds fractional sub-thousand values", () => {
      expect(formatCompact(42.7)).toBe("43");
    });
  });

  describe("kilo tier (1k–999k)", () => {
    it("formats exactly 1000 as '1k' (trailing .0 stripped)", () => {
      expect(formatCompact(1000)).toBe("1k");
    });

    it("formats values with fractional part", () => {
      expect(formatCompact(1800)).toBe("1.8k");
      expect(formatCompact(1500)).toBe("1.5k");
    });

    it("strips trailing .0 for round values", () => {
      expect(formatCompact(2000)).toBe("2k");
      expect(formatCompact(10_000)).toBe("10k");
    });

    it("formats upper boundary", () => {
      expect(formatCompact(999_000)).toBe("999k");
    });
  });

  describe("mega tier (1M–999M)", () => {
    it("formats exactly 1_000_000 as '1M'", () => {
      expect(formatCompact(1_000_000)).toBe("1M");
    });

    it("formats values with fractional part", () => {
      expect(formatCompact(1_500_000)).toBe("1.5M");
    });

    it("strips trailing .0 for round values", () => {
      expect(formatCompact(2_000_000)).toBe("2M");
    });
  });

  describe("giga tier (1B+)", () => {
    it("formats exactly 1_000_000_000 as '1B'", () => {
      expect(formatCompact(1_000_000_000)).toBe("1B");
    });

    it("formats values with fractional part", () => {
      expect(formatCompact(24_100_000_000)).toBe("24.1B");
    });
  });

  describe("negative values", () => {
    it("formats negative kilo values", () => {
      expect(formatCompact(-1800)).toBe("-1.8k");
    });

    it("formats negative mega values", () => {
      expect(formatCompact(-2_000_000)).toBe("-2M");
    });

    it("formats negative sub-thousand values", () => {
      expect(formatCompact(-500)).toBe("-500");
    });
  });

  describe("tier-carry boundary (1dp rounding to 1000.0 carries up)", () => {
    it("carries kilo → mega instead of rendering '1000k'", () => {
      expect(formatCompact(999_950)).toBe("1M");
    });

    it("carries mega → giga instead of rendering '1000M'", () => {
      expect(formatCompact(999_950_000)).toBe("1B");
    });

    it("stays in kilo tier just below the carry threshold", () => {
      expect(formatCompact(999_940)).toBe("999.9k");
    });

    it("stays in mega tier just below the carry threshold", () => {
      expect(formatCompact(999_940_000)).toBe("999.9M");
    });

    it("carries a negative value up a tier", () => {
      expect(formatCompact(-999_950)).toBe("-1M");
    });
  });
});

describe("getDurationScaleMinutes", () => {
  describe("rounding up to the nearest minute", () => {
    it("rounds 5m 5s up to 6 (FEA-2029 example)", () => {
      expect(getDurationScaleMinutes(START, plus(5 * 60 + 5))).toBe(6);
    });

    it("rounds 75m 1s up to 76 (FEA-2029 example)", () => {
      expect(getDurationScaleMinutes(START, plus(75 * 60 + 1))).toBe(76);
    });

    it("rounds up when a single second spills past the minute", () => {
      expect(getDurationScaleMinutes(START, plus(61))).toBe(2);
    });
  });

  describe("exact whole-minute durations stay put", () => {
    it("keeps an exact 5m 0s at 5 (no extra minute)", () => {
      expect(getDurationScaleMinutes(START, plus(5 * 60))).toBe(5);
    });

    it("keeps an exact 1m at 1", () => {
      expect(getDurationScaleMinutes(START, plus(60))).toBe(1);
    });
  });

  describe("sub-minute and zero-length sessions", () => {
    it("gives a sub-minute session a 1-minute scale", () => {
      expect(getDurationScaleMinutes(START, plus(5))).toBe(1);
    });

    it("gives a zero-length session a 1-minute scale", () => {
      expect(getDurationScaleMinutes(START, START)).toBe(1);
    });

    it("clamps clock skew (end before start) to a 1-minute scale", () => {
      expect(getDurationScaleMinutes(START, plus(-120))).toBe(1);
    });
  });

  describe("Date instances", () => {
    it("accepts Date objects as well as ISO strings", () => {
      expect(
        getDurationScaleMinutes(
          new Date(START),
          new Date(Date.parse(START) + (5 * 60 + 5) * 1000)
        )
      ).toBe(6);
    });
  });

  describe("running sessions (null completedAt)", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("measures a still-running session against the current time", () => {
      vi.setSystemTime(new Date(Date.parse(START) + (10 * 60 + 30) * 1000));
      expect(getDurationScaleMinutes(START, null)).toBe(11);
    });
  });

  describe("missing or unparseable inputs", () => {
    it("returns 1 when startedAt is null", () => {
      expect(getDurationScaleMinutes(null, plus(600))).toBe(1);
    });

    it("returns 1 when startedAt is unparseable", () => {
      expect(getDurationScaleMinutes("not-a-date", plus(600))).toBe(1);
    });

    it("returns 1 when completedAt is unparseable", () => {
      expect(getDurationScaleMinutes(START, "not-a-date")).toBe(1);
    });
  });
});

describe("dateRangeToLookbackDays", () => {
  it("maps finite ranges to their day count", () => {
    expect(dateRangeToLookbackDays("7d")).toBe(7);
    expect(dateRangeToLookbackDays("30d")).toBe(30);
    expect(dateRangeToLookbackDays("90d")).toBe(90);
  });

  it("maps the all range to null (unbounded)", () => {
    expect(dateRangeToLookbackDays("all")).toBeNull();
  });
});

describe("getStableUtcDateWindowForRange", () => {
  it.each([
    ["7d", "2026-08-01T00:00:00.000Z"],
    ["30d", "2026-07-09T00:00:00.000Z"],
    ["90d", "2026-05-10T00:00:00.000Z"],
  ] as const)(
    "returns the inclusive %s UTC window ending with the current day",
    (range, startDate) => {
      const window = getStableUtcDateWindowForRange(
        range,
        new Date("2026-08-07T18:43:12.345Z")
      );

      expect(window).toEqual({
        startDate,
        endDate: "2026-08-07T23:59:59.999Z",
      });
      expect(
        Date.parse(window.endDate ?? "") -
          Date.parse(window.startDate ?? "") +
          1
      ).toBe(dateRangeToLookbackDays(range)! * 24 * 60 * 60 * 1000);
    }
  );

  it("includes activity from the in-progress UTC day", () => {
    const now = new Date("2026-08-10T16:25:26.000Z");
    const window = getStableUtcDateWindowForRange("7d", now);

    expect(Date.parse(window.endDate ?? "")).toBeGreaterThanOrEqual(
      now.getTime()
    );
    expect(Date.parse(window.startDate ?? "")).toBeLessThanOrEqual(
      Date.parse("2026-08-10T00:00:00.000Z")
    );
  });

  it("keeps same-range values stable throughout one UTC day", () => {
    expect(
      getStableUtcDateWindowForRange(
        "30d",
        new Date("2026-08-07T00:00:00.000Z")
      )
    ).toEqual(
      getStableUtcDateWindowForRange(
        "30d",
        new Date("2026-08-07T23:59:59.999Z")
      )
    );
  });

  it("advances the window at the next UTC day", () => {
    const before = getStableUtcDateWindowForRange(
      "7d",
      new Date("2026-08-07T23:59:59.999Z")
    );
    const after = getStableUtcDateWindowForRange(
      "7d",
      new Date("2026-08-08T00:00:00.000Z")
    );

    expect(
      Date.parse(after.startDate ?? "") - Date.parse(before.startDate ?? "")
    ).toBe(24 * 60 * 60 * 1000);
    expect(
      Date.parse(after.endDate ?? "") - Date.parse(before.endDate ?? "")
    ).toBe(24 * 60 * 60 * 1000);
  });

  it("keeps All unbounded and leaves the rolling helper instant-relative", () => {
    expect(getStableUtcDateWindowForRange("all")).toEqual({});
    expect(
      getStartDateForRange("7d", new Date("2026-08-07T18:43:12.345Z"))
    ).toBe("2026-07-31T18:43:12.345Z");
  });
});

describe("formatLocPerDollar (ISS-4667)", () => {
  it("renders a small non-zero efficiency without flooring to 0.00", () => {
    expect(formatLocPerDollar(4004 / 4574.72)).toBe("0.88");
  });

  it("keeps sub-0.01 values readable with significant-digit precision", () => {
    expect(formatLocPerDollar(0.0088)).toBe("0.0088");
    expect(formatLocPerDollar(0.001)).toBe("0.001");
    expect(formatLocPerDollar(0.0088)).not.toBe("0.00");
  });

  it("renders the distinct n/a placeholder when the metric is unavailable", () => {
    expect(formatLocPerDollar(null)).toBe(KPI_NO_VALUE);
    expect(formatLocPerDollar(undefined)).toBe(KPI_NO_VALUE);
    expect(formatLocPerDollar(Number.NaN)).toBe(KPI_NO_VALUE);
    expect(formatLocPerDollar(Number.POSITIVE_INFINITY)).toBe(KPI_NO_VALUE);
  });

  it("renders a genuine zero as 0.00, distinct from the n/a placeholder", () => {
    expect(formatLocPerDollar(0)).toBe("0.00");
  });

  it("uses whole numbers at or above 10 and 2dp below it", () => {
    expect(formatLocPerDollar(5.5)).toBe("5.50");
    expect(formatLocPerDollar(1234.6)).toBe("1,235");
  });
});

describe("formatTokensPerLoc (ISS-8184)", () => {
  it("keeps two decimals under 10, where the compact format rounded to a whole", () => {
    expect(formatTokensPerLoc(0.4)).toBe("0.40");
    expect(formatTokensPerLoc(0.5)).toBe("0.50");
    expect(formatTokensPerLoc(5.5)).toBe("5.50");
  });

  it("keeps significant digits below the two-decimal floor", () => {
    expect(formatTokensPerLoc(0.0088)).toBe("0.0088");
    expect(formatTokensPerLoc(0.0088)).not.toBe("0.00");
  });

  it("rounds to whole tokens at or above 10", () => {
    expect(formatTokensPerLoc(1234.6)).toBe("1,235");
  });

  it("renders a measured zero as a number and an absent one as the dash", () => {
    expect(formatTokensPerLoc(0)).toBe("0.00");
    expect(formatTokensPerLoc(null)).toBe(KPI_NO_VALUE);
    expect(formatTokensPerLoc(undefined)).toBe(KPI_NO_VALUE);
    expect(formatTokensPerLoc(Number.NaN)).toBe(KPI_NO_VALUE);
  });
});

describe("formatLocPerDollarColumn (ISS-4866)", () => {
  it("commits to one precision so a sorted column can be scanned", () => {
    expect(formatLocPerDollarColumn(0.88)).toBe("0.88");
    expect(formatLocPerDollarColumn(12)).toBe("12.00");
    expect(formatLocPerDollarColumn(5.5)).toBe("5.50");
    expect(formatLocPerDollarColumn(1234.6)).toBe("1,234.60");
  });

  it("marks a real sub-threshold value instead of flooring it to a false 0.00", () => {
    expect(formatLocPerDollarColumn(0.0088)).toBe("< 0.01");
    expect(formatLocPerDollarColumn(0.001)).toBe("< 0.01");
    expect(formatLocPerDollarColumn(0.0088)).not.toBe("0.00");
  });

  it("keeps a TRUE zero distinct from a sub-threshold value and from unavailable", () => {
    expect(formatLocPerDollarColumn(0)).toBe("0.00");
    expect(formatLocPerDollarColumn(null)).toBe(KPI_NO_VALUE);
    expect(formatLocPerDollarColumn(undefined)).toBe(KPI_NO_VALUE);
    expect(formatLocPerDollarColumn(Number.NaN)).toBe(KPI_NO_VALUE);
    expect(formatLocPerDollarColumn(Number.POSITIVE_INFINITY)).toBe(
      KPI_NO_VALUE
    );
  });

  it("leaves the single-value KPI formatter adaptive", () => {
    expect(formatLocPerDollar(0.0088)).toBe("0.0088");
    expect(formatLocPerDollar(12)).toBe("12");
  });
});

describe("formatCostPrecise / formatTraceCostPrecise lockstep (ISS-4919)", () => {
  const SAMPLES = [
    0, 0.000_000_1, 0.000_01, 0.000_049, 0.000_05, 0.0001, 0.0012, 0.004, 0.005,
    0.0099, 0.01, 0.12, 0.42, 1, 9.99, 999.99, -0.000_01, -0.004, -0.42, -12.5,
  ];

  it.each(SAMPLES)("agrees on %p across the layer boundary", (value) => {
    expect(formatTraceCostPrecise(value)).toBe(formatCostPrecise(value));
  });

  it("records the one PRE-EXISTING divergence: thousands grouping", () => {
    expect(formatTraceCostPrecise(1234.56)).toBe("$1234.56");
    expect(formatCostPrecise(1234.56)).toBe("$1,234.56");
  });

  it("never lets a nonzero cost render as an exact zero on either side", () => {
    for (const value of [0.000_000_1, 0.000_01, 0.000_049]) {
      expect(formatTraceCostPrecise(value)).not.toBe("$0.00");
      expect(formatCostPrecise(value)).not.toBe("$0.00");
      expect(formatTraceCostForDisplay(value)).not.toBe("$0.00");
    }
    expect(formatTraceCostPrecise(0)).toBe("$0.00");
    expect(formatTraceCostForDisplay(null)).toBeNull();
  });
});
