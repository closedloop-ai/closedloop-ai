// @vitest-environment jsdom

import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  pagedListCellId,
  pagedListUiCellId,
  usePagedListCells,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { ContextMenuItem } from "@repo/design-system/components/ui/context-menu";
import { GROUPED_ROW_LEAD_PADDING_CLASS } from "@repo/design-system/components/ui/grid-table-v2-grouped-rows";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { GenericArtifactStatus } from "../../../generic-artifact-status";
import { ArtifactKind, type GenericArtifact } from "../../fixtures";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { artifactSavedViewRecordSchema } from "../artifact-saved-views";
import { GenericArtifactListView } from "../artifact-shells";
import {
  listRow,
  renderListController,
} from "./support/list-controller-harness";

const rows = [
  listRow("one", {
    kind: ArtifactKind.Document,
    owner: "Ada",
    ownerId: "ada-1",
  }),
  listRow("two", {
    kind: ArtifactKind.Document,
    owner: "Ada",
    ownerId: "ada-2",
  }),
];
const referenceRows = rows.slice(0, 1);
const EXECUTED_MENU_ITEM = /Executed$/;
const PRODUCTION_LEAD = /^Production /;
const EXPECTED_LEAD_SHIMMER_TRACK = {
  utility: "1",
  lead: "2",
  loadingLead: "2",
  sameTemplate: true,
  trailingReserved: true,
};
const referenceWrites = vi.fn();
const reconciliationWrites = vi.fn();
let reconciliationController:
  | ReturnType<typeof useGenericArtifactListController>
  | undefined;
beforeEach(() => {
  window.history.replaceState({}, "", "/");
  localStorage.clear();
  reconciliationWrites.mockClear();
  reconciliationController = undefined;
  referenceWrites.mockClear();
});

function MountedHost({
  appendLoading = false,
  defaultGroupBy = "none",
  defaultSecondaryGroupBy,
  inlineCreate = false,
  loadedColumnValues,
  onNearEnd,
  pagedSource,
  nameOnly = false,
  resultsRef,
  wideColumns = false,
}: {
  appendLoading?: boolean;
  defaultGroupBy?: string;
  defaultSecondaryGroupBy?: string;
  inlineCreate?: boolean;
  loadedColumnValues?: ReadonlyMap<string, string>;
  onNearEnd?: () => void;
  pagedSource?: PagedListSource<GenericArtifact>;
  nameOnly?: boolean;
  resultsRef?: (element: HTMLDivElement | null) => void;
  wideColumns?: boolean;
} = {}) {
  const controller = useGenericArtifactListController({
    artifacts: pagedSource?.rows ?? rows,
    onOpenArtifact: vi.fn(),
    controlledArtifacts: true,
    defaultGroupBy,
    inlineCreate: inlineCreate ? { enabled: true } : undefined,
    defaultVisibleColumnIds: visibleColumnIdsFor(nameOnly, wideColumns),
    showAddFieldButton: true,
  });
  useEffect(() => {
    if (defaultSecondaryGroupBy) {
      controller.setSecondaryGroupBy(defaultSecondaryGroupBy);
    }
  }, [controller.setSecondaryGroupBy, defaultSecondaryGroupBy]);
  return (
    <GenericArtifactListView
      controller={controller}
      host={{
        appendLoading: appendLoading ? (
          <div
            aria-busy="true"
            className="space-y-3 p-4"
            data-testid="append-loading"
          >
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
          </div>
        ) : undefined,
        summary: <div>Canonical metrics</div>,
        creation: <div>Real field dialog</div>,
        bulkActions: null,
        pagination: <div>Authoritative pagination</div>,
        onNearEnd,
        pagedSource,
        resultsRef,
        renderCell: (column, row) => (
          <span>
            {column === "owner" && loadedColumnValues?.has(row.id)
              ? loadedColumnValues.get(row.id)
              : `${column}:${row.id}`}
          </span>
        ),
        renderLead: (row) => <span>Production {row.title}</span>,
        renderRowContextMenu: (row) => (
          <ContextMenuItem>Actions for {row.title}</ContextMenuItem>
        ),
      }}
    />
  );
}

