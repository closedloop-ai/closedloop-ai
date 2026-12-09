import { describe, expect, it } from "vitest";
import {
  hasRenderableSessionLimit,
  type SessionLimitsSnapshot,
} from "../src/shared/session-limits-channel.js";

const WINDOW = { utilization: 42, resetsAt: null };

const EMPTY: SessionLimitsSnapshot = {
  fiveHour: null,
  sevenDay: null,
  sevenDayOpus: null,
  sevenDaySonnet: null,
  extraUsage: null,
  fetchedAt: null,
};

describe("hasRenderableSessionLimit", () => {
  it("is false when every window is null and extra usage is absent", () => {
    expect(hasRenderableSessionLimit(EMPTY)).toBe(false);
  });

  it.each(["fiveHour", "sevenDay", "sevenDayOpus", "sevenDaySonnet"] as const)(
    "is true when only %s carries a window",
    (key) => {
      expect(hasRenderableSessionLimit({ ...EMPTY, [key]: WINDOW })).toBe(true);
    }
  );

  it("counts enabled extra usage only when its utilization is known", () => {
    const extraUsage = {
      isEnabled: true,
      monthlyLimitUsd: 100,
      usedCreditsUsd: 10,
      utilization: 10,
    };
    expect(hasRenderableSessionLimit({ ...EMPTY, extraUsage })).toBe(true);
    expect(
      hasRenderableSessionLimit({
        ...EMPTY,
        extraUsage: { ...extraUsage, utilization: 0 },
      })
    ).toBe(true);
    expect(
      hasRenderableSessionLimit({
        ...EMPTY,
        extraUsage: { ...extraUsage, utilization: null },
      })
    ).toBe(false);
    expect(
      hasRenderableSessionLimit({
        ...EMPTY,
        extraUsage: { ...extraUsage, isEnabled: false },
      })
    ).toBe(false);
  });
});
