import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SessionStatusFacetValue } from "@repo/app/agents/lib/session-status-filters";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { expectCriticalAxeClean } from "@repo/app/test/a11y/axe";
import {
  A11yTheme,
  expectElementContrast,
  themeBackground,
} from "@repo/app/test/a11y/contrast";
import { A11yThemeRoot } from "@repo/app/test/a11y/react";
import { focusManager } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  enableSessionsPageFeatureFlag,
  lastSessionsTableCallArgs,
  mockSessionsPageEmptyState,
  mockSessionsPageListErrorState,
  mockSessionsPageLoadingState,
  mockSessionsPageRefetchSpies,
  navigationReplaceMock,
  orgDefaultSessionsPageHookArgs,
  resetSessionsPageTestState,
  selectedUserSessionsPageHookArgs,
  sessionLinkName,
  sessionsEmptyDescription,
  sessionsEmptyTitle,
  setSelectedSessionUser,
  setSessionsFacetQuery,
  setSessionsPageQuery,
  setSessionsTotal,
  useAgentSessionsMock,
  useAgentSessionUsageMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";
import {
  sessionsChipRemoveName,
  toggleSessionsFacetOption,
} from "./sessions-v2-toolbar-driver";

const REFRESH_BUTTON_NAME_REGEX = /refresh/i;
const A11Y_THEMES = [A11yTheme.Light, A11yTheme.Dark] as const;
const SCOPE_USER_ID = "user-123";
const SCOPE_CHIP_LABEL = `Owner: ${SCOPE_USER_ID}`;