function visibleColumnIdsFor(nameOnly: boolean, wideColumns: boolean) {
  if (nameOnly) {
    return [];
  }
  return wideColumns
    ? ["owner", "status", "priority", "updated", "tags"]
    : ["owner", "status"];
}

function MountedReferenceList() {
  const controller = useGenericArtifactListController({
    artifacts: referenceRows,
    defaultVisibleColumnIds: [],
    controlledArtifacts: true,
    onArtifactsChange: referenceWrites,
    onOpenArtifact: vi.fn(),
  });
  return <GenericArtifactListView controller={controller} host={{}} />;
}

function ReconciliationHost() {
  const controller = useGenericArtifactListController({
    artifacts: rows,
    onOpenArtifact: vi.fn(),
    controlledArtifacts: true,
  });
  reconciliationController = controller;
  return (
    <GenericArtifactListView
      controller={{
        ...controller,
        reconcileSelection: (renderedRows) => {
          reconciliationWrites(renderedRows);
          controller.reconcileSelection(renderedRows);
        },
      }}
      host={{}}
    />
  );
}
describe("production ports on exact prototype renderer", () => {
  it("keeps append skeletons inside the full-width grid track without remounting rows", () => {
    const restoreWidth = stubContainerWidthPx(800);
    const pagedSource: PagedListSource<GenericArtifact> = {
      queryIdentity: ["org-1", "documents"],
      restoreKey: null,
      loadingLabel: "Loading documents…",
      rows,
      total: 3,
      hasData: true,
      hasMore: true,
      loadedVersion: 1,
      isLoading: false,
      isFetching: false,
      isFetchingNextPage: false,
      isError: false,
      loadMore: vi.fn(),
      refetch: vi.fn(),
      batchColumns: [],
    };
    try {
      const { rerender } = render(
        <MountedHost pagedSource={pagedSource} wideColumns />,
        { wrapper: PageUrlNavigation }
      );
      expect(screen.queryByTestId("append-loading")).toBeNull();
      const initialGrid = screen.getByRole("grid");
      const initialLead = screen.getAllByText(PRODUCTION_LEAD)[0];

      rerender(
        <MountedHost appendLoading pagedSource={pagedSource} wideColumns />
      );
      const grid = screen.getByRole("grid");
      expect(grid).toBe(initialGrid);
      expect(screen.getAllByText(PRODUCTION_LEAD)[0]).toBe(initialLead);
      const loading = screen.getByTestId("append-loading");
      const widthContext = loading.parentElement?.parentElement;
      expect(widthContext).not.toBeNull();
      expect(widthContext).toContainElement(grid);
      expect(widthContext).toHaveClass("min-w-fit");
      expect(loading.parentElement).toHaveClass("w-full");
      const visibleColumns = grid.querySelectorAll('[role="columnheader"]');
      expect(visibleColumns.length).toBeGreaterThan(5);
      expect(Number(grid.getAttribute("aria-colcount"))).toBeGreaterThanOrEqual(
        visibleColumns.length
      );
      expect(screen.getAllByText(PRODUCTION_LEAD)).toHaveLength(2);
      expect(loading.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
        3
      );
      rerender(<MountedHost pagedSource={pagedSource} wideColumns />);
      expect(screen.getByRole("grid")).toBe(initialGrid);
      expect(screen.getAllByText(PRODUCTION_LEAD)[0]).toBe(initialLead);
    } finally {
      restoreWidth();
    }
  });
  it("session AC-004 (ISS-13697 Daveth ruling) places loading rows beneath only the group fetching its next page", () => {
    const pagedSource = loadingPagedSource(generatedLoadingCellIds("ada-1"));
    render(<MountedHost defaultGroupBy="owner" pagedSource={pagedSource} />, {
      wrapper: PageUrlNavigation,
    });

    const firstGroup = document.querySelector<HTMLElement>(
      `[data-grid-cell-id='${JSON.stringify(["ada-1", null])}']`
    );
    const otherGroup = document.querySelector<HTMLElement>(
      `[data-grid-cell-id='${JSON.stringify(["ada-2", null])}']`
    );
    expect(firstGroup).not.toBeNull();
    expect(otherGroup).not.toBeNull();
    expect(firstGroup?.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(
      firstGroup?.querySelector('[aria-busy="true"] [role="gridcell"]')
    ).toHaveTextContent("Loading documents…");
    expect(otherGroup?.querySelector('[aria-busy="true"]')).toBeNull();
    expect(
      firstGroup?.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
    expect(
      firstGroup?.querySelector("[data-paged-list-loading-row]")
        ?.firstElementChild
    ).toHaveClass(GROUPED_ROW_LEAD_PADDING_CLASS);
    expect(
      firstGroup?.querySelector<HTMLElement>("[data-paged-list-loading-row]")
        ?.style.gridTemplateColumns
    ).toBe(
      firstGroup?.querySelector<HTMLElement>("[data-grid-row]")?.style
        .gridTemplateColumns
    );
    expect(leadShimmerTrackEvidence(firstGroup)).toEqual(
      EXPECTED_LEAD_SHIMMER_TRACK
    );
  });

  it("gives grouped loading a row and navigable label cell inside its rowgroup", () => {
    render(
      <MountedHost
        defaultGroupBy="owner"
        pagedSource={loadingPagedSource(generatedLoadingCellIds("ada-1"))}
      />,
      { wrapper: PageUrlNavigation }
    );

    const group = document.querySelector<HTMLElement>(
      `[data-grid-cell-id='${JSON.stringify(["ada-1", null])}']`
    );
    expect(group).toHaveAttribute("role", "rowgroup");
    expect(group?.closest('[role="grid"]')).toHaveAttribute("role", "grid");
    const loadingRow = group?.querySelector<HTMLElement>('[aria-busy="true"]');
    expect(loadingRow).toHaveAttribute("role", "row");
    expect(loadingRow).toHaveAttribute("data-grid-row");
    expect(loadingRow).toHaveAttribute(
      "data-grid-row-id",
      "__grid-after__group:ada-1"
    );
    expect(loadingRow).not.toHaveAttribute("aria-rowindex");
    const cell = loadingRow?.querySelector<HTMLElement>('[role="gridcell"]');
    expect(cell).toHaveAttribute("aria-colindex", "2");
    expect(cell).toHaveAttribute("data-grid-cell");
    expect(cell).toHaveAttribute("tabindex");
    expect(cell).toHaveTextContent("Loading documents…");
  });

  it("keeps one navigable after-row cell when inline create and loading share a group", () => {
    render(
      <MountedHost
        defaultGroupBy="owner"
        inlineCreate
        pagedSource={loadingPagedSource(generatedLoadingCellIds("ada-1"))}
      />,
      { wrapper: PageUrlNavigation }
    );

    const group = document.querySelector<HTMLElement>(
      `[data-grid-cell-id='${JSON.stringify(["ada-1", null])}']`
    );
    expect(group?.querySelector("[data-inline-create-row]")).toHaveAttribute(
      "role",
      "row"
    );
    const loadingRow = group?.querySelector<HTMLElement>('[aria-busy="true"]');
    expect(loadingRow).toHaveAttribute("role", "row");
    expect(loadingRow?.querySelector('[role="gridcell"]')).toHaveTextContent(
      "Loading documents…"
    );
    expect(
      group?.querySelectorAll(
        '[data-grid-row-id^="__grid-after__"] [data-grid-cell]'
      )
    ).toHaveLength(1);
  });

  it("session AC-004 (ISS-13697 Daveth ruling) places a secondary cell's loading rows beneath its subgroup", () => {
    const pagedSource = loadingPagedSource(
      generatedLoadingCellIds("ada-1", ARTIFACT_STATUS_ROOT.InReview)
    );
    render(
      <MountedHost
        defaultGroupBy="owner"
        defaultSecondaryGroupBy="status"
        pagedSource={pagedSource}
      />,
      { wrapper: PageUrlNavigation }
    );

    const loading = screen.getByText("Loading documents…");
    const subgroup = loading.closest<HTMLElement>(
      `[data-grid-cell-id='${JSON.stringify(["ada-1", ARTIFACT_STATUS_ROOT.InReview])}']`
    );
    expect(subgroup).not.toBeNull();
    expect(
      subgroup?.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
    expect(
      subgroup?.querySelector("[data-paged-list-loading-row]")
        ?.firstElementChild
    ).toHaveClass(GROUPED_ROW_LEAD_PADDING_CLASS);
    expect(
      document.querySelector(
        `[data-grid-cell-id='${JSON.stringify(["ada-2", ARTIFACT_STATUS_ROOT.InReview])}'] [aria-busy="true"]`
      )
    ).toBeNull();
    expect(leadShimmerTrackEvidence(subgroup)).toEqual(
      EXPECTED_LEAD_SHIMMER_TRACK
    );
  });

  it("session AC-004 (ISS-13697 Daveth ruling) keeps a narrow subgroup's loading rows beneath its cards and the other group idle", () => {
    // The shipped grid draws cards in its one-column phone projection when
    // every data column is hidden (ISS-14200), including after ISS-14491 AC-8.
    const restoreViewport = stubResponsiveNarrowViewport(true).restore;
    const restoreWidth = stubContainerWidthPx(390);
    try {
      render(
        <MountedHost
          defaultGroupBy="owner"
          defaultSecondaryGroupBy="status"
          nameOnly
          pagedSource={loadingPagedSource(
            generatedLoadingCellIds("ada-1", ARTIFACT_STATUS_ROOT.InReview)
          )}
        />,
        { wrapper: PageUrlNavigation }
      );
      expect(document.querySelectorAll("[data-grid-card-id]")).toHaveLength(2);
      const subgroup = document.querySelector<HTMLElement>(
        `[data-grid-cell-id='${JSON.stringify(["ada-1", ARTIFACT_STATUS_ROOT.InReview])}']`
      );
      expect(subgroup).not.toBeNull();
      expect(subgroup?.querySelectorAll("[data-grid-card-id]")).toHaveLength(1);
      expect(
        subgroup?.querySelectorAll("[data-paged-list-loading-row]")
      ).toHaveLength(6);
      const loadingRow = subgroup?.querySelector<HTMLElement>(
        "[data-paged-list-loading-row]"
      );
      expect(loadingRow?.style.gridTemplateColumns).toBe("minmax(0, 1fr)");
      expect(
        loadingRow?.querySelectorAll('[data-slot="skeleton"]')
      ).toHaveLength(1);
      expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(1);
    } finally {
      restoreWidth();
      restoreViewport();
    }
  });

  it("keeps the flat loader on one compact track", () => {
    const restoreViewport = stubResponsiveNarrowViewport(true).restore;
    const restoreWidth = stubContainerWidthPx(390);
    try {
      render(
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [],
          })}
        >
          <MountedHost
            nameOnly
            pagedSource={{
              ...loadingPagedSource(new Set()),
              loadingCellIds: undefined,
            }}
          />
        </FeatureFlagAdapterProvider>,
        { wrapper: PageUrlNavigation }
      );

      const cards = document.querySelectorAll("[data-grid-card-id]");
      expect(cards).toHaveLength(2);
      expect(cards[0]).toHaveClass("group/row");
      const loadingRow = document.querySelector<HTMLElement>(
        "[data-paged-list-loading-row]"
      );
      expect(loadingRow).toHaveAttribute("data-paged-list-loading-row");
      expect(loadingRow?.style.gridTemplateColumns).toBe("minmax(0, 1fr)");
      expect(
        loadingRow?.querySelectorAll('[data-slot="skeleton"]')
      ).toHaveLength(1);
    } finally {
      restoreWidth();
      restoreViewport();
    }
  });

  it("keeps the flag-on flat loader on the wide grid's tracks", () => {
    const restoreViewport = stubResponsiveNarrowViewport(false).restore;
    const restoreWidth = stubContainerWidthPx(1280);
    try {
      render(
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [],
          })}
        >
          <MountedHost
            pagedSource={{
              ...loadingPagedSource(new Set()),
              loadingCellIds: undefined,
            }}
          />
        </FeatureFlagAdapterProvider>,
        { wrapper: PageUrlNavigation }
      );

      expect(document.querySelectorAll("[data-grid-card-id]")).toHaveLength(0);
      expect(
        document.querySelector("[data-paged-list-loading-row]")
      ).not.toBeNull();
      expect(leadShimmerTrackEvidence(document)).toEqual(
        EXPECTED_LEAD_SHIMMER_TRACK
      );
    } finally {
      restoreWidth();
      restoreViewport();
    }
  });

  it("[DT-24] keeps the reference narrow status editable with a compact trigger", async () => {
    const user = userEvent.setup();
    const restoreWidth = stubResponsiveNarrowViewport(true).restore;
    try {
      render(
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [],
          })}
        >
          <MountedReferenceList />
        </FeatureFlagAdapterProvider>,
        { wrapper: PageUrlNavigation }
      );

      const row = document.querySelector('[data-grid-row-id="one"]');
      if (!(row instanceof HTMLElement)) {
        throw new Error("Reference row was not rendered");
      }
      const status = within(row).getByRole("button", { name: "In review" });
      expect(status).toHaveClass("h-7", "w-7");
      expect(within(row).getByRole("link")).toHaveClass("flex-1");
      expect(within(row).getByText("one")).toHaveClass(
        "min-w-8",
        "grow",
        "truncate"
      );
      await user.click(status);
      await user.click(
        await screen.findByRole("menuitem", {
          name: EXECUTED_MENU_ITEM,
        })
      );
      await waitFor(() => expect(referenceWrites).toHaveBeenCalledTimes(1));
      expect(referenceWrites.mock.calls[0]?.[0][0]).toMatchObject({
        id: "one",
        status: GenericArtifactStatus.Completed,
      });
    } finally {
      restoreWidth();
    }
  });

  it("retains reference toolbar and grid while using host-owned cells and dialogs", () => {
    render(<MountedHost />, { wrapper: PageUrlNavigation });
    for (const text of [
      "7d",
      "30d",
      "60d",
      "90d",
      "All",
      "Canonical metrics",
      "Authoritative pagination",
      "Real field dialog",
      "Production one",
      "owner:one",
    ]) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByRole("button", { name: "Add field" }).length).toBe(2);
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
  });
  it("writes selection reconciliation exactly once when board replaces the grid", () => {
    render(<ReconciliationHost />, { wrapper: PageUrlNavigation });
    if (!reconciliationController) {
      throw new Error("Artifact List reconciliation host did not mount");
    }
    act(() =>
      reconciliationController?.setSelectedArtifactIds(new Set([rows[0]!.id]))
    );
    reconciliationWrites.mockClear();

    fireEvent.click(screen.getAllByRole("radio", { name: "Board view" })[0]!);

    expect(reconciliationWrites).toHaveBeenCalledExactlyOnceWith([]);
    expect(reconciliationController.selectedArtifactIds).toEqual(new Set());
  });
  it("uses persisted identity for Mine even when people share a display name", () => {
    const hook = renderListController({
      artifacts: rows,
      onOpenArtifact: vi.fn(),
      currentUser: { id: "ada-2", name: "Ada" },
    });
    act(() =>
      hook.result.current.setFilters((state) => ({ ...state, mineOnly: true }))
    );
    expect(hook.result.current.sortedArtifacts.map((row) => row.id)).toEqual([
      "two",
    ]);
  });
  it("renders selected owner IDs as names through the production controller", () => {
    const hook = renderListController({
      artifacts: rows,
      onOpenArtifact: vi.fn(),
    });
    act(() =>
      hook.result.current.setFilters((state) => ({
        ...state,
        owners: ["ada-1", "ada-2"],
      }))
    );

    expect(hook.result.current.filterController.activeChips).toEqual([
      { category: "assignee", label: "Owner: Ada, Ada" },
    ]);
    expect(hook.result.current.filterController.filters.assigneeIds).toEqual([
      "ada-1",
      "ada-2",
    ]);
  });
  it("calls an opted-in host only when the shared list scrolls near its end", () => {
    const onNearEnd = vi.fn();
    const scroller: { current: HTMLDivElement | null } = { current: null };
    render(
      <MountedHost
        onNearEnd={onNearEnd}
        resultsRef={(element) => {
          scroller.current = element;
        }}
      />,
      { wrapper: PageUrlNavigation }
    );
    const element = scroller.current;
    if (!element) {
      throw new Error("Shared list scroller did not mount");
    }
    Object.defineProperties(element, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1800 },
    });

    element.scrollTop = 500;
    fireEvent.scroll(element);
    expect(onNearEnd).not.toHaveBeenCalled();

    element.scrollTop = 700;
    fireEvent.scroll(element);
    expect(onNearEnd).toHaveBeenCalledExactlyOnceWith();
  });
  it("loads from the host's paged source without a footer or list-specific skeleton", () => {
    const loadMore = vi.fn();
    const scroller: { current: HTMLDivElement | null } = { current: null };
    const pagedSource: PagedListSource<GenericArtifact> = {
      queryIdentity: ["org-1", "documents"],
      restoreKey: null,
      loadingLabel: "Loading documents…",
      rows,
      total: 3,
      hasData: true,
      hasMore: true,
      loadedVersion: 1,
      isLoading: false,
      isFetching: true,
      isFetchingNextPage: true,
      isError: false,
      loadMore,
      refetch: vi.fn(),
      batchColumns: [],
    };
    const mountedHost = (source: PagedListSource<GenericArtifact>) => (
      <MountedHost
        pagedSource={source}
        resultsRef={(element) => {
          scroller.current = element;
        }}
      />
    );
    const { rerender } = render(mountedHost(pagedSource), {
      wrapper: PageUrlNavigation,
    });
    expect(screen.getByText("Loading documents…")).toBeInTheDocument();
    expect(screen.queryByText("Authoritative pagination")).toBeNull();
    const element = scroller.current;
    if (!element) {
      throw new Error("Shared list scroller did not mount");
    }
    Object.defineProperties(element, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1200 },
    });
    element.scrollTop = 700;
    fireEvent.scroll(element);
    expect(loadMore).not.toHaveBeenCalled();
    rerender(
      mountedHost({
        ...pagedSource,
        isFetching: false,
        isFetchingNextPage: false,
      })
    );
    expect(loadMore).toHaveBeenCalledOnce();
  });
  it("AC-3: appends a stub page while keeping loaded columns and full-width loading rows", () => {
    const loadMore = vi.fn();
    const scroller: { current: HTMLDivElement | null } = { current: null };
    const loadedColumnValues = new Map([["one", "Earlier loaded value"]]);
    const pagedSource: PagedListSource<GenericArtifact> = {
      queryIdentity: ["stub-list", "org-1"],
      restoreKey: null,
      loadingLabel: "Loading documents…",
      rows: rows.slice(0, 1),
      total: 2,
      hasData: true,
      hasMore: true,
      loadedVersion: 1,
      isLoading: false,
      isFetching: false,
      isFetchingNextPage: false,
      isError: false,
      loadMore,
      refetch: vi.fn(),
      batchColumns: [{ id: "loaded-owner", columnIds: ["owner"] }],
    };
    const resultsRef = (element: HTMLDivElement | null) => {
      scroller.current = element;
    };
    const { rerender } = render(
      <MountedHost
        loadedColumnValues={loadedColumnValues}
        pagedSource={pagedSource}
        resultsRef={resultsRef}
      />,
      { wrapper: PageUrlNavigation }
    );
    expect(screen.getByText("Earlier loaded value")).toBeInTheDocument();
    const element = scroller.current;
    if (!element) {
      throw new Error("Shared list scroller did not mount");
    }
    Object.defineProperties(element, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1200 },
    });
    element.scrollTop = 700;
    fireEvent.scroll(element);
    expect(loadMore).toHaveBeenCalledOnce();

    rerender(
      <MountedHost
        loadedColumnValues={loadedColumnValues}
        pagedSource={{
          ...pagedSource,
          rows,
          loadedVersion: 2,
          isFetching: true,
          isFetchingNextPage: true,
        }}
        resultsRef={resultsRef}
      />
    );
    expect(screen.getByText("Production two")).toBeInTheDocument();
    expect(screen.getByText("Earlier loaded value")).toBeInTheDocument();
    const loading = screen.getByText("Loading documents…");
    expect(loading.closest('[aria-busy="true"]')?.parentElement).toHaveClass(
      "w-full"
    );
    expect(leadShimmerTrackEvidence(document)).toEqual(
      EXPECTED_LEAD_SHIMMER_TRACK
    );
    expect(screen.queryByText("Authoritative pagination")).toBeNull();
  });
  it("restores org-scoped columns, metrics and widths without carrying them to another org", async () => {
    const props = {
      artifacts: rows,
      onOpenArtifact: vi.fn(),
      persistenceKey: "org-a",
      defaultVisibleColumnIds: ["owner", "status"],
    };
    const hook = renderListController(props);
    act(() => {
      hook.result.current.setVisibleColumnIds(new Set(["status"]));
      hook.result.current.setVisibleMetricKeys(new Set(["estimatedSpend"]));
      hook.result.current.setColumnOrder(["status", "owner"]);
      hook.result.current.setColumnWidths({ status: 240 });
    });
    await waitFor(() =>
      expect(hook.result.current.columnWidths.status).toBe(240)
    );
    hook.unmount();
    const restored = renderListController(props);
    expect([...restored.result.current.visibleColumnIds]).toEqual(["status"]);
    expect(restored.result.current.columnWidths.status).toBe(240);
    expect([...restored.result.current.visibleMetricKeys]).toEqual([
      "estimatedSpend",
    ]);
    restored.unmount();
    window.history.replaceState({}, "", "/");
    const isolated = renderListController({
      ...props,
      persistenceKey: "org-b",
    });
    expect([...isolated.result.current.visibleColumnIds]).toEqual([
      "owner",
      "status",
    ]);
    expect(isolated.result.current.columnWidths.status).toBeUndefined();
    expect([...isolated.result.current.visibleMetricKeys]).toEqual(
      isolated.result.current.summaryMetricDefinitions.map(
        (metric) => metric.key
      )
    );
  });
  it("uses actual identity owner groups and the canonical unassigned group, without fixture people", () => {
    const hook = renderListController({
      artifacts: [
        ...rows,
        listRow("unassigned", { ownerId: null, owner: "Unassigned" }),
      ],
      onOpenArtifact: vi.fn(),
    });
    act(() => hook.result.current.setGroupBy("owner"));
    expect(
      hook.result.current.groupedArtifacts?.map((group) => group.key)
    ).toEqual(["ada-1", "ada-2", "No value"]);
    expect(
      hook.result.current.groupedArtifacts?.find(
        (group) => group.key === "No value"
      )?.label
    ).toBe("Unassigned");
  });
  it("persists saved views with actual selection instead of reporting a transient save", async () => {
    const props = {
      artifacts: rows,
      onOpenArtifact: vi.fn(),
      persistenceKey: "saved-view-org",
    };
    const hook = renderListController(props);
    act(() => hook.result.current.setVisibleColumnIds(new Set(["owner"])));
    act(() => {
      hook.result.current.setExtensionFilters({
        "document-type": { selectedValues: ["PRD"] },
      });
      hook.result.current.setCustomFieldFilters({ "custom-count": { min: 3 } });
    });
    act(() => hook.result.current.saveCurrentView("My document view"));
    await waitFor(() =>
      expect(
        hook.result.current.savedViews.some(
          (view) => view.name === "My document view"
        )
      ).toBe(true)
    );
    hook.unmount();
    const restored = renderListController(props);
    expect(
      restored.result.current.savedViews.some(
        (view) => view.name === "My document view"
      )
    ).toBe(true);
    const saved = restored.result.current.savedViews.find(
      (view) => view.name === "My document view"
    );
    if (!saved) {
      throw new Error("saved view missing");
    }
    act(() => restored.result.current.applySavedView(saved.id));
    expect(restored.result.current.extensionFilters).toEqual({
      "document-type": { selectedValues: ["PRD"] },
    });
    expect(restored.result.current.customFieldFilters).toEqual({
      "custom-count": { min: 3 },
    });
    expect(
      artifactSavedViewRecordSchema.safeParse({
        ...saved,
        state: { ...saved.state, dateRange: 30 },
      }).success
    ).toBe(false);
    expect(
      artifactSavedViewRecordSchema.safeParse({
        ...saved,
        state: {
          ...saved.state,
          filters: { ...saved.state.filters, updatedPreset: "unexpected" },
        },
      }).success
    ).toBe(false);
    const {
      extensionFilters: _extensions,
      customFieldFilters: _custom,
      ...legacyState
    } = saved.state;
    expect(
      artifactSavedViewRecordSchema.safeParse({ ...saved, state: legacyState })
        .success
    ).toBe(true);
  });
});

