import { describe, expect, it } from "vitest";
import {
  DetailTabUnit,
  detailTabTruncationReadout,
} from "../detail-tab-truncation-readout";

const RE_ORDERING_CLAIM = /most recent|recently active|newest|latest|oldest/i;

const TRUE_SESSION_COUNT = 7247;
const RENDERED = 50;

describe("detailTabTruncationReadout — population, not page cap (ISS-5520)", () => {
  it("prints the true population when it far exceeds the server page cap", () => {
    expect(
      detailTabTruncationReadout({
        isTotalPartial: false,
        rendered: RENDERED,
        total: TRUE_SESSION_COUNT,
        unit: DetailTabUnit.Sessions,
      })
    ).toBe("Showing 50 of 7,247 sessions");
  });

  it("marks a floor total with '+' rather than stating it as the population", () => {
    expect(
      detailTabTruncationReadout({
        isTotalPartial: true,
        rendered: RENDERED,
        total: 813,
        unit: DetailTabUnit.Branches,
      })
    ).toBe("Showing 50 of 813+ branches");
  });

  it("says nothing when the population fits and nothing was truncated", () => {
    expect(
      detailTabTruncationReadout({
        isTotalPartial: false,
        rendered: 12,
        total: 12,
        unit: DetailTabUnit.Sessions,
      })
    ).toBeNull();
  });

  it("still discloses a floor equal to the rendered count", () => {
    expect(
      detailTabTruncationReadout({
        isTotalPartial: true,
        rendered: RENDERED,
        total: RENDERED,
        unit: DetailTabUnit.Sessions,
      })
    ).toBe("Showing 50 of 50+ sessions");
  });

  it("discloses that same floor for Branches, whose total is always one", () => {
    expect(
      detailTabTruncationReadout({
        isTotalPartial: true,
        rendered: RENDERED,
        total: RENDERED,
        unit: DetailTabUnit.Branches,
      })
    ).toBe("Showing 50 of 50+ branches");
  });

  it("uses the singular noun for a population of exactly one", () => {
    expect(
      detailTabTruncationReadout({
        isTotalPartial: false,
        rendered: 0,
        total: 1,
        unit: DetailTabUnit.Sessions,
      })
    ).toBe("Showing 0 of 1 session");
  });

  it("keeps the plural for a floor of one, which is not a count of one", () => {
    expect(
      detailTabTruncationReadout({
        isTotalPartial: true,
        rendered: 0,
        total: 1,
        unit: DetailTabUnit.Branches,
      })
    ).toBe("Showing 0 of 1+ branches");
  });

  it("claims no ordering, for any unit, in either regime", () => {
    for (const unit of Object.values(DetailTabUnit)) {
      for (const isTotalPartial of [true, false]) {
        const caption = detailTabTruncationReadout({
          isTotalPartial,
          rendered: RENDERED,
          total: TRUE_SESSION_COUNT,
          unit,
        });

        expect(caption).not.toBeNull();
        expect(caption).not.toMatch(RE_ORDERING_CLAIM);
      }
    }
  });
});
