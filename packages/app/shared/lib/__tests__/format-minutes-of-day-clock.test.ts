import { describe, expect, it } from "vitest";
import { formatMinutesOfDayClock } from "../date-utils";

describe("formatMinutesOfDayClock", () => {
  it("formats minutes past midnight as a 12-hour clock", () => {
    expect(formatMinutesOfDayClock(0)).toBe("12:00 AM");
    expect(formatMinutesOfDayClock(9 * 60 + 5)).toBe("9:05 AM");
    expect(formatMinutesOfDayClock(11 * 60 + 59)).toBe("11:59 AM");
    expect(formatMinutesOfDayClock(12 * 60)).toBe("12:00 PM");
    expect(formatMinutesOfDayClock(23 * 60 + 59)).toBe("11:59 PM");
  });

  it("floors fractional minutes and wraps across days in both directions", () => {
    expect(formatMinutesOfDayClock(9 * 60 + 5.9)).toBe("9:05 AM");
    expect(formatMinutesOfDayClock(1440 + 60)).toBe("1:00 AM");
    expect(formatMinutesOfDayClock(-30)).toBe("11:30 PM");
  });
});
