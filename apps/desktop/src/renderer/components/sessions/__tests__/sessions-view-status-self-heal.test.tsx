import { SESSIONS_LIST_LOADING_LABEL } from "@repo/app/agents/components/sessions/sessions-list-loading-labels";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  actAndFlush,
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  probeStuckThenReady,
  renderSessionsView,
  restoreDesktopApi,
} from "./fixtures/sessions-view-render-fixture";

vi.mock("../sessions-v2-view", () => ({
  SessionsV2View: (props: {
    input: { isSessionsTableLoading?: boolean; items?: unknown[] };
  }) => (
    <div
      data-is-loading={props.input.isSessionsTableLoading ? "true" : "false"}
      data-item-count={props.input.items?.length ?? 0}
      data-testid="sessions-table-body"
    />
  ),
}));

describe("SessionsView status latch self-heal (ISS-4772)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    applyDefaultSessionsViewHooks();
  });

  afterEach(() => {
    cleanup();
    restoreDesktopApi();
  });

  it("re-probes the local source on window focus without returning to the starting spinner", async () => {
    const getAgentMonitorUrl = probeStuckThenReady();
    installDesktopApiStub({
      getAgentMonitorUrl,
      onDbChanged: vi.fn(() => undefined),
    });

    await renderSessionsView();

    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
    await waitFor(() =>
      expect(
        screen
          .getByTestId("sessions-table-body")
          .getAttribute("data-is-loading")
      ).toBe("false")
    );
    expect(getAgentMonitorUrl).toHaveBeenCalledTimes(1);

    await actAndFlush(() => {
      fireEvent.focus(window);
    });

    expect(getAgentMonitorUrl.mock.calls.length).toBeGreaterThan(1);
    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
    expect(
      screen.getByTestId("sessions-table-body").getAttribute("data-is-loading")
    ).toBe("false");
  });

  it("re-probes on visibilitychange when the tab becomes visible", async () => {
    const getAgentMonitorUrl = probeStuckThenReady();
    installDesktopApiStub({
      getAgentMonitorUrl,
      onDbChanged: vi.fn(() => undefined),
    });

    await renderSessionsView();
    expect(getAgentMonitorUrl).toHaveBeenCalledTimes(1);

    await actAndFlush(() => {
      fireEvent(document, new Event("visibilitychange"));
    });

    expect(getAgentMonitorUrl.mock.calls.length).toBeGreaterThan(1);
    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
  });
});
