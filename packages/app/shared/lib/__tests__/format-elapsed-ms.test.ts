import { describe, expect, it } from "vitest";
import { formatDuration, formatElapsedMs } from "../format-utils";

describe("formatElapsedMs", () => {
  it("renders seconds, minutes with seconds, and hours with minutes", () => {
    expect(formatElapsedMs(0)).toBe("0s");
    expect(formatElapsedMs(42_000)).toBe("42s");
    expect(formatElapsedMs(5 * 60_000 + 3000)).toBe("5m 3s");
    expect(formatElapsedMs(3_718_003)).toBe("1h 1m");
  });

  it("truncates to whole seconds rather than rounding", () => {
    expect(formatElapsedMs(59_999)).toBe("59s");
    expect(formatElapsedMs(1_234_567 * 0.35)).toBe("7m 12s");
  });

  it("clamps a negative span to zero", () => {
    expect(formatElapsedMs(-5000)).toBe("0s");
  });

  it("is the body formatDuration renders between two instants", () => {
    const start = new Date("2026-11-05T10:00:00.000Z");
    for (const spanMs of [0, 42_000, 303_000, 3_718_003, -5000]) {
      expect(formatDuration(start, new Date(start.getTime() + spanMs))).toBe(
        formatElapsedMs(spanMs)
      );
    }
  });
});
