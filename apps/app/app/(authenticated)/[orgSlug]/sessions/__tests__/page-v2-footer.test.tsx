import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import {
  holdSessionsViewRestore,
  mockSessionsPageGatedRead,
  resetSessionsPageTestState,
  sessionsEmptyTitle,
  useAgentSessionsMock,
  useAgentSessionUsageMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";
import {
  closeSessionsMenus,
  openSessionsFacetSubmenu,
  SESSIONS_FILTER_BUTTON,
  SESSIONS_OWNER_FACET_OPTION_NAME,
  SESSIONS_OWNER_FACET_USER_ID,
  sessionsFacetOptionNames,
  sessionsFacetOptionRow,
  sessionsOwnerFacetUsageEntry,
  toggleSessionsFacetOption,
} from "./sessions-v2-toolbar-driver";

const ZERO_READOUT = /Showing 0 of 0 sessions/;

beforeEach(() => {
  resetSessionsPageTestState("organization");
});

describe("Sessions page — range readout honesty", () => {
  it("does not state a zero total while a no-data read is still unsettled", () => {
    mockSessionsPageGatedRead();
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.queryByText(sessionsEmptyTitle)).toBeNull();
    expect(screen.getByTestId("sessions-list-skeleton")).toBeInTheDocument();
    expect(screen.queryByText(ZERO_READOUT)).toBeNull();
  });

  it("keeps a gated cached-error read on the loading surface", () => {
    holdSessionsViewRestore();
    mockSessionsPageGatedRead();
    useAgentSessionsMock.mockReturnValue({
      data: undefined,
      isError: true,
      isLoading: false,
      isLoadingError: true,
      isPending: true,
    });
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.queryByText(sessionsEmptyTitle)).toBeNull();
    expect(screen.getByTestId("sessions-list-skeleton")).toBeInTheDocument();
    expect(screen.queryByText(ZERO_READOUT)).toBeNull();
  });
});

describe("Sessions page — facet options come from the active-filter usage (ISS-5283)", () => {
  it("hands the toolbar the response for the CURRENT filters, not a date-only one", async () => {
    const user = userEvent.setup();
    useAgentSessionUsageMock.mockImplementation(
      (filters: { userIds?: string[] }) => ({
        data: {
          byHarness: filters?.userIds?.length
            ? [{ harness: "self-excluded" }]
            : [{ harness: "unfiltered" }],
          byUser: [sessionsOwnerFacetUsageEntry()],
        },
        isLoading: false,
        isLoadingError: false,
      })
    );
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });
    expect(await sessionsFacetOptionNames(user, "Harness")).toEqual([
      "unfiltered",
    ]);

    await toggleSessionsFacetOption(
      user,
      "Owner",
      SESSIONS_OWNER_FACET_OPTION_NAME
    );

    expect(await sessionsFacetOptionNames(user, "Harness")).toEqual([
      "self-excluded",
    ]);
  });

  it("issues no second, facet-unfiltered usage read alongside the filtered one", async () => {
    const user = userEvent.setup();
    useAgentSessionUsageMock.mockImplementation(() => ({
      data: { byHarness: [], byUser: [sessionsOwnerFacetUsageEntry()] },
      isLoading: false,
      isLoadingError: false,
    }));
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });
    await screen.findByRole("button", { name: SESSIONS_FILTER_BUTTON });
    const owners = await openSessionsFacetSubmenu(user, "Owner");
    useAgentSessionUsageMock.mockClear();
    await user.click(
      sessionsFacetOptionRow(owners, SESSIONS_OWNER_FACET_OPTION_NAME)
    );
    await closeSessionsMenus(user);

    await waitFor(() => {
      expect(usageScopesSinceClear()).toContainEqual(
        expect.objectContaining({ userIds: [SESSIONS_OWNER_FACET_USER_ID] })
      );
    });
    for (const scope of usageScopesSinceClear()) {
      expect(scope.userIds).toEqual([SESSIONS_OWNER_FACET_USER_ID]);
    }
  });
});

function usageScopesSinceClear(): { userIds?: string[] }[] {
  return useAgentSessionUsageMock.mock.calls.map(
    (call) => (call[0] ?? {}) as { userIds?: string[] }
  );
}
