import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/[orgSlug]/branches",
  viewStarted: vi.fn(),
}));

vi.mock("@datadog/browser-rum-nextjs", () => ({
  DatadogAppRouter: () => {
    state.viewStarted();
    return null;
  },
}));

vi.mock("@/lib/navigation/next-adapter", () => ({
  usePathValue: () => state.pathname,
}));

function loadTracker() {
  return import("@/lib/datadog-rum/route-view-tracker");
}

beforeEach(() => {
  state.pathname = "/[orgSlug]/branches";
  state.viewStarted.mockClear();
});

afterEach(() => {
  vi.resetModules();
});

describe("DatadogRouteViewTracker", () => {
  it("starts one view when the tracker remounts on an unchanged pathname", async () => {
    const { DatadogRouteViewTracker } = await loadTracker();

    const first = render(<DatadogRouteViewTracker />);
    expect(state.viewStarted).toHaveBeenCalledTimes(1);

    first.unmount();
    render(<DatadogRouteViewTracker />);

    expect(state.viewStarted).toHaveBeenCalledTimes(1);
  });

  it("starts a new view when the pathname actually changes", async () => {
    const { DatadogRouteViewTracker } = await loadTracker();

    const { rerender } = render(<DatadogRouteViewTracker />);
    expect(state.viewStarted).toHaveBeenCalledTimes(1);

    state.pathname = "/[orgSlug]/sessions";
    rerender(<DatadogRouteViewTracker />);

    expect(state.viewStarted).toHaveBeenCalledTimes(2);
  });
});
