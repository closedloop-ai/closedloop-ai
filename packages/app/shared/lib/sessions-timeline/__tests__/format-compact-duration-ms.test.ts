import { describe, expect, it } from "vitest";
import { formatCompactDurationMs } from "../format-compact-duration-ms";

describe("formatCompactDurationMs", () => {
  it("delegates sub-minute values, which are already legible", () => {
    expect(formatCompactDurationMs(null)).toBe("—");
    expect(formatCompactDurationMs(0)).toBe("0ms");
    expect(formatCompactDurationMs(999)).toBe("999ms");
    expect(formatCompactDurationMs(1000)).toBe("1.0s");
    expect(formatCompactDurationMs(59_000)).toBe("59.0s");
  });

  it("withholds impossible values crossing runtime boundaries", () => {
    expect(formatCompactDurationMs(-1)).toBe("—");
    expect(formatCompactDurationMs(Number.NaN)).toBe("—");
    expect(formatCompactDurationMs(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("drops a zero-valued trailing component instead of printing '0s'", () => {
    expect(formatCompactDurationMs(60_000)).toBe("1m");
    expect(formatCompactDurationMs(3_600_000)).toBe("1h");
    expect(formatCompactDurationMs(86_400_000)).toBe("1d");
  });

  it("keeps a non-zero trailing component", () => {
    expect(formatCompactDurationMs(90_000)).toBe("1m 30s");
    expect(formatCompactDurationMs(3_661_000)).toBe("1h 1m");
    expect(formatCompactDurationMs(333_601_000)).toBe("3d 20h");
  });

  it("changes unit exactly at the hour and day breaks", () => {
    expect(formatCompactDurationMs(3_599_000)).toBe("59m 59s");
    expect(formatCompactDurationMs(3_600_000)).toBe("1h");
    expect(formatCompactDurationMs(86_340_000)).toBe("23h 59m");
    expect(formatCompactDurationMs(86_400_000)).toBe("1d");
  });

  it("renders the reported production durations legibly", () => {
    expect(formatCompactDurationMs(190_800_000)).toBe("2d 5h");
    expect(formatCompactDurationMs(555_546_000)).toBe("6d 10h");
    expect(formatCompactDurationMs(7_200_000)).toBe("2h");
  });

  it("carries a rounded-up remainder into the next unit, never printing a 60", () => {
    expect(formatCompactDurationMs(119_500)).toBe("2m");
    expect(formatCompactDurationMs(3_599_600)).toBe("1h");
  });
});
