import { GRID_TABLE_SCROLL_BAND_TEST_ID } from "@closedloop-ai/design-system/components/ui/grid-table-list-surface";
import { TABLE_FILTER_DEFAULT_LABELS } from "@closedloop-ai/design-system/components/ui/table-filters";
import type { AgentSessionsPageData } from "@repo/api/src/types/agent-session";
import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "@repo/api/src/types/artifact-status-display";
import { ReadInitiator } from "@repo/api/src/types/read-initiator";
import { SESSIONS_TOOLBAR_FILTER_BUTTON } from "@repo/app/agents/components/sessions/__tests__/sessions-toolbar-mount-harness";
import { SESSIONS_METRIC_CARD_LABEL } from "@repo/app/agents/components/sessions/sessions-summary-card-labels";
import { SessionStatusFacetValue } from "@repo/app/agents/lib/session-status-filters";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  findSharedRouteHeading,
  findTopbarCurrentPage,
  getDesktopSessionDetailScrollElements,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";
import {
  agentSessionUsage,
  defaultSessionsPageDataRequest,
  requestedSessionStatuses,
} from "./app-shell-session-fixtures";

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

vi.mock(
  "../components/onboarding/desktop-guided-onboarding-dialog-host",
  () => ({
    DesktopGuidedOnboardingDialogHost: () => null,
  })
);

