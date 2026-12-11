import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureClientEvent,
  setClientEventSink,
} from "@/lib/analytics/client-event-sink";
import { AppSurfaceAnalyticsProvider } from "@/lib/analytics/surface-analytics-adapter";

const mockCapture = vi.hoisted(() => vi.fn());

vi.mock("@repo/analytics/client", () => ({
  useAnalytics: () => ({
    capture: mockCapture,
    identify: vi.fn(),
    reset: vi.fn(),
  }),
}));

const EVENT = "health_check_fields_dropped_client";
const PROPERTIES = {
  droppedFieldCount: 1,
  droppedFieldSample: ["plugin-code.enableOutcome"],
};

describe("AppSurfaceAnalyticsProvider installs the client event sink", () => {
  beforeEach(() => {
    mockCapture.mockClear();
    setClientEventSink(undefined);
  });

  it("routes a non-React module's event to PostHog once mounted", () => {
    render(
      <AppSurfaceAnalyticsProvider>
        <span>child</span>
      </AppSurfaceAnalyticsProvider>
    );

    captureClientEvent(EVENT, PROPERTIES);

    expect(mockCapture).toHaveBeenCalledWith(EVENT, PROPERTIES);
  });

  it("uninstalls the sink on unmount, so a stale capture cannot fire", () => {
    const { unmount } = render(
      <AppSurfaceAnalyticsProvider>
        <span>child</span>
      </AppSurfaceAnalyticsProvider>
    );
    captureClientEvent(EVENT, PROPERTIES);
    expect(mockCapture).toHaveBeenCalledTimes(1);

    unmount();
    captureClientEvent(EVENT, PROPERTIES);

    expect(mockCapture).toHaveBeenCalledTimes(1);
  });
});
