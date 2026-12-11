import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeatureFlagAdapter } from "../feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "../provider";
import {
  FEATURE_FLAG_RESOLUTION_DEADLINE_MS,
  useFeatureFlagGate,
} from "../use-feature-flag-enabled";

const FLAG = "some-flag";

function Probe() {
  const { enabled, isReady, isResolved } = useFeatureFlagGate(FLAG);
  return (
    <div
      data-enabled={enabled ? "true" : "false"}
      data-ready={isReady ? "true" : "false"}
      data-resolved={isResolved ? "true" : "false"}
      data-testid="probe"
    />
  );
}

function renderWithAdapter(adapter: FeatureFlagAdapter) {
  return render(
    <FeatureFlagAdapterProvider adapter={adapter}>
      <Probe />
    </FeatureFlagAdapterProvider>
  );
}

function readProbe() {
  const probe = screen.getByTestId("probe");
  return {
    enabled: probe.getAttribute("data-enabled"),
    ready: probe.getAttribute("data-ready"),
    resolved: probe.getAttribute("data-resolved"),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useFeatureFlagGate", () => {
  it("is NOT ready while an async adapter has not resolved the flag", () => {
    renderWithAdapter({
      useFeatureFlagEnabled: () => false,
      useFeatureFlagResolved: () => false,
    });

    expect(readProbe()).toEqual({
      enabled: "false",
      ready: "false",
      resolved: "false",
    });
  });

  it("is ready, and enabled, once the adapter resolves the flag on", () => {
    renderWithAdapter({
      useFeatureFlagEnabled: () => true,
      useFeatureFlagResolved: () => true,
    });

    expect(readProbe()).toEqual({
      enabled: "true",
      ready: "true",
      resolved: "true",
    });
  });

  it("is ready immediately for an adapter with no async resolution to report", () => {
    renderWithAdapter({ useFeatureFlagEnabled: () => false });

    expect(readProbe()).toEqual({
      enabled: "false",
      ready: "true",
      resolved: "true",
    });
  });

  it("proceeds on the closed default once the resolution deadline passes", () => {
    renderWithAdapter({
      useFeatureFlagEnabled: () => false,
      useFeatureFlagResolved: () => false,
    });

    expect(readProbe().ready).toBe("false");

    act(() => {
      vi.advanceTimersByTime(FEATURE_FLAG_RESOLUTION_DEADLINE_MS);
    });

    expect(readProbe()).toEqual({
      enabled: "false",
      ready: "true",
      resolved: "false",
    });
  });

  it("does not wait out the deadline when the flag resolves first", () => {
    renderWithAdapter({
      useFeatureFlagEnabled: () => true,
      useFeatureFlagResolved: () => true,
    });

    act(() => {
      vi.advanceTimersByTime(FEATURE_FLAG_RESOLUTION_DEADLINE_MS * 2);
    });

    expect(readProbe()).toEqual({
      enabled: "true",
      ready: "true",
      resolved: "true",
    });
  });
});