describe("App shell sessions surface", () => {
  setupAppShellSuite();

  it("renders real shared sessions and insights wrappers through the desktop provider", async () => {
    await renderDesktopApp("#/sessions");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    expect(window.location.hash).toBe("#/sessions");

    await screen.findByRole("link", { name: "Shell Active Session" });
    const sessionLink = screen
      .getAllByRole("link", { name: "Shell Active Session" })
      .find((link) => link.getAttribute("href") === "#/sessions/s-active");
    expect(sessionLink?.getAttribute("href")).toBe("#/sessions/s-active");

    window.location.hash =
      sessionLink?.getAttribute("href") ?? "#/sessions/s-active";
    expect(await findSharedRouteHeading("Shell Active Session")).toBeDefined();

    fireEvent.click(
      within(screen.getByRole("navigation", { name: "breadcrumb" })).getByRole(
        "link",
        { name: "Sessions" }
      )
    );
    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    await waitFor(() => expect(window.location.hash).toBe("#/sessions"));

    window.location.hash = "#/insights";
    expect(await findSharedRouteHeading("Insights")).toBeDefined();
    expect(screen.getByRole("button", { name: "Load insights" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Load insights" }));

    await waitFor(() =>
      expect(window.desktopApi.agentSessionsApi.list).toHaveBeenCalled()
    );

    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "s-active",
      { readInitiator: ReadInitiator.User }
    );
  });

  it("submits the Labs sidebar search to the sessions view and forwards the local search filter", async () => {
    await renderDesktopApp("#/sessions");

    const searchInput = await openLabsSearch();
    expect(searchInput.hasAttribute("disabled")).toBe(false);
    fireEvent.change(searchInput, {
      target: { value: "Failed Session" },
    });
    const searchForm = searchInput.closest("form");
    expect(searchForm).not.toBeNull();
    fireEvent.submit(searchForm as HTMLFormElement);

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions?search=Failed+Session");
    });
    await waitFor(() => {
      expect(window.desktopApi.agentSessionsApi.pageData).toHaveBeenCalledWith(
        defaultSessionsPageDataRequest({ search: "Failed Session" })
      );
    });
    expect(
      await screen.findByRole("link", { name: "Shell Failed Session" })
    ).toBeDefined();
    expect(
      screen.queryByRole("link", { name: "Shell Active Session" })
    ).toBeNull();
  });

  it("shows an in-list loading state while a sidebar search is pending", async () => {
    await renderDesktopApp("#/sessions");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    expect(
      await screen.findByRole("link", { name: "Shell Active Session" })
    ).toBeDefined();
    expect(await screen.findByText("26")).toBeDefined();

    const pendingPageData = new Promise<AgentSessionsPageData>(() => undefined);
    const pageDataApi = vi.mocked(window.desktopApi.agentSessionsApi.pageData);
    const serveUnfilteredPageData = pageDataApi.getMockImplementation();
    let searchReadIssued = false;
    pageDataApi.mockImplementation((request = {}) => {
      if (request.search) {
        searchReadIssued = true;
        return pendingPageData;
      }
      if (!searchReadIssued && serveUnfilteredPageData) {
        return serveUnfilteredPageData(request);
      }
      return Promise.resolve({
        list: { items: [], total: 0, viewerScope: "self" },
        usage: agentSessionUsage(0),
      });
    });
    vi.mocked(window.desktopApi.agentSessionsApi.usage).mockImplementation(() =>
      Promise.resolve(agentSessionUsage(0))
    );

    const listApi = vi.mocked(window.desktopApi.agentSessionsApi.list);
    const serveList = listApi.getMockImplementation();
    listApi.mockImplementation((request = {}) =>
      request.search || !serveList
        ? new Promise(() => undefined)
        : serveList(request)
    );

    const searchInput = await openLabsSearch();
    fireEvent.change(searchInput, {
      target: { value: "Failed Session" },
    });
    const searchForm = searchInput.closest("form");
    expect(searchForm).not.toBeNull();
    fireEvent.submit(searchForm as HTMLFormElement);

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions?search=Failed+Session");
    });
    await waitFor(() => {
      expect(window.desktopApi.agentSessionsApi.pageData).toHaveBeenCalledWith(
        expect.objectContaining({ search: "Failed Session" })
      );
    });

    expect(
      screen
        .getAllByRole("status")
        .some((status) => status.textContent?.includes("Searching sessions..."))
    ).toBe(true);

    expect(sessionsCardValueIsPending()).toBe(true);
    expect(screen.queryByText("26")).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Shell Active Session" })
    ).toBeNull();
    expect(
      vi
        .mocked(window.desktopApi.agentSessionsApi.usage)
        .mock.calls.some(([request]) => request?.search === "Failed Session")
    ).toBe(false);
    expect(
      vi
        .mocked(window.desktopApi.agentSessionsApi.analytics)
        .mock.calls.some(([request]) => request?.search === "Failed Session")
    ).toBe(false);
  });

  it("clears an active sessions search from the desktop sidebar", async () => {
    await renderDesktopApp("#/sessions?search=Failed+Session");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    const activeSearchInput = await openLabsSearch();
    expect(activeSearchInput.value).toBe("Failed Session");

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions");
    });
    expect(activeSearchInput.value).toBe("");
    await waitFor(() => {
      expect(window.desktopApi.agentSessionsApi.pageData).toHaveBeenCalledWith(
        defaultSessionsPageDataRequest({ search: undefined })
      );
    });
  });

  it("clears a draft sessions search to the unfiltered sessions route", async () => {
    await renderDesktopApp("#/sessions");

    const searchInput = await openLabsSearch();
    fireEvent.change(searchInput, {
      target: { value: "Failed Session" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions");
    });
    expect((searchInput as HTMLInputElement).value).toBe("");
  });

  it("restores the full sessions list when the query is deleted and Return is pressed", async () => {
    await renderDesktopApp("#/sessions?search=Failed+Session");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();

    expect(
      await screen.findByRole("link", { name: "Shell Failed Session" })
    ).toBeDefined();
    expect(
      screen.queryByRole("link", { name: "Shell Active Session" })
    ).toBeNull();

    const searchInput = await openLabsSearch();
    expect(searchInput.value).toBe("Failed Session");

    fireEvent.change(searchInput, { target: { value: "" } });
    const searchForm = searchInput.closest("form");
    expect(searchForm).not.toBeNull();
    fireEvent.submit(searchForm as HTMLFormElement);

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions");
    });
    expect(searchInput.value).toBe("");

    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

    await waitFor(() => {
      expect(window.desktopApi.agentSessionsApi.pageData).toHaveBeenCalledWith(
        defaultSessionsPageDataRequest({ search: undefined })
      );
    });

    expect(
      await screen.findByRole("link", { name: "Shell Active Session" })
    ).toBeDefined();
  });

  it("treats a whitespace-only query as an empty submit and restores the full list", async () => {
    await renderDesktopApp("#/sessions?search=Failed+Session");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    expect(
      await screen.findByRole("link", { name: "Shell Failed Session" })
    ).toBeDefined();

    const searchInput = await openLabsSearch();

    fireEvent.change(searchInput, { target: { value: "   " } });
    const searchForm = searchInput.closest("form");
    fireEvent.submit(searchForm as HTMLFormElement);

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions");
    });
    expect(searchInput.value).toBe("");
    await waitFor(() => {
      expect(window.desktopApi.agentSessionsApi.pageData).toHaveBeenCalledWith(
        expect.objectContaining({ search: undefined })
      );
    });
    expect(
      await screen.findByRole("link", { name: "Shell Active Session" })
    ).toBeDefined();
  });

  it("restores the full list from an empty filtered result when the search is cleared with Return", async () => {
    await renderDesktopApp("#/sessions");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    expect(
      await screen.findByRole("link", { name: "Shell Active Session" })
    ).toBeDefined();

    const searchInput = await openLabsSearch();

    fireEvent.change(searchInput, {
      target: { value: "no-such-session-xyz" },
    });
    fireEvent.submit(searchInput.closest("form") as HTMLFormElement);

    await waitFor(() => {
      expect(window.location.hash).toBe(
        "#/sessions?search=no-such-session-xyz"
      );
    });

    expect(await screen.findByText("No matching sessions")).toBeDefined();
    expect(
      screen.queryByRole("link", { name: "Shell Active Session" })
    ).toBeNull();

    fireEvent.change(searchInput, { target: { value: "" } });
    fireEvent.submit(searchInput.closest("form") as HTMLFormElement);

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions");
    });
    expect(
      await screen.findByRole("link", { name: "Shell Active Session" })
    ).toBeDefined();
    expect(screen.queryByText("No matching sessions")).toBeNull();
  });

  it("treats Return on an already-empty search input as a no-op that keeps the full list", async () => {
    await renderDesktopApp("#/sessions");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    expect(
      await screen.findByRole("link", { name: "Shell Active Session" })
    ).toBeDefined();

    const searchInput = await openLabsSearch();
    expect(searchInput.value).toBe("");

    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

    fireEvent.submit(searchInput.closest("form") as HTMLFormElement);

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions");
    });
    expect(window.location.hash).not.toContain("search=");
    expect(
      screen.getByRole("link", { name: "Shell Active Session" })
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

    expect(
      vi
        .mocked(window.desktopApi.agentSessionsApi.pageData)
        .mock.calls.some(([request]) => Boolean(request?.search))
    ).toBe(false);
  });

  it("forwards selected session statuses to the desktop local data source and walks them from the first row", async () => {
    await renderDesktopApp("#/sessions?page=2");
    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    await waitFor(() => {
      expect(listReads()).toContainEqual({ offset: 0, statuses: [] });
    });

    // ISS-14519: Filter is a popover now, opened on click; its facet rows sit
    // under its Add filter menu, which Radix opens on pointerdown.
    fireEvent.click(
      screen.getByRole("button", { name: SESSIONS_TOOLBAR_FILTER_BUTTON })
    );
    fireEvent.pointerDown(
      within(
        screen.getByRole("dialog", { name: SESSIONS_TOOLBAR_FILTER_BUTTON })
      ).getByRole("button", { name: TABLE_FILTER_DEFAULT_LABELS.addFilter }),
      { button: 0, ctrlKey: false }
    );
    const statusFacet = within(screen.getByRole("menu")).getByRole("menuitem", {
      name: "Status",
    });

    fireEvent.keyDown(statusFacet, { key: "ArrowRight" });
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: ARTIFACT_STATUS_DETAIL_LABELS[
          ARTIFACT_STATUS_DETAIL.SessionCompleted
        ],
      })
    );

    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions?status=inactive");
    });
    await waitFor(() => {
      expect(listReads()).toContainEqual({
        offset: 0,
        statuses: [SessionStatusFacetValue.Inactive],
      });
    });
    expect(pageDataReads()).toContainEqual({
      statuses: [SessionStatusFacetValue.Inactive],
    });
  });

  it("returns from a session detail on the walk's second page to the same list and scroll position", async () => {
    const { navigation } = renderDesktopApp("");
    expect(await findTopbarCurrentPage("Dashboard")).toBeDefined();
    window.location.hash = "#/sessions";
    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    expect(
      (await screen.findAllByRole("link", { name: "Shell Active Session" }))
        .length
    ).toBeGreaterThan(0);

    const scrollBand = await screen.findByTestId(
      GRID_TABLE_SCROLL_BAND_TEST_ID
    );
    Object.defineProperty(scrollBand, "clientHeight", { value: 400 });
    Object.defineProperty(scrollBand, "scrollHeight", { value: 1000 });
    scrollBand.scrollTop = 600;
    fireEvent.scroll(scrollBand);
    await waitFor(() => {
      expect(listReads()).toContainEqual({ offset: 25, statuses: [] });
    });
    const pageTwoLink = await screen.findByRole("link", {
      name: "Shell Page Two Session",
    });
    expect(window.location.hash).toBe("#/sessions");

    scrollBand.scrollTop = 384;
    fireEvent.scroll(scrollBand);

    window.location.hash =
      pageTwoLink.getAttribute("href") ?? "#/sessions/s-page-two";
    expect(
      await findSharedRouteHeading("Shell Page Two Session")
    ).toBeDefined();
    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "s-page-two",
      { readInitiator: ReadInitiator.User }
    );
    expect(navigation.getHistory()).toContain("/sessions/s-page-two");
    const sessionsCrumb = within(
      screen.getByRole("navigation", { name: "breadcrumb" })
    ).getByRole("link", { name: "Sessions" });
    expect(sessionsCrumb.getAttribute("href")).toBe("#/sessions");

    fireEvent.click(sessionsCrumb);
    await waitFor(() => {
      expect(window.location.hash).toBe("#/sessions");
    });
    expect(
      await screen.findByRole("link", { name: "Shell Page Two Session" })
    ).toBeDefined();

    expect(screen.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)).not.toBe(
      scrollBand
    );
    await waitFor(() => {
      expect(screen.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID).scrollTop).toBe(
        384
      );
    });
  });

  it("keeps desktop insights scans opt-in and unmounts insights when inactive", async () => {
    await renderDesktopApp("#/insights");

    expect(await findSharedRouteHeading("Insights")).toBeDefined();
    expect(await screen.findByText("Local session history")).toBeDefined();
    expect(screen.getByRole("button", { name: "Load insights" })).toBeDefined();
    expect(window.desktopApi.agentSessionsApi.list).not.toHaveBeenCalled();
    expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
    expect(window.desktopApi.agentSessionsApi.analytics).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Load insights" }));
    await waitFor(() => {
      expect(window.desktopApi.agentSessionsApi.list).toHaveBeenCalledWith({
        readInitiator: ReadInitiator.User,
        limit: 25,
        offset: 0,
      });
    });

    expect(await findSharedRouteHeading("Insights")).toBeDefined();
    expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
    expect(window.desktopApi.agentSessionsApi.analytics).not.toHaveBeenCalled();
  });

  it("renders the shared detail not-found state through the real route wrapper", async () => {
    await renderDesktopApp("#/sessions/missing");

    expect(await screen.findByText("Session not found")).toBeDefined();
    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "missing",
      { readInitiator: ReadInitiator.User }
    );
  });

  it("points the not-found state's back link at Sessions, not at the landing page", async () => {
    await renderDesktopApp("");
    expect(await findTopbarCurrentPage("Dashboard")).toBeDefined();

    window.location.hash = "#/sessions/missing";
    expect(await screen.findByText("Session not found")).toBeDefined();

    expect(
      screen
        .getByRole("link", { name: "Back to Sessions" })
        .getAttribute("href")
    ).toBe("#/sessions");
  });

  it("returns the not-found state to the originating sessions page, query and all", async () => {
    await renderDesktopApp("#/sessions?page=2");
    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();

    window.location.hash = "#/sessions/missing";
    expect(await screen.findByText("Session not found")).toBeDefined();

    expect(
      screen
        .getByRole("link", { name: "Back to Sessions" })
        .getAttribute("href")
    ).toBe("#/sessions?page=2");
  });

  it("renders desktop local session details without unsupported write controls", async () => {
    await renderDesktopApp("#/sessions/s-pending");

    expect(await findSharedRouteHeading("Shell Pending Session")).toBeDefined();
    const { traceScroller, workspace } =
      getDesktopSessionDetailScrollElements();
    expect(workspace).toBeInstanceOf(HTMLElement);
    expect(traceScroller).toBeInstanceOf(HTMLElement);

    const contentViewport = screen.getByTestId("desktop-content-viewport");
    expect(contentViewport?.className).toEqual(
      expect.stringContaining("min-h-0")
    );
    expect(contentViewport?.className).toEqual(
      expect.stringContaining("overflow-hidden")
    );
    expect(contentViewport?.className).not.toEqual(
      expect.stringContaining("overflow-auto")
    );

    window.location.hash = "#/sessions/s-blocked";
    expect(await findSharedRouteHeading("Shell Blocked Session")).toBeDefined();

    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "s-pending",
      { readInitiator: ReadInitiator.User }
    );
    expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledWith(
      "s-blocked",
      { readInitiator: ReadInitiator.User }
    );
  });
});

