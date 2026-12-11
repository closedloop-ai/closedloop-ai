import { describe, expect, it } from "vitest";
import {
  canonicalizeTimeZone,
  isValidTimeZone,
  toLocalDateOnly,
} from "./date-only";

const LATE_NIGHT_UTC = new Date("2024-01-01T23:30:00.000Z");

describe("canonicalizeTimeZone", () => {
  it("passes IANA names through unchanged", () => {
    expect(canonicalizeTimeZone("America/New_York")).toBe("America/New_York");
    expect(canonicalizeTimeZone("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(canonicalizeTimeZone("UTC")).toBe("UTC");
    expect(canonicalizeTimeZone("Etc/GMT+5")).toBe("Etc/GMT+5");
  });

  it("rewrites positive offsets to the sign-inverted Etc/GMT zone", () => {
    expect(canonicalizeTimeZone("+01:00")).toBe("Etc/GMT-1");
    expect(canonicalizeTimeZone("+0100")).toBe("Etc/GMT-1");
    expect(canonicalizeTimeZone("+01")).toBe("Etc/GMT-1");
    expect(canonicalizeTimeZone("+14:00")).toBe("Etc/GMT-14");
  });

  it("rewrites negative offsets to the sign-inverted Etc/GMT zone", () => {
    expect(canonicalizeTimeZone("-05:00")).toBe("Etc/GMT+5");
    expect(canonicalizeTimeZone("-12:00")).toBe("Etc/GMT+12");
  });

  it("maps a zero offset to UTC", () => {
    expect(canonicalizeTimeZone("+00:00")).toBe("UTC");
    expect(canonicalizeTimeZone("-00:00")).toBe("UTC");
  });

  it("drops offsets that can't be a whole-hour Etc/GMT zone to fall back to UTC", () => {
    expect(canonicalizeTimeZone("+05:30")).toBeNull();
    expect(canonicalizeTimeZone("+13:45")).toBeNull();
    expect(canonicalizeTimeZone("+15:00")).toBeNull();
  });

  it("rejects invalid or unparseable identifiers", () => {
    expect(canonicalizeTimeZone("garbage")).toBeNull();
    expect(canonicalizeTimeZone("UTC+1")).toBeNull();
    expect(canonicalizeTimeZone("GMT+1")).toBeNull();
    expect(canonicalizeTimeZone("")).toBeNull();
  });

  it("is idempotent — canonicalizing its own output is a no-op", () => {
    for (const input of ["+01:00", "-05:00", "+00:00", "America/New_York"]) {
      const once = canonicalizeTimeZone(input);
      expect(once).not.toBeNull();
      expect(canonicalizeTimeZone(once as string)).toBe(once);
    }
  });

  it("produces an Etc/GMT zone that buckets to the same local day as the offset", () => {
    for (const offset of ["+01:00", "-05:00", "+14:00", "-12:00"]) {
      const canonical = canonicalizeTimeZone(offset);
      expect(canonical).not.toBeNull();
      expect(isValidTimeZone(canonical as string)).toBe(true);
      expect(toLocalDateOnly(LATE_NIGHT_UTC, canonical)).toBe(
        toLocalDateOnly(LATE_NIGHT_UTC, offset)
      );
    }
    expect(toLocalDateOnly(LATE_NIGHT_UTC, "+01:00")).toBe("2024-01-02");
    expect(toLocalDateOnly(LATE_NIGHT_UTC, "-05:00")).toBe("2024-01-01");
  });
});

describe("toLocalDateOnly (FEA-1459)", () => {
  it("formats date in UTC when timezone is null", () => {
    const date = new Date("2026-06-08T02:30:00.000Z");
    expect(toLocalDateOnly(date, null)).toBe("2026-06-08");
  });

  it("formats date in UTC when timezone is undefined", () => {
    const date = new Date("2026-06-08T02:30:00.000Z");
    expect(toLocalDateOnly(date, undefined)).toBe("2026-06-08");
  });

  it("shifts to previous calendar day for evening CDT session", () => {
    const date = new Date("2026-06-08T02:30:00.000Z");
    expect(toLocalDateOnly(date, "America/Chicago")).toBe("2026-06-07");
  });

  it("keeps same day when local time is still same calendar day", () => {
    const date = new Date("2026-06-08T15:00:00.000Z");
    expect(toLocalDateOnly(date, "America/Chicago")).toBe("2026-06-08");
  });

  it("handles positive-offset timezone (shifts forward)", () => {
    const date = new Date("2026-06-07T23:30:00.000Z");
    expect(toLocalDateOnly(date, "Asia/Tokyo")).toBe("2026-06-08");
  });

  it("falls back to UTC for invalid timezone", () => {
    const date = new Date("2026-06-08T02:30:00.000Z");
    expect(toLocalDateOnly(date, "Invalid/Timezone")).toBe("2026-06-08");
  });
});
