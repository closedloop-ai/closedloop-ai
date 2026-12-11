import {
  GRID_SELECTABLE_ROW_SELECTOR,
  queryGridDataRows,
} from "@closedloop-ai/design-system/lib/grid-table-v2-row-drag";
import { ArtifactTagAvailability } from "@repo/api/src/types/tag";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import {
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  listWith,
  renderSessionsView,
  rerenderSessionsView,
  restoreDesktopApi,
  sessionsViewHookMocks,
} from "./fixtures/sessions-view-render-fixture";

const onlineStatus = vi.hoisted(() => vi.fn(() => true));
vi.mock("../../../shared-agent-sessions/use-online-status", () => ({
  useOnlineStatus: onlineStatus,
}));

const LOCAL_SOURCE_READY = {
  localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
};
const SELECTED_STATUS_NAME = /selected/i;

const GATES = [
  {
    key: "grid-table-v2-single-tab-stop",
    locator: "[data-grid-suppressed-tab-stop]",
    name: "single tab stop",
  },
  {
    key: "grid-table-v2-navigable-header-cells",
    locator: "[role='columnheader'][data-grid-cell]",
    name: "navigable header cells",
  },
] as const;

function dataRows(): HTMLElement[] {
  return queryGridDataRows(document);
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
    setSort: vi.fn(),
    sortDir: "desc",
    sortKey: null,
    toggleColumn: vi.fn(),
    toggleSummaryCard: vi.fn(),
    visibleColumns: new Set<string>(["name", "status"]),
  });
}

const SEEDED_ROW_IDS = ["ses-1", "ses-2"] as const;
const TWO_SESSIONS_SELECTED = "2 sessions selected";

function seedRows(
  rows = SEEDED_ROW_IDS.map((id) => createAgentSessionListItemFixture({ id }))
): void {
  sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
    data: { list: listWith(rows) },
    isError: false,
    isFetching: false,
    isLoading: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  applyDefaultSessionsViewHooks();
  seedViewState();
  seedRows();
  onlineStatus.mockReturnValue(true);
  installDesktopApiStub({
    getLocalSessionSourceStatus: vi.fn().mockResolvedValue(LOCAL_SOURCE_READY),
    onDbChanged: () => () => undefined,
  });
});

afterEach(() => {
  cleanup();
  restoreDesktopApi();
});

describe("desktop Sessions GridTableV2 keyboard gates (ISS-10188)", () => {
  it.each(GATES)(
    "$name reaches the desktop grid unconditionally",
    async ({ locator }) => {
      await renderSessionsView();

      expect(screen.getAllByRole("columnheader").length).toBeGreaterThan(0);
      expect(document.querySelectorAll(locator).length).toBeGreaterThan(0);
    }
  );

  it.each([{ isOnline: false, state: "offline" }])(
    "withholds selection semantics while $state",
    async ({ isOnline }) => {
      onlineStatus.mockReturnValue(isOnline);
      await renderSessionsView();

      expect(
        document.querySelectorAll(GRID_SELECTABLE_ROW_SELECTOR)
      ).toHaveLength(0);
      expect(dataRows()).toHaveLength(SEEDED_ROW_IDS.length);
      for (const row of dataRows()) {
        expect(row.hasAttribute("aria-selected")).toBe(false);
      }
      const firstRow = dataRows().at(0);
      if (!firstRow) {
        throw new Error("Expected a painted Desktop Sessions row");
      }
      fireEvent.click(firstRow);

      expect(document.querySelectorAll("[aria-live]")).toHaveLength(0);
      expect(
        screen.queryByRole("status", { name: SELECTED_STATUS_NAME })
      ).toBeNull();
      for (const row of dataRows()) {
        expect(row.hasAttribute("aria-selected")).toBe(false);
      }
    }
  );

  it("selects online writable rows and clears them when the Desktop result becomes empty", async () => {
    const writableRows = SEEDED_ROW_IDS.map((id) =>
      createAgentSessionListItemFixture({
        id,
        tagAvailability: ArtifactTagAvailability.Available,
        tagPermissions: { canApply: true, canRemove: false },
      })
    );
    seedRows(writableRows);
    const view = await renderSessionsView();
    fireEvent.click(dataRows()[0]!);
    fireEvent.click(dataRows()[1]!, { ctrlKey: true });
    expect(
      screen.getByRole("toolbar", {
        name: TWO_SESSIONS_SELECTED,
      })
    ).toBeTruthy();

    seedRows([]);
    await rerenderSessionsView(view);

    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.getByText("No sessions selected")).toBeTruthy();

    seedRows(writableRows);
    await rerenderSessionsView(view);

    for (const row of dataRows()) {
      expect(row.getAttribute("aria-selected")).toBe("false");
    }
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("paints every gate's marker on one render, with no key assigned", async () => {
    await renderSessionsView();

    const headers = screen.getAllByRole("columnheader");
    expect(headers.length).toBeGreaterThan(0);
    expect(
      headers.filter((header) => header.hasAttribute("data-grid-cell"))
    ).toHaveLength(headers.length);
    expect(
      document.querySelectorAll("[data-grid-suppressed-tab-stop]").length
    ).toBeGreaterThan(0);
  });
});
