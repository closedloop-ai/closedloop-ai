import { describe, expect, it } from "vitest";
import { isPgInstantMs, isPgInstantText } from "../list-instant";

describe("isPgInstantText", () => {
  it.each([
    ["an impossible calendar date", "2026-02-30T00:00:00.000Z"],
    ["February 29 outside a leap year", "2025-02-29"],
    ["year 0", "0000-01-01T00:00:00Z"],
    ["a zone displacement past 15:59", "2026-01-01T00:00:00+16:00"],
    ["a bare number", "1"],
    ["an expanded year", "+020000-01-01T00:00:00.000Z"],
  ])("refuses %s", (_, value) => {
    expect(Number.isFinite(Date.parse(value))).toBe(true);
    expect(isPgInstantText(value)).toBe(false);
  });

  it.each([
    "2026-02-28T23:59:59.999Z",
    "2024-02-29",
    "2026-01-01T00:00:00+15:59",
    "2026-01-01 05:30:00Z",
    "2026-01-01T10:00",
    "0001-01-01T00:00:00.000Z",
  ])("admits %s", (value) => {
    expect(isPgInstantText(value)).toBe(true);
  });
});

describe("isPgInstantMs", () => {
  const first = Date.parse("0001-01-01T00:00:00.000Z");
  const last = Date.parse("9999-12-31T23:59:59.999Z");

  it("admits years 1 through 9999", () => {
    expect(isPgInstantMs(first)).toBe(true);
    expect(isPgInstantMs(last)).toBe(true);
  });

  it.each([
    ["one past 9999", last + 1],
    ["one before year 1", first - 1],
    ["past the last valid Date", 8_640_000_000_000_001],
    ["not a number", Number.NaN],
  ])("refuses an instant %s", (_, ms) => {
    expect(isPgInstantMs(ms)).toBe(false);
  });
});