async function openLabsSearch(): Promise<HTMLInputElement> {
  const labsToggle = await screen.findByRole("button", { name: "Labs" });
  if (labsToggle.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(labsToggle);
  }
  await waitFor(() =>
    expect(labsToggle.getAttribute("aria-expanded")).toBe("true")
  );

  return (await screen.findByRole("textbox", {
    name: "Search",
  })) as HTMLInputElement;
}

function pageDataReads() {
  return vi
    .mocked(window.desktopApi.agentSessionsApi.pageData)
    .mock.calls.map(([request = {}]) => ({
      statuses: requestedSessionStatuses(request),
    }));
}

function listReads() {
  return vi
    .mocked(window.desktopApi.agentSessionsApi.list)
    .mock.calls.map(([request = {}]) => ({
      offset: request.offset,
      statuses: requestedSessionStatuses(request),
    }));
}

function sessionsCardValueIsPending(): boolean {
  const label = Array.from(
    document.querySelectorAll("[data-slot='card-description']")
  ).find(
    (description) =>
      description.textContent?.trim() === SESSIONS_METRIC_CARD_LABEL
  );
  const value = label
    ?.closest("[data-slot='card-header']")
    ?.querySelector("[data-slot='card-title']");
  return value?.querySelector("[data-slot='skeleton']") != null;
}