describe("org sessions page wrapper", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
  });

  afterEach(() => {
    focusManager.setFocused(undefined);
  });

  it("names the browser tab after this surface, behind the flag", () => {
    const previousTitle = document.title;
    document.title = "Closedloop.ai";
    try {
      const flaggedOff = render(<SessionsPage />, {
        wrapper: SessionsPageTestProviders,
      });
      expect(document.title).toBe("Closedloop.ai");
      flaggedOff.unmount();

      enableSessionsPageFeatureFlag(
        SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
      );
      render(<SessionsPage />, {
        wrapper: SessionsPageTestProviders,
      });
      expect(document.title).toBe("Sessions | Closedloop.ai");
    } finally {
      document.title = previousTitle;
    }
  });

  it("renders session rows directly with no feature-flag gate (FEA-4155)", () => {
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    const sessionLink = screen.getByRole("link", { name: sessionLinkName });

    expect(sessionLink).toHaveAttribute("href", "/acme/sessions/session-1");
    expect(sessionLink.closest("[data-feature-flag]")).toBeNull();
    expect(useAgentSessionsMock).toHaveBeenCalledWith(
      expect.objectContaining(orgDefaultSessionsPageHookArgs),
      expect.anything()
    );
  });

  it("shares one stable UTC window across remounts and compares within that read", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-07T12:00:00.000Z"));

    try {
      const first = render(<SessionsPage />, {
        wrapper: SessionsPageTestProviders,
      });
      const firstWindow = lastSessionsTableCallArgs();
      const firstStartDate =
        typeof firstWindow?.startDate === "string"
          ? firstWindow.startDate
          : undefined;
      const firstEndDate =
        typeof firstWindow?.endDate === "string"
          ? firstWindow.endDate
          : undefined;
      expect(
        useAgentSessionUsageMock.mock.calls.some(
          ([filters]) =>
            filters?.startDate === firstStartDate &&
            filters?.endDate === firstEndDate &&
            filters?.comparison === AgentSessionComparisonMode.Prior
        )
      ).toBe(true);
      const currentStartMs = Date.parse(firstStartDate ?? "");
      const currentEndMs = Date.parse(firstEndDate ?? "");
      const windowWidthMs = currentEndMs - currentStartMs + 1;
      expect(
        useAgentSessionUsageMock.mock.calls.some(
          ([filters]) =>
            filters?.startDate ===
              new Date(currentStartMs - windowWidthMs).toISOString() &&
            filters?.endDate === new Date(currentStartMs - 1).toISOString()
        )
      ).toBe(false);
      first.unmount();
      vi.setSystemTime(new Date("2026-08-07T23:59:59.999Z"));

      const sameDay = render(<SessionsPage />, {
        wrapper: SessionsPageTestProviders,
      });
      expect(lastSessionsTableCallArgs()?.startDate).toBe(firstStartDate);
      expect(lastSessionsTableCallArgs()?.endDate).toBe(firstEndDate);
      vi.setSystemTime(new Date("2026-08-08T00:00:00.000Z"));

      sameDay.rerender(<SessionsPage />);
      const nextDayStartDate = lastSessionsTableCallArgs()?.startDate;
      const nextDayEndDate = lastSessionsTableCallArgs()?.endDate;
      expect(nextDayStartDate).not.toBe(firstStartDate);
      expect(nextDayEndDate).not.toBe(firstEndDate);
      expect(
        useAgentSessionUsageMock.mock.calls.some(
          ([filters]) =>
            filters?.startDate === nextDayStartDate &&
            filters?.endDate === nextDayEndDate
        )
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves selected-user query filtering", () => {
    setSelectedSessionUser(SCOPE_USER_ID);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(useAgentSessionsMock).toHaveBeenCalledWith(
      expect.objectContaining(selectedUserSessionsPageHookArgs),
      expect.anything()
    );
  });

  it("folds the selected-user scope into the chip row without changing the ?userId query contract", () => {
    setSelectedSessionUser(SCOPE_USER_ID);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.getByText(SCOPE_CHIP_LABEL)).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: sessionsChipRemoveName(SCOPE_CHIP_LABEL),
      })
    ).toBeInTheDocument();
    expect(useAgentSessionsMock).toHaveBeenCalledWith(
      expect.objectContaining(selectedUserSessionsPageHookArgs),
      expect.anything()
    );
  });

  it("removing the scope chip strips ONLY ?userId, keeping the active facets", async () => {
    const user = userEvent.setup();
    setSelectedSessionUser(SCOPE_USER_ID);
    setSessionsFacetQuery("status", [SessionStatusFacetValue.Inactive]);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    await user.click(
      screen.getByRole("button", {
        name: sessionsChipRemoveName(SCOPE_CHIP_LABEL),
      })
    );

    expect(navigationReplaceMock).toHaveBeenLastCalledWith(
      "/acme/sessions?status=inactive",
      { scroll: false }
    );
  });

  it("removing the MERGED owner chip strips ?userId AND the owner facet in one write", async () => {
    const user = userEvent.setup();
    setSelectedSessionUser(SCOPE_USER_ID);
    setSessionsFacetQuery("owner", [SCOPE_USER_ID]);
    setSessionsFacetQuery("status", [SessionStatusFacetValue.Inactive]);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    const replacesBeforeClick = navigationReplaceMock.mock.calls.length;
    await user.click(
      screen.getByRole("button", {
        name: sessionsChipRemoveName(SCOPE_CHIP_LABEL),
      })
    );

    expect(navigationReplaceMock.mock.calls.length).toBe(
      replacesBeforeClick + 1
    );
    expect(navigationReplaceMock).toHaveBeenLastCalledWith(
      "/acme/sessions?status=inactive",
      { scroll: false }
    );
    const lastUrl = navigationReplaceMock.mock.lastCall?.[0] as string;
    expect(lastUrl).not.toContain("userId");
    expect(lastUrl).not.toContain("owner");
  });

  it("sends selected status facets as canonical statuses and resets pagination", async () => {
    const user = userEvent.setup();
    setSessionsPageQuery("2");
    setSessionsTotal(50);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });
    expect(lastSessionsTableCallArgs()).toEqual(
      expect.objectContaining({ offset: 0, statuses: [] })
    );

    await toggleSessionsFacetOption(
      user,
      "Status",
      sessionStatusWord(SessionStatusFacetValue.Active)
    );
    await toggleSessionsFacetOption(
      user,
      "Status",
      sessionStatusWord(SessionStatusFacetValue.Inactive)
    );

    expect(navigationReplaceMock).toHaveBeenCalledWith(
      "/acme/sessions?status=active&status=inactive",
      { scroll: false }
    );
    await waitFor(() =>
      expect(lastSessionsTableCallArgs()).toEqual(
        expect.objectContaining({
          offset: 0,
          statuses: [
            SessionStatusFacetValue.Active,
            SessionStatusFacetValue.Inactive,
          ],
        })
      )
    );
    expect(lastSessionsTableCallArgs()).not.toHaveProperty("status");
  });

  it("never sends a quality filter to the list or the summary usage read", () => {
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });
    expect(lastSessionsTableCallArgs()).not.toHaveProperty("quality");
    expect(useAgentSessionsMock).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ quality: expect.anything() }),
      expect.anything()
    );
    expect(
      useAgentSessionUsageMock.mock.calls.every(
        (call) => !(call[0] && "quality" in call[0])
      )
    ).toBe(true);
  });

  it("seeds facet filters from the list URL on mount (detail→back restore)", () => {
    setSessionsFacetQuery("owner", ["user-e2e"]);
    setSessionsFacetQuery("status", [
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.INACTIVE,
    ]);
    setSessionsPageQuery("2");
    setSessionsTotal(50);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(lastSessionsTableCallArgs()).toEqual(
      expect.objectContaining({
        offset: 0,
        statuses: [SESSION_STATUS.ACTIVE, SESSION_STATUS.INACTIVE],
        userIds: ["user-e2e"],
      })
    );
  });

  it("passes loading state into the real shared list renderer", () => {
    mockSessionsPageLoadingState();

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(document.querySelector(".animate-pulse")).toBeInTheDocument();
  });

  it("passes empty results into the real shared list renderer", async () => {
    mockSessionsPageEmptyState("organization");

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(await screen.findByText(sessionsEmptyTitle)).toBeInTheDocument();
    expect(screen.getByText(sessionsEmptyDescription)).toBeInTheDocument();
  });

  it("renders an error (not the empty state) when the list read fails", () => {
    const refetch = vi.fn();
    mockSessionsPageListErrorState(refetch);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    expect(screen.queryByText(sessionsEmptyTitle)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry" })
    ).not.toBeInTheDocument();
  });

  it("errored list read offers a 'Clear filters and reload' recovery link that clears filters back to the list root", async () => {
    const refetch = vi.fn();
    setSelectedSessionUser("user-123");
    const { usageRefetch } = mockSessionsPageListErrorState(refetch);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    const recovery = screen.getByRole("link", {
      name: "Clear filters and reload",
    });
    expect(recovery).toHaveAttribute("href", "/acme/sessions");

    await userEvent.click(recovery);
    const lastReplace = navigationReplaceMock.mock.calls.at(-1)?.[0] as string;
    expect(lastReplace).toBe("/acme/sessions");
    expect(refetch).not.toHaveBeenCalled();
    expect(usageRefetch).not.toHaveBeenCalled();
  });

  it("errored list read on an already-default scope reloads, because clearing filters alone moves no query key", async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const { usageRefetch } = mockSessionsPageListErrorState(refetch);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("link", { name: "Clear filters and reload" })
    );

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(usageRefetch).toHaveBeenCalledTimes(1);
  });

  it("renders the filtered-empty state with Clear filters, which strips userId", async () => {
    setSelectedSessionUser("user-123");
    mockSessionsPageEmptyState("organization");

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    const emptyState = screen.getByText("No matching sessions");
    expect(emptyState).toBeInTheDocument();
    expect(screen.queryByText(sessionsEmptyTitle)).not.toBeInTheDocument();

    const clearFilters = screen
      .getAllByRole("button", { name: "Clear filters" })
      .filter((button) => button.textContent?.includes("Clear filters"));
    expect(clearFilters).toHaveLength(1);
    await userEvent.click(clearFilters[0] as HTMLElement);

    const lastReplace = navigationReplaceMock.mock.calls.at(-1)?.[0] as string;
    expect(lastReplace).toBe("/acme/sessions");
  });

  it.each([A11yTheme.Light, A11yTheme.Dark])(
    "keeps sessions route critical a11y and contrast clean in %s theme",
    async (theme) => {
      setSelectedSessionUser(SCOPE_USER_ID);

      const { container } = render(
        <A11yThemeRoot theme={theme}>
          <SessionsPage />
        </A11yThemeRoot>,
        { wrapper: SessionsPageTestProviders }
      );

      await expectCriticalAxeClean(container);
      expect(screen.getByText(SCOPE_CHIP_LABEL)).toBeInTheDocument();
      expectElementContrast(screen.getByText(LIST_LEAD_COLUMN_LABEL), {
        background: themeBackground(theme),
        label: `sessions route row ${theme}`,
      });
    }
  );

  it.each([
    [
      "loading",
      () => mockSessionsPageLoadingState(),
      () => document.querySelector(".animate-pulse"),
    ],
    [
      "empty",
      () => mockSessionsPageEmptyState("organization"),
      () => screen.findByText(sessionsEmptyTitle),
    ],
    [
      "selected-user",
      () => setSelectedSessionUser(SCOPE_USER_ID),
      () => screen.getByText(SCOPE_CHIP_LABEL),
    ],
    [
      "populated",
      () => undefined,
      () => screen.getByText(LIST_LEAD_COLUMN_LABEL),
    ],
  ])(
    "keeps sessions %s state a11y and contrast clean",
    async (_state, setup, getTarget) => {
      for (const theme of A11Y_THEMES) {
        setup();

        const { container, unmount } = render(
          <A11yThemeRoot theme={theme}>
            <SessionsPage />
          </A11yThemeRoot>,
          { wrapper: SessionsPageTestProviders }
        );

        const target = await getTarget();
        expect(target).toBeInstanceOf(Element);
        await expectCriticalAxeClean(container);
        expectElementContrast(target as Element, {
          background: themeBackground(theme),
          label: `sessions ${_state} ${theme}`,
        });
        unmount();
      }
    }
  );

  it("renders no Refresh control in the sessions page header", () => {
    mockSessionsPageRefetchSpies("organization");

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(screen.getByTestId("header")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: REFRESH_BUTTON_NAME_REGEX })
    ).not.toBeInTheDocument();
  });

  it("re-reads only the stale list on focus, leaving the fresh summary alone", () => {
    const { listRefetch, usageRefetch } = mockSessionsPageRefetchSpies(
      "organization",
      { listIsStale: true, usageIsStale: false }
    );

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });
    focusManager.setFocused(false);
    focusManager.setFocused(true);

    expect(listRefetch).toHaveBeenCalled();
    expect(usageRefetch).not.toHaveBeenCalled();
  });
});

function sessionStatusWord(status: string): string {
  return artifactStatusLabel(sessionStatusView("status-label", status));
}