function loadingPagedSource(
  loadingCellIds: ReadonlySet<string>
): PagedListSource<GenericArtifact> {
  return {
    queryIdentity: ["grouped-documents"],
    restoreKey: null,
    loadingLabel: "Loading documents…",
    rows,
    total: 3,
    hasData: true,
    hasMore: false,
    loadedVersion: 2,
    isLoading: false,
    isFetching: true,
    isFetchingNextPage: true,
    isError: false,
    loadMore: vi.fn(),
    refetch: vi.fn(),
    loadingCellIds,
    batchColumns: [],
  };
}

function generatedLoadingCellIds(
  groupKey: string,
  secondaryGroupKey?: string
): ReadonlySet<string> {
  const cell = {
    id: pagedListCellId(groupKey, secondaryGroupKey ?? null),
    groupKey,
    ...(secondaryGroupKey === undefined ? {} : { secondaryGroupKey }),
    count: 1,
  };
  const { result } = renderHook(
    () =>
      usePagedListCells<GenericArtifact>({
        active: [cell],
        identity: "production-host-loading-cell",
        rowId: (row) => row.id,
      }),
    { wrapper: PageUrlNavigation }
  );
  act(() => result.current.loadCell(pagedListUiCellId(cell)));
  act(() =>
    result.current.onCellChange(cell.id, {
      items: [rows[0]],
      pageCount: 1,
      hasNextPage: true,
      isFetching: true,
      isFetchingNextPage: true,
      isLoading: false,
      isError: false,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    })
  );
  return result.current.loadingCellIds;
}

function leadShimmerTrackEvidence(scope: ParentNode | null) {
  const dataRow = scope?.querySelector<HTMLElement>("[data-grid-row]");
  const lead = dataRow?.querySelector<HTMLElement>("[data-grid-lead-cell]");
  const loadingRow = scope?.querySelector<HTMLElement>(
    "[data-paged-list-loading-row]"
  );
  const firstShimmerTrack =
    loadingRow?.querySelector<HTMLElement>(":scope > div");
  const lastShimmerTrack = loadingRow?.querySelector<HTMLElement>(
    ":scope > div:last-child"
  );
  const grid = dataRow?.closest('[role="grid"]');
  return {
    utility: dataRow?.firstElementChild?.getAttribute("aria-colindex"),
    lead: lead?.getAttribute("aria-colindex"),
    loadingLead: firstShimmerTrack?.style.gridColumnStart,
    sameTemplate:
      loadingRow?.style.gridTemplateColumns ===
      dataRow?.style.gridTemplateColumns,
    trailingReserved:
      Number(lastShimmerTrack?.style.gridColumnStart) <
      Number(grid?.getAttribute("aria-colcount")),
  };
}
