import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatUtcDate,
  formatUtcDateForInput,
  formatUtcDateRange,
  formatUtcDateTime,
  parseDateUtc,
} from "../date-utils";

const originalTimeZone = process.env.TZ;
afterEach(() => {
  restoreTimeZone(originalTimeZone);
  vi.restoreAllMocks();
});

describe("explicit UTC presentation", () => {
  it("normalizes Intl range whitespace across server and browser runtimes", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "formatRange").mockReturnValue(
      "Oct 23, 2026, 08:00\u2009–\u202f18:00\u00a0UTC"
    );
    expect(
      formatUtcDateRange(
        new Date("2026-10-23T08:00:00Z"),
        new Date("2026-10-23T18:00:00Z"),
        { includeTime: true }
      )
    ).toBe("Oct 23, 2026, 08:00 – 18:00 UTC");
  });
  it("keeps source dates and seconds stable across viewer timezones", () => {
    for (const timeZone of ["Pacific/Honolulu", "Asia/Tokyo"]) {
      process.env.TZ = timeZone;
      expect(formatUtcDate("2026-01-01")).toBe("Jan 1, 2026");
      expect(formatUtcDateTime("2026-01-01T01:30:45.123Z")).toBe(
        "Jan 1, 2026, 01:30:45 UTC"
      );
    }
  });

  it("does not invent a time when the source records only a date", () => {
    expect(formatUtcDateTime("2026-07-01")).toBe("Jul 1, 2026");
  });

  it("makes a readable UTC calendar range without machine timestamps", () => {
    const label = formatUtcDateRange(
      new Date("2026-09-23T18:00:00Z"),
      new Date("2026-10-23T18:00:00Z")
    );
    expect(label).toContain("Sep 23");
    expect(label).toContain("Oct 23, 2026");
    expect(label).not.toContain("T18:");
  });
});

describe("calendar-day date input values", () => {
  it("reads a UTC-midnight date as its own calendar day on both sides of UTC", () => {
    for (const timeZone of ["America/Chicago", "Asia/Tokyo"]) {
      process.env.TZ = timeZone;
      expect(formatUtcDateForInput(new Date("2026-12-10T00:00:00.000Z"))).toBe(
        "2026-12-10"
      );
      expect(formatUtcDateForInput("2026-12-10")).toBe("2026-12-10");
    }
  });

  it("reads a local-midnight date written east or west of UTC as its intended day (ISS-15214)", () => {
    for (const timeZone of ["America/Chicago", "Asia/Tokyo"]) {
      process.env.TZ = timeZone;
      for (const stored of LOCAL_MIDNIGHTS_OF_DECEMBER_10) {
        expect(formatUtcDateForInput(new Date(stored))).toBe("2026-12-10");
        expect(formatUtcDateForInput(stored)).toBe("2026-12-10");
      }
    }
  });

  it("writes a picked calendar day as UTC midnight on both sides of UTC", () => {
    for (const timeZone of ["America/Chicago", "Asia/Tokyo"]) {
      process.env.TZ = timeZone;
      expect(parseDateUtc("2026-12-10").toISOString()).toBe(
        "2026-12-10T00:00:00.000Z"
      );
    }
  });
});

const LOCAL_MIDNIGHTS_OF_DECEMBER_10 = [
  "2026-12-10T00:00:00.000Z",
  "2026-12-10T06:00:00.000Z",
  "2026-12-09T23:00:00.000Z",
  "2026-12-09T15:00:00.000Z",
  "2026-12-09T11:00:00.000Z",
] as const;
