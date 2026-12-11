import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SessionLimitsSnapshot } from "../../shared/session-limits-channel";
import {
  installDesktopApi,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

const SESSIONS_HASH = "#/sessions";

const SNAPSHOT: SessionLimitsSnapshot = {
  fiveHour: { utilization: 42, resetsAt: "2126-07-19T15:00:00.000Z" },
  sevenDay: { utilization: 70, resetsAt: "2126-07-21T12:00:00.000Z" },
  sevenDayOpus: null,
  sevenDaySonnet: null,
  extraUsage: null,
  fetchedAt: new Date().toISOString(),
  source: "usage_api",
};

describe("ISS-5354 session-limit bars under the Labs gate", () => {
  setupAppShellSuite();

  it("renders the bars and reads the snapshot when the gate is open", async () => {
    const getSessionLimits = vi.fn(() => Promise.resolve(SNAPSHOT));
    installDesktopApi({ getSessionLimits, subscriptionSessionLimits: true });

    renderDesktopApp(SESSIONS_HASH);

    const trigger = await screen.findByTestId("session-limits-nav-trigger");
    expect(trigger.textContent).toContain("Current session");
    expect(trigger.textContent).toContain("42% used");
    expect(getSessionLimits).toHaveBeenCalled();
  });

  it("renders nothing AND never reads the snapshot when the gate is closed", async () => {
    const getSessionLimits = vi.fn(() => Promise.resolve(SNAPSHOT));
    installDesktopApi({ getSessionLimits, subscriptionSessionLimits: false });

    renderDesktopApp(SESSIONS_HASH);

    await screen.findByTitle("Collapse sidebar");
    await waitFor(() =>
      expect(screen.queryByTestId("session-limits-nav-trigger")).toBeNull()
    );
    expect(screen.queryByTestId("session-limits-loading")).toBeNull();
    expect(getSessionLimits).not.toHaveBeenCalled();
  });
});
