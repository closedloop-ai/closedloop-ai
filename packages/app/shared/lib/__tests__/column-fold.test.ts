import {
  fitGridTemplateToWholeColumns,
  measureWholeColumnFold,
  parseGridTrackMinWidthsPx,
  splitGridTracks,
} from "@repo/design-system/lib/column-fold";
import { describe, expect, it } from "vitest";

const SESSIONS_TEMPLATE =
  "minmax(300px, 1fr) 180px 132px 100px 180px 180px 148px 120px 116px 124px 160px 104px 140px 120px";

function columnBoundariesPx(template: string): number[] {
  const widths = parseGridTrackMinWidthsPx(template) ?? [];
  const boundaries: number[] = [];
  let cumulative = 0;
  for (const width of widths) {
    cumulative += width;
    boundaries.push(cumulative);
  }
  return boundaries;
}

function hasStraddlingColumn(template: string, containerWidthPx: number) {
  const boundaries = columnBoundariesPx(template);
  const totalPx = boundaries.at(-1) ?? 0;
  if (totalPx <= containerWidthPx) {
    return false;
  }
  return !boundaries.includes(containerWidthPx);
}

describe("splitGridTracks", () => {
  it("keeps a minmax() function whole instead of splitting on its comma", () => {
    expect(splitGridTracks("minmax(300px, 1fr) 180px 52px")).toEqual([
      "minmax(300px, 1fr)",
      "180px",
      "52px",
    ]);
  });
});

describe("parseGridTrackMinWidthsPx", () => {
  it("reads each track at its px minimum, which is what an overflowing grid pins to", () => {
    expect(
      parseGridTrackMinWidthsPx("minmax(300px, 1fr) 180px minmax(140px, 0.5fr)")
    ).toEqual([300, 180, 140]);
  });

  it("refuses a template with a track that declares no px length", () => {
    expect(parseGridTrackMinWidthsPx("minmax(0, 1fr) 180px")).toBeNull();
    expect(parseGridTrackMinWidthsPx("1fr auto")).toBeNull();
    expect(parseGridTrackMinWidthsPx("")).toBeNull();
  });

  it("refuses a track whose px length is NOT its minimum", () => {
    expect(parseGridTrackMinWidthsPx("minmax(auto, 300px) 180px")).toBeNull();
    expect(
      parseGridTrackMinWidthsPx("minmax(min-content, 300px) 180px")
    ).toBeNull();
  });

  it("refuses a track that merely CONTAINS a px length", () => {
    expect(parseGridTrackMinWidthsPx("var(--lead, 300px) 180px")).toBeNull();
    expect(parseGridTrackMinWidthsPx("calc(300px+2rem) 180px")).toBeNull();
  });
});

describe("measureWholeColumnFold", () => {
  it("counts only the tracks that fit WHOLE and reports the leftover", () => {
    expect(measureWholeColumnFold([300, 180, 132, 100], 620)).toEqual({
      fittedCount: 3,
      leftoverPx: 8,
    });
  });

  it("reports zero fitted tracks when not even the first one fits", () => {
    expect(measureWholeColumnFold([300, 180], 250)).toEqual({
      fittedCount: 0,
      leftoverPx: 250,
    });
  });
});

describe("fitGridTemplateToWholeColumns", () => {
  it("moves the desktop fold off the middle of a track and onto a column boundary", () => {
    expect(hasStraddlingColumn(SESSIONS_TEMPLATE, 1108)).toBe(true);

    const fitted = fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, 1108);

    expect(hasStraddlingColumn(fitted, 1108)).toBe(false);
    expect(columnBoundariesPx(fitted)).toContain(1108);
  });

  it("absorbs the leftover into the leading track and leaves every data track untouched", () => {
    const fitted = fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, 1108);

    expect(fitted).toBe(
      "minmax(336px, 1fr) 180px 132px 100px 180px 180px 148px 120px 116px 124px 160px 104px 140px 120px"
    );
  });

  it("holds at any container width, not just the one the bug was reported at", () => {
    for (
      let containerWidthPx = 768;
      containerWidthPx <= 2000;
      containerWidthPx += 1
    ) {
      const fitted = fitGridTemplateToWholeColumns(
        SESSIONS_TEMPLATE,
        containerWidthPx
      );
      expect(hasStraddlingColumn(fitted, containerWidthPx)).toBe(false);
    }
  });

  it("never moves a column past the fold that was already whole before it", () => {
    const before = measureWholeColumnFold(
      parseGridTrackMinWidthsPx(SESSIONS_TEMPLATE) ?? [],
      1108
    );
    const after = measureWholeColumnFold(
      parseGridTrackMinWidthsPx(
        fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, 1108)
      ) ?? [],
      1108
    );
    expect(after.fittedCount).toBe(before.fittedCount);
    expect(after.leftoverPx).toBe(0);
  });

  it("rewrites a bare px leading track as well as a minmax() one", () => {
    expect(fitGridTemplateToWholeColumns("300px 180px 180px", 400)).toBe(
      "400px 180px 180px"
    );
  });

  it("leaves a table that fits its container byte-identical", () => {
    expect(fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, 4000)).toBe(
      SESSIONS_TEMPLATE
    );
  });

  it("leaves a fold that already lands on a boundary byte-identical", () => {
    expect(fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, 1072)).toBe(
      SESSIONS_TEMPLATE
    );
  });

  it("declines when not even the leading column fits, rather than pushing more off-screen", () => {
    expect(fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, 250)).toBe(
      SESSIONS_TEMPLATE
    );
  });

  it("declines a lead whose px length is its maximum, rather than rewriting that maximum", () => {
    const template = "minmax(auto, 300px) 180px 180px";
    expect(fitGridTemplateToWholeColumns(template, 500)).toBe(template);
  });

  it("declines a template it cannot measure instead of fitting it on a guess", () => {
    const unmeasurable = "minmax(0, 1fr) 180px 180px";
    expect(fitGridTemplateToWholeColumns(unmeasurable, 400)).toBe(unmeasurable);
  });

  it("declines a single-track template, which has no fold to move", () => {
    expect(fitGridTemplateToWholeColumns("300px", 200)).toBe("300px");
  });

  it("declines an unmeasured, zero, or non-finite container width", () => {
    expect(fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, 0)).toBe(
      SESSIONS_TEMPLATE
    );
    expect(fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, -1)).toBe(
      SESSIONS_TEMPLATE
    );
    expect(fitGridTemplateToWholeColumns(SESSIONS_TEMPLATE, Number.NaN)).toBe(
      SESSIONS_TEMPLATE
    );
  });

  it("rounds a fractional measurement to a whole pixel so the emitted template is stable", () => {
    expect(fitGridTemplateToWholeColumns("300px 180px 180px", 500.4)).toBe(
      "320px 180px 180px"
    );
  });

  it("floors the widened lead so a fractional container never clips the last fitted column", () => {
    const fitted = fitGridTemplateToWholeColumns("300px 180px 180px", 500.7);
    expect(fitted).toBe("320px 180px 180px");
    const fittedPrefixPx = (parseGridTrackMinWidthsPx(fitted) ?? [])
      .slice(0, 2)
      .reduce((total, width) => total + width, 0);
    expect(fittedPrefixPx).toBeLessThanOrEqual(500.7);
  });
});
