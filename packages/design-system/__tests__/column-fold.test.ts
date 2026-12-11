import {
  fitGridTemplateToWholeColumns,
  measureWholeColumnFold,
  parseGridTrackMinWidthsPx,
  splitGridTracks,
} from "@closedloop-ai/design-system/lib/column-fold";
import { describe, expect, it } from "vitest";

const LEAD_AND_TWO = "minmax(300px, 1fr) 120px 180px";

describe("splitGridTracks", () => {
  it("keeps a minmax() whole rather than splitting on its inner comma", () => {
    expect(splitGridTracks(LEAD_AND_TWO)).toEqual([
      "minmax(300px, 1fr)",
      "120px",
      "180px",
    ]);
  });

  it("keeps calculated identity tracks whole beside utility and data tracks", () => {
    const calculated = "calc(280px + (16px + 8px) * 2)";
    const flexible = `minmax(${calculated}, 1fr)`;
    expect(
      splitGridTracks(`84px ${flexible} 120px ${calculated} 160px`)
    ).toEqual(["84px", flexible, "120px", calculated, "160px"]);
  });

  it("returns an empty list for an empty template", () => {
    expect(splitGridTracks("")).toEqual([]);
  });

  it("splits bare tokens on whitespace", () => {
    expect(splitGridTracks("1fr auto 40px")).toEqual(["1fr", "auto", "40px"]);
  });
});

describe("parseGridTrackMinWidthsPx", () => {
  it("reads a bare px track and a minmax px-minimum track", () => {
    expect(parseGridTrackMinWidthsPx(LEAD_AND_TWO)).toEqual([300, 120, 180]);
  });

  it("reads a fractional px length", () => {
    expect(parseGridTrackMinWidthsPx("104.5px 60px")).toEqual([104.5, 60]);
  });

  it("returns null for an empty template", () => {
    expect(parseGridTrackMinWidthsPx("")).toBeNull();
  });

  it.each([
    ["a bare fr track", "1fr 120px"],
    ["an auto track", "auto 120px"],
    ["a zero-minimum minmax", "minmax(0, 1fr) 120px"],
    ["a min() minimum", "minmax(min(100%, 28rem), 1fr) 120px"],
  ])("returns null for %s", (_label, template) => {
    expect(parseGridTrackMinWidthsPx(template)).toBeNull();
  });

  it("declines a minmax whose px length is the MAXIMUM, not the minimum", () => {
    expect(parseGridTrackMinWidthsPx("minmax(auto, 300px) 120px")).toBeNull();
  });

  it("declines a var() fallback that merely contains a px length", () => {
    expect(parseGridTrackMinWidthsPx("var(--lead, 300px) 120px")).toBeNull();
  });
});

describe("measureWholeColumnFold", () => {
  it("counts the tracks that fit whole and reports the leftover", () => {
    expect(measureWholeColumnFold([300, 120, 180], 500)).toEqual({
      fittedCount: 2,
      leftoverPx: 80,
    });
  });

  it("reports a zero leftover when the fold already lands on a boundary", () => {
    expect(measureWholeColumnFold([300, 120], 420)).toEqual({
      fittedCount: 2,
      leftoverPx: 0,
    });
  });

  it("fits nothing when not even the first track fits", () => {
    expect(measureWholeColumnFold([300, 120], 100)).toEqual({
      fittedCount: 0,
      leftoverPx: 100,
    });
  });

  it("fits every track when the container is wider than the grid", () => {
    expect(measureWholeColumnFold([300, 120], 1000)).toEqual({
      fittedCount: 2,
      leftoverPx: 580,
    });
  });
});

describe("fitGridTemplateToWholeColumns", () => {
  it("widens the leading track by the leftover so the fold lands on a boundary", () => {
    expect(fitGridTemplateToWholeColumns(LEAD_AND_TWO, 500)).toBe(
      "minmax(380px, 1fr) 120px 180px"
    );
  });

  it("rewrites a bare px leading track in place", () => {
    expect(fitGridTemplateToWholeColumns("300px 120px 180px", 500)).toBe(
      "380px 120px 180px"
    );
  });

  it("floors the widened lead rather than rounding it", () => {
    expect(fitGridTemplateToWholeColumns(LEAD_AND_TWO, 500.9)).toBe(
      "minmax(380px, 1fr) 120px 180px"
    );
  });

  it.each([
    ["a zero width", 0],
    ["a negative width", -10],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("returns the template byte-identical for %s", (_label, width) => {
    expect(fitGridTemplateToWholeColumns(LEAD_AND_TWO, width)).toBe(
      LEAD_AND_TWO
    );
  });

  it("returns the template unchanged when the grid already fits", () => {
    expect(fitGridTemplateToWholeColumns(LEAD_AND_TWO, 2000)).toBe(
      LEAD_AND_TWO
    );
  });

  it("returns the template unchanged when the fold already sits on a boundary", () => {
    expect(fitGridTemplateToWholeColumns(LEAD_AND_TWO, 420)).toBe(LEAD_AND_TWO);
  });

  it("returns the template unchanged when not even the leading track fits", () => {
    expect(fitGridTemplateToWholeColumns(LEAD_AND_TWO, 100)).toBe(LEAD_AND_TWO);
  });

  it("returns the template unchanged when a track is not measurable", () => {
    const unmeasurable = "minmax(0, 1fr) 120px 180px";

    expect(fitGridTemplateToWholeColumns(unmeasurable, 500)).toBe(unmeasurable);
  });

  it("returns a single-track template unchanged", () => {
    expect(fitGridTemplateToWholeColumns("300px", 100)).toBe("300px");
  });

  it("rewrites only the leading track's px length, never a later one", () => {
    const result = fitGridTemplateToWholeColumns(LEAD_AND_TWO, 500);

    expect(result.endsWith("120px 180px")).toBe(true);
  });
});

describe("fitGridTemplateToWholeColumns — the absorbing track", () => {
  const UTILITY_LEAD_AND_TWO = "36px 240px 190px 190px";
  const CONTAINER_PX = 500;

  it("grows the identity track, not the utility track, when told to", () => {
    expect(
      fitGridTemplateToWholeColumns(UTILITY_LEAD_AND_TWO, CONTAINER_PX, 1)
    ).toBe("36px 274px 190px 190px");
  });

  it("grows the utility track when index 0 is taken — the wrong answer for v2", () => {
    expect(
      fitGridTemplateToWholeColumns(UTILITY_LEAD_AND_TWO, CONTAINER_PX, 0)
    ).toBe("70px 240px 190px 190px");
  });

  it("defaults to the leading track, so every v1 caller is unchanged", () => {
    expect(
      fitGridTemplateToWholeColumns(UTILITY_LEAD_AND_TWO, CONTAINER_PX)
    ).toBe(
      fitGridTemplateToWholeColumns(UTILITY_LEAD_AND_TWO, CONTAINER_PX, 0)
    );
  });

  it.each([
    ["at the fold", 3],
    ["past the fold", 9],
    ["negative", -1],
    ["fractional", 1.5],
  ])(
    "returns the template unchanged for an absorbing track %s",
    (_label, index) => {
      expect(
        fitGridTemplateToWholeColumns(UTILITY_LEAD_AND_TWO, CONTAINER_PX, index)
      ).toBe(UTILITY_LEAD_AND_TWO);
    }
  );
});
