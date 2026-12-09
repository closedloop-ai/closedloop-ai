import { isGridChromeRowId } from "@closedloop-ai/design-system/lib/grid-table-v2-chrome-rows";
import { SESSIONS_LIST_LOADING_LABEL } from "@repo/app/agents/components/sessions/sessions-list-loading-labels";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  listWith,
  renderSessionsView,
  restoreDesktopApi,
  sessionsViewHookMocks,
  stuckLocalSourceProbe,
} from "./fixtures/sessions-view-render-fixture";

const sessionsViewHooks = sessionsViewHookMocks();

function renderedRowCount(): number {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-row][data-grid-row-id]")
  ).filter((row) => !isGridChromeRowId(row.dataset.gridRowId ?? "")).length;
}

const NEUTRAL_EMPTY_TITLE = "No sessions yet";

describe("SessionsView data-wins render while status latched starting (ISS-4772)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    applyDefaultSessionsViewHooks();
    installDesktopApiStub({
      getAgentMonitorUrl: stuckLocalSourceProbe(),
      onDbChanged: vi.fn(() => undefined),
    });
  });

  afterEach(() => {
    cleanup();
    restoreDesktopApi();
  });

  it("renders the held rows, not the infinite spinner, when the page-data query has data while status is latched starting", async () => {
    sessionsViewHooks.useAgentSessionsPageData.mockReturnValue({
      data: { list: listWith([{ id: "s1" }, { id: "s2" }]) },
      isLoading: false,
      isError: false,
      isFetching: false,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    await renderSessionsView();

    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
    expect(screen.getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy();
    expect(renderedRowCount()).toBe(2);
  });

  it("renders the honest empty state when the page-data query settles empty while status is latched starting", async () => {
    await renderSessionsView();

    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
    expect(screen.getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy();
    expect(screen.getByText(NEUTRAL_EMPTY_TITLE)).toBeTruthy();
    expect(renderedRowCount()).toBe(0);
  });

  it("does NOT collapse starting on keepPreviousData rows from a stale query key", async () => {
    sessionsViewHooks.useAgentSessionsPageData.mockReturnValue({
      data: { list: listWith([{ id: "stale1" }, { id: "stale2" }]) },
      isLoading: false,
      isError: false,
      isFetching: true,
      isPlaceholderData: true,
      refetch: vi.fn(),
    });

    await renderSessionsView();

    expect(screen.getByText(SESSIONS_LIST_LOADING_LABEL)).toBeTruthy();
  });

  it("still shows the loading spinner when genuinely starting with no data and no complete import", async () => {
    sessionsViewHooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      isFetching: true,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    await renderSessionsView();

    expect(screen.getByText(SESSIONS_LIST_LOADING_LABEL)).toBeTruthy();
  });
});
