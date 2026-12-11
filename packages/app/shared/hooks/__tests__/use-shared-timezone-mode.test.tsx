import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TimezoneMode } from "../../lib/date-window-timezone-mode";
import { useSharedTimezoneMode } from "../use-shared-timezone-mode";

vi.mock("../../feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGateOptional: () => {
    throw new Error("Retired timezone must not read PostHog");
  },
}));
afterEach(() => {
  localStorage.clear();
});
describe("retired timezone selection", () => {
  it.each([TimezoneMode.Local, TimezoneMode.Utc, "invalid"])(
    "uses UTC despite a stored %s preference",
    (mode) => {
      localStorage.setItem(
        "shared:timezone-mode:sessions:test",
        JSON.stringify(mode)
      );
      const { result } = renderHook(() =>
        useSharedTimezoneMode("sessions:test")
      );
      expect(result.current.timezoneMode).toBe(TimezoneMode.Utc);
      expect(result.current.setTimezoneMode).toBeUndefined();
      expect(result.current.isTimezoneModeReady).toBe(true);
    }
  );
});
