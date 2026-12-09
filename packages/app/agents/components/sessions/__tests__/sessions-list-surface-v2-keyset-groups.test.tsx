import { CustomFieldType } from "@repo/api/src/types/custom-field";
import {
  LIST_QUERY_CUSTOM_FIELD_PREFIX,
  SessionListField,
} from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSIONS_LIST_LOADING_LABEL } from "@repo/app/agents/components/sessions/sessions-list-loading-labels";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import {
  pagedListCellId,
  pagedListUiCellIdFromKeys,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import { DateRange } from "@repo/app/shared/lib/format-utils";
import { GRID_TABLE_SCROLL_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import {
  EMPTY_TABLE_GROUPING,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { GridTableV2Mode } from "@repo/design-system/lib/grid-table-v2-types";
import { SESSION_REPLAY_BLOCK_SELECTOR } from "@repo/design-system/lib/vocabulary/session-replay-block";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSessionCustomFieldFixture,
  createSessionTableRowFixture,
} from "../session-list-fixtures";
import { SESSIONS_RETRY_LABEL } from "../sessions-empty-state";
import { sessionsCustomFieldColumnId } from "../sessions-list-custom-fields";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListPagedSource } from "../sessions-list-surface-v2-props";

const ADA = "00000000-0000-4000-8000-00000000000a";
const BEA = "00000000-0000-4000-8000-00000000000b";
const BEA_BAND = /Bea/;
const ADA_BAND = /Ada/;
const BY_OWNER = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    fieldId: SESSIONS_OWNER_COLUMN_ID,
    order: TableGroupOrder.Custom,
    showEmptyGroups: false,
  },
};
const READER_INPUT_CASES = [
  GridTableV2Mode.Expanded,
  GridTableV2Mode.Compact,
].flatMap((mode) =>
  (["wheel", "touchstart", "pointerdown", "keydown"] as const).map(
    (readerInput) => ({ mode, readerInput })
  )
);
const BY_STATUS = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    fieldId: SESSIONS_STATUS_COLUMN_ID,
    order: TableGroupOrder.Custom,
    showEmptyGroups: true,
  },
};

