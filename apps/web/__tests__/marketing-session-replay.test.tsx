// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  postHogConfigured: true,
  startSessionRecording: vi.fn(),
  stopSessionRecording: vi.fn(),
  setConfig: vi.fn(),
}));

const posthog = vi.hoisted(() => ({
  startSessionRecording: () => mocks.startSessionRecording(),
  stopSessionRecording: () => mocks.stopSessionRecording(),
  set_config: (config: unknown) => mocks.setConfig(config),
}));

vi.mock("@repo/analytics/client", () => ({
  get postHogFeatureFlagsEnabled() {
    return mocks.postHogConfigured;
  },
  useAnalytics: () => posthog,
}));

const { MarketingSessionReplay } = await import(
  "@/components/marketing-session-replay"
);

beforeEach(() => {
  mocks.postHogConfigured = true;
  mocks.startSessionRecording.mockReset();
  mocks.stopSessionRecording.mockReset();
  mocks.setConfig.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("marketing session replay (ISS-12558)", () => {
  test("starts for every visitor when PostHog is configured", () => {
    render(<MarketingSessionReplay />);

    expect(mocks.startSessionRecording).toHaveBeenCalledTimes(1);
    expect(mocks.setConfig).toHaveBeenCalledWith({ capture_dead_clicks: true });
  });

  test("never starts when PostHog is unconfigured", () => {
    mocks.postHogConfigured = false;

    render(<MarketingSessionReplay />);

    expect(mocks.startSessionRecording).not.toHaveBeenCalled();
    expect(mocks.setConfig).not.toHaveBeenCalled();
  });

  test("starts once across rerenders and stops on unmount", () => {
    const { rerender, unmount } = render(<MarketingSessionReplay />);

    rerender(<MarketingSessionReplay />);
    expect(mocks.startSessionRecording).toHaveBeenCalledTimes(1);

    unmount();
    expect(mocks.stopSessionRecording).toHaveBeenCalledTimes(1);
    expect(mocks.setConfig).toHaveBeenLastCalledWith({
      capture_dead_clicks: false,
    });
  });
});
