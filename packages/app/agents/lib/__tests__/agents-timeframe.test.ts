import { describe, expect, it } from "vitest";
import { DateRange } from "../../../shared/lib/format-utils";
import {
  getAgentsPrecedingRangeIso,
  getAgentsRangeStartIso,
} from "../agents-timeframe";

const NOW = new Date("2026-07-14T00:00:00.000Z");

describe("getAgentsRangeStartIso", () => {
  it("returns undefined for the 'all' window", () => {
    expect(getAgentsRangeStartIso(DateRange.AllTime, NOW)).toBeUndefined();
  });

  it("returns the correct lower bound for 7/30/60/90 day windows", () => {
    expect(getAgentsRangeStartIso(DateRange.Last7Days, NOW)).toBe(
      "2026-07-07T00:00:00.000Z"
    );
    expect(getAgentsRangeStartIso(DateRange.Last30Days, NOW)).toBe(
      "2026-06-14T00:00:00.000Z"
    );
    expect(getAgentsRangeStartIso(DateRange.Last60Days, NOW)).toBe(
      "2026-05-15T00:00:00.000Z"
    );
    expect(getAgentsRangeStartIso(DateRange.Last90Days, NOW)).toBe(
      "2026-04-15T00:00:00.000Z"
    );
  });
});

describe("getAgentsPrecedingRangeIso", () => {
  it("returns undefined for the 'all' window (no finite prior period)", () => {
    expect(getAgentsPrecedingRangeIso(DateRange.AllTime, NOW)).toBeUndefined();
  });

  it("returns a same-duration window whose end == the current window's start", () => {
    const prev = getAgentsPrecedingRangeIso(DateRange.Last30Days, NOW);
    expect(prev).toEqual({
      prevStart: "2026-05-15T00:00:00.000Z",
      prevEnd: "2026-06-14T00:00:00.000Z",
    });
    expect(prev?.prevEnd).toBe(
      getAgentsRangeStartIso(DateRange.Last30Days, NOW)
    );
  });

  it("shifts a 90-day window back by a full 90 days", () => {
    const expectedPrevStart = (() => {
      const d = new Date(NOW);
      d.setDate(d.getDate() - 180);
      return d.toISOString();
    })();
    expect(getAgentsPrecedingRangeIso(DateRange.Last90Days, NOW)).toEqual({
      prevStart: expectedPrevStart,
      prevEnd: getAgentsRangeStartIso(DateRange.Last90Days, NOW),
    });
  });
});

describe("getAgentsPrecedingRangeIso for the shared 7-day preset", () => {
  it("returns the 7-day window ending where the current one starts", () => {
    expect(getAgentsPrecedingRangeIso(DateRange.Last7Days, NOW)).toEqual({
      prevStart: "2026-06-30T00:00:00.000Z",
      prevEnd: "2026-07-07T00:00:00.000Z",
    });
  });
});