describe("SessionsListSurfaceV2 grouped per group (PLN-2230 D11)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(READER_INPUT_CASES)(
    "ISS-14257 AC-1 AC-2 AC-3 AC-4 AC-6 keeps Failed anchored and releases paging on $readerInput in $mode mode",
    ({ mode, readerInput }) => {
      const {
        activeCalls,
        completedCalls,
        completedHeader,
        container,
        failedBand,
        failedHeader,
        geometry,
        loadMore,
        makeCompletedEndVisible,
        onCellNearEnd,
        renderSurface,
        rerender,
        scroller,
      } = statusAnchorFixture(mode);
      makeCompletedEndVisible(true);
      onCellNearEnd.mockClear();
      fireEvent.scroll(scroller);
      expect(failedHeader.getBoundingClientRect().top).toBe(450);
      expect(activeCalls()).toHaveLength(1);
      expect(completedCalls()).toHaveLength(1);

      geometry.failedTop += 200;
      rerender(renderSurface(2));
      expect(scroller.scrollTop).toBe(200);
      expect(failedHeader.getBoundingClientRect().top).toBe(450);
      makeCompletedEndVisible(true);
      fireEvent.scroll(scroller);
      expect(activeCalls()).toHaveLength(1);
      expect(completedCalls()).toHaveLength(1);

      geometry.failedTop += 80;
      rerender(
        renderSurface(
          2,
          "status-view",
          new Set([pagedListUiCellIdFromKeys(SESSION_STATUS.INACTIVE)])
        )
      );
      expect(scroller.scrollTop).toBe(280);
      expect(failedHeader.getBoundingClientRect().top).toBe(450);
      expect(
        within(cellGroup(container, [SESSION_STATUS.INACTIVE, null])).getByText(
          SESSIONS_LIST_LOADING_LABEL
        )
      ).toBeTruthy();
      makeCompletedEndVisible(true);
      fireEvent.scroll(scroller);
      expect(activeCalls()).toHaveLength(1);
      expect(completedCalls()).toHaveLength(1);

      geometry.failedTop += 120;
      rerender(renderSurface(3));
      expect(scroller.scrollTop).toBe(400);
      expect(failedHeader.getBoundingClientRect().top).toBe(450);
      makeCompletedEndVisible(true);
      fireEvent.scroll(scroller);
      expect(activeCalls()).toHaveLength(1);
      expect(completedCalls()).toHaveLength(1);

      const failedCell = pagedListUiCellIdFromKeys(SESSION_STATUS.ERROR);
      const failedCalls = () =>
        onCellNearEnd.mock.calls.filter(([cellId]) => cellId === failedCell);
      const failedCallsBefore = failedCalls().length;
      const failedEnd = groupEnd(failedBand);
      if (!(failedEnd instanceof HTMLElement)) {
        throw new Error("Failed group has no measurable end");
      }
      failedEnd.getBoundingClientRect = () => new DOMRect(0, 480, 800, 32);
      fireEvent.scroll(scroller);
      expect(failedCalls()).toHaveLength(failedCallsBefore + 1);
      expect(activeCalls()).toHaveLength(1);
      expect(completedCalls()).toHaveLength(1);
      makeCompletedEndVisible();
      fireEvent(scroller, new globalThis.Event(readerInput, { bubbles: true }));
      fireEvent.scroll(scroller);
      expect(completedCalls()).toHaveLength(2);

      expect(within(failedBand).getByText("failed-1")).toBeTruthy();
      expect(within(failedBand).getByText("10")).toBeTruthy();
      expect(
        within(cellGroup(container, [SESSION_STATUS.ACTIVE, null])).getByText(
          "0"
        )
      ).toBeTruthy();
      expect(
        within(cellGroup(container, [SESSION_STATUS.INACTIVE, null])).getByText(
          "75"
        )
      ).toBeTruthy();
      expect(loadMore).not.toHaveBeenCalled();
      geometry.failedTop += 200;
      rerender(renderSurface(4));
      expect(scroller.scrollTop).toBe(600);
      expect(failedHeader.getBoundingClientRect().top).toBe(450);
      makeCompletedEndVisible();
      fireEvent.scroll(scroller);
      expect(completedCalls()).toHaveLength(2);

      rerender(renderSurface(4, "different-query"));
      expect(scroller.scrollTop).toBe(0);
      expect(failedHeader.getBoundingClientRect().top).toBe(1050);
      onCellNearEnd.mockClear();
      makeCompletedEndVisible();
      fireEvent.scroll(scroller);
      expect(completedCalls()).toHaveLength(1);
      fireEvent.click(completedHeader);
      expect(completedHeader.getAttribute("aria-expanded")).toBe("false");
      expect(within(failedBand).getByText("failed-1")).toBeTruthy();
    }
  );

  it.each(READER_INPUT_CASES)(
    "ISS-14257 AC-4 reloads only the suppressed cell whose end stays intersecting after $readerInput in $mode mode",
    async ({ mode, readerInput }) => {
      const emit = vi.fn();
      const observe = vi.fn();
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(callback: IntersectionObserverCallback) {
            emit.mockImplementation(callback);
          }
          observe = observe;
          unobserve = vi.fn();
          disconnect = vi.fn();
        }
      );
      const {
        activeCalls,
        completedCalls,
        container,
        failedBand,
        failedHeader,
        geometry,
        makeCompletedEndVisible,
        onCellNearEnd,
        renderSurface,
        rerender,
        scroller,
      } = statusAnchorFixture(mode);
      const cellEnd = (status: string) =>
        groupEnd(cellGroup(container, [status, null]));
      const intersect = (status: string) =>
        act(() =>
          emit([{ isIntersecting: true, target: cellEnd(status) }], {})
        );
      makeCompletedEndVisible(true);
      expect(observe).toHaveBeenCalledWith(cellEnd(SESSION_STATUS.INACTIVE));
      onCellNearEnd.mockClear();
      fireEvent.scroll(scroller);
      expect(activeCalls()).toHaveLength(0);
      expect(completedCalls()).toHaveLength(0);
      intersect(SESSION_STATUS.ACTIVE);
      intersect(SESSION_STATUS.INACTIVE);
      expect(activeCalls()).toHaveLength(1);
      expect(completedCalls()).toHaveLength(1);

      geometry.failedTop += 200;
      rerender(renderSurface(2));
      expect(scroller.scrollTop).toBe(200);
      expect(failedHeader.getBoundingClientRect().top).toBe(450);
      makeCompletedEndVisible();
      await waitFor(() =>
        expect(observe).toHaveBeenCalledWith(cellEnd(SESSION_STATUS.INACTIVE))
      );
      intersect(SESSION_STATUS.INACTIVE);
      expect(completedCalls()).toHaveLength(1);
      const failedCell = pagedListUiCellIdFromKeys(SESSION_STATUS.ERROR);
      const failedCalls = () =>
        onCellNearEnd.mock.calls.filter(([cellId]) => cellId === failedCell);
      const failedEnd = groupEnd(failedBand);
      if (!(failedEnd instanceof HTMLElement)) {
        throw new Error("Failed group has no measurable end");
      }
      failedEnd.getBoundingClientRect = () => new DOMRect(0, 480, 800, 32);
      expect(failedCalls()).toHaveLength(0);

      fireEvent(scroller, new globalThis.Event(readerInput, { bubbles: true }));
      expect(completedCalls()).toHaveLength(2);
      expect(activeCalls()).toHaveLength(1);
      expect(failedCalls()).toHaveLength(0);
    }
  );

  it("renders every server group with its count, even one with no rows loaded, and reports what it groups by", async () => {
    const row = createSessionTableRowFixture({
      id: "ada-1",
      name: "Ada's session",
      owner: { id: ADA, name: "Ada" },
    });
    const onGroupedViewChange = vi.fn();

    render(
      <SessionsListSurfaceV2
        initialDateRange={DateRange.AllTime}
        initialGrouping={BY_OWNER}
        mode="expanded"
        onGroupedViewChange={onGroupedViewChange}
        pagedSource={groupedSource([row.id])}
        resolveOwnerName={(id) => (id === BEA ? "Bea" : undefined)}
        rows={[row]}
        usage={undefined}
      />
    );

    const bea = screen.getByRole("button", { name: BEA_BAND });
    const ada = screen.getByRole("button", { name: ADA_BAND });
    expect(within(bea).getByText("40")).toBeTruthy();
    expect(within(ada).getByText("9")).toBeTruthy();
    expect(screen.getByText("Ada's session")).toBeTruthy();
    await waitFor(() =>
      expect(onGroupedViewChange).toHaveBeenLastCalledWith({
        grouping: BY_OWNER,
        collapsedGroups: {},
      })
    );
  });

  it("renders the bands, not the empty state, before any group's rows load", () => {
    render(
      <SessionsListSurfaceV2
        controlledView={{
          onChange: vi.fn(),
          readState: SessionsListReadState.Settled,
          totalRows: 49,
          value: {
            sortBy: null,
            sortDir: "asc",
            grouping: BY_OWNER,
            facets: DEFAULT_SESSION_FACET_FILTERS,
            dateRange: DateRange.AllTime,
            visibleColumnIds: new Set([SESSIONS_OWNER_COLUMN_ID]),
            page: 0,
            scopeUserId: null,
          },
        }}
        mode="expanded"
        pagedSource={groupedSource([])}
        resolveOwnerName={(id) => (id === BEA ? "Bea" : "Ada")}
        rows={[]}
        usage={undefined}
      />
    );

    expect(
      within(screen.getByRole("button", { name: BEA_BAND })).getByText("40")
    ).toBeTruthy();
    expect(
      within(screen.getByRole("button", { name: ADA_BAND })).getByText("9")
    ).toBeTruthy();
  });

  it("renders next-page loading rows after the retained grouped Sessions row", () => {
    const row = createSessionTableRowFixture({
      id: "ada-1",
      name: "Ada's session",
      owner: { id: ADA, name: "Ada" },
    });
    const source = groupedSource([row.id]);
    const { container } = render(
      <SessionsListSurfaceV2
        initialDateRange={DateRange.AllTime}
        initialGrouping={BY_OWNER}
        mode="expanded"
        pagedSource={{
          ...source,
          rows: [row],
          isFetchingNextPage: true,
          loadingLabel: SESSIONS_LIST_LOADING_LABEL,
        }}
        rows={[row]}
        usage={undefined}
      />
    );

    expect(screen.getByText("Ada's session")).toBeTruthy();
    expect(screen.getByText(SESSIONS_LIST_LOADING_LABEL)).toBeTruthy();
    expect(
      container.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
  });

  it("ISS-13708 AC-3 (ISS-13697 ruling) renders next-page loading rows under the band that is paging, and none at the end of the list", () => {
    const bea = createSessionTableRowFixture({
      id: "bea-1",
      name: "Bea's session",
      owner: { id: BEA, name: "Bea" },
    });
    const ada = createSessionTableRowFixture({
      id: "ada-1",
      name: "Ada's session",
      owner: { id: ADA, name: "Ada" },
    });
    const { container } = render(
      <SessionsListSurfaceV2
        initialDateRange={DateRange.AllTime}
        initialGrouping={BY_OWNER}
        mode="expanded"
        pagedSource={{
          ...groupedSource([ada.id]),
          rows: [bea, ada],
          cellRowIds: {
            [pagedListCellId(BEA, null)]: [bea.id],
            [pagedListCellId(ADA, null)]: [ada.id],
          },
          isFetchingNextPage: true,
          loadingCellIds: new Set([pagedListUiCellIdFromKeys(BEA)]),
          loadingLabel: SESSIONS_LIST_LOADING_LABEL,
        }}
        rows={[bea, ada]}
        usage={undefined}
      />
    );

    const beaBand = cellGroup(container, [BEA, null]);
    const adaBand = cellGroup(container, [ADA, null]);
    expect(within(beaBand).getByText("Bea's session")).toBeTruthy();
    expect(within(adaBand).getByText("Ada's session")).toBeTruthy();
    expect(
      beaBand.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
    expect(within(beaBand).getByText(SESSIONS_LIST_LOADING_LABEL)).toBeTruthy();
    expect(adaBand.querySelector("[data-paged-list-loading-row]")).toBeNull();
    expect(
      container.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
  });

  it("ISS-13708 AC-3 (ISS-13697 ruling) puts a band's loading rows after its inline-create row, keeping one navigable after-row cell", () => {
    const ada = createSessionTableRowFixture({
      id: "ada-1",
      name: "Ada's session",
      owner: { id: ADA, name: "Ada" },
    });
    const { container } = render(
      <SessionsListSurfaceV2
        initialDateRange={DateRange.AllTime}
        initialGrouping={BY_OWNER}
        inlineCreate={{ label: INLINE_CREATE_LABEL, onCreate: vi.fn() }}
        mode="expanded"
        pagedSource={{
          ...groupedSource([ada.id]),
          rows: [ada],
          isFetchingNextPage: true,
          loadingCellIds: new Set([pagedListUiCellIdFromKeys(ADA)]),
          loadingLabel: SESSIONS_LIST_LOADING_LABEL,
        }}
        rows={[ada]}
        usage={undefined}
      />
    );

    const adaBand = cellGroup(container, [ADA, null]);
    const inlineCreate = within(adaBand).getByText(INLINE_CREATE_LABEL);
    const loading = adaBand.querySelector<HTMLElement>('[aria-busy="true"]');
    expect(loading).not.toBeNull();
    expect(
      adaBand.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
    if (!loading) {
      throw new Error("expected the band's loading row");
    }
    expect(inlineCreate.compareDocumentPosition(loading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(
      adaBand.querySelectorAll(
        '[data-grid-row-id^="__grid-after__"] [data-grid-cell]'
      )
    ).toHaveLength(1);
  });

  it("ISS-13708 AC-3 (ISS-13697 ruling) draws no loading rows after the list for a grouped walk whose loading set names no band", () => {
    const ada = createSessionTableRowFixture({
      id: "ada-1",
      name: "Ada's session",
      owner: { id: ADA, name: "Ada" },
    });
    const { container } = render(
      <SessionsListSurfaceV2
        initialDateRange={DateRange.AllTime}
        initialGrouping={BY_OWNER}
        mode="expanded"
        pagedSource={{
          ...groupedSource([ada.id]),
          rows: [ada],
          isFetchingNextPage: true,
          loadingCellIds: new Set(),
          loadingLabel: SESSIONS_LIST_LOADING_LABEL,
        }}
        rows={[ada]}
        usage={undefined}
      />
    );

    expect(
      within(cellGroup(container, [ADA, null])).getByText("Ada's session")
    ).toBeTruthy();
    expect(container.querySelector("[data-paged-list-loading-row]")).toBeNull();
  });

  it("ISS-13708 AC-3 (ISS-13697 ruling) renders next-page loading rows under the sub-group that is paging, and nowhere else", () => {
    const claude = createSessionTableRowFixture({
      id: "ada-claude",
      name: "Ada on Claude",
      owner: { id: ADA, name: "Ada" },
      harness: "claude",
    });
    const codex = createSessionTableRowFixture({
      id: "ada-codex",
      name: "Ada on Codex",
      owner: { id: ADA, name: "Ada" },
      harness: "codex",
    });
    const { container } = render(
      <SessionsListSurfaceV2
        initialDateRange={DateRange.AllTime}
        initialGrouping={{
          ...BY_OWNER,
          secondary: {
            fieldId: SESSIONS_HARNESS_COLUMN_ID,
            order: TableGroupOrder.Custom,
            showEmptyGroups: false,
          },
        }}
        mode="expanded"
        pagedSource={{
          ...groupedSource([]),
          rows: [claude, codex],
          groups: [
            {
              key: ADA,
              count: 9,
              subgroups: [
                { key: "claude", count: 5 },
                { key: "codex", count: 4 },
              ],
            },
          ],
          groupRequest: {
            groupBy: SessionListField.User,
            secondaryGroupBy: SessionListField.Harness,
          },
          cellRowIds: {
            [pagedListCellId(ADA, "claude")]: [claude.id],
            [pagedListCellId(ADA, "codex")]: [codex.id],
          },
          isFetchingNextPage: true,
          loadingCellIds: new Set([pagedListUiCellIdFromKeys(ADA, "claude")]),
          loadingLabel: SESSIONS_LIST_LOADING_LABEL,
        }}
        rows={[claude, codex]}
        usage={undefined}
      />
    );

    const claudeCell = cellGroup(container, [ADA, "claude"]);
    const codexCell = cellGroup(container, [ADA, "codex"]);
    expect(within(claudeCell).getByText("Ada on Claude")).toBeTruthy();
    expect(within(codexCell).getByText("Ada on Codex")).toBeTruthy();
    expect(
      claudeCell.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
    expect(codexCell.querySelector("[data-paged-list-loading-row]")).toBeNull();
    expect(
      container.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
  });

  it("follows the held bands with the failed-read Retry when the walk can no longer continue", () => {
    const row = createSessionTableRowFixture({
      id: "ada-1",
      owner: { id: ADA, name: "Ada" },
    });
    const refetch = vi.fn();
    const props = {
      initialDateRange: DateRange.AllTime,
      initialGrouping: BY_OWNER,
      mode: "expanded",
      rows: [row],
      usage: undefined,
    } as const;
    const { rerender } = render(
      <SessionsListSurfaceV2
        {...props}
        pagedSource={{ ...groupedSource([row.id]), refetch }}
      />
    );
    expect(
      screen.queryByRole("button", { name: SESSIONS_RETRY_LABEL })
    ).toBeNull();

    rerender(
      <SessionsListSurfaceV2
        {...props}
        pagedSource={{
          ...groupedSource([row.id]),
          isContinuationError: true,
          isError: true,
          refetch,
        }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: SESSIONS_RETRY_LABEL }));

    expect(screen.getByRole("button", { name: ADA_BAND })).toBeTruthy();
    expect(refetch).toHaveBeenCalledWith({ cancelRefetch: false });
  });

  it("bands a custom-field grouping by the server's keys, naming a band no row has reached by its option (PLN-2230 T-6.6)", () => {
    const stage = createSessionCustomFieldFixture({
      id: STAGE_FIELD_ID,
      name: "Stage",
      fieldType: CustomFieldType.Enum,
      enumOptions: [
        {
          id: "opt-review",
          customFieldId: STAGE_FIELD_ID,
          name: "Review",
          color: "blue",
          enabled: true,
          sortOrder: 0,
        },
      ],
    });

    render(
      <SessionsListSurfaceV2
        customFields={{ fields: [stage], valuesBySessionId: new Map() }}
        initialDateRange={DateRange.AllTime}
        initialGrouping={{
          ...EMPTY_TABLE_GROUPING,
          primary: {
            fieldId: sessionsCustomFieldColumnId(STAGE_FIELD_ID),
            order: TableGroupOrder.Custom,
            showEmptyGroups: false,
          },
        }}
        mode="expanded"
        pagedSource={{
          ...groupedSource([]),
          groups: [{ key: "opt-review", count: 7 }],
          groupRequest: {
            groupBy: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${STAGE_FIELD_ID}`,
          },
          cellRowIds: {},
        }}
        rows={[]}
        usage={undefined}
      />
    );

    expect(
      within(screen.getByRole("button", { name: REVIEW_BAND })).getByText("7")
    ).toBeTruthy();
  });
});

function cellGroup(
  container: HTMLElement,
  keys: [string, string | null]
): HTMLElement {
  const group = container.querySelector<HTMLElement>(
    `[data-grid-cell-id='${JSON.stringify(keys)}']`
  );
  if (!group) {
    throw new Error(`no rowgroup for cell ${JSON.stringify(keys)}`);
  }
  return group;
}

const INLINE_CREATE_LABEL = "Create in this band";
const STAGE_FIELD_ID = "0197f3c2-0000-7000-8000-0000000000aa";
const REVIEW_BAND = /Review/;

function groupedSource(adaRowIds: string[]): SessionsListPagedSource {
  return {
    rows: [],
    total: 49,
    hasData: true,
    hasMore: true,
    loadedVersion: 1,
    isLoading: false,
    isFetching: false,
    isFetchingNextPage: false,
    isError: false,
    loadMore: () => undefined,
    refetch: () => undefined,
    queryIdentity: [],
    restoreKey: null,
    loadingLabel: "",
    batchColumns: [],
    groups: [
      { key: BEA, count: 40 },
      { key: ADA, count: 9 },
    ],
    groupRequest: { groupBy: SessionListField.User },
    cellRowIds: { [pagedListCellId(ADA, null)]: adaRowIds },
  };
}

function statusAnchorFixture(mode: GridTableV2Mode) {
  const completed = [0, 1, 2, 3].map((index) =>
    createSessionTableRowFixture({
      id: `completed-${index}`,
      name: `completed-${index}`,
      status: SESSION_STATUS.INACTIVE,
    })
  );
  const failed = createSessionTableRowFixture({
    id: "failed-1",
    name: "failed-1",
    status: SESSION_STATUS.ERROR,
  });
  const loadMore = vi.fn();
  const onCellNearEnd = vi.fn();
  const source = (
    count: number,
    queryIdentity: string,
    loadingCellIds: ReadonlySet<string>
  ): SessionsListPagedSource => ({
    ...groupedSource([]),
    rows: [...completed.slice(0, count), failed],
    total: 85,
    loadedVersion: count,
    isFetchingNextPage: loadingCellIds.size > 0,
    loadingCellIds,
    loadingLabel: SESSIONS_LIST_LOADING_LABEL,
    queryIdentity: [queryIdentity],
    groupedContinuation: {
      hasMore: true,
      isFetching: false,
      isReady: true,
      loadedVersion: count,
      loadMore,
      onCellNearEnd,
    },
    groups: [
      { key: SESSION_STATUS.ACTIVE, count: 0 },
      { key: SESSION_STATUS.INACTIVE, count: 75 },
      { key: SESSION_STATUS.ERROR, count: 10 },
    ],
    groupRequest: { groupBy: SessionListField.Status },
    cellRowIds: {
      [pagedListCellId(SESSION_STATUS.ACTIVE, null)]: [],
      [pagedListCellId(SESSION_STATUS.INACTIVE, null)]: completed
        .slice(0, count)
        .map((row) => row.id),
      [pagedListCellId(SESSION_STATUS.ERROR, null)]: [failed.id],
    },
  });
  const renderSurface = (
    count: number,
    queryIdentity = "status-view",
    loadingCellIds: ReadonlySet<string> = new Set()
  ) => (
    <SessionsListSurfaceV2
      initialDateRange={DateRange.AllTime}
      initialGrouping={BY_STATUS}
      mode={mode}
      pagedSource={source(count, queryIdentity, loadingCellIds)}
      rows={[...completed.slice(0, count), failed]}
      usage={undefined}
    />
  );
  const { container, rerender } = render(renderSurface(1));
  const scroller = screen.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID);
  const completedHeader = cellGroup(container, [
    SESSION_STATUS.INACTIVE,
    null,
  ]).querySelector<HTMLElement>("[data-grid-group-toggle]");
  const failedBand = cellGroup(container, [SESSION_STATUS.ERROR, null]);
  const failedHeader = failedBand.querySelector<HTMLElement>(
    "[data-grid-group-toggle]"
  );
  if (!(completedHeader && failedHeader)) {
    throw new Error("Status group headers did not render");
  }
  const geometry = { failedTop: 450 };
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 800, 500);
  completedHeader.getBoundingClientRect = () =>
    new DOMRect(0, 100 - scroller.scrollTop, 800, 32);
  failedHeader.getBoundingClientRect = () =>
    new DOMRect(0, geometry.failedTop - scroller.scrollTop, 800, 32);
  const makeCompletedEndVisible = (activeVisible = false) => {
    for (const status of [SESSION_STATUS.ACTIVE, SESSION_STATUS.ERROR]) {
      const end = groupEnd(cellGroup(container, [status, null]));
      if (!(end instanceof HTMLElement)) {
        throw new Error("Status group has no measurable end");
      }
      end.getBoundingClientRect = () =>
        new DOMRect(
          0,
          status === SESSION_STATUS.ACTIVE && activeVisible ? 420 : 1600,
          800,
          32
        );
    }
    const end = groupEnd(cellGroup(container, [SESSION_STATUS.INACTIVE, null]));
    if (!(end instanceof HTMLElement)) {
      throw new Error("Completed group has no measurable end");
    }
    end.getBoundingClientRect = () => new DOMRect(0, 420, 800, 32);
  };
  const activeCell = pagedListUiCellIdFromKeys(SESSION_STATUS.ACTIVE);
  const completedCell = pagedListUiCellIdFromKeys(SESSION_STATUS.INACTIVE);
  const activeCalls = () =>
    onCellNearEnd.mock.calls.filter(([cellId]) => cellId === activeCell);
  const completedCalls = () =>
    onCellNearEnd.mock.calls.filter(([cellId]) => cellId === completedCell);
  return {
    activeCalls,
    completedCalls,
    completedHeader,
    container,
    failedBand,
    failedHeader,
    geometry,
    loadMore,
    makeCompletedEndVisible,
    onCellNearEnd,
    renderSurface,
    rerender,
    scroller,
  };
}

function groupEnd(group: Element): Element | null {
  const last = group.lastElementChild;
  return last?.matches(SESSION_REPLAY_BLOCK_SELECTOR)
    ? last.lastElementChild
    : last;
}
