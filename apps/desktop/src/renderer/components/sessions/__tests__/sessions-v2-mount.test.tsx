import { SESSIONS_LIST_LOADING_LABEL } from "@repo/app/agents/components/sessions/sessions-list-loading-labels";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import {
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  listWith,
  renderSessionsView,
  restoreDesktopApi,
  sessionsViewHookMocks,
} from "./fixtures/sessions-view-render-fixture";

const RE_SORTED_BY = /^Sorted by /;

const LOCAL_SOURCE_READY = {
  localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
};
const PRESET_LABELS = [
  "Last 7 days",
  "Last 30 days",
  "Last 90 days",
  "All time",
];

function openSortMenu(): void {
  const sortTrigger = screen.getByRole("button", { name: RE_SORTED_BY });
  fireEvent.click(sortTrigger);
}

function seedViewState(): void {
  sessionsViewHookMocks().useSessionsViewState.mockReturnValue({
    rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
    columnOrder: undefined,
    groupBy: "none",
    hiddenSummaryCards: new Set<string>(),
    isViewReady: true,
    resetView: vi.fn(),
    secondarySorts: [],
    setColumnOrder: vi.fn(),
    setGroupBy: vi.fn(),
    setSecondarySorts: vi.fn(),
    setSort: vi.fn(),
    sortDir: "desc",
    sortKey: null,
    toggleColumn: vi.fn(),
    toggleSummaryCard: vi.fn(),
    visibleColumns: new Set<string>(["name", "status"]),
  });
}

function enableFlags(enabled: readonly string[] = []) {
  sessionsViewHookMocks().useFeatureFlagEnabled.mockImplementation(
    (key: string) => enabled.includes(key)
  );
}

function settledPageData(rows: { id: string }[], total = rows.length) {
  return {
    data: { list: { ...listWith(rows), total } },
    isError: false,
    isFetching: false,
    isLoading: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  applyDefaultSessionsViewHooks();
  seedViewState();
  installDesktopApiStub({
    getLocalSessionSourceStatus: vi.fn().mockResolvedValue(LOCAL_SOURCE_READY),
    onDbChanged: () => () => undefined,
  });
});

afterEach(() => {
  cleanup();
  restoreDesktopApi();
});

describe("desktop Sessions v2 surface mount (ISS-9107)", () => {
  it("links a mounted Session row to its type-specific detail route", async () => {
    enableFlags();
    sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue(
      settledPageData([{ id: "ses-1" }])
    );

    await renderSessionsView();

    expect(
      globalThis.document.querySelector('a[href="/sessions/ses-1"]')
    ).not.toBeNull();
  });

  it.each([DesktopAppCoreMode.Local, DesktopAppCoreMode.Cloud])(
    "offers a second sort rule when the list reads %s",
    async (mode) => {
      enableFlags();
      sessionsViewHookMocks().useDesktopAppCoreMode.mockReturnValue(mode);
      sessionsViewHookMocks().useSessionsViewState.mockReturnValue({
        rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
        ...sessionsViewHookMocks().useSessionsViewState(),
        sortDir: "desc",
        sortKey: "status",
      });
      sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue(
        settledPageData([{ id: "ses-1" }])
      );

      await renderSessionsView();

      openSortMenu();

      expect(screen.getByRole("button", { name: RE_ADD_SORT })).not.toBeNull();
    }
  );

  it("mounts the list scroller as a named region in the tab order (ISS-11329)", async () => {
    enableFlags();
    sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue(
      settledPageData([{ id: "ses-1" }])
    );

    await renderSessionsView();

    const region = screen.getByRole("region", { name: "Sessions" });
    expect(
      within(region).getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
    ).not.toBeNull();
    expect(region.tabIndex).toBe(0);
  });

  it("carries the restored loading copy on the v2 branch", async () => {
    enableFlags();
    sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isError: false,
      isFetching: true,
      isLoading: true,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    await renderSessionsView();

    expect(screen.getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).not.toBeNull();
    expect(screen.getByText(SESSIONS_LIST_LOADING_LABEL)).not.toBeNull();
  });

  it("marks the v2 table region busy while the list read is in flight", async () => {
    enableFlags();
    sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isError: false,
      isFetching: true,
      isLoading: true,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    await renderSessionsView();

    expect(
      screen
        .getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
        .closest('[aria-busy="true"]')
    ).not.toBeNull();
  });

  it("keeps the preset selected", async () => {
    enableFlags();
    sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue(
      settledPageData([{ id: "ses-1" }])
    );

    await renderSessionsView();

    const checked = PRESET_LABELS.map((label) =>
      screen.queryByRole("radio", { name: label })?.getAttribute("aria-checked")
    );
    expect(checked).toContain("true");
  });

  it("drops aria-busy once the read has settled", async () => {
    enableFlags();
    sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
      data: { list: listWith([{ id: "ses-1" }]) },
      isError: false,
      isFetching: false,
      isLoading: false,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    await renderSessionsView();

    expect(
      screen
        .getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
        .closest('[aria-busy="true"]')
    ).toBeNull();
  });
});

const RE_ADD_SORT = /Add sort/;
