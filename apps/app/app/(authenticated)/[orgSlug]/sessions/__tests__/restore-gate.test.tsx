import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import {
  holdSessionsViewRestore,
  mockSessionsPageGatedRead,
  navigationReplaceMock,
  resetSessionsPageTestState,
  sessionLinkName,
  sessionsEmptyTitle,
  setSessionsPageQuery,
  setSessionsTotal,
  useAgentSessionsMock,
  useAgentSessionUsageMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";
import {
  openSessionsOptionsMenu,
  sessionsExportRow,
  sessionsFacetOptionNames,
} from "./sessions-v2-toolbar-driver";

const WARM_CACHE_HARNESS = "codex";

describe("sessions page restore gate (ISS-6382)", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
  });

  it("holds both reads closed on the first commit and opens them once the view restores", async () => {
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(useAgentSessionsMock.mock.calls[0]?.[1]?.enabled).toBe(false);
    expect(useAgentSessionUsageMock.mock.calls[0]?.[1]?.enabled).toBe(false);

    await waitFor(() =>
      expect(lastEnabled(useAgentSessionsMock.mock.calls)).toBe(true)
    );
    expect(lastEnabled(useAgentSessionUsageMock.mock.calls)).toBe(true);
  });

  it("shows the loading skeleton, not the empty state, while the reads are held closed", () => {
    mockSessionsPageGatedRead();

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.queryByText(sessionsEmptyTitle)).toBeNull();
    expect(
      screen
        .getByTestId("sessions-history-list")
        .querySelector('[data-slot="skeleton"]')
    ).not.toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("does not render the WARM default-view cache, or clamp the page from its total, while the gate holds", async () => {
    const user = userEvent.setup();
    holdSessionsViewRestore();
    setSessionsTotal(1);
    setSessionsPageQuery("5");
    useAgentSessionUsageMock.mockReturnValue({
      data: {
        totalSessions: 1,
        totalEstimatedCost: 0,
        byHarness: [{ harness: WARM_CACHE_HARNESS }],
      },
      isLoading: false,
    });

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.queryByText(sessionLinkName)).toBeNull();
    expect(screen.queryByText(sessionsEmptyTitle)).toBeNull();
    expect(
      screen
        .getByTestId("sessions-history-list")
        .querySelector('[data-slot="skeleton"]')
    ).not.toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(navigationReplaceMock).not.toHaveBeenCalled();
    expect(await sessionsFacetOptionNames(user, "Harness")).not.toContain(
      WARM_CACHE_HARNESS
    );
  });

  it("offers no CSV export while the gate holds, and offers one once it opens", async () => {
    const user = userEvent.setup();
    holdSessionsViewRestore();

    const { unmount } = render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(sessionsExportRow(await openSessionsOptionsMenu(user))).toBeNull();
    unmount();

    resetSessionsPageTestState("organization");
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });
    expect(
      sessionsExportRow(await openSessionsOptionsMenu(user))
    ).toBeInTheDocument();
  });
});

function lastEnabled(calls: unknown[][]): boolean | undefined {
  const options = calls.at(-1)?.[1] as { enabled?: boolean } | undefined;
  return options?.enabled;
}
